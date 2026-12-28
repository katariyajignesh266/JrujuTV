package com.jrujutv.kids;

import android.os.Build;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;

final class DeviceApi {
    private final Vault vault;
    DeviceApi(Vault vault) { this.vault = vault; }
    static class HttpError extends IOException {
        final int status;
        HttpError(int status, String message) { super(message); this.status = status; }
    }

    private JSONObject post(String path, String token, JSONObject body) throws Exception {
        if (!BuildConfig.SUPABASE_URL.startsWith("https://") || BuildConfig.SUPABASE_KEY.trim().isEmpty())
            throw new IOException("Configure the Supabase URL and public key in the Android build.");
        URL url = new URL(BuildConfig.SUPABASE_URL.replaceAll("/+$", "") + path);
        HttpsURLConnection http = (HttpsURLConnection) url.openConnection();
        try {
            http.setInstanceFollowRedirects(false);
            http.setConnectTimeout(12000);
            http.setReadTimeout(20000);
            http.setRequestMethod("POST");
            http.setRequestProperty("Content-Type", "application/json");
            http.setRequestProperty("apikey", BuildConfig.SUPABASE_KEY);
            if (!token.isEmpty()) http.setRequestProperty("Authorization", "Bearer " + token);
            http.setDoOutput(true);
            try (OutputStream out = http.getOutputStream()) { out.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            int status = http.getResponseCode();
            if (status < 200 || status >= 300)
                throw new HttpError(status, status == 401 || status == 403 ? "Authorization expired or denied. Sign in again or use parent recovery." : "Server declined the request (HTTP " + status + ").");
            try (InputStream in = http.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192]; int read;
                while ((read = in.read(buffer)) != -1) {
                    if (out.size() + read > 2 * 1024 * 1024) throw new IOException("Response exceeded size limit.");
                    out.write(buffer, 0, read);
                }
                String json = out.toString("UTF-8");
                if (path.equals("/rest/v1/rpc/dc_managed_ready"))
                    return new JSONObject().put("ready", "true".equals(json.trim()));
                JSONObject result = new JSONObject(json);
                if (result.has("error")) throw new IOException("The server declined this device action. Check the code, account and device link.");
                return result;
            }
        } finally { http.disconnect(); }
    }

    private void saveSession(JSONObject session) throws Exception {
        vault.data.put("access", session.getString("access_token"));
        vault.data.put("refresh", session.getString("refresh_token"));
        vault.data.put("expires", System.currentTimeMillis() / 1000 + session.optLong("expires_in", 3600));
        vault.save();
    }

    void signIn(String username, String pin) throws Exception {
        JSONObject body = new JSONObject().put("username", username).put("password", pin);
        JSONObject session = post("/functions/v1/child-login", "", body).getJSONObject("session");
        JSONObject user = session.getJSONObject("user");
        if (!"child".equals(user.getJSONObject("app_metadata").optString("role"))) throw new IOException("Use a child account.");
        if (!user.getString("id").equals(vault.data.optString("child", user.getString("id"))))
            throw new IOException("This enrollment belongs to a different child.");
        vault.data.put("child", user.getString("id"));
        saveSession(session);
    }

    JSONObject rpc(String action, JSONObject body) throws Exception {
        if (vault.data.optLong("expires") < System.currentTimeMillis() / 1000 + 90) refresh();
        JSONObject args = new JSONObject().put("p_action", action)
            .put("p_device", vault.data.opt("device") == null ? JSONObject.NULL : vault.data.get("device"))
            .put("p_secret", vault.data.opt("secret") == null ? JSONObject.NULL : vault.data.get("secret")).put("p_body", body);
        try { return post("/rest/v1/rpc/dc_device", vault.data.getString("access"), args); }
        catch (HttpError e) {
            if (e.status != 401) throw e;
            refresh();
            return post("/rest/v1/rpc/dc_device", vault.data.getString("access"), args);
        }
    }

    private void refresh() throws Exception {
        saveSession(post("/auth/v1/token?grant_type=refresh_token", "", new JSONObject().put("refresh_token", vault.data.getString("refresh"))));
    }

    boolean managedReady(String code) throws Exception {
        return Pairing.managed(code) && post("/rest/v1/rpc/dc_managed_ready", "",
            new JSONObject().put("p_code", code)).getBoolean("ready");
    }

    void enroll(String username, String pin, String code, String name, boolean managed) throws Exception {
        if (vault.data.has("device")) throw new IOException("This device is already linked.");
        if (managed && (!Pairing.managed(code) || !code.equals(vault.data.optString("setupSession"))))
            throw new IOException("No valid Android setup invitation. Request a new ordinary pairing code.");
        if (!managed) code = Pairing.manual(code);
        vault.data.remove("child");
        signIn(username, pin);
        if (vault.data.has("secret")) {
            try {
                finishEnrollment(rpc("resume", new JSONObject().put("installation_id", vault.installationId())));
                return;
            } catch (HttpError e) {
                if (e.status != 403) throw e;
            }
        } else {
            byte[] secret = new byte[32]; new java.security.SecureRandom().nextBytes(secret);
            vault.data.put("secret", Vault.hex(secret)); vault.save();
        }
        JSONObject info = new JSONObject().put("code", code).put("installation_id", vault.installationId())
            .put("name", name).put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL)
            .put("android_version", Build.VERSION.RELEASE);
        if (managed) info.put("mode", "managed");
        finishEnrollment(rpc("redeem", info));
    }

    private void finishEnrollment(JSONObject result) throws Exception {
        String verifier = result.getString("recovery_hash");
        if (!verifier.matches("[a-f0-9]{64}")) throw new IOException("Server returned an invalid recovery verifier.");
        vault.data.put("device", result.getString("device_id")).put("recovery_hash", verifier);
        vault.data.put("setupMode", result.isNull("setup_mode") ? "standard" : result.getString("setup_mode"))
            .put("checkin", result.optBoolean("checkin_supported"))
            .put("websiteReporting", result.optBoolean("website_supported"));
        vault.data.remove("setupSession");
        vault.save();
    }
}
