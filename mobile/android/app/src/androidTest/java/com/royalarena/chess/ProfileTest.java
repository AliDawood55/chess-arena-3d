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
        }
    }
}
