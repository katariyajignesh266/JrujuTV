package com.jrujutv.kids;

import android.app.*;
import android.content.*;
import android.content.pm.ApplicationInfo;
import android.os.*;
import android.provider.Settings;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.*;

/** Test APK only. In-place upgrade on the offline, disposable JrujuPolicyTests emulator. */
final class PersonalProbe {
    private static final String FIXTURE = "com.jrujutv.fixture";
    private static final String CODE = "1234567890ABCDEF1234567890ABCDEF";
    private static final String TEST = "00000000-0000-4000-8000-000000000017";
    private static void require(boolean valid, String detail) {
        if (!valid) throw new AssertionError(detail);
    }
    static JSONObject run(Instrumentation runner, String step) throws Exception {
        Context c = runner.getTargetContext();
        require((Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"))
            && (c.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0
            && Settings.Global.getInt(c.getContentResolver(), Settings.Global.AIRPLANE_MODE_ON, 0) == 1,
            "Offline debug emulator required");
        DeviceInventory inventory = new DeviceInventory(c);
        require(!inventory.owner && inventory.apps.containsKey(FIXTURE), "Need personal emulator and fixture");
        long code = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).getLongVersionCode();
        if ("seed".equals(step)) {
            synchronized (DeviceWorker.LOCK) {
                Vault v = new Vault(c);
                require(code == 1 && v.data.length() == 0, "Seed only once on a fresh v1 install");
                String installation = v.installationId();
                v.data.put("device", TEST).put("child", TEST).put("secret", "synthetic-only")
                    .put("version", 9).put("syncSequence", 77).put("policy", new JSONObject().put("blocked",new JSONArray()))
                    .put("recovery_hash", Vault.hex(java.security.MessageDigest.getInstance("SHA-256").digest(
                        CODE.getBytes(java.nio.charset.StandardCharsets.US_ASCII))));
                v.save();
                c.getSharedPreferences("qa",0).edit().putString("sentinel", installation).commit();
                return new JSONObject().put("seeded",true);
            }
        }
        return verify(runner, c, code);
    }

    private static JSONObject verify(Instrumentation runner, Context c, long code) throws Exception {
        String installation = c.getSharedPreferences("qa",0).getString("sentinel", null);
        Vault v = new Vault(c);
        require(code == 3 && TEST.equals(v.data.getString("device")) && TEST.equals(v.data.getString("child"))
            && "synthetic-only".equals(v.data.getString("secret")) && installation.equals(v.installationId())
            && v.matchesRecoveryCode(CODE) && v.data.getLong("syncSequence") >= 77
            && v.data.getInt("version")==9 && v.data.has("policy"), "Encrypted v1 fields changed");
        require(!FamilyGate.ready(c) && !DeviceInventory.sharing(c,false), "Upgrade silently opted in");
        require(!new DeviceInventory(c).blockable(c.getPackageName()), "Companion must stay accessible");
        require(!new DeviceInventory(c).blockable("com.android.settings"), "Settings must stay accessible");
        require(Notice.show(c) && DeviceInventory.hasUsageAccess(c) && Settings.canDrawOverlays(c), "QA permissions missing");
        DeviceInventory.share(c,true);
        require(!FamilyGate.startIfAllowed(c, v), "Standard link with permissions switched modes");
        synchronized (DeviceWorker.LOCK) {
            Vault enhanced = new Vault(c);
            enhanced.data.put("setupMode","enhanced");
            enhanced.save();
        }
        Activity activity = runner.startActivitySync(new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        await(() -> FamilyGate.ready(c), "Enhanced service did not start");
        JSONObject block = new JSONObject().put("blocked",new JSONArray().put(FIXTURE));
        PolicyEngine enabled = apply(c,block,10);
        require(enabled.gated.containsKey(FIXTURE) && !enabled.actual.getBoolean(FIXTURE), "Gate was confused with suspension");
        runner.runOnMainSync(() -> activity.startActivity(new Intent().setComponent(
            new ComponentName(FIXTURE,"android.app.Activity")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)));
        await(() -> FamilyGate.observed(10).contains(FIXTURE), "No visible restriction encounter");
        require(!FamilyGate.install(c,9,Collections.emptyMap()),"Superseded rule accepted");
        PolicyEngine restored = apply(c,new JSONObject(),11);
        runner.waitForIdleSync();
        require(restored.gated.isEmpty() && !restored.actual.getBoolean(FIXTURE) && !visible(c), "Restore failed");
        apply(c,block,12);
        await(() -> FamilyGate.observed(12).contains(FIXTURE), "Already-open app was missed");
        DeviceInventory.share(c,false);
        runner.waitForIdleSync();
        require(!FamilyGate.ready(c) && !visible(c), "Permission withdrawal did not stop Enhanced");
        synchronized (DeviceWorker.LOCK) {
            v = new Vault(c);
            require(TEST.equals(v.data.getString("device")) && v.matchesRecoveryCode(CODE), "Unexpected enrollment");
            v.data.put("recovering",true);
            v.save();
            DeviceWorker.restore(c,v);
            require(!FamilyGate.startIfAllowed(c,v), "Recovery re-enabled the service");
            require(new Vault(c).matchesRecoveryCode(CODE), "Lost recovery credentials before receipt");
            DeviceWorker.finishRecovery(c,v);
            Vault done = new Vault(c);
            require(installation.equals(done.installationId()) && !done.data.has("device")
                && installation.equals(c.getSharedPreferences("qa",0).getString("sentinel",null))
                && !c.getPackageManager().isPackageSuspended(FIXTURE), "Cleanup damaged installation or fixture");
        }
        return new JSONObject().put("upgrade",true).put("encounters",2).put("recovery",true);
    }
    private static boolean visible(Context c) {
        for (android.view.View view : android.view.inspector.WindowInspector.getGlobalWindowViews()) {
            if (view.getLayoutParams() instanceof android.view.WindowManager.LayoutParams
                && ((android.view.WindowManager.LayoutParams)view.getLayoutParams()).type == android.view.WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                && view.isShown()) return true;
        }
        return false;
    }
    private static PolicyEngine apply(Context c, JSONObject p, int version) throws Exception {
        synchronized (DeviceWorker.LOCK) {
            Vault vault = new Vault(c);
            vault.data.put("version",version).put("policy",p);
            vault.save();
            PolicyEngine engine = new PolicyEngine(new DeviceInventory(c),vault);
            engine.apply(p,DeviceWorker.now(p),Collections.emptyMap());
            require("applied".equals(engine.status),engine.reason);
            return engine;
        }
    }
    private static void await(java.util.function.BooleanSupplier condition, String failure) {
        for (int i=0; i<80 && !condition.getAsBoolean(); i++) SystemClock.sleep(250);
        require(condition.getAsBoolean(),failure);
    }
}
