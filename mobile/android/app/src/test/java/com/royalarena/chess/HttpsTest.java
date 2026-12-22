package com.royalarena.chess;

import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.KeyStore;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import javax.net.ssl.*;
import okhttp3.OkHttpClient;
import org.junit.*;
import org.junit.rules.TemporaryFolder;

import static org.junit.Assert.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import static com.royalarena.chess.MobileApi.*;
import static com.royalarena.chess.ContractTest.*;

/** Only this JVM test supplies a loopback URL and a temporary trust store. */
public class HttpsTest {
    @ClassRule public static TemporaryFolder temp = new TemporaryFolder();
    private static SSLContext tls;
    private static X509TrustManager trust;
    private SSLServerSocket server;
    private final ExecutorService peers=Executors.newCachedThreadPool();
    private OkHttpClient client;
    private String root;
    private final AtomicInteger requests=new AtomicInteger();
    private final CountDownLatch release=new CountDownLatch(1);

    @BeforeClass public static void certificate() throws Exception {
        String tool=System.getProperty("os.name").startsWith("Windows")?"keytool.exe":"keytool";
        Path file=temp.getRoot().toPath().resolve("fixture.p12");
        String pass=UUID.randomUUID().toString();
        ProcessBuilder command=new ProcessBuilder(Path.of(System.getProperty("java.home"),"bin",tool).toString(),
            "-genkeypair","-alias","fixture","-storetype","PKCS12","-keystore",file.toString(),
            "-storepass:env","FIXTURE_PASSWORD","-keyalg","EC","-dname","CN=localhost",
            "-ext","SAN=IP:127.0.0.1","-validity","1","-noprompt");
        command.environment().put("FIXTURE_PASSWORD",pass);
        Process keytool=command.start();
        try {
            assertTrue(keytool.waitFor(20,TimeUnit.SECONDS));
            assertEquals(0,keytool.exitValue());
        } finally { keytool.destroyForcibly(); }
        KeyStore keys=KeyStore.getInstance("PKCS12");
        try(InputStream input=Files.newInputStream(file)){keys.load(input,pass.toCharArray());}
        var km=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        km.init(keys,pass.toCharArray());
        var tm=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        tm.init(keys);
        trust=(X509TrustManager)tm.getTrustManagers()[0];
        tls=SSLContext.getInstance("TLS");
        tls.init(km.getKeyManagers(),tm.getTrustManagers(),null);
    }

    @Before public void start() throws Exception {
        server=(SSLServerSocket)tls.getServerSocketFactory().createServerSocket(0,4,InetAddress.getByName("127.0.0.1"));
        root="https://127.0.0.1:"+server.getLocalPort();
        client=NativeHttps.clientBuilder().proxy(Proxy.NO_PROXY).sslSocketFactory(tls.getSocketFactory(),trust).build();
    }
    @After public void close() throws Exception {
        release.countDown();
        server.close();
        peers.shutdownNow();
        client.connectionPool().evictAll();
    }

    private Socket accept(String mime) throws IOException {
        Socket peer=server.accept();
        peer.setSoTimeout(5000);
        var reader=new BufferedReader(new InputStreamReader(peer.getInputStream(),UTF_8));
        String suffix=mime.equals("application/json")?"":"/events";
        assertEquals("GET /api/v1/mobile/games/"+ID+suffix+" HTTP/1.1",reader.readLine());
        boolean bearer=false,accept=false;
        for(String h; !(h=reader.readLine()).isEmpty();){
            if(h.equals("Authorization: Bearer "+TOKEN))bearer=true;
            if(h.equals("Accept: "+mime))accept=true;
            assertFalse(h.toLowerCase(Locale.ROOT).matches("^(origin|cookie):.*"));
        }
        assertTrue(bearer && accept);
        requests.incrementAndGet();
        return peer;
    }
    private void reply(Socket peer,String status,String mime,String headers,String body)throws IOException {
        String response="HTTP/1.1 "+status+"\r\nConnection: close\r\nContent-Type: "+mime+
            "\r\n"+headers+"\r\n"+body;
        peer.getOutputStream().write(response.getBytes(UTF_8));
        peer.getOutputStream().flush();
    }

    private void send(Op op, Sink sink, Cancel group) throws IOException {
        Request request=new Request(op,ID,TOKEN,null);
        var call=client.newCall(NativeHttps.requestBuilder(request).url(root+request.path).build());
        NativeHttps.transfer(call,op,sink,group);
    }

    @Test public void rejectsRedirectCookiesAndIncorrectType() throws Exception {
        var listener=peers.submit(()->{
            for(int i=1;i<=4;i++){
                try(Socket peer=accept("application/json")){
                    String status=i==1?"307 Temporary Redirect":"200 OK";
                    String extra=i==1?"Location: "+root+"/redirect\r\n":i==2?"Set-Cookie: test=fixture\r\n":"";
                    reply(peer,status,i==3?"text/html":"application/json; charset=utf-8",extra,"{}");
                }
            }
            return true;
        });
        var sink=new ByteArrayOutputStream();
        for(int i=1;i<=3;i++){
            IOException failure=assertThrows(IOException.class,()->send(Op.SNAPSHOT,(b,n)->sink.write(b,0,n),new Cancel()));
            if(i==1)assertEquals(307,((Failure)failure).status);
            assertEquals(i,requests.get());
            assertEquals(0,sink.size());
        }
        send(Op.SNAPSHOT,(b,n)->sink.write(b,0,n),new Cancel());
        assertEquals("{}",sink.toString(UTF_8));
        assertTrue(listener.get(5,TimeUnit.SECONDS));
    }

    @Test public void cancelsOpenStreamWithoutWaitingForDeadline() throws Exception {
        var listener=peers.submit(()->{
            try(Socket peer=accept("text/event-stream")){
                reply(peer,"200 OK","text/event-stream","","event: ready\ndata: {}\n\n");
                return release.await(10,TimeUnit.SECONDS);
            }
        });
        var ready=new CountDownLatch(1);
        var group=new Cancel();
        var executor=Executors.newSingleThreadExecutor();
        try {
            var reader=executor.submit(()->{
                send(Op.EVENTS,new LiveGame.Parser(v->ready.countDown()),group);
                return true;
            });
            assertTrue(ready.await(5,TimeUnit.SECONDS));
            group.cancel();
            var closed=assertThrows(ExecutionException.class,()->reader.get(3,TimeUnit.SECONDS));
            assertTrue(closed.getCause() instanceof IOException);
        } finally {release.countDown();executor.shutdownNow();}
        assertTrue(listener.get(5,TimeUnit.SECONDS));
    }
}
