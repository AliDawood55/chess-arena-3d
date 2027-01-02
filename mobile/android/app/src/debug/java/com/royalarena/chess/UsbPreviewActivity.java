package com.royalarena.chess;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.webkit.JavaScriptReplyProxy;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.*;
import android.widget.*;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.*;
import java.io.ByteArrayInputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.WebViewStartUpConfig;
import androidx.webkit.WebViewStartUpResult;
import androidx.webkit.WebViewStartupException;
import androidx.webkit.WebViewOutcomeReceiver;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Debug-only packaged game; same-origin HTTPS API is optional for local play. */
public final class UsbPreviewActivity extends AppCompatActivity {
    private static final String ORIGIN=BuildConfig.ARENA_HYBRID_ORIGIN;
    private static final Uri SERVER=Uri.parse(ORIGIN);
    private WebView web;
    private UsbNativeSocial social;
    private FrameLayout root;
    private LinearLayout offline;
    private ValueCallback<Uri[]> chooser;
    private final ExecutorService startup=Executors.newSingleThreadExecutor();
    private View loading;
    private boolean starting;
    private static final String LAN_PERMISSION="android.permission.ACCESS_LOCAL_NETWORK";
    private static final boolean LAN_BUILD="https://192.168.0.105:8446".equals(ORIGIN);
    private JavaScriptReplyProxy lanReply;
    private final ActivityResultLauncher<String> lanPermission=registerForActivityResult(
        new ActivityResultContracts.RequestPermission(), granted->{
            JavaScriptReplyProxy reply=lanReply;lanReply=null;
            if(reply!=null)try{reply.postMessage(granted?"granted":"denied");}catch(RuntimeException ignored){}
        });
    private final ActivityResultLauncher<Intent> pick=registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(), result -> {
            ValueCallback<Uri[]> callback=chooser;chooser=null;
            if(callback==null)return;
            Uri uri=result.getResultCode()==Activity.RESULT_OK && result.getData()!=null?result.getData().getData():null;
            callback.onReceiveValue(uri!=null && "content".equals(uri.getScheme())?new Uri[]{uri}:null);
        });
    private void installLanPermissionBridge(){
        if(!LAN_BUILD||!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))return;
        WebViewCompat.addWebMessageListener(web,"arenaLanPermission",Collections.singleton(ORIGIN),(view,message,origin,main,reply)->{
            if(view!=web||!main||!ORIGIN.equals(origin.toString())||!"request".equals(message.getData())||isFinishing()||isDestroyed())return;
            if(Build.VERSION.SDK_INT<37||getApplicationInfo().targetSdkVersion<37||checkSelfPermission(LAN_PERMISSION)==PackageManager.PERMISSION_GRANTED){reply.postMessage("granted");return;}
            if(lanReply!=null){reply.postMessage("busy");return;}
            lanReply=reply;
            try{lanPermission.launch(LAN_PERMISSION);}catch(RuntimeException failure){lanReply=null;reply.postMessage("denied");}
        });
    }
    private static boolean allowed(Uri uri){
        return "https".equals(uri.getScheme()) && SERVER.getHost().equals(uri.getHost()) &&
            uri.getPort()==SERVER.getPort() && uri.getUserInfo()==null;
    }
    private static WebResourceResponse deny(){
        return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",
            Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
    }
    private WebResourceResponse local(String path){
        try{
            Map<String,String> headers=new HashMap<>();
            headers.put("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:; img-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'; frame-src 'none'");
            headers.put("X-Content-Type-Options","nosniff");headers.put("Referrer-Policy","no-referrer");headers.put("Cache-Control","no-store");
            String mime=HybridAssetPolicy.mime(path);
            return new WebResourceResponse(mime,mime.startsWith("text/")||mime.equals("application/json")?"UTF-8":null,200,"OK",headers,getAssets().open(HybridAssetPolicy.asset(path)));
        }catch(java.io.IOException missing){return deny();}
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        if(!BuildConfig.DEBUG||!HybridAssetPolicy.validOrigin(ORIGIN)){finish();return;}
        WindowCompat.setDecorFitsSystemWindows(getWindow(),false);
        root=new FrameLayout(this);root.setBackgroundColor(0xFFFFF9EF);
        setContentView(root);
        ViewCompat.setOnApplyWindowInsetsListener(root,(view,insets)->{
            var safe=insets.getInsets(WindowInsetsCompat.Type.systemBars()|WindowInsetsCompat.Type.displayCutout()|WindowInsetsCompat.Type.ime());
            view.setPadding(safe.left,safe.top,safe.right,safe.bottom);return WindowInsetsCompat.CONSUMED;
        });
        var bars=WindowCompat.getInsetsController(getWindow(),root);
        bars.setAppearanceLightStatusBars(true);bars.setAppearanceLightNavigationBars(true);
        ViewCompat.requestApplyInsets(root);
        LinearLayout splash=new LinearLayout(this);splash.setOrientation(LinearLayout.VERTICAL);splash.setGravity(android.view.Gravity.CENTER);
        TextView title=new TextView(this);title.setText("Royal Arena");title.setTextSize(24);title.setGravity(android.view.Gravity.CENTER);
        ProgressBar progress=new ProgressBar(this);splash.addView(title);splash.addView(progress);loading=splash;
        root.addView(loading,new FrameLayout.LayoutParams(-1,-1));
        root.post(this::prepareWebView);
    }
    private void prepareWebView(){
        if(starting||web!=null||isFinishing()||isDestroyed())return;starting=true;
        try{
            WebViewCompat.startUpWebView(getApplicationContext(),new WebViewStartUpConfig.Builder(startup).setShouldRunUiThreadStartUpTasks(true).build(),
                new WebViewOutcomeReceiver<WebViewStartUpResult,WebViewStartupException>(){
                    @Override public void onResult(WebViewStartUpResult result){runOnUiThread(()->{if(!isFinishing()&&!isDestroyed())openWebView();});}
                    @Override public void onError(WebViewStartupException error){runOnUiThread(()->{starting=false;if(!isFinishing()&&!isDestroyed())showOffline();});}
                });
        }catch(Exception failure){starting=false;showOffline();}
    }
    private void openWebView(){
        if(web!=null||isFinishing()||isDestroyed())return;starting=false;
        web=new WebView(this);
        web.setBackgroundColor(0xFFFFF9EF);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        web.getSettings().setGeolocationEnabled(false);
        web.getSettings().setSupportMultipleWindows(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request){
                return !allowed(request.getUrl())||HybridAssetPolicy.route(request.getUrl().getEncodedPath(),request.getMethod(),request.isForMainFrame())!=HybridAssetPolicy.Route.LOCAL;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request){
                Uri uri=request.getUrl();
                if(!request.isForMainFrame() && "blob".equals(uri.getScheme()))return null;
                if(!allowed(uri))return deny();
                String path=uri.getEncodedPath();
                switch(HybridAssetPolicy.route(path,request.getMethod(),request.isForMainFrame())){
                    case LOCAL:return local(path);
                    case API:return null;
                    default:return deny();
                }
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error){
                if(request.isForMainFrame())showOffline();
                else if(LAN_BUILD&&allowed(request.getUrl())&&"/api/v1/ready".equals(request.getUrl().getPath()))android.util.Log.w("ArenaLAN","readiness transport error "+error.getErrorCode());
            }
            @Override public void onReceivedSslError(WebView view,SslErrorHandler handler,android.net.http.SslError error){
                if(LAN_BUILD)android.util.Log.w("ArenaLAN","TLS rejected; primary error "+error.getPrimaryError());
                handler.cancel(); // Never bypass certificate verification.
            }
            @Override public boolean onRenderProcessGone(WebView view,RenderProcessGoneDetail detail){finish();return true;}
            @Override public void onPageFinished(WebView view,String url){
                // Hide the browser-only install control, leaving all game controls untouched.
                if(allowed(Uri.parse(url)))view.evaluateJavascript("document.getElementById('pwa-install')?.setAttribute('hidden','');window.arenaNativeFacebookConfigured="+facebookConfigured(),null);
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params){
                if(!allowed(Uri.parse(view.getUrl()==null?"":view.getUrl())) || params.getMode()!=FileChooserParams.MODE_OPEN){callback.onReceiveValue(null);return true;}
                if(chooser!=null)chooser.onReceiveValue(null);
                chooser=callback;
                Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE)
                    .putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"image/jpeg","image/png","image/webp"});
                try{pick.launch(intent);}catch(android.content.ActivityNotFoundException e){chooser=null;callback.onReceiveValue(null);}
                return true;
            }
        });
        root.addView(web,new FrameLayout.LayoutParams(-1,-1));
        if(loading!=null){root.removeView(loading);loading=null;}
        getOnBackPressedDispatcher().addCallback(this,new OnBackPressedCallback(true){
            @Override public void handleOnBackPressed(){
                if(offline!=null){moveTaskToBack(true);return;}
                web.evaluateJavascript("(()=>{const d=document.querySelector('dialog[open]:modal');if(!d){const b=document.getElementById('back-lobby');if(b&&b.getClientRects().length){b.click();return true;}if(document.body.dataset.hybridHome&&document.body.dataset.hybridHome!=='play'){document.querySelector('#mobile-nav [data-mobile-page=play]')?.click();return true;}return false;}if(typeof d.requestClose==='function')d.requestClose();else if(d.dispatchEvent(new Event('cancel',{cancelable:true})))d.close();return true})()",
                    result->{if(!"true".equals(result))moveTaskToBack(true);});
            }
        });
        if(WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT))
            WebViewCompat.addDocumentStartJavaScript(web,"window.arenaNativeFacebookConfigured="+facebookConfigured()+";",Collections.singleton(ORIGIN));
        installLanPermissionBridge();
        if(NativeSocialPolicy.allowedOrigin(ORIGIN))social=new UsbNativeSocial(this,web);
        web.loadUrl(ORIGIN+"/");
    }
    private boolean facebookConfigured(){return HybridAssetPolicy.USB_ORIGIN.equals(ORIGIN)&&getString(R.string.facebook_app_id).matches("[0-9]{5,32}")&&!getString(R.string.facebook_client_token).isEmpty();}
    private void showOffline(){
        if(offline!=null || isFinishing())return;
        offline=new LinearLayout(this);offline.setOrientation(LinearLayout.VERTICAL);offline.setGravity(android.view.Gravity.CENTER);
        offline.setPadding(32,32,32,32);offline.setBackgroundColor(0xFFFFF9EF);
        TextView msg=new TextView(this);msg.setText("Royal Arena\n\nThe bundled game could not be opened. Retry loading the installed game.");msg.setGravity(android.view.Gravity.CENTER);
        Button retry=new Button(this);retry.setText("Retry game");retry.setOnClickListener(v->{root.removeView(offline);offline=null;if(web==null)prepareWebView();else web.loadUrl(ORIGIN+"/");});
        offline.addView(msg);offline.addView(retry);root.addView(offline,new FrameLayout.LayoutParams(-1,-1));
    }
    @Override protected void onPause(){if(web!=null)web.onPause();super.onPause();}
    @Override protected void onResume(){super.onResume();if(web!=null)web.onResume();}
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data){
        super.onActivityResult(requestCode,resultCode,data);
        if(social!=null)social.onActivityResult(requestCode,resultCode,data);
    }
    @Override protected void onDestroy(){
        lanReply=null;startup.shutdownNow();
        if(social!=null)social.close();
        if(chooser!=null){chooser.onReceiveValue(null);chooser=null;}
        if(web!=null){root.removeView(web);web.destroy();}
        super.onDestroy();
    }
}
