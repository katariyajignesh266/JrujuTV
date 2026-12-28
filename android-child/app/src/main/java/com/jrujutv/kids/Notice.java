package com.jrujutv.kids;

import android.app.*;
import android.content.Context;
import android.content.Intent;

final class Notice {
    private static final String CHANNEL = "parental_management";
    static boolean enabled(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled() && (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }
    private static Notification.Builder builder(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Parental device management", NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(context, CHANNEL).setSmallIcon(R.drawable.shield)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(open);
    }
    static boolean show(Context context) {
        if (!enabled(context)) return false;
        context.getSystemService(NotificationManager.class).notify(7, builder(context)
            .setContentTitle("JrujuTV Kids · Parental controls")
            .setContentText("Your parent can see eligible apps. Tap to review permissions and rules.")
            .setOngoing(true).setOnlyAlertOnce(true).build());
        return true;
    }
    static Notification enhanced(Context c) {
        return builder(c).setContentTitle("JrujuTV Kids · Enhanced protection")
            .setContentText("Checking apps and syncing family rules. Tap to review.")
            .setOngoing(true).setOnlyAlertOnce(true).build();
    }
    static Notification website(Context c, int status) {
        return builder(c).setContentTitle("JrujuTV Kids · " + c.getString(R.string.website_title))
            .setContentText(c.getString(status)).setStyle(new Notification.BigTextStyle().bigText(c.getString(status)))
            .setOngoing(true).setOnlyAlertOnce(true).build();
    }
    static void remind(Context c, boolean limit, boolean schedule) {
        if (!enabled(c)) return;
        String text = limit ? "A daily app limit has been reached." : "A study or bedtime schedule has started.";
        if (limit && schedule) text = "A daily limit and a family schedule are active.";
        c.getSystemService(NotificationManager.class).notify(9, builder(c)
            .setContentTitle("JrujuTV Kids · Time for a break").setContentText(text + " Tap for details.")
            .setAutoCancel(true).build());
    }
    static void cancel(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.cancel(7);
        manager.cancel(9);
    }
}
