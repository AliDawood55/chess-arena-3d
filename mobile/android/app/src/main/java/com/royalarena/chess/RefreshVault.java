package com.royalarena.chess;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.*;
import java.security.*;
import java.util.Arrays;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

// Native-only. Use serial background calls, never expose plaintext to a WebView.
final class RefreshVault implements NativeSession.Vault {
    private final AtomicFile file;
    private final String alias;
    private static final Object LOCK = new Object();

    RefreshVault(Context context) {
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), "refresh.v1"));
        alias = context.getPackageName() + ".refresh.v1";
    }

    private KeyStore keys() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }

    @Override public void store(byte[] credential) throws GeneralSecurityException, IOException {
        if (credential.length < 1 || credential.length > 8192) throw new IllegalArgumentException();
        synchronized (LOCK) {
            Key key = keys().getKey(alias, null);
            if (key == null) {
                KeyGenerator generator = KeyGenerator.getInstance("AES", "AndroidKeyStore");
                generator.init(new KeyGenParameterSpec.Builder(alias,
                    KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build());
                key = generator.generateKey();
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] ciphertext = cipher.doFinal(credential);
            if (cipher.getIV().length != 12) throw new GeneralSecurityException();
            FileOutputStream output = file.startWrite();
            try {
                output.write(cipher.getIV());
                output.write(ciphertext);
                file.finishWrite(output);
            } catch (IOException | RuntimeException e) {
                file.failWrite(output);
                throw e;
            }
        }
    }

    @Override public byte[] retrieve() throws GeneralSecurityException, IOException {
        synchronized (LOCK) {
            byte[] bytes;
            try { bytes = file.readFully(); }
            catch (FileNotFoundException absent) { return null; }
            if (bytes.length < 29 || bytes.length > 8220) throw new GeneralSecurityException();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            Key key = keys().getKey(alias, null);
            if (key == null) throw new InvalidKeyException("Missing installation key");
            cipher.init(Cipher.DECRYPT_MODE, key,
                new GCMParameterSpec(128, Arrays.copyOf(bytes, 12)));
            return cipher.doFinal(bytes, 12, bytes.length - 12);
        }
    }

    @Override public void clear() throws GeneralSecurityException, IOException {
        synchronized (LOCK) {
            keys().deleteEntry(alias);
            file.delete();
        }
    }
}
