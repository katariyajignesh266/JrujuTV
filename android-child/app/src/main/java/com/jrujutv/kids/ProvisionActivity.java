package com.jrujutv.kids;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.admin.DevicePolicyManager;
import android.content.Intent;
import android.os.Bundle;
import android.os.Build;
import java.util.ArrayList;

public final class ProvisionActivity extends Activity {
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        String action = getIntent().getAction();
        if (DevicePolicyManager.ACTION_GET_PROVISIONING_MODE.equals(action) && Build.VERSION.SDK_INT >= 31) {
            ArrayList<Integer> modes = getIntent().getIntegerArrayListExtra(DevicePolicyManager.EXTRA_PROVISIONING_ALLOWED_PROVISIONING_MODES);
            if (modes != null && modes.contains(DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE))
                setResult(RESULT_OK, new Intent().putExtra(DevicePolicyManager.EXTRA_PROVISIONING_MODE, DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE));
            finish();
        } else if (DevicePolicyManager.ACTION_ADMIN_POLICY_COMPLIANCE.equals(action)) {
            new AlertDialog.Builder(this).setTitle("Parent-managed dedicated device")
                .setMessage("A guardian will need to pair this device in JrujuTV Kids before any parent policy can be applied.")
                .setPositiveButton("Continue", (d, w) -> { setResult(RESULT_OK); finish(); })
                .setNegativeButton("Cancel", (d, w) -> finish()).setOnCancelListener(d -> finish()).show();
        } else finish();
    }
}
