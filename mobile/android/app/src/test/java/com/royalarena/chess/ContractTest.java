package com.royalarena.chess;

import static org.junit.Assert.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import static com.royalarena.chess.MobileApi.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import com.google.gson.JsonObject;
import org.junit.Test;

public class ContractTest {
    static final String ID="afe01234-1234-1234-1234-123456789abc";
    static final String PART="b".repeat(64), TOKEN="ma_"+PART;
    static final String DATE="2099-02-02T10:00:00.000Z";
    static JsonObject credentials(String p){
        return object("sessionId",ID,"accessToken","ma_"+p,"refreshToken","mr_"+p,
            "accessExpiresAt",DATE,"refreshExpiresAt",DATE,"absoluteExpiresAt",DATE);
    }
    static void send(Sink sink,String raw)throws IOException {
        byte[] bytes=raw.getBytes(UTF_8);
        sink.chunk(bytes,bytes.length);
    }
    static String ticket(String state){
        JsonObject o=object("requestId",ID,"competition","ranked","timeControl","3+2",
                "state",state,"gameId",state.equals("matched")?ID:null,"expiresAt",DATE);
        return o.toString();
    }
    static JsonObject snapshot(){
        JsonObject o=object("id",ID,"myColor","w","state","active","fen","fixture","initialFen","fixture");
        o.addProperty("version",3);o.add("moves",new com.google.gson.JsonArray());
        return o;
    }
    static NativeSession active(MobileApi api){
        var vault=new SessionTest.Fake();vault.value=("mr_"+PART).getBytes(UTF_8);
        var s=new NativeSession(vault,api,Runnable::run);
        s.availability(true,true);return s;
    }
    @Test public void restoreRotationRevocation() throws Exception {
        var vault=new SessionTest.Fake();vault.value=null;
        List<Op> calls=new ArrayList<>();
        MobileApi api=new MobileApi((r,s,c)->{
            calls.add(r.op);
            assertNull(r.bearer);assertEquals("POST",r.method);
            if(r.op==Op.LOGOUT)return;
            JsonObject o=credentials(r.op==Op.LOGIN?PART:"a".repeat(64));
            if(r.op==Op.LOGIN)o.add("user",object("id",ID,"username","fixture","email","a@example.invalid"));
            send(s,o.toString());
        });
        var session=new NativeSession(vault,api,Runnable::run);
        session.availability(true,true);
        session.login("a@example.invalid","fixture").join();
        assertEquals(1,vault.writes);
        var restored=new NativeSession(vault,api,Runnable::run);
        restored.availability(true,true);
        var newAccess=restored.access().join();
        assertSame(newAccess,restored.access().join());
        assertEquals(2,vault.writes);
        restored.logout();
        assertNull(vault.value);
        assertEquals(List.of(Op.LOGIN,Op.REFRESH,Op.LOGOUT),calls);
    }
    @Test public void failClosedOnExpiredAccessAndStorageFailure(){
        var bad=new NativeSession.Vault(){
            public byte[] retrieve(){return null;}
            public void clear(){}
            public void store(byte[] data)throws IOException{throw new IOException();}
        };
        var s=new NativeSession(bad,new MobileApi((r,sink,c)->{
            var o=credentials(PART);o.add("user",object("id",ID,"username","fixture","email","a@b.invalid"));
            send(sink,o.toString());
        }),Runnable::run);
        s.availability(true,true);
        assertTrue(s.login("a@b.invalid","fixture").isCompletedExceptionally());
        assertTrue(s.access().isCompletedExceptionally());
        var expired=active(new MobileApi((r,sink,c)->{
            var o=credentials(PART);o.addProperty("accessExpiresAt","2000-01-01T00:00:00Z");send(sink,o.toString());
        }));
        assertTrue(expired.access().isCompletedExceptionally());
    }
    @Test public void monthlyParticipantRoutesAreStrictlyBounded() throws Exception {
        String month="2030-01";
        assertEquals("/api/v1/mobile/competitions/monthly",new Request(Op.MONTHLY_CURRENT,null,TOKEN,null).path);
        assertEquals("/api/v1/mobile/competitions/monthly/"+month+"/standings",new Request(Op.MONTHLY_STANDINGS,month,TOKEN,null).path);
        assertEquals("/api/v1/mobile/me/competitions/monthly/"+month+"/ready",new Request(Op.MONTHLY_READY,month,TOKEN,object("fixtureId","G10-R9-B5")).path);
        new Request(Op.MONTHLY_ACT,month,TOKEN,object("action","register","rulesVersion","royal-monthly-v2"));
        new Request(Op.MONTHLY_APPEAL,month,TOKEN,object("fixtureId","Tgroup-10-first-G3","reason","Please review this result."));
        assertThrows(IOException.class,()->new Request(Op.MONTHLY_VIEW,"../me",TOKEN,null));
        assertThrows(IOException.class,()->new Request(Op.MONTHLY_VIEW,"2030-13",TOKEN,null));
        assertThrows(IOException.class,()->new Request(Op.MONTHLY_VIEW,"2025-01",TOKEN,null));
        assertThrows(IOException.class,()->new Request(Op.MONTHLY_READY,month,TOKEN,object("fixtureId","../games")));
        assertThrows(IOException.class,()->new Request(Op.MONTHLY_ACT,month,TOKEN,object("action","publish","rulesVersion","royal-monthly-v2")));
        assertThrows(IOException.class,()->new Request(Op.MONTHLY_APPEAL,month,TOKEN,object("fixtureId","G1-R1-B1","reason","short")));
        assertThrows(IOException.class,()->Op.named("staff.monthly"));
        assertThrows(IOException.class,()->new Request(Op.MONTHLY_OWN,month,null,null));
    }
    @Test public void strictTransportBoundary() throws Exception {
        assertThrows(IllegalStateException.class,NativeHttps::new);
        assertThrows(IOException.class,()->new Request(Op.EVENTS,ID+"?x",TOKEN,null));
        assertThrows(IOException.class,()->new Request(Op.STATUS,ID,"mr_"+PART,null));
        assertThrows(IOException.class,()->new Request(Op.LOGIN,null,TOKEN,object()));
        assertThrows(IOException.class,()->new Request(Op.REFRESH,null,null,object("refreshToken","mr_"+PART,"extra","1")));
        assertThrows(IOException.class,()->new Request(Op.LOGIN,null,null,object("email","a","password","z".repeat(17000))));
        for(String invalid:List.of("[]","{}{}","{\"x\":1,\"x\":2}","{'a':3}","{\"x\":true,}"))
            assertThrows(IOException.class,()->parse(invalid.getBytes(UTF_8)));
        var huge=new MobileApi((r,s,c)->s.chunk(new byte[2097153],2097153));
        assertThrows(IOException.class,()->huge.game(Op.SNAPSHOT,ID,TOKEN,null,new Cancel()));
        var cancelled=new Cancel();cancelled.cancel();
        assertThrows(InterruptedIOException.class,()->huge.game(Op.SNAPSHOT,ID,TOKEN,null,cancelled));
    }
    @Test public void moveVersionIdAndNoAutomaticRetry()throws Exception {
        AtomicInteger dispatched=new AtomicInteger();
        var api=new MobileApi((r,s,c)->{
            assertEquals("/api/v1/mobile/games/"+ID+"/moves",r.path);
            assertEquals(ID,text(parse(r.body),"clientMoveId"));
            dispatched.incrementAndGet(); throw new IOException();
        });
        JsonObject move=object("clientMoveId",ID,"from","e2","to","e4");move.addProperty("expectedVersion",2);
        assertThrows(IOException.class,()->api.game(Op.MOVE,ID,TOKEN,move,new Cancel()));
        assertEquals(1,dispatched.get());
        move.addProperty("clock",123);
        assertThrows(IOException.class,()->api.game(Op.MOVE,ID,TOKEN,move,new Cancel()));
        for(Op op:List.of(Op.PRESS,Op.RESIGN)){
            var data=object();data.addProperty("expectedVersion",2);
            assertEquals("POST",new Request(op,ID,TOKEN,data).method);
        }
        assertEquals("POST",new Request(Op.CREATE,null,TOKEN,object()).method);
        assertEquals("POST",new Request(Op.REDEEM,null,TOKEN,object("token",PART)).method);
    }
    @Test public void fragmentedStreamAndLimits()throws Exception {
        var versions=new ArrayList<Integer>();
        var parser=new LiveGame.Parser(versions::add);
        for(byte b:"event: ready\r\ndata: {}\r\n\r\n: heartbeat\n\nevent: changed\ndata: {\"version\":5}\n\n".getBytes(UTF_8))
            parser.chunk(new byte[]{b},1);
        assertEquals(List.of(-1,5),versions);
        assertThrows(IOException.class,()->send(parser,"event: changed\ndata: {\"version\":\"5\"}\n\n"));
        assertThrows(IOException.class,()->send(new LiveGame.Parser(versions::add),"x".repeat(1025)));
        assertEquals(32,LiveGame.delay(50));
    }
    @Test public void resubscribeRequiresSnapshotAndIgnoresDuplicateVersion() throws Exception {
        var timer=Executors.newSingleThreadScheduledExecutor();
        AtomicInteger snapshots=new AtomicInteger(),streams=new AtomicInteger();
        var api=new MobileApi((r,s,c)->{
            if(r.op==Op.REFRESH)send(s,credentials(PART).toString());
            if(r.op==Op.EVENTS){
                streams.incrementAndGet();
                send(s,"event: ready\ndata: {}\n\nevent: changed\ndata: {\"version\":3}\n\n");
            }
            if(r.op==Op.SNAPSHOT)send(s,snapshot().toString());
        });
        try(var live=new LiveGame(api,active(api),timer,Runnable::run,o->snapshots.incrementAndGet())){
            live.follow(ID);live.follow(ID);
            assertEquals(1,streams.get());
            live.availability(false,true);live.availability(true,true);
            assertEquals(2,snapshots.get());assertEquals(2,streams.get());
        }finally{timer.shutdownNow();}
    }
    @Test public void stableTicketThroughRotationAndRecovery(){
        AtomicInteger rotations=new AtomicInteger(),polls=new AtomicInteger();
        var api=new MobileApi((r,s,c)->{
            if(r.op==Op.REFRESH){send(s,credentials(rotations.incrementAndGet()==1?PART:"a".repeat(64)).toString());return;}
            if(r.op==Op.JOIN){send(s,ticket("waiting"));return;}
            assertEquals("/api/v1/mobile/matchmaking/"+ID,r.path);
            assertFalse(TOKEN.equals(r.bearer));
            if(polls.incrementAndGet()==1)throw new IOException();
            send(s,ticket("matched"));
        });
        var session=active(api);
        var ticket=new SearchTicket(api,session,Runnable::run,ID,"ranked","3+2");
        ticket.request(Op.JOIN).join();
        session.refresh().join();
        assertTrue(ticket.request(Op.STATUS).isCompletedExceptionally());
        assertEquals(ID,ticket.request(Op.STATUS).join().get("gameId").getAsString());
        assertThrows(IllegalStateException.class,()->ticket.request(Op.JOIN));
    }
    @Test public void cancelInvalidatesEarlierResultAndDenialsRemainErrors(){
        var tasks=new ArrayDeque<Runnable>();
        var api=new MobileApi((r,s,c)->{
            if(r.op==Op.REFRESH)send(s,credentials(PART).toString());
            else if(r.op==Op.CANCEL)send(s,ticket("cancelled"));
            else throw new Failure(r.op==Op.STATUS?401:403);
        });
        var ticket=new SearchTicket(api,active(api),tasks::add,ID,"ranked","3+2");
        var poll=ticket.request(Op.STATUS);var cancelled=ticket.request(Op.CANCEL);
        tasks.removeLast().run();tasks.removeFirst().run();
        assertTrue(poll.isCancelled());
        assertEquals("cancelled",cancelled.join().get("state").getAsString());
        for(String kind:List.of("casual","ranked")){
            var denied=new SearchTicket(api,active(api),Runnable::run,ID,kind,"3+2");
            assertTrue(denied.request(Op.JOIN).isCompletedExceptionally());
            assertTrue(denied.request(Op.STATUS).isCompletedExceptionally());
        }
    }
    @Test public void deletionAndVerifiedLinks() throws Exception {
        var vault=new SessionTest.Fake();
        var session=new NativeSession(vault,new MobileApi((r,s,c)->fail("Cleanup must not send another request")),Runnable::run);
        session.availability(true,true);
        assertNotNull(vault.value);
        session.accountDeleted();
        assertNull(vault.value);
        assertTrue(session.access().isCompletedExceptionally());
        var links=VerifiedLinks.fixture();
        for(String kind:List.of("invite","verify-email","reset-password")){
            String link="https://links.invalid/#"+kind+"="+PART;
            assertFalse(new VerifiedLinks().offer(link,true));
            assertFalse(links.offer(link,false));
            assertFalse(links.offer(link+"&other=1",true));
            assertTrue(links.offer(link,true));
            links.deliver((action,secret)->assertEquals(kind,action));
            assertFalse(links.offer(link,true));
        }
    }
    @Test public void staleReconnectCannotRollBackDisplayedVersion() throws Exception {
        var timer=Executors.newSingleThreadScheduledExecutor();
        var seen=new ArrayList<Integer>();
        AtomicInteger reads=new AtomicInteger();
        var api=new MobileApi((r,s,c)->{
            if(r.op==Op.REFRESH)send(s,credentials(PART).toString());
            if(r.op==Op.EVENTS)send(s,"event: ready\ndata: {}\n\n");
            if(r.op==Op.SNAPSHOT){
                var value=snapshot();
                value.addProperty("version",reads.incrementAndGet()==1?5:4);
                send(s,value.toString());
            }
        });
        try(var live=new LiveGame(api,active(api),timer,Runnable::run,o->seen.add(o.get("version").getAsInt()))){
            live.follow(ID);
            live.availability(true,false);
            live.availability(true,true);
            assertEquals(2,reads.get());
            assertEquals(List.of(5),seen);
        }finally{timer.shutdownNow();}
    }

