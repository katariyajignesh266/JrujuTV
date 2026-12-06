package com.jrujutv.kids;

import android.app.*;
import android.content.Context;
import android.content.Intent;

final class Notice {
    private static final String CHANNEL = "parental_management";
    static boolean show(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Parental device management", NotificationManager.IMPORTANCE_LOW));
        if (!manager.areNotificationsEnabled() || manager.getNotificationChannel(CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        manager.notify(7, new Notification.Builder(context, CHANNEL).setSmallIcon(R.drawable.shield)
            .setContentTitle("JrujuTV Kids · Parental controls").setContentText("Your parent can see eligible apps and manage this device. Tap for details.")
            .setOngoing(true).setOnlyAlertOnce(true).setContentIntent(open).build());
        return true;
    }
    static void cancel(Context context) { context.getSystemService(NotificationManager.class).cancel(7); }
}
