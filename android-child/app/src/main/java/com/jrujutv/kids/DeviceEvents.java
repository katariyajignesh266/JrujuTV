package com.jrujutv.kids;

import android.content.*;

public final class DeviceEvents extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) { DeviceWorker.signal(context); }
}
