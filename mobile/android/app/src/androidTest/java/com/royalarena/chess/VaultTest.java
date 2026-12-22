package com.royalarena.chess;

import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import static org.junit.Assert.*;
import java.io.File;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.util.Arrays;

public class VaultTest {
    private android.content.Context isolatedContext() {
        // Instrumentation runs under the target UID. Isolate both path and key alias.
        var base = InstrumentationRegistry.getInstrumentation().getTargetContext();
        var context = new android.content.ContextWrapper(base) {
            @Override public String getPackageName() { return base.getPackageName() + ".test"; }
            @Override public File getNoBackupFilesDir() {
                return new File(base.getNoBackupFilesDir(), "isolated-test");
            }
        };
        return context;
    }

    @Test public void reinstallProbe() throws Exception {
        // Optional two-phase check on a disposable device, see README.
        var context = isolatedContext();
        String phase = InstrumentationRegistry.getArguments().getString("reinstall");
        if (phase == null) phase = "roundTrip";
        var vault = new RefreshVault(context);
        var keys = java.security.KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        String alias = context.getPackageName() + ".refresh.v1";
        if ("seed".equals(phase) || "roundTrip".equals(phase)) {
            vault.store(new byte[]{11});
            assertTrue(keys.containsAlias(alias));
            assertNotNull(vault.retrieve());
            if ("roundTrip".equals(phase)) { vault.clear(); assertNull(vault.retrieve()); }
        } else {
            assertEquals("verify",phase);
            assertFalse(keys.containsAlias(alias));
            assertNull(vault.retrieve());
        }
    }

    @Test public void missingKeyAndTruncationFailClosed() throws Exception {
        var context = isolatedContext();
        var vault = new RefreshVault(context);
        var file = new File(context.getNoBackupFilesDir(),"refresh.v1");
        try {
            vault.store(new byte[]{7});
            var keys = java.security.KeyStore.getInstance("AndroidKeyStore");
            keys.load(null);
            keys.deleteEntry(context.getPackageName()+".refresh.v1");
            try { vault.retrieve(); fail("Key loss must not produce a session"); }
            catch (java.security.InvalidKeyException expected) { assertTrue(file.exists()); }
            vault.store(new byte[]{9});
            Files.write(file.toPath(),new byte[]{1,2,3});
            try { vault.retrieve(); fail("Truncation must not produce a session"); }
            catch (GeneralSecurityException expected) { assertEquals(3,file.length()); }
        } finally { vault.clear(); }
    }

    @Test public void isolatedRoundTrip() throws Exception {
        var context = isolatedContext();
        RefreshVault vault = new RefreshVault(context);
        File file = new File(context.getNoBackupFilesDir(), "refresh.v1");
        byte[] mock = "only-a-disposable-test".getBytes();
        try {
            vault.clear();
            assertNull(vault.retrieve());
            vault.store(mock);
            assertTrue(Arrays.equals(mock, new RefreshVault(context).retrieve()));
            byte[] first = Files.readAllBytes(file.toPath());
            assertFalse(new String(first).contains("only-a-disposable-test"));
            vault.store(mock);
            byte[] second = Files.readAllBytes(file.toPath());
            assertFalse(Arrays.equals(first, second));
            second[15] ^= 1;
            Files.write(file.toPath(), second);
            try {
                vault.retrieve();
                fail("Modified data accepted");
            } catch (GeneralSecurityException expected) {
                assertTrue(file.exists());
            }
        } finally {
            vault.clear();
        }
        assertNull(vault.retrieve());
    }
}
