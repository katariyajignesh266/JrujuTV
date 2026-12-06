package com.jrujutv.kids;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Persist a complete encrypted record atomically. Network and policy work share Worker.LOCK. */
final class Vault {
    private static final String ALIAS = "jrujutv.kids.enrollment.v1";
    private final SharedPreferences prefs;
    final JSONObject data;

    Vault(Context context) throws Exception {
        prefs = context.getSharedPreferences("enrollment", Context.MODE_PRIVATE);
        String blob = prefs.getString("record", null);
        if (blob == null) { data = new JSONObject(); return; }
        String[] parts = blob.split("\\.", 2);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, decode(parts[0])));
        data = new JSONObject(new String(cipher.doFinal(decode(parts[1])), StandardCharsets.UTF_8));
    }

    private SecretKey key() throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if (keys.containsAlias(ALIAS)) return (SecretKey) keys.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    void save() throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] encrypted = cipher.doFinal(data.toString().getBytes(StandardCharsets.UTF_8));
        if (!prefs.edit().putString("record", encode(cipher.getIV()) + "." + encode(encrypted)).commit())
            throw new GeneralSecurityException("Could not save protected device state.");
    }

    static String encode(byte[] v) { return Base64.encodeToString(v, Base64.NO_WRAP); }
    static byte[] decode(String v) { return Base64.decode(v, Base64.NO_WRAP); }

    String installationId() throws Exception {
        if (!data.has("installation")) { data.put("installation", UUID.randomUUID().toString()); save(); }
        return data.getString("installation");
    }

    static String hex(byte[] bytes) {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) result.append(Character.forDigit((b >>> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        return result.toString();
    }

    boolean matchesRecoveryCode(String input) throws Exception {
        String canonical = input.replace("-", "").replace(" ", "").trim().toUpperCase(java.util.Locale.ROOT);
        if (!canonical.matches("[A-F0-9]{32}")) return false;
        byte[] digest = java.security.MessageDigest.getInstance("SHA-256").digest(canonical.getBytes(StandardCharsets.US_ASCII));
        return java.security.MessageDigest.isEqual(hex(digest).getBytes(StandardCharsets.US_ASCII),
            data.getString("recovery_hash").getBytes(StandardCharsets.US_ASCII));
    }

    void clearEnrollment() throws Exception {
        String id = installationId();
        java.util.Iterator<String> keys = data.keys();
        while (keys.hasNext()) { keys.next(); keys.remove(); }
        data.put("installation", id);
        save();
    }
}
