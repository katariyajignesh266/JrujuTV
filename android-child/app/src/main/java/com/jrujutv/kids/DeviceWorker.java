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
import java.util.Map;
import java.util.Collections;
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
        WorkManager.getInstance(c).enqueueUniqueWork("device_policy_signal", ExistingWorkPolicy.KEEP,
            new OneTimeWorkRequest.Builder(DeviceWorker.class).setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build());
    }
    static void finishRecovery(Context c, Vault vault) throws Exception {
        vault.clearEnrollment();
        WorkManager.getInstance(c).cancelUniqueWork(PERIODIC);
        WorkManager.getInstance(c).cancelUniqueWork("device_policy_boundary");
        Notice.cancel(c);
    }
    static void restore(Context c, Vault vault) throws Exception {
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
                Vault vault = new Vault(c);
                if (!vault.data.has("device")) return Result.success();
                DeviceApi api = new DeviceApi(vault);
                if (vault.data.optBoolean("recovering")) {
                    restore(c, vault); // No policy pull can re-enable restrictions during recovery.
                    api.rpc("recovered", new JSONObject().put("cleanup_verified", true));
                    finishRecovery(c, vault);
                    return Result.success();
                }
                if (!Notice.show(c)) return pauseCollection(c, vault, api);
                JSONObject cached = vault.data.optJSONObject("policy");
                DeviceInventory inventory = new DeviceInventory(c);
                ZonedDateTime localTime = now(cached);
                Map<String, Long> seconds = inventory.usageSeconds(localTime);
                // A worker runs without a network constraint so scheduled restrictions can change offline.
                if (cached != null) {
                    new PolicyEngine(inventory, vault).apply(cached, localTime, seconds);
                    scheduleBoundary(c, cached, localTime, seconds);
                }
                JSONObject body = new JSONObject().put("management_mode", inventory.owner ? "device_owner" : "limited")
                    .put("capabilities", inventory.capabilities()).put("usage_day", localTime.toLocalDate().toString());
                long sequence = vault.data.optLong("syncSequence") + 1;
                vault.data.put("syncSequence", sequence); vault.save();
                body.put("sync_sequence", sequence);
                JSONArray rows = inventory.rows(seconds);
                String digest = Vault.encode(java.security.MessageDigest.getInstance("SHA-256")
                    .digest(rows.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                if (!digest.equals(vault.data.optString("inventory")) || System.currentTimeMillis() - vault.data.optLong("fullSync") > 86400000L) {
                    inventory.addIcons(rows);
                    body.put("apps", rows);
                }
                if (!FirebaseApp.getApps(c).isEmpty()) {
                    try { body.put("fcm_token", Tasks.await(FirebaseMessaging.getInstance().getToken(), 4, TimeUnit.SECONDS)); }
                    catch (Exception ignored) { /* A missing token leaves authenticated pull available. */ }
                }
                JSONObject snapshot = api.rpc("sync", body);
                int version = snapshot.getInt("version");
                if (version < vault.data.optInt("version", -1)) throw new IllegalStateException("Older policy ignored.");
                boolean unlink = snapshot.getBoolean("unlink");
                JSONObject policy = unlink ? new JSONObject() : snapshot.getJSONObject("policy");
                String command = snapshot.isNull("command_id") ? null : snapshot.getString("command_id");
                if (unlink && command == null) throw new IllegalStateException("Unlink confirmation is pending.");
                if (command != null) acknowledge(api, command, version, "applying", "", new JSONObject(), false);
                // Persist desired policy first. Android may terminate the process at any point.
                vault.data.put("policy", policy).put("version", version);
                if (body.has("apps")) vault.data.put("inventory", digest).put("fullSync", System.currentTimeMillis());
                vault.save();
                PolicyEngine engine = new PolicyEngine(inventory, vault);
                ZonedDateTime selectedTime = now(policy);
                if (!localTime.getZone().equals(selectedTime.getZone())) seconds = inventory.usageSeconds(selectedTime);
                engine.apply(policy, selectedTime, seconds);
                scheduleBoundary(c, policy, selectedTime, seconds);
                if (unlink && engine.status.equals("applied")) { vault.data.put("recovering", true); vault.save(); }
                if (command != null) acknowledge(api, command, version, engine.status, engine.reason, engine.actual, unlink && engine.status.equals("applied"));
                if (unlink && engine.status.equals("applied")) finishRecovery(c, vault);
                else {
                    if (engine.status.equals("applied")) vault.data.put("verifiedPolicy", policy);
                    vault.data.put("lastSync", Instant.now().toString()).put("actual", engine.actual)
                        .put("status", engine.reason.isEmpty() ? "Synced with your parent." : engine.reason);
                    vault.save();
                }
                return Result.success();
            } catch (Exception e) {
                try {
                    Vault vault = new Vault(c);
                    vault.data.put("status", e instanceof DeviceApi.HttpError ? e.getMessage() :
                        "Sync incomplete. Check the connection and sign-in. Local recovery is available."); vault.save();
                } catch (Exception ignored) { }
                return getRunAttemptCount() < 4 ? Result.retry() : Result.failure();
            }
        }
    }

    private Result pauseCollection(Context c, Vault vault, DeviceApi api) throws Exception {
        vault.data.put("status", "App and usage reporting paused. Allow parental-control notifications to resume."); vault.save();
        // Permit the guardian to unlink a device with notifications off. No inventory or
        // usage data is collected or uploaded on this path, and existing OS restrictions
        // can always be released locally using the recovery code.
        long sequence = vault.data.optLong("syncSequence") + 1;
        vault.data.put("syncSequence", sequence); vault.save();
        JSONObject caps = new JSONObject();
        for (String key : new String[]{"suspend","usage","schedules","web","kiosk"}) caps.put(key, false);
        JSONObject snapshot = api.rpc("sync", new JSONObject().put("management_mode", "notification_permission_required")
            .put("sync_sequence", sequence).put("capabilities", caps));
        if (snapshot.getBoolean("unlink")) {
            vault.data.put("recovering", true); vault.save();
            restore(c, vault);
            api.rpc("recovered", new JSONObject().put("cleanup_verified", true));
            finishRecovery(c, vault);
        } else if (!snapshot.isNull("command_id")) {
            acknowledge(api, snapshot.getString("command_id"), snapshot.getInt("version"), "permission_required",
                "Enable the visible parental-control notification on this device.", new JSONObject(), false);
        }
        return Result.success();
    }

    private static void scheduleBoundary(Context c, JSONObject policy, ZonedDateTime now, Map<String, Long> seconds) throws Exception {
        ZonedDateTime next = now.toLocalDate().plusDays(1).atStartOfDay(now.getZone());
        JSONArray schedules = policy.optJSONArray("schedules");
        if (schedules != null) for (int i = 0; i < schedules.length(); i++) {
            JSONObject schedule = schedules.getJSONObject(i);
            if (!schedule.optBoolean("enabled")) continue;
            for (String key : new String[]{"start", "end"}) {
                ZonedDateTime boundary = now.toLocalDate().atTime(LocalTime.parse(schedule.getString(key))).atZone(now.getZone());
                if (boundary.isAfter(now) && boundary.isBefore(next)) next = boundary;
            }
        }
        JSONObject overrides = policy.optJSONObject("overrides");
        if (overrides != null) for (java.util.Iterator<String> it = overrides.keys(); it.hasNext();) {
            ZonedDateTime expiry = OffsetDateTime.parse(overrides.getString(it.next())).atZoneSameInstant(now.getZone());
            if (expiry.isAfter(now) && expiry.isBefore(next)) next = expiry;
        }
        JSONObject limits = policy.optJSONObject("limits");
        if (limits != null) for (java.util.Iterator<String> it = limits.keys(); it.hasNext();) {
            String pkg = it.next();
            long remaining = 60L * limits.getInt(pkg) - seconds.getOrDefault(pkg, 0L);
            if (remaining > 0 && now.plusSeconds(remaining).isBefore(next)) next = now.plusSeconds(remaining);
        }
        long delay = Math.max(30000L, Duration.between(now, next).toMillis());
        WorkManager.getInstance(c).enqueueUniqueWork("device_policy_boundary", ExistingWorkPolicy.REPLACE,
            new OneTimeWorkRequest.Builder(BoundaryWake.class).setInitialDelay(delay, TimeUnit.MILLISECONDS).build());
    }

    public static final class BoundaryWake extends Worker {
        public BoundaryWake(@NonNull Context context, @NonNull WorkerParameters params) { super(context, params); }
        @NonNull @Override public Result doWork() { signal(getApplicationContext()); return Result.success(); }
    }

    private static void acknowledge(DeviceApi api, String command, int version, String status, String reason, JSONObject actual, boolean cleanupVerified) throws Exception {
        JSONObject receipt = new JSONObject().put("command_id", command).put("version", version)
            .put("status", status).put("reason", reason).put("actual", actual);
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
