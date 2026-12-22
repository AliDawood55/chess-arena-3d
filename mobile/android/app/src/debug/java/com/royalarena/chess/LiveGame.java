package com.royalarena.chess;

import com.google.gson.JsonObject;
import java.io.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import static com.royalarena.chess.MobileApi.*;

/** Single-game invalidations. Timer and IO executors must be independent of session rotation. */
final class LiveGame implements AutoCloseable {
    interface Event { void accept(int version) throws IOException; }
    static final class Parser implements Sink {
        private final Event listener;
        private final ByteArrayOutputStream line=new ByteArrayOutputStream();
        private String event;
        private JsonObject data;
        private boolean ready;
        volatile long last=System.nanoTime();
        Parser(Event listener){this.listener=listener;}
        public void chunk(byte[] bytes,int length) throws IOException {
            for(int i=0;i<length;i++){
                int c=bytes[i]&255;
                if(c!='\n'){check(line.size()<1024 && c<128);line.write(c);continue;}
                String s=line.toString("US-ASCII");
                line.reset();
                if(s.endsWith("\r"))s=s.substring(0,s.length()-1);
                if(s.isEmpty()){
                    if(event==null && data==null)continue;
                    check(data!=null && event!=null);
                    if(event.equals("ready")){
                        check(!ready && data.size()==0);ready=true;
                        listener.accept(-1);
                    } else {
                        check(ready && event.equals("changed"));
                        keys(data,"version");
                        listener.accept(version(data,"version"));
                    }
                    event=null;data=null;last=System.nanoTime();
                }else if(s.equals(": heartbeat")){
                    check(ready && event==null && data==null);last=System.nanoTime();
                }else if(s.startsWith("event: ")){
                    check(event==null);event=s.substring(7);
                }else if(s.startsWith("data: ")){
                    check(data==null);data=parse(s.substring(6).getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                }else throw new IOException("Unexpected stream field");
            }
        }
    }

    private final ScheduledExecutorService timer;
    private final Executor io;
    private final MobileApi api;
    private final NativeSession session;
    private final Consumer<JsonObject> publish;
    private String id;
    private Cancel current;
    private ScheduledFuture<?> retry;
    private int failures;
    private int publishedVersion=-1;
    private boolean running;

    LiveGame(MobileApi api,NativeSession session,ScheduledExecutorService timer,Executor io,Consumer<JsonObject> publish){
        this.api=api;this.session=session;this.timer=timer;this.io=io;this.publish=publish;
    }
    synchronized void follow(String game){
        if(!uuid(game))throw new IllegalArgumentException();
        if(game.equals(id) && running)return;
        close();id=game;publishedVersion=-1;running=true;failures=0;start(false);
    }
    synchronized void availability(boolean foreground,boolean network){
        session.availability(foreground,network);
        if(!foreground || !network){pause();return;}
        if(!running && id!=null){running=true;failures=0;start(false);}
    }
    synchronized void rotated(){
        if(running){pause();running=true;start(false);}
    }
    private void pause(){
        running=false;
        if(current!=null)current.cancel();
        current=null;
        if(retry!=null)retry.cancel(false);
    }
    public synchronized void close(){pause();id=null;}
    private void start(boolean refresh){
        var job=new Cancel();
        current=job;
        String game=id;
        var credential=refresh?session.refresh():session.access();
        credential.whenCompleteAsync((access,error)->{
            if(error!=null){synchronized(this){if(current==job)pause();}return;}
            read(job,game,access);
        },io);
    }
    static int delay(int attempt){return 1<<Math.min(attempt,5);}
    private void read(Cancel job,String game,NativeSession.Access access){
        int[] latest={-1};
        Parser parser=new Parser(version->{
            job.checkActive();
            if(version>=0 && version<=latest[0])return;
            JsonObject snapshot=api.game(Op.SNAPSHOT,game,access.token,null,job);
            int next=version(snapshot,"version");
            check(next>=version);
            synchronized(this){
                if(current!=job)return;
                check(next>=publishedVersion);
                publishedVersion=latest[0]=next;
                publish.accept(snapshot);
            }
        });
        long opened=System.nanoTime();
        var watchdog=timer.scheduleWithFixedDelay(()->{
            if(System.nanoTime()-parser.last>TimeUnit.SECONDS.toNanos(22)
                || System.currentTimeMillis()>=access.expiresAt-15000)job.cancel();
        },1,1,TimeUnit.SECONDS);
        boolean unauthorized=false;
        try{api.stream(game,access.token,parser,job);}
        catch(Failure status){
            unauthorized=status.status==401;
            if(status.status==403 || status.status==404){
                synchronized(this){if(current==job)close();}
                return;
            }
        }catch(IOException interrupted){/* Disconnects discard the parser and require a fresh snapshot. */}
        finally{watchdog.cancel(false);}
        boolean rotate=unauthorized;
        synchronized(this){
            if(current!=job)return;
            if(latest[0]>=0 && System.nanoTime()-opened>TimeUnit.SECONDS.toNanos(30))failures=0;
            if(failures>=6){pause();return;}
            retry=timer.schedule(()->{
                synchronized(this){if(current==job && running)start(rotate);}
            },delay(failures++),TimeUnit.SECONDS);
        }
    }
}
