package com.royalarena.chess;

import android.content.Intent;
import android.os.CancellationSignal;
import android.net.Uri;
import android.webkit.CookieManager;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.credentials.*;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.webkit.*;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.facebook.*;
import com.facebook.login.*;
import javax.net.ssl.HttpsURLConnection;
import java.net.URL;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import org.json.JSONObject;

/** Approved USB and LAN debug environments only. Provider proofs stay in native memory and go to the fixed TLS API. */
final class UsbNativeSocial {
    static final String ORIGIN=BuildConfig.ARENA_HYBRID_ORIGIN;
    private static final String SESSION_COOKIE=HybridAssetPolicy.USB_ORIGIN.equals(ORIGIN)?"arena_session":"__Host-arena_session";
    private static final String API=ORIGIN+"/api/v1/auth/social/native/";
    private final AppCompatActivity activity;
    private final WebView web;
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private final CancellationSignal cancellation=new CancellationSignal();
    private CallbackManager fbCallbacks;
    private LoginManager fbManager;
    private Attempt current;
    private boolean closed;
    private static final class Attempt {
        final String provider;
        final String mode;
        final JavaScriptReplyProxy reply;
        String state,nonce,flow;
        Attempt(String provider,String mode,JavaScriptReplyProxy reply){this.provider=provider;this.mode=mode;this.reply=reply;}
    }
    private static final class AuthConflict extends Exception {}
    private static final class Response {
        final JSONObject body;
        final String cookie;
        Response(JSONObject body,String cookie){this.body=body;this.cookie=cookie;}
    }
    UsbNativeSocial(AppCompatActivity activity,WebView web){
        this.activity=activity;this.web=web;
        if(!BuildConfig.DEBUG||!NativeSocialPolicy.allowedOrigin(ORIGIN)||!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))return;
        WebViewCompat.addWebMessageListener(web,"arenaNativeSocial",Collections.singleton(ORIGIN),
            (view,message,origin,main,reply)->{
                if(closed||!main||!ORIGIN.equals(origin.toString())||view!=web)return;
                String command=message.getData();
                if(command==null)return;
                if("logout".equals(command)){
                    if(current!=null)return;
                    CredentialManager.create(activity).clearCredentialStateAsync(new ClearCredentialStateRequest(),cancellation,androidx.core.content.ContextCompat.getMainExecutor(activity),
                        new CredentialManagerCallback<Void,androidx.credentials.exceptions.ClearCredentialException>(){
                            @Override public void onResult(Void result){}
                            @Override public void onError(@NonNull androidx.credentials.exceptions.ClearCredentialException error){}
                        });
                    return;
                }
                String mode=command.endsWith(":link")?"link":"login";
                String provider=command.endsWith(":link")?command.substring(0,command.length()-5):command;
                if(!"google".equals(provider)&&!"facebook".equals(provider))return;
                if(current!=null){reply.postMessage("busy");return;}
                Attempt a=new Attempt(provider,mode,reply);current=a;
                if("facebook".equals(provider)&&!initFacebook()){finish(a,"unavailable");return;}
                start(a);
            });
    }
    private String sessionCookie(){
        String all=CookieManager.getInstance().getCookie(ORIGIN+"/");
        if(all==null)return "";
        for(String part:all.split(";")){
            String p=part.trim();
            if(p.matches(SESSION_COOKIE+"=[a-f0-9]{64}"))return p;
        }
        return "";
    }
    private static Response post(String path,JSONObject data,String cookies,int expected,String cookieName)throws Exception{
        HttpsURLConnection c=(HttpsURLConnection)new URL(API+path).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(5000);c.setReadTimeout(24000);c.setRequestMethod("POST");
        c.setRequestProperty("Origin",ORIGIN);c.setRequestProperty("Content-Type","application/json");
        c.setRequestProperty("Accept","application/json");
        if(!cookies.isEmpty())c.setRequestProperty("Cookie",cookies);
        byte[] bytes=data.toString().getBytes(StandardCharsets.UTF_8);
        c.setDoOutput(true);c.setFixedLengthStreamingMode(bytes.length);
        try{
            try(var out=c.getOutputStream()){out.write(bytes);}
            int status=c.getResponseCode();
            if(status==409)throw new AuthConflict();
            if(status!=expected)throw new IllegalStateException("Authentication request failed");
            String cookie=null;
            for(var e:c.getHeaderFields().entrySet()){
                if(!"Set-Cookie".equalsIgnoreCase(e.getKey()))continue;
                for(String value:e.getValue()){
                    if(value.startsWith(cookieName+"=")&&value.split(";",2)[0].matches(cookieName+"=[a-f0-9]{64}")){
                        if(cookie!=null)throw new IllegalStateException("Duplicate cookie");
                        String lower=value.toLowerCase(Locale.ROOT);
                        if(!lower.contains("httponly")||!lower.contains("secure"))throw new IllegalStateException("Invalid cookie");
                        cookie=value;
                    }
                }
            }
            if(cookie==null)throw new IllegalStateException("Missing proof cookie");
            JSONObject body=new JSONObject();
            if(expected!=204){
                try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                    byte[] buffer=new byte[2048];int n;
                    while((n=in.read(buffer))!=-1){if(out.size()+n>16384)throw new IllegalStateException("Oversized response");out.write(buffer,0,n);}
                    body=new JSONObject(out.toString(StandardCharsets.UTF_8.name()));
                }
            }
            return new Response(body,cookie);
        }finally{c.disconnect();}
    }
    private boolean active(Attempt a){return !closed&&!activity.isFinishing()&&current==a;}
    private void start(Attempt a){
        String session=sessionCookie();
        io.execute(()->{
            try{
                Response r=post(a.provider+"/start",new JSONObject().put("mode",a.mode),session,200,"arena_native_social");
                String state=r.body.getString("state"),nonce=r.body.getString("nonce");
                if(!state.matches("[a-f0-9]{64}")||!nonce.matches("[a-f0-9]{64}"))throw new IllegalStateException();
                String client=r.body.optString("serverClientId");
                activity.runOnUiThread(()->{
                    if(!active(a))return;
                    a.state=state;a.nonce=nonce;a.flow=r.cookie.split(";",2)[0];
                    if("google".equals(a.provider))google(a,client);
                    else try{fbManager.logInWithReadPermissions(activity,Collections.singletonList("public_profile"));}catch(Exception e){finish(a,"failed");}
                });
            }catch(Exception e){activity.runOnUiThread(()->finish(a,"unavailable"));}
        });
    }
    private void google(Attempt a,String client){
        if(!client.matches("[a-zA-Z0-9._-]+[.]apps[.]googleusercontent[.]com")){finish(a,"unavailable");return;}
        try{
            GetSignInWithGoogleOption option=new GetSignInWithGoogleOption.Builder(client).setNonce(a.nonce).build();
            GetCredentialRequest req=new GetCredentialRequest.Builder().addCredentialOption(option).build();
            CredentialManager.create(activity).getCredentialAsync(activity,req,cancellation,androidx.core.content.ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<GetCredentialResponse,GetCredentialException>(){
                    @Override public void onResult(@NonNull GetCredentialResponse response){
                        if(!active(a))return;
                        try{
                            Credential credential=response.getCredential();
                            if(!(credential instanceof CustomCredential)||!GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType()))throw new IllegalArgumentException();
                            submit(a,GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken());
                        }catch(Exception e){finish(a,"failed");}
                    }
                    @Override public void onError(@NonNull GetCredentialException error){finish(a,error instanceof androidx.credentials.exceptions.GetCredentialCancellationException?"cancelled":"failed");}
                });
        }catch(Exception e){finish(a,"failed");}
    }
    private boolean initFacebook(){
        if(fbManager!=null)return true;
        String id=activity.getString(R.string.facebook_app_id),token=activity.getString(R.string.facebook_client_token);
        if(!id.matches("[0-9]{5,32}")||token.isEmpty())return false;
        try{
            FacebookSdk.setApplicationId(id);FacebookSdk.setClientToken(token);
            FacebookSdk.sdkInitialize(activity.getApplicationContext());
            FacebookSdk.fullyInitialize();
            fbCallbacks=CallbackManager.Factory.create();
            fbManager=LoginManager.getInstance();
            fbManager.registerCallback(fbCallbacks,new FacebookCallback<LoginResult>(){
                @Override public void onSuccess(LoginResult result){
                    Attempt a=current;
                    if(a!=null&&"facebook".equals(a.provider))submit(a,result.getAccessToken().getToken());
                }
                @Override public void onCancel(){if(current!=null&&"facebook".equals(current.provider))finish(current,"cancelled");}
                @Override public void onError(@NonNull FacebookException e){if(current!=null&&"facebook".equals(current.provider))finish(current,"failed");}
            });
            return true;
        }catch(Exception e){fbManager=null;fbCallbacks=null;return false;}
    }
    void onActivityResult(int request,int result,Intent data){if(fbCallbacks!=null)fbCallbacks.onActivityResult(request,result,data);}
    private void submit(Attempt a,String proof){
        if(!active(a)||proof==null||proof.length()>8192||proof.isEmpty()){finish(a,"failed");return;}
        String session=sessionCookie();
        io.execute(()->{
            try{
                JSONObject body=new JSONObject().put("state",a.state).put("proof",proof);
                Response r=post(a.provider+"/finish",body,a.flow+(session.isEmpty()?"":"; "+session),204,SESSION_COOKIE);
                activity.runOnUiThread(()->{
                    if(!active(a))return;
                    // Do not expose the session or provider credential to JavaScript.
                    CookieManager.getInstance().setCookie(ORIGIN+"/",r.cookie,ok->{
                        if(!active(a))return;
                        if(!Boolean.TRUE.equals(ok)){finish(a,"failed");return;}
                        CookieManager.getInstance().flush();finish(a,"success");
                        web.loadUrl(ORIGIN+("link".equals(a.mode)?"/?social=linked":"/?social=success"));
                    });
                });
            }catch(Exception e){activity.runOnUiThread(()->finish(a,e instanceof AuthConflict?"conflict":"failed"));}
        });
    }
    private void finish(Attempt a,String outcome){
        if(!active(a))return;
        current=null;
        if("facebook".equals(a.provider)&&fbManager!=null)fbManager.logOut();
        a.state=a.nonce=a.flow=null;
        try{a.reply.postMessage(outcome);}catch(Exception ignored){}
    }
    void close(){
        closed=true;cancellation.cancel();current=null;io.shutdownNow();
        if(fbManager!=null&&fbCallbacks!=null)fbManager.unregisterCallback(fbCallbacks);
    }
}

