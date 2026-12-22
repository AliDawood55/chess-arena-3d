package com.royalarena.chess;

import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.*;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.*;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private WebView staging;
    // No registration in the application. Instrumentation can attach before a single reload.
    interface DocumentObserver {
        void started();
        void visible(boolean active);
        void close();
    }
    DocumentObserver observer;


    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        View root = findViewById(android.R.id.content);
        root.setBackgroundColor(0xFFFFF9EF);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), root);
        bars.setAppearanceLightStatusBars(true);
        bars.setAppearanceLightNavigationBars(true);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            var safe = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(root);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (bridge == null) { moveTaskToBack(true); return; }
                bridge.getWebView().evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('arena:back',{cancelable:true}))",
                    result -> { if ("true".equals(result)) moveTaskToBack(true);
                        else if ("false".equals(result)) root.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY); });
            }
        });
    }

    @Override protected void load() {
        try (InputStream input = getAssets().open("public/native-profile.json")) {
            byte[] bytes = new byte[1024];
            int count = input.read(bytes);
            if (count <= 0 || count == bytes.length) throw new IllegalStateException();
            JSONObject profile = new JSONObject(new String(bytes, 0, count, StandardCharsets.UTF_8));
            if (BuildConfig.DEBUG && "remote".equals(profile.getString("mode"))) {
                loadStaging(profile.getString("origin"));
                return;
            }
            if (!"bundled".equals(profile.getString("mode"))) throw new IllegalStateException();
        } catch (Exception invalid) {
            finish();
            return;
        }
        super.load();
        restrict(bridge.getWebView());
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap icon){
                if(observer!=null)observer.started();
                super.onPageStarted(view,url,icon);
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // Never resubmit an action or reload the failed page in a crash loop.
                finish();
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (blocked(request, "localhost")) return denied();
                return super.shouldInterceptRequest(view, request);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return outside(request, "localhost");
            }
        });
    }

    private static void restrict(WebView web) {
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        web.getSettings().setGeolocationEnabled(false);
    }

    private void loadStaging(String origin) {
        Uri uri = Uri.parse(origin);
        if (!StagingOrigin.valid(origin) ||
            !origin.equals("https://" + uri.getHost())) throw new IllegalArgumentException();
        // No Capacitor initialization, JS interfaces, file access or native plugins.
        staging = new WebView(this);
        staging.getSettings().setJavaScriptEnabled(true);
        staging.getSettings().setDomStorageEnabled(true);
        restrict(staging);
        staging.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // Never resubmit an action or reload the failed page in a crash loop.
                finish();
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return blocked(request, uri.getHost()) ? denied() : null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return outside(request, uri.getHost());
            }
        });
        setContentView(staging);
        staging.loadUrl(origin);
    }

    // shouldOverrideUrlLoading alone misses form POSTs. Restrict network
    // requests too, without disabling the renderer's blob workers.
    static boolean blocked(WebResourceRequest request, String host) {
        Uri url = request.getUrl();
        if (!request.isForMainFrame() && "blob".equals(url.getScheme())) return false;
        return !"https".equals(url.getScheme()) || !host.equals(url.getHost()) ||
            url.getUserInfo() != null || (url.getPort() != -1 && url.getPort() != 443);
    }

    private static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
            java.util.Collections.emptyMap(), new java.io.ByteArrayInputStream(new byte[0]));
    }

    private boolean outside(WebResourceRequest request, String host) {
        Uri uri = request.getUrl();
        if (!"https".equals(uri.getScheme()) || uri.getUserInfo() != null ||
            (uri.getPort() != -1 && uri.getPort() != 443)) return true;
        if (host.equals(uri.getHost())) return false;
        if (uri.getEncodedFragment()==null && uri.getEncodedQuery()==null && "GET".equals(request.getMethod())
            && StagingOrigin.valid("https://" + uri.getHost()) && request.isForMainFrame() && request.hasGesture() && !request.isRedirect()) {
            try { startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)); }
            catch (ActivityNotFoundException unavailable) { return true; }
        }
        return true;
    }

    @Override public void onPause() {
        if (staging != null) staging.onPause();
        if(observer!=null)observer.visible(false);
        super.onPause();
    }

    @Override public void onResume() {
        super.onResume();
        if(observer!=null)observer.visible(true);
        if (staging != null) staging.onResume();
    }

    @Override public void onDestroy() {
        if (staging != null) {
            ((android.view.ViewGroup) staging.getParent()).removeView(staging);
            staging.destroy();
        }
        if(observer!=null)observer.close();
        super.onDestroy();
    }
}
