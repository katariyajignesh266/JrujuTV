package com.jrujutv.kids;

import androidx.annotation.NonNull;
import com.google.firebase.messaging.*;

public final class PushService extends FirebaseMessagingService {
    @Override public void onNewToken(@NonNull String unused) { DeviceWorker.signal(this); }
    @Override public void onMessageReceived(@NonNull RemoteMessage ignored) { DeviceWorker.signal(this); }
}
