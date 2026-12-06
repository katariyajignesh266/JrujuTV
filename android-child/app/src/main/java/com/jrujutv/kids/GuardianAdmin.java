package com.jrujutv.kids;

import android.app.admin.DeviceAdminReceiver;
import android.content.*;

public final class GuardianAdmin extends DeviceAdminReceiver {
    @Override public void onEnabled(Context context, Intent intent) { DeviceWorker.signal(context); }
    @Override public void onDisabled(Context context, Intent intent) { DeviceWorker.signal(context); }
}
