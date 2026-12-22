package com.royalarena.chess;

import androidx.test.core.app.ActivityScenario;
import org.junit.Test;
import static org.junit.Assert.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

// Bundled profile on an isolated emulator only. No account, engine or backend needed.
public class BundledTest {
    private String js(ActivityScenario<MainActivity> app, String expression) throws Exception {
        CompletableFuture<String> result = new CompletableFuture<>();
        app.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(expression, result::complete));
        // Shader compilation on a software GPU can block the renderer thread.
        return result.get(30, TimeUnit.SECONDS);
    }

    private void until(ActivityScenario<MainActivity> app, String condition) throws Exception {
        long end = android.os.SystemClock.elapsedRealtime() + 30000;
        do {
            if ("true".equals(js(app, condition))) return;
            android.os.SystemClock.sleep(100);
        } while (android.os.SystemClock.elapsedRealtime() < end);
        fail("WebView did not reach " + condition);
    }

    @Test public void rtlLtrAndLifecycle() throws Exception {
        try (ActivityScenario<MainActivity> app=ActivityScenario.launch(MainActivity.class)) {
            until(app,"location.origin==='https://localhost' && document.readyState==='complete'");
            for (String language : new String[]{"ar","en"}) {
                js(app,"var set=(key,v)=>{const f=document.querySelector('[name='+key+']');f.value=v;f.dispatchEvent(new Event('input',{bubbles:true}))};set('view','2d');set('speed','disabled');set('language','"+language+"')");
                until(app,"document.documentElement.lang==='"+language+"' && document.documentElement.scrollWidth<=innerWidth+1");
                js(app,"document.querySelector('#play-local').click()");
                until(app,"document.querySelector('#flat-grid').offsetWidth>0");
                until(app,"[...document.querySelectorAll('#flat-grid,#back-lobby,#match-menu')].every(n=>{let r=n.getBoundingClientRect();return r.width>0 && r.left>=-1 && r.right<=innerWidth+1 && r.top>=-1 && r.bottom<=innerHeight+1})");
                app.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
                app.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);
                until(app,"document.querySelector('#flat-grid').offsetWidth>0");
                js(app,"document.querySelector('#back-lobby').click()");
                until(app,"document.querySelector('#play-local').offsetWidth>0");
            }
            js(app,"set('speed','normal')");
        }
    }
    @Test public void requestIsolation() {
        for(String raw:new String[]{"https://localhost/","https://localhost:443/","https://localhost.example.invalid/",
                "https://localhost@example.invalid/","http://localhost/","https://localhost:444/",
                "content://localhost/","file:///android_asset/","blob:https://localhost/test"}){
            android.webkit.WebResourceRequest request=new android.webkit.WebResourceRequest(){
                public android.net.Uri getUrl(){return android.net.Uri.parse(raw);}
                public boolean isForMainFrame(){return true;}
                public boolean isRedirect(){return false;}
                public boolean hasGesture(){return false;}
                public String getMethod(){return "POST";}
                public java.util.Map<String,String> getRequestHeaders(){return java.util.Collections.emptyMap();}
            };
            boolean allowed=raw.equals("https://localhost/")||raw.equals("https://localhost:443/");
            assertEquals(!allowed,MainActivity.blocked(request,"localhost"));
        }
    }

    @Test public void nestedBackPreservesPreviousDialog() throws Exception {
        try (ActivityScenario<MainActivity> app=ActivityScenario.launch(MainActivity.class)) {
            until(app,"location.origin==='https://localhost' && document.readyState==='complete'");
            js(app,"var layers=[1,2].map(()=>{let d=document.createElement('dialog');d.append(document.createElement('button'));document.body.append(d);d.showModal();return d})");
            app.onActivity(a -> a.getOnBackPressedDispatcher().onBackPressed());
            until(app,"!layers[1].open && layers[0].open");
        }
    }

    @Test public void localMoveAndBack() throws Exception {
        try (ActivityScenario<MainActivity> app = ActivityScenario.launch(MainActivity.class)) {
            app.onActivity(activity -> {
                var web = activity.getBridge().getWebView();
                assertFalse(web.getSettings().getAllowFileAccess());
                assertFalse(web.getSettings().getAllowContentAccess());
                assertFalse(android.webkit.CookieManager.getInstance().acceptThirdPartyCookies(web));
                assertEquals(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW,web.getSettings().getMixedContentMode());
            });
            until(app, "location.origin==='https://localhost' && document.readyState==='complete'");
            assertEquals("true",js(app, "typeof window.Capacitor?.Plugins?.RefreshVault==='undefined' && typeof window.Capacitor?.Plugins?.ArenaSession==='undefined'"));
            js(app, "document.querySelector('.account-actions [data-preferences]').click()");
            until(app, "document.querySelector('#preferences').open");
            js(app, "var view=document.querySelector('[name=view]'); view.value='2d'; view.dispatchEvent(new Event('input',{bubbles:true}))");
            app.onActivity(a -> a.getOnBackPressedDispatcher().onBackPressed());
            until(app, "!document.querySelector('#preferences').open");
            js(app, "document.querySelector('#play-local').click()");
            until(app, "document.querySelector('#flat-grid')?.offsetWidth>0");
            for (String square : new String[]{"e2","e4"}) {
                js(app, "document.querySelector('[data-square=" + square + "]').click()");
            }
            until(app, "document.querySelector('#moves').textContent.includes('e4')");
            app.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
            app.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);
            until(app, "document.querySelector('#moves').textContent.includes('e4')");
            js(app, "var quality=document.querySelector('[name=quality]'); quality.value='low'; quality.dispatchEvent(new Event('input',{bubbles:true}))");
            js(app, "view.value='3d'; view.dispatchEvent(new Event('input',{bubbles:true}))");
            until(app, "document.querySelector('#scene')?.dataset.assets==='royal'");
            until(app, "document.querySelector('#scene canvas')?.width>0");
            until(app, "document.querySelector('#moves').textContent.includes('e4')");
        }
    }
}
