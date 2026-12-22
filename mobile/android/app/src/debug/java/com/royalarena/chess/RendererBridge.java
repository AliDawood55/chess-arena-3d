package com.royalarena.chess;

import android.webkit.WebView;
import androidx.webkit.*;
import com.google.gson.*;
import java.util.*;
import java.util.concurrent.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import static com.royalarena.chess.MobileApi.*;

/** Debug only. All document, generation and request ownership checks run on the UI thread. */
final class RendererBridge implements MainActivity.DocumentObserver {
    private final WebView web;
    private final NativeExchange exchange;
    private final ExecutorService pool=Executors.newFixedThreadPool(4);
    private final ScheduledExecutorService clock=Executors.newSingleThreadScheduledExecutor();
    private final Map<String,Cancel> pending=new HashMap<>();
    private JavaScriptReplyProxy caller;
    final CompletableFuture<Void> connected=new CompletableFuture<>();
    private boolean loaded,closed,active=true;
    private String generation,stream;
    private static final String ORIGIN="https://localhost",PORT="royalArenaV1";

    RendererBridge(MainActivity activity,NativeExchange exchange){
        if(activity.observer!=null)throw new IllegalStateException();
        this.exchange=exchange;
        web=activity.getBridge().getWebView();
        if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)){
            WebViewCompat.addWebMessageListener(web,PORT,Collections.singleton(ORIGIN),this::message);
        }else throw new IllegalStateException("Document channel unavailable");
        activity.observer=this;
        web.reload();
    }
    private void message(WebView view, WebMessageCompat msg, android.net.Uri origin,
                         boolean main, JavaScriptReplyProxy reply){
            if(!main||view!=web||!ORIGIN.equals(origin.toString())||!trusted()||
                msg.getType()!=WebMessageCompat.TYPE_STRING)return;
            String json=msg.getData();
            if(json==null||json.length()>32768)return;
            try{accept(parse(json.getBytes(UTF_8)),reply);}
            catch(Exception malformed){close();}
    }
    private boolean trusted(){return loaded&&!closed&&active&&(ORIGIN+"/").equals(web.getUrl());}
    public void started(){if(loaded)close();loaded=true;}
    public void close(){
        if(closed)return;
        visible(false);closed=true;
        if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))
            WebViewCompat.removeWebMessageListener(web,PORT);
        clock.shutdownNow();pool.shutdownNow();
    }
    public void visible(boolean value){
        if(closed)return;
        if(!value){
            for(String id:new ArrayList<>(pending.keySet())){
                pending.remove(id).cancel();
                post(id,null,id.equals(stream));
            }
            stream=null;
        }
        active=value;
    }
    private void accept(JsonObject packet,JavaScriptReplyProxy reply)throws Exception{
        keys(packet,"kind","id","generation","input");
        String kind=text(packet,"kind"),id=text(packet,"id"),gen=text(packet,"generation");
        check(uuid(id)&&uuid(gen));
        if(kind.equals("hello")){
            check(caller==null&&id.equals(gen)&&packet.get("input").isJsonNull());
            caller=reply;generation=gen;
            JsonObject answer=new JsonObject();answer.addProperty("contractVersion",1);
            post(id,answer,false);connected.complete(null);return;
        }
        check(caller==reply&&gen.equals(generation));
        boolean events=kind.equals("openEvents");
        if(kind.equals("cancel")||kind.equals("closeEvents")){
            if(kind.equals("closeEvents")!=id.equals(stream))return;
            Cancel old=pending.remove(id);
            if(old!=null)old.cancel();
            if(id.equals(stream))stream=null;
            return;
        }
        check(!pending.containsKey(id)&&pending.size()<17);
        JsonObject input=packet.getAsJsonObject("input");
        Cancel job=new Cancel();
        if(events){
            check(stream==null);keys(input,"gameId");check(uuid(text(input,"gameId")));stream=id;
        }else{
            check(kind.equals("request"));Op.named(text(input,"operation"));
            int ms=version(input,"deadlineMs");check(ms>0&&ms<=60000);
        }
        pending.put(id,job);
        ScheduledFuture<?> timeout=events?null:clock.schedule(job::cancel,version(input,"deadlineMs"),TimeUnit.MILLISECONDS);
        pool.execute(()->{
            JsonObject answer=null;
            try{
                job.checkActive();
                if(events)exchange.events(text(input,"gameId"),job,clock,version->{
                    JsonObject event=object("type",version<0?"ready":"changed");
                    if(version>=0)event.addProperty("version",version);
                    web.post(()->{if(pending.get(id)==job)post(id,event,true);});
                });
                else answer=exchange.request(input,job);
            }catch(Exception failure){
                if(!events)answer=NativeExchange.error(failure instanceof Failure f?f.status:503);
            }finally{
                if(timeout!=null)timeout.cancel(false);
                JsonObject result=answer;
                web.post(()->{
                    if(!pending.remove(id,job))return;
                    if(events)stream=null;
                    post(id,result,events);
                });
            }
        });
    }
    private void post(String id,JsonObject value,boolean event){
        if(!trusted())return;
        JsonObject packet=object("generation",generation,"id",id);
        if(event)packet.add("event",value==null?object("type","error"):value);
        else if(value!=null)packet.add("response",value);
        if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))
            caller.postMessage(packet.toString());
    }
}
