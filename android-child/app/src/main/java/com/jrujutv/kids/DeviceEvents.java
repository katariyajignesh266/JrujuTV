package com.jrujutv.kids;

import android.content.*;

public final class DeviceEvents extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            try {
                Vault vault = new Vault(context);
                if (!vault.data.has("device")) return;
                FamilyGate.startIfAllowed(context, vault);
                WebsiteVpn.resume(context, vault);
                DeviceWorker.register(context);
            } catch (Exception unavailable) { DeviceWorker.signal(context); }
        } else if (Intent.ACTION_TIME_CHANGED.equals(action) || Intent.ACTION_TIMEZONE_CHANGED.equals(action)
            || Intent.ACTION_PACKAGE_ADDED.equals(action) || Intent.ACTION_PACKAGE_REMOVED.equals(action))
            DeviceWorker.signal(context);
    }
}