    @Test public void unauthorizedStreamRotatesAndResnapshots()throws Exception {
        var timer=Executors.newSingleThreadScheduledExecutor();
        var done=new CountDownLatch(1);
        AtomicInteger streams=new AtomicInteger(),rotations=new AtomicInteger();
        var api=new MobileApi((r,s,c)->{
            if(r.op==Op.REFRESH)send(s,credentials(rotations.incrementAndGet()==1?PART:"a".repeat(64)).toString());
            if(r.op==Op.EVENTS){
                if(streams.incrementAndGet()==1)throw new Failure(401);
                assertFalse(TOKEN.equals(r.bearer));
                send(s,"event: ready\ndata: {}\n\n");
            }
            if(r.op==Op.SNAPSHOT)send(s,snapshot().toString());
        });
        try(var live=new LiveGame(api,active(api),timer,Runnable::run,o->done.countDown())){
            live.follow(ID);
            assertTrue(done.await(5,TimeUnit.SECONDS));
            assertEquals(2,rotations.get());
        }finally{timer.shutdownNow();}
    }

    @Test public void cancellationIncludesStreamAndSnapshot()throws Exception {
        var group=new Cancel();
        AtomicInteger stopped=new AtomicInteger();
        Runnable stream=stopped::incrementAndGet, snapshot=stopped::incrementAndGet;
        group.attach(stream);
        group.attach(snapshot);
        group.detach(snapshot);
        Runnable next=stopped::incrementAndGet;
        group.attach(next);
        group.cancel();
        group.cancel();
        assertEquals(2,stopped.get());
        assertThrows(InterruptedIOException.class,()->group.attach(snapshot));
    }
}
