package com.jrujutv.kids;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.os.Bundle;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.time.ZonedDateTime;
import java.util.*;

/** Installed separately on an unpaired disposable device-owner AVD. */
public final class PolicyProbe extends Instrumentation {
    private static final String FIXTURE = "com.jrujutv.fixture";
    private Bundle args;
    @Override public void onCreate(Bundle arguments) { super.onCreate(arguments); args = arguments; start(); }
    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            if (args.containsKey("family_step")) {
                result.putString("receipt", PersonalProbe.run(this, args.getString("family_step")).toString());
                finish(Activity.RESULT_OK, result);
                return;
            }
            String raw = args.getString("snapshot", "");
            if (raw.length() > 16384) throw new IllegalArgumentException("Snapshot too large.");
            JSONObject policy = new JSONObject(new String(Base64.decode(raw, Base64.URL_SAFE | Base64.NO_WRAP), StandardCharsets.UTF_8));
            Context context = getTargetContext();
            synchronized (DeviceWorker.LOCK) {
                Vault vault = new Vault(context);
                DeviceInventory inventory = new DeviceInventory(context);
                if (vault.data.has("device") || !inventory.owner || !inventory.apps.containsKey(FIXTURE))
                    throw new IllegalStateException("Use an unpaired owner emulator with the installed QA fixture.");
                Set<String> allowed = new HashSet<>(Arrays.asList(FIXTURE, context.getPackageName()));
                if (!allowed.containsAll(PolicyEngine.strings(policy.optJSONArray("blocked"))) ||
                    !allowed.containsAll(PolicyEngine.strings(vault.data.optJSONArray("owned"))) ||
                    policy.has("temporary") || policy.optBoolean("kiosk") || vault.data.has("chromeOwned") || vault.data.has("kioskOwned"))
                    throw new IllegalArgumentException("The probe controls only the test fixture.");
                JSONObject web = policy.optJSONObject("web");
                if (web != null && ("allowlist".equals(web.optString("mode")) ||
                    (web.optJSONArray("domains") != null && web.getJSONArray("domains").length() > 0)))
                    throw new IllegalArgumentException("Website policies are outside fixture scope.");
                JSONObject limits = policy.optJSONObject("limits");
                if (limits != null) for (Iterator<String> it = limits.keys(); it.hasNext();)
                    if (!allowed.contains(it.next())) throw new IllegalArgumentException("Unexpected limit target.");
                JSONArray schedules = policy.optJSONArray("schedules");
                if (schedules != null) for (int i = 0; i < schedules.length(); i++) {
                    if (!allowed.containsAll(PolicyEngine.strings(schedules.getJSONObject(i).getJSONArray("packages"))))
                        throw new IllegalArgumentException("Unexpected schedule target.");
                }
                PolicyEngine engine = new PolicyEngine(inventory, vault);
                ZonedDateTime now = DeviceWorker.now(policy);
                engine.apply(policy, now, inventory.usageSeconds(now));
                JSONObject receipt = new JSONObject().put("status", engine.status).put("reason", engine.reason).put("actual", engine.actual)
                    .put("fixture_suspended", inventory.suspended(FIXTURE)).put("owner", inventory.owner)
                    .put("capabilities", inventory.capabilities());
                result.putString("receipt", receipt.toString());
            }
            finish(Activity.RESULT_OK, result);
        } catch (Exception e) { result.putString("error", e.toString()); finish(Activity.RESULT_CANCELED, result); }
    }
}
