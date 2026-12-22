package com.royalarena.chess;

import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import javax.net.ssl.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import com.google.gson.*;
import okhttp3.*;
import org.junit.Test;
import static org.junit.Assert.*;
import static com.royalarena.chess.MobileApi.object;

/** Opt-in instrumentation only. The ephemeral trust anchor lives in the test APK. */
public class LoopbackTest {
    private static final String HOST="https://127.0.0.1:45471";
    private final android.app.Instrumentation runner=InstrumentationRegistry.getInstrumentation();
    private final RefreshVault vault=new RefreshVault(runner.getTargetContext());
    private final AtomicInteger rotations=new AtomicInteger();
    private OkHttpClient http;
    private NativeExchange client;
    private String cookie;
    private volatile String lastBearer;
    private static String uuid(){return UUID.randomUUID().toString();}
    private static String name(){return "arena"+uuid().substring(0,9).replace("-","");}
    private static JsonObject account(String name,String pass){
        return object("username",name,"email",name+"@example.test","password",pass);
    }
    private void setup()throws Exception{
        assertTrue(android.os.Build.MODEL.contains("sdk")||android.os.Build.FINGERPRINT.contains("emu"));
        KeyStore trust=KeyStore.getInstance(KeyStore.getDefaultType());trust.load(null);
        try(InputStream in=runner.getContext().getAssets().open("arena.crt")){
            trust.setCertificateEntry("test",CertificateFactory.getInstance("X.509").generateCertificate(in));
        }
        TrustManagerFactory manager=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        manager.init(trust);
        SSLContext context=SSLContext.getInstance("TLS");context.init(null,manager.getTrustManagers(),null);
        http=NativeHttps.clientBuilder().sslSocketFactory(context.getSocketFactory(),(X509TrustManager)manager.getTrustManagers()[0]).build();
        client=fresh();
    }
    private NativeExchange fresh(){
        return new NativeExchange(new MobileApi((spec,sink,cancel)->{
            if(spec.bearer!=null)lastBearer=spec.bearer;
            if(spec.op==MobileApi.Op.REFRESH)rotations.incrementAndGet();
            var request=NativeHttps.requestBuilder(spec).url(HOST+spec.path).build();
            NativeHttps.transfer(http.newCall(request),spec.op,sink,cancel);
        }),vault);
    }
    private void until(ActivityScenario<MainActivity> app,String expression)throws Exception{
        long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(20);
        do{
            CompletableFuture<String> value=new CompletableFuture<>();
            app.onActivity(a->a.getBridge().getWebView().evaluateJavascript(expression,value::complete));
            if("true".equals(value.get(5,TimeUnit.SECONDS)))return;
            android.os.SystemClock.sleep(100);
        }while(System.nanoTime()<end);
        fail("WebView condition timed out");
    }
    private void connect(ActivityScenario<MainActivity> app)throws Exception{
        // An evaluateJavascript submitted to the outgoing document may never call back.
        var ready=new CompletableFuture<Void>();
        app.onActivity(a->new RendererBridge(a,client).connected.thenRun(()->ready.complete(null)));
        ready.get(10,TimeUnit.SECONDS);
    }
    private JsonElement send(String operation,JsonObject params,JsonObject body)throws Exception{
        var input=object("operation",operation);
        input.add("params",params);input.add("body",body);input.addProperty("deadlineMs",15000);
        var reply=client.request(input,new MobileApi.Cancel());
        assertEquals(operation,MobileApi.Op.named(operation).success(),reply.get("status").getAsInt());
        return reply.get("body").isJsonNull()?JsonNull.INSTANCE:JsonParser.parseString(reply.get("body").getAsString());
    }
    private JsonElement call(String op,JsonObject body)throws Exception{return send(op,object(),body);}
    // Separate simulated browser peer. Cookies never enter the native client.
    private JsonObject web(String path,JsonObject body)throws Exception{
        var b=new Request.Builder().url(HOST+"/api/v1/"+path).header("Origin",HOST)
            .post(RequestBody.create(body.toString(),MediaType.get("application/json")));
        if(cookie!=null)b.header("Cookie",cookie);
        try(Response r=http.newCall(b.build()).execute()){
            assertTrue("Browser peer HTTP "+r.code(),r.isSuccessful());
            if(r.header("Set-Cookie")!=null)cookie=r.header("Set-Cookie").split(";")[0];
            return JsonParser.parseString(r.body().string()).getAsJsonObject();
        }
    }
    private String mail()throws Exception{
        File f=new File(runner.getTargetContext().getFilesDir(),"arena-test-mail");
        for(int i=0;i<100&&f.length()!=64;i++)android.os.SystemClock.sleep(100);
        assertEquals(64,f.length());
        try(DataInputStream in=new DataInputStream(new FileInputStream(f))){
            byte[] token=new byte[64];in.readFully(token);return new String(token,java.nio.charset.StandardCharsets.US_ASCII);
        }finally{assertTrue(f.delete());}
    }
    private JsonObject version(JsonObject g){
        var body=object();body.add("expectedVersion",g.get("version"));return body;
    }
    private void revoked(String bearer)throws Exception{
        try(Response response=http.newCall(new Request.Builder().url(HOST+"/api/v1/mobile/me")
                .header("Authorization","Bearer "+bearer).build()).execute()){
            assertEquals(401,response.code());
        }
    }
    private void game()throws Exception{
        web("auth/register",account(name(),uuid()));
        var created=call("games.create",object("timeControl","5+0","clockMode","manual")).getAsJsonObject();
        var game=created.getAsJsonObject("game");String id=game.get("id").getAsString();
        var param=object("gameId",id);
        var joined=web("invitations/redeem",object("token",created.getAsJsonObject("invitation").get("token").getAsString()));
        assertEquals("b",joined.get("myColor").getAsString());
        var timer=Executors.newScheduledThreadPool(2);
        var events=new LinkedBlockingQueue<Integer>();
        var cancel=new MobileApi.Cancel();
        var stream=timer.submit(()->{client.events(id,cancel,timer,events::add);return true;});
        try{
            assertEquals(Integer.valueOf(-1),events.poll(8,TimeUnit.SECONDS));
            send("games.players",param,null);
            var move=version(joined);
            move.addProperty("from","e2");move.addProperty("to","e4");move.addProperty("clientMoveId",uuid());
            var after=send("games.move",param,move).getAsJsonObject();
            assertNotNull(events.poll(8,TimeUnit.SECONDS));
            var pressed=send("games.pressClock",param,version(after)).getAsJsonObject();
            assertTrue(pressed.get("clock").isJsonObject());
            var same=param.deepCopy();same.add("knownVersion",pressed.get("version"));
            assertTrue(send("games.snapshot",same,null).getAsJsonObject().get("unchanged").getAsBoolean());
            cancel.cancel(); // disconnect before peer mutation
            var reply=version(pressed);reply.addProperty("from","e7");reply.addProperty("to","e5");reply.addProperty("clientMoveId",uuid());
            var second=web("games/"+id+"/moves",reply);
            var handoff=web("games/"+id+"/clock/press",version(second));
            var recovered=new MobileApi.Cancel();
            var resumed=new LinkedBlockingQueue<Integer>();
            timer.submit(()->{client.events(id,recovered,timer,resumed::add);return true;});
            try{assertEquals(Integer.valueOf(-1),resumed.poll(8,TimeUnit.SECONDS));}
            finally{recovered.cancel();}
            var full=send("games.snapshot",param,null).getAsJsonObject();
            assertEquals(handoff.get("fen"),full.get("fen"));assertEquals(2,full.getAsJsonArray("moves").size());
            send("games.resign",param,version(full));
            send("games.report",param,object("reason","other_fair_play"));
        }finally{cancel.cancel();stream.cancel(true);timer.shutdownNow();}
        var second=web("games",object("timeControl","untimed"));
        var proof=object("token",second.getAsJsonObject("invitation").get("token").getAsString());
        call("games.previewInvite",proof);
        var black=call("games.redeemInvite",proof).getAsJsonObject();
        send("games.resign",object("gameId",black.get("id").getAsString()),version(black));
        call("games.list",null);call("games.open",null);
    }
    private void match(String competition)throws Exception{
        var ticket=object("requestId",uuid(),"competition",competition,"timeControl","5+3");
        call("queue.join",ticket);
        var key=object("requestId",ticket.get("requestId").getAsString());
        call("queue.cancel",key);
        ticket.addProperty("requestId",uuid());call("queue.join",ticket);
        key.add("requestId",ticket.get("requestId"));
        ticket.addProperty("requestId",uuid());
        var other=web("matchmaking/join",ticket);
        var status=send("queue.status",key,null).getAsJsonObject();
        assertEquals("matched",status.get("state").getAsString());
        assertEquals(other.get("gameId"),status.get("gameId"));
        var params=object("gameId",status.get("gameId").getAsString());
        send("games.resign",params,version(send("games.snapshot",params,null).getAsJsonObject()));
    }
    @Test public void reviewedBackend()throws Exception{
        setup();
        String a=name(),password=uuid();
        var credentials=object("email",a+"@example.test","password",password);
        assertNull(vault.retrieve());
        try{
            try(var app=ActivityScenario.launch(MainActivity.class)){
                until(app,"document.documentElement?.dataset.nativeBridge==='unavailable' && !!document.getElementById('sign-up')");
                connect(app);
                until(app,"document.documentElement?.dataset.nativeBridge==='ready' && !!document.getElementById('sign-up')");
                until(app,"(()=>{const el=id=>document.getElementById(id);if(el('sign-up').disabled)return false;if(!el('account-dialog').open)el('sign-up').click();if(!el('account-dialog').open)return false;"+
                    "el('username').value='"+a+"';el('email').value='"+a+"@example.test';el('password').value='"+password+"';el('auth-submit').click();return true})()");
                until(app,"!document.getElementById('profile').hidden");
                assertNotNull(vault.retrieve());
                app.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
                app.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);
                until(app,"!document.getElementById('profile').hidden");
            }
            call("account.me",null);
            String stale=lastBearer;
            client=fresh();
            var reads=Executors.newFixedThreadPool(3);
            try{
                List<Future<JsonElement>> jobs=new ArrayList<>();
                for(int i=0;i<3;i++)jobs.add(reads.submit(()->call("account.me",null)));
                for(var job:jobs)assertTrue(job.get().isJsonObject());
                assertEquals(1,rotations.get());
                revoked(stale);
            }finally{reads.shutdownNow();}
            try(var restored=ActivityScenario.launch(MainActivity.class)){
                until(restored,"document.documentElement?.dataset.nativeBridge==='unavailable' && !!document.getElementById('profile')");
                connect(restored);
                until(restored,"document.documentElement?.dataset.nativeBridge==='ready' && document.getElementById('profile')?.hidden===false");
                assertEquals(1,rotations.get());
            }
            var avatar=object();avatar.add("avatar",JsonNull.INSTANCE);call("account.avatar",avatar);
            call("account.progression",null);
            var boards=call("account.boards",null).getAsJsonObject();
            call("account.selectBoard",object("boardId",boards.get("selectedId").getAsString()));
            var page=object();page.addProperty("limit",5);page.addProperty("offset",1);send("account.leaderboard",page,null);
            game();match("casual");
            call("auth.verifyRequest",object());
            call("auth.verifyConfirm",object("token",mail()));
            web("auth/email/request",object());web("auth/email/confirm",object("token",mail()));
            match("ranked");
            String revokedBearer=lastBearer;
            call("auth.logout",object());assertNull(vault.retrieve());revoked(revokedBearer);
            call("auth.login",credentials);
            File marker=new File(runner.getTargetContext().getFilesDir(),"arena-expire");
            assertTrue(marker.createNewFile());
            for(int i=0;i<120&&marker.exists();i++)android.os.SystemClock.sleep(100);
            assertFalse(marker.exists());
            try{call("account.me",null);fail("Expired bearer");}
            catch(MobileApi.Failure expired){assertEquals(401,expired.status);}
            assertNull(vault.retrieve());
            call("auth.login",credentials);call("auth.logoutAll",object());assertNull(vault.retrieve());
            call("auth.login",credentials);
            call("auth.changePassword",object("currentPassword",password,"newPassword",uuid()));assertNull(vault.retrieve());
            call("auth.resetRequest",object("email",a+"@example.test"));
            String reset=uuid();
            call("auth.resetConfirm",object("token",mail(),"newPassword",reset));
            credentials.addProperty("password",reset);call("auth.login",credentials);
            call("auth.deleteAccount",object("currentPassword",reset,"confirm","DELETE"));assertNull(vault.retrieve());
            try{call("auth.login",credentials);fail("Deleted account");}
            catch(MobileApi.Failure expected){assertEquals(401,expected.status);}
        }finally{vault.clear();http.connectionPool().evictAll();}
    }
}
