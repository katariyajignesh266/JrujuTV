package com.jrujutv.kids;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.*;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.android.gms.tasks.Tasks;
import org.json.JSONArray;
import org.json.JSONObject;
import java.time.*;
import java.util.*;
import java.util.concurrent.TimeUnit;

public final class DeviceWorker extends Worker {
    static final Object LOCK = new Object();
    static final String PERIODIC = "device_policy_maintenance";
    public DeviceWorker(@NonNull Context context, @NonNull WorkerParameters params) { super(context, params); }

    static void register(Context c) {
        WorkManager.getInstance(c).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(DeviceWorker.class, 15, TimeUnit.MINUTES).build());
        signal(c);
    }
    static void signal(Context c) {
        WorkManager.getInstance(c).enqueueUniqueWork("device_policy_signal", ExistingWorkPolicy.APPEND_OR_REPLACE,
            new OneTimeWorkRequest.Builder(DeviceWorker.class).setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build());
    }
    // Coalesce encounters. No event stream or browsing history leaves the phone.
    static void encounter(Context c) {
        WorkManager.getInstance(c).enqueueUniqueWork("device_gate_observation", ExistingWorkPolicy.KEEP,
            new OneTimeWorkRequest.Builder(DeviceWorker.class).setInitialDelay(15, TimeUnit.SECONDS).build());
    }
    static void finishRecovery(Context c, Vault vault) throws Exception {
        WebsiteVpn.stop(c, true);
        FamilyGate.stop(c);
        vault.clearEnrollment();
        c.getSharedPreferences("family_choices", Context.MODE_PRIVATE).edit().putBoolean("usage", false).apply();
        WorkManager.getInstance(c).cancelUniqueWork(PERIODIC);
        WorkManager.getInstance(c).cancelUniqueWork("device_policy_boundary");
        WorkManager.getInstance(c).cancelUniqueWork("device_policy_online");
        Notice.cancel(c);
    }
    static void restore(Context c, Vault vault) throws Exception {
        WebsiteVpn.stop(c, true);
        FamilyGate.stop(c);
        PolicyEngine cleanup = new PolicyEngine(new DeviceInventory(c), vault);
        cleanup.apply(new JSONObject(), ZonedDateTime.now(), Collections.emptyMap());
        if (!"applied".equals(cleanup.status)) throw new IllegalStateException(cleanup.reason);
    }
    static ZonedDateTime now(JSONObject policy) {
        return ZonedDateTime.now(ZoneId.of(policy == null ? "UTC" : policy.optString("timezone", "UTC")));
    }
    @NonNull @Override public Result doWork() {
        synchronized (LOCK) {
            Context c = getApplicationContext();
            try {
                return synchronize(c, new Vault(c));
            } catch (Exception e) {
                try {
                    Vault vault = new Vault(c);
                    vault.data.put("status", e instanceof DeviceApi.HttpError ? e.getMessage() :
                        "Sync incomplete. Check the connection and sign-in. Local recovery is available."); vault.save();
                } catch (Exception ignored) { }
                // Offline retries must not hold up local clock changes, access revocation or recovery.
                if (getInputData().getBoolean("onlineRetry", false))
                    return getRunAttemptCount() < 4 ? Result.retry() : Result.failure();
                WorkManager.getInstance(c).enqueueUniqueWork("device_policy_online", ExistingWorkPolicy.KEEP,
                    new OneTimeWorkRequest.Builder(DeviceWorker.class)
                        .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                        .setInputData(new Data.Builder().putBoolean("onlineRetry", true).build())
                        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build());
                return Result.success();
            }
        }
    }

    // Both WorkManager and the Enhanced service hold LOCK across token rotation,
    // encrypted writes and the complete policy/receipt exchange.
    static Result synchronize(Context c, Vault vault) throws Exception {
        if (!vault.data.has("device")) return Result.success();
        DeviceApi api = new DeviceApi(vault);
        if (vault.data.optBoolean("recovering")) {
            restore(c, vault); // No policy pull can re-enable restrictions during recovery.
            api.rpc("recovered", new JSONObject().put("cleanup_verified", true));
            finishRecovery(c, vault);
            return Result.success();
        }
        if (!Notice.show(c)) return pauseCollection(c, vault, api);
        if (FamilyGate.configured(vault)) vault.data.put("setupMode", "enhanced");
        JSONObject cached = vault.data.optJSONObject("policy");
        DeviceInventory inventory = new DeviceInventory(c);
        ZonedDateTime localTime = now(cached);
        Map<String, Long> seconds = inventory.usageSeconds(localTime);
        // A worker runs without a network constraint so scheduled restrictions can change offline.
        int cachedVersion = vault.data.optInt("version", 0);
        PolicyEngine local = new PolicyEngine(inventory, vault);
        if (cached != null) {
            WebsiteVpn.install(c, vault);
            local.apply(cached, localTime, seconds);
            recordLocal(c, vault, local, localTime, seconds);
        }
        JSONObject capabilities = inventory.capabilities();
        boolean enhanced = capabilities.optBoolean("gate");
        Set<String> encounters = enhanced ? FamilyGate.observed(cachedVersion) : Collections.emptySet();
        JSONObject body = new JSONObject().put("management_mode", inventory.owner ? "device_owner" : enhanced ? "enhanced" : "standard")
            .put("capabilities", capabilities).put("usage_day", localTime.toLocalDate().toString())
            .put("app_version", BuildConfig.VERSION_NAME);
        if (enhanced && cached != null) body.put("gated", new JSONArray(local.gated.keySet()))
            .put("gate_version", cachedVersion).put("encountered", new JSONArray(encounters));
        long sequence = vault.data.optLong("syncSequence") + 1;
        vault.data.put("syncSequence", sequence); vault.save();
        body.put("sync_sequence", sequence);
        JSONArray rows = inventory.rows(seconds);
        String digest = Vault.encode(java.security.MessageDigest.getInstance("SHA-256")
            .digest(rows.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        boolean refreshIcons = System.currentTimeMillis() - vault.data.optLong("fullSync") > 86400000L;
        if (!localDateKey(localTime).equals(vault.data.optString("usageDate")) || !digest.equals(vault.data.optString("inventory")) || refreshIcons) {
            if (refreshIcons || rows.length() != vault.data.optInt("appCount", -1)) inventory.addIcons(rows);
            body.put("apps", rows);
        }
        if (!FirebaseApp.getApps(c).isEmpty()) {
            try { body.put("fcm_token", Tasks.await(FirebaseMessaging.getInstance().getToken(), 4, TimeUnit.SECONDS)); }
            catch (Exception ignored) { /* A missing token leaves authenticated pull available. */ }
        }
        if (!Notice.enabled(c)) return pauseCollection(c, vault, api);
        if (inventory.usage && (!DeviceInventory.hasUsageAccess(c) || !DeviceInventory.sharing(c, inventory.owner)))
            return Result.retry();
        JSONObject snapshot = api.rpc("sync", WebsiteVpn.report(c, vault, body));
        boolean firstReport = snapshot.optBoolean("website_supported") && !vault.data.optBoolean("websiteReporting");
        vault.data.put("checkin", snapshot.optBoolean("checkin_supported"))
            .put("websiteReporting", snapshot.optBoolean("website_supported"));
        if (!vault.data.has("setupMode") && !snapshot.isNull("setup_mode"))
            vault.data.put("setupMode", snapshot.getString("setup_mode"));
        FamilyGate.delivered(cachedVersion, encounters);
        int version = snapshot.getInt("version");
        if (version < vault.data.optInt("version", -1)) throw new IllegalStateException("Older policy ignored.");
        boolean unlink = snapshot.getBoolean("unlink");
        JSONObject policy = unlink ? new JSONObject() : snapshot.getJSONObject("policy");
        String command = snapshot.isNull("command_id") ? null : snapshot.getString("command_id");
        if (unlink && command == null) throw new IllegalStateException("Unlink confirmation is pending.");
        if (command != null) acknowledge(api, command, version, "applying", "", new JSONObject(), false, Collections.emptySet(), new JSONObject());
        // Persist desired policy first. Android may terminate the process at any point.
        vault.data.put("policy", policy).put("version", version);
        if (body.has("apps")) {
            vault.data.put("inventory", digest).put("usageDate", localDateKey(localTime)).put("appCount", rows.length());
            if (refreshIcons) vault.data.put("fullSync", System.currentTimeMillis());
        }
        vault.save();
        if (firstReport && command == null && !unlink) signal(c);
        PolicyEngine engine = new PolicyEngine(inventory, vault);
        ZonedDateTime selectedTime = now(policy);
        if (!localTime.getZone().equals(selectedTime.getZone())) seconds = inventory.usageSeconds(selectedTime);
        if (unlink) {
            vault.data.put("recovering", true); vault.save();
            WebsiteVpn.stop(c, true);
            FamilyGate.stop(c);
        } else WebsiteVpn.install(c, vault);
        engine.apply(policy, selectedTime, seconds);
        if (!unlink) {
            recordLocal(c, vault, engine, selectedTime, seconds);
            if (enhanced && !inventory.gate())
                engine.problem("permission_required", "Enhanced protection stopped on this device.");
        }
        if (command != null) acknowledge(api, command, version, engine.status, engine.reason, engine.actual,
            unlink && engine.status.equals("applied"), engine.gated.keySet(), WebsiteVpn.report(c, vault, new JSONObject()));
        if (unlink && engine.status.equals("applied")) finishRecovery(c, vault);
        else {
            if (engine.status.equals("applied")) vault.data.put("verifiedPolicy", policy);
            vault.data.put("lastSync", Instant.now().toString()).put("actual", engine.actual)
                .put("status", engine.reason.isEmpty() ? "Synced with your parent." : engine.reason);
            vault.save();
        }
        return Result.success();
    }

    private static Result pauseCollection(Context c, Vault vault, DeviceApi api) throws Exception {
        WebsiteVpn.stop(c, false);
        FamilyGate.stop(c);
        vault.data.put("status", "App and usage reporting paused. Allow parental-control notifications to resume."); vault.save();
        // Permit the guardian to unlink a device with notifications off. No inventory or
        // usage data is collected or uploaded on this path, and existing OS restrictions
        // can always be released locally using the recovery code.
        long sequence = vault.data.optLong("syncSequence") + 1;
        vault.data.put("syncSequence", sequence); vault.save();
        JSONObject caps = new JSONObject();
        for (String key : new String[]{"suspend","usage","schedules","web","kiosk","notifications","gate","filtered_browser"}) caps.put(key, false);
        JSONObject snapshot = api.rpc("sync", WebsiteVpn.report(c, vault, new JSONObject()).put("management_mode", "notification_permission_required")
            .put("sync_sequence", sequence).put("capabilities", caps).put("app_version", BuildConfig.VERSION_NAME));
        boolean firstReport = snapshot.optBoolean("website_supported") && !vault.data.optBoolean("websiteReporting");
        vault.data.put("websiteReporting", snapshot.optBoolean("website_supported")); vault.save();
        if (firstReport && snapshot.isNull("command_id") && !snapshot.getBoolean("unlink")) signal(c);
        if (snapshot.getBoolean("unlink")) {
            vault.data.put("recovering", true); vault.save();
            restore(c, vault);
            api.rpc("recovered", new JSONObject().put("cleanup_verified", true));
            finishRecovery(c, vault);
        } else if (!snapshot.isNull("command_id")) {
            acknowledge(api, snapshot.getString("command_id"), snapshot.getInt("version"), "permission_required",
                "Enable the visible parental-control notification on this device.", new JSONObject(), false, Collections.emptySet(),
                WebsiteVpn.report(c, vault, new JSONObject()));
        }
        return Result.success();
    }

    private static String localDateKey(ZonedDateTime time) { return time.toLocalDate() + "/" + time.getZone(); }

    private static void recordLocal(Context c, Vault vault, PolicyEngine engine, ZonedDateTime now, Map<String,Long> usage) throws Exception {
        FamilyRules rules = engine.rules;
        String day = localDateKey(now);
        Set<String> reminded = day.equals(vault.data.optString("reminderDay"))
            ? FamilyRules.strings(vault.data.optJSONArray("reminded")) : new TreeSet<>();
        boolean limit = reminded.addAll(rules.reached);
        boolean schedule = !FamilyRules.strings(vault.data.optJSONArray("scheduleActive")).containsAll(rules.inSchedule);
        if (limit || schedule) Notice.remind(c, limit, schedule);
        JSONObject totals = new JSONObject();
        if (engine.inventory.usage) for (Map.Entry<String,Long> item : usage.entrySet())
            if (item.getValue() > 0) totals.put(item.getKey(), item.getValue());
        vault.data.put("today", totals).put("reminderDay", day).put("reminded", new JSONArray(reminded))
            .put("scheduleActive", new JSONArray(rules.inSchedule)).put("explanations", engine.explanations)
            .put("actual", engine.actual).put("gated", new JSONArray(engine.gated.keySet()));
        vault.save();
        FamilyGate.boundary(rules.next.toInstant().toEpochMilli());
        long delay = Math.max(10000L, Duration.between(now, rules.next).toMillis());
        WorkManager.getInstance(c).enqueueUniqueWork("device_policy_boundary", ExistingWorkPolicy.REPLACE,
            new OneTimeWorkRequest.Builder(BoundaryWake.class).setInitialDelay(delay, TimeUnit.MILLISECONDS).build());
    }

    public static final class BoundaryWake extends Worker {
        public BoundaryWake(@NonNull Context context, @NonNull WorkerParameters params) { super(context, params); }
        @NonNull @Override public Result doWork() { signal(getApplicationContext()); return Result.success(); }
    }

    private static void acknowledge(DeviceApi api, String command, int version, String status, String reason, JSONObject actual,
                                    boolean cleanupVerified, Set<String> gated, JSONObject receipt) throws Exception {
        receipt.put("command_id", command).put("version", version)
            .put("status", status).put("reason", reason).put("actual", actual)
            .put("gate_version", version).put("gated", new JSONArray(gated));
        if (cleanupVerified) {
            JSONArray external = new JSONArray();
            for (java.util.Iterator<String> it = actual.keys(); it.hasNext();) {
                String pkg = it.next();
                if (actual.getBoolean(pkg)) external.put(pkg);
            }
            receipt.put("cleanup_verified", true).put("external_suspensions", external);
        }
        api.rpc("ack", receipt);
    }
}
