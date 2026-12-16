package com.jrujutv.kids;

import android.app.*;
import android.app.admin.DevicePolicyManager;
import android.content.Intent;
import android.os.*;
import android.view.WindowManager;
import java.util.ArrayList;

/** Only the Android provisioning agent can call this protected activity. */
public final class ProvisionActivity extends Activity {
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        String action = getIntent().getAction();
        DevicePolicyManager dpm = getSystemService(DevicePolicyManager.class);
        if (DevicePolicyManager.ACTION_ADMIN_POLICY_COMPLIANCE.equals(action)) {
            // Device ownership, if established, belongs to Android. Never signal a
            // provisioning failure for an expired family code after this point.
            boolean managed = dpm != null && dpm.isDeviceOwnerApp(getPackageName());
            setResult(RESULT_OK);
            new AlertDialog.Builder(this).setTitle("JrujuTV Kids · Finish phone setup")
                .setMessage((managed ? "Android reports a fully managed device. " : "Management could not be verified. ") +
                    "No family rules are active yet. After setup, open JrujuTV Kids with a guardian and sign in. If the invitation expired, request a new ordinary pairing code. Do not reset this phone.")
                .setPositiveButton("Continue", (d, w) -> finish()).setOnCancelListener(d -> finish()).show();
            return;
        }
        if (!DevicePolicyManager.ACTION_GET_PROVISIONING_MODE.equals(action) || Build.VERSION.SDK_INT < 31 ||
            dpm == null || dpm.isDeviceOwnerApp(getPackageName()) || dpm.isProfileOwnerApp(getPackageName())) { finish(); return; }
        ArrayList<Integer> modes = getIntent().getIntegerArrayListExtra(DevicePolicyManager.EXTRA_PROVISIONING_ALLOWED_PROVISIONING_MODES);
        PersistableBundle extras = getIntent().getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE);
        String code = extras == null ? null : extras.getString("jruju_session");
        if (modes == null || !modes.contains(DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE)
                || !Pairing.managed(code)) { finish(); return; }
        new AlertDialog.Builder(this).setTitle("Optional Fully Managed Protection")
            .setMessage("Only a guardian setting up a new, empty dedicated device should continue. Android can suspend selected apps. Unlinking family rules does not remove Android ownership. Leaving management may require a separate reset that erases personal data. Use ordinary pairing on personal phones.")
            .setPositiveButton("Verify invitation", (dialog, which) -> verify(code))
            .setNegativeButton("Cancel", (dialog, which) -> finish()).setOnCancelListener(d -> finish()).show();
    }

    @androidx.annotation.RequiresApi(31)
    private void verify(String code) {
        android.widget.TextView status = new android.widget.TextView(this);
        status.setText(R.string.check_invitation);
        status.setGravity(android.view.Gravity.CENTER);
        setContentView(status);
        new Thread(() -> {
            boolean verified = false;
            try {
                synchronized (DeviceWorker.LOCK) {
                    Vault vault = new Vault(this);
                    if (!vault.data.has("device") && new DeviceApi(vault).managedReady(code)) {
                        vault.data.put("setupSession", code);
                        vault.save();
                        verified = true;
                    }
                }
            } catch (Exception unavailable) { /* No offline ownership selection. */ }
            boolean ready = verified;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (!ready) {
                    new AlertDialog.Builder(this).setTitle("Invitation unavailable")
                        .setMessage("Check your connection and ask the guardian for a current setup invitation. Ordinary pairing remains available after phone setup.")
                        .setPositiveButton("Retry", (dialog, which) -> verify(code))
                        .setNegativeButton("Close", (dialog, which) -> finish()).setOnCancelListener(d -> finish()).show();
                    return;
                }
                setResult(RESULT_OK, new Intent().putExtra(DevicePolicyManager.EXTRA_PROVISIONING_MODE,
                    DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE));
                finish();
            });
        }, "guardian-invitation").start();
    }
}
