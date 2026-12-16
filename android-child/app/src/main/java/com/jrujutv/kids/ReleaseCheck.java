package com.jrujutv.kids;

import android.content.Context;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Informational only. The Android package installer performs the update verification. */
final class ReleaseCheck {
    static final String SITE = "https://jrujutv.onrender.com";
    static String available(Context c) throws Exception {
        HttpsURLConnection http = (HttpsURLConnection) new URL(SITE + "/api/kids/version").openConnection();
        http.setInstanceFollowRedirects(false);
        http.setConnectTimeout(8000);
        http.setReadTimeout(10000);
        try {
            if (http.getResponseCode() != 200) throw new IOException("Update information is unavailable.");
            try (InputStream in = http.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] bytes = new byte[1024];
                int n;
                while ((n = in.read(bytes)) != -1) {
                    if (out.size() + n > 16384) throw new IOException("Invalid update metadata.");
                    out.write(bytes, 0, n);
                }
                JSONObject info = new JSONObject(out.toString("UTF-8"));
                if (!info.optBoolean("stable") || info.getInt("versionCode") <= BuildConfig.VERSION_CODE)
                    return "No newer approved version is available.";
                Signature[] signers = c.getPackageManager().getPackageInfo(c.getPackageName(),
                    PackageManager.GET_SIGNING_CERTIFICATES).signingInfo.getApkContentsSigners();
                if (signers.length != 1 || !BuildConfig.APPLICATION_ID.equals(info.getString("packageName"))
                    || Build.VERSION.SDK_INT < info.getInt("minSdk") || !info.getString("sha256").matches("[a-f0-9]{64}")
                    || !info.getString("version").matches("[0-9]+[.][0-9]+[.][0-9]+")
                    || !Vault.hex(MessageDigest.getInstance("SHA-256").digest(signers[0].toByteArray())).equals(info.getString("certificateSha256")))
                    return "The update is incompatible. Keep the installed app and your data.";
                return "Update " + info.getString("version") + " available. Use the official download page and choose Update. Keep your installed app.";
            }
        } finally { http.disconnect(); }
    }
}
