package com.royalarena.chess;

import java.io.*;
import java.util.concurrent.TimeUnit;
import okhttp3.*;
import okio.BufferedSink;

/** Debug source set only. No runtime origin setter or application call site. */
final class NativeHttps implements MobileApi.Transport {
    private static final String ORIGIN = ""; // Requires reviewed build change.
    private final OkHttpClient client;
    NativeHttps() {
        if (!StagingOrigin.valid(ORIGIN)) throw new IllegalStateException("Native API disabled");
        client=clientBuilder().build();
    }

    static OkHttpClient.Builder clientBuilder() {
        return new OkHttpClient.Builder().cookieJar(CookieJar.NO_COOKIES)
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .connectTimeout(6,TimeUnit.SECONDS).writeTimeout(8,TimeUnit.SECONDS)
            .readTimeout(20,TimeUnit.SECONDS).callTimeout(15,TimeUnit.SECONDS);
    }

    public void execute(MobileApi.Request spec, MobileApi.Sink sink, MobileApi.Cancel cancel) throws IOException {
        Request request=requestBuilder(spec).url(ORIGIN+spec.path).build();
        transfer(client.newCall(request),spec.op,sink,cancel);
    }

    private static String mime(MobileApi.Op op) {
        return op==MobileApi.Op.EVENTS?"text/event-stream":"application/json";
    }

    static Request.Builder requestBuilder(MobileApi.Request spec) {
        Request.Builder builder=new Request.Builder()
            .header("Accept",mime(spec.op)).header("Accept-Encoding","identity").header("Cache-Control","no-store");
        if(spec.knownVersion!=null)builder.header("X-Game-Version",spec.knownVersion.toString());
        if(spec.bearer!=null)builder.header("Authorization","Bearer "+spec.bearer);
        if(spec.body!=null)builder.post(new RequestBody(){
            public MediaType contentType(){return MediaType.get("application/json");}
            public boolean isOneShot(){return true;}
            public long contentLength(){return spec.body.length;}
            public void writeTo(BufferedSink out) throws IOException {out.write(spec.body);}
        });
        return builder;
    }

    static void transfer(Call call, MobileApi.Op op, MobileApi.Sink sink, MobileApi.Cancel cancel) throws IOException {
        if(op==MobileApi.Op.EVENTS)call.timeout().timeout(10,TimeUnit.MINUTES);
        Runnable stop=call::cancel;
        cancel.attach(stop);
        try(Response response=call.execute()){
            int expected=op.success();
            if(response.code()!=expected)throw new MobileApi.Failure(response.code());
            MobileApi.check(response.header("Set-Cookie")==null);
            if(expected==204)return;
            MobileApi.check(response.headers("Content-Type").size()==1 &&
                mime(op).equalsIgnoreCase(response.header("Content-Type","").split(";",2)[0].trim()));
            InputStream in=response.body().byteStream();
            byte[] bytes=new byte[4096];
            for(int n;(n=in.read(bytes))!=-1;){
                cancel.checkActive();
                sink.chunk(bytes,n);
            }
        } catch(MobileApi.Failure status){ throw status; }
        catch(IOException unavailable){ throw new IOException("Native connection failed"); }
        finally {cancel.detach(stop);}
    }
}
