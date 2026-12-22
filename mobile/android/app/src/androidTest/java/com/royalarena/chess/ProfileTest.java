package com.royalarena.chess;

import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import android.os.Bundle;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Scanner;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class ProfileTest {
    private String evaluate(ActivityScenario<MainActivity> app,String expression) throws Exception {
        CompletableFuture<String> result=new CompletableFuture<>();
        app.onActivity(a -> a.getBridge().getWebView().evaluateJavascript(expression,result::complete));
        return result.get(60,TimeUnit.SECONDS);
    }

    private void waitFor(ActivityScenario<MainActivity> app,String expression)throws Exception{
        long until=android.os.SystemClock.elapsedRealtime()+60000;
        while(!"true".equals(evaluate(app,expression))){
            assertTrue("Timed out waiting for "+expression,android.os.SystemClock.elapsedRealtime()<until);
            android.os.SystemClock.sleep(100);
        }
    }

    @Test public void rotateAtStartup()throws Exception{
        var ui=InstrumentationRegistry.getInstrumentation().getUiAutomation();
        assertTrue(ui.setRotation(android.app.UiAutomation.ROTATION_FREEZE_0));
        try(var app=ActivityScenario.launch(MainActivity.class)){
            waitFor(app,"document.readyState==='complete' && innerHeight>innerWidth");
            assertEquals("true",evaluate(app,
                "(()=>{const el=id=>document.getElementById(id),view=document.querySelector('[name=view]');"+
                "function change(val){view.value=val;view.dispatchEvent(new Event('input',{bubbles:true}));}"+
                "change('2d');el('play-local').click();change('3d');"+
                "return !!el('flat-grid').offsetWidth && el('match-screen').dataset.view==='2d'})()"));
            assertTrue(ui.setRotation(android.app.UiAutomation.ROTATION_FREEZE_90));
            waitFor(app,"innerWidth>innerHeight && document.getElementById('match-screen').dataset.view==='3d'");
            waitFor(app,"(()=>{const c=document.querySelector('#scene canvas'),b=c.getBoundingClientRect();"+
                "return getComputedStyle(c).objectFit==='contain' && b.width>0 && b.height>0 && "+
                "b.left>=-1 && b.right<=innerWidth+1 && b.top>=-1 && b.bottom<=innerHeight+1 && "+
                "Math.abs(c.width/c.height-b.width/b.height)<0.02})()");
        }finally{ui.setRotation(android.app.UiAutomation.ROTATION_UNFREEZE);}
    }

    @Test public void automaticGraphics() throws Exception {
        var runner=InstrumentationRegistry.getInstrumentation();
        long launched=android.os.SystemClock.elapsedRealtime();
        try (ActivityScenario<MainActivity> app=ActivityScenario.launch(MainActivity.class);
             InputStream source=runner.getContext().getAssets().open("profile.js");
             Scanner scanner=new Scanner(source,StandardCharsets.UTF_8.name())) {
            long end=android.os.SystemClock.elapsedRealtime()+90000;
            while(!"true".equals(evaluate(app,"document.readyState==='complete' && location.origin==='https://localhost'"))) {
                assertTrue(android.os.SystemClock.elapsedRealtime()<end);
                android.os.SystemClock.sleep(100);
            }
            long ready=android.os.SystemClock.elapsedRealtime()-launched;
            assertEquals("true",evaluate(app,scanner.useDelimiter("\\\\A").next()));
            JSONObject stats;
            do {
                android.os.SystemClock.sleep(250);
                stats=new JSONObject(evaluate(app,"window.arenaStats"));
                assertFalse(stats.toString(),stats.optBoolean("failed"));
                assertTrue(stats.toString(),android.os.SystemClock.elapsedRealtime()<end);
            } while(!stats.optBoolean("done"));
            stats.put("activityReadyMs",ready);
            stats.put("pssKiB",android.os.Debug.getPss());
            Bundle report=new Bundle();
            report.putString("stream","RoyalProfile "+stats+"\n");
            runner.sendStatus(0,report);
            assertTrue(stats.getInt("redraws")>0);
            assertEquals(14,stats.getInt("glbs"));
            if("yes".equals(InstrumentationRegistry.getArguments().getString("capture"))){
                var bitmap=runner.getUiAutomation().takeScreenshot();
                assertNotNull(bitmap);
                try(var file=runner.getTargetContext().openFileOutput("royal-profile.png",0)){
                    assertTrue(bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,file));
                }finally{bitmap.recycle();}
            }
        }
    }
}
