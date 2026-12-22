package com.royalarena.chess;

import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import static org.junit.Assert.*;
import java.io.File;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.util.Arrays;

public class VaultTest {
    @Test public void isolatedRoundTrip() throws Exception {
        // Instrumentation runs under the target UID. Isolate both path and key alias.
        var base = InstrumentationRegistry.getInstrumentation().getTargetContext();
        var context = new android.content.ContextWrapper(base) {
            @Override public String getPackageName() { return base.getPackageName() + ".test"; }
            @Override public File getNoBackupFilesDir() {
                return new File(base.getNoBackupFilesDir(), "isolated-test");
            }
        };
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
