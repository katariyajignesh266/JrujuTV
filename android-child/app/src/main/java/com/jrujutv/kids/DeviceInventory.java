package com.jrujutv.kids;

import android.app.AppOpsManager;
import android.app.admin.DevicePolicyManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Process;
import android.provider.Settings;
import android.provider.Telephony;
import android.telecom.TelecomManager;
import android.view.inputmethod.InputMethodInfo;
import android.view.inputmethod.InputMethodManager;
import org.json.JSONArray;
import org.json.JSONObject;
import java.time.ZonedDateTime;
import java.util.*;

final class DeviceInventory {
    static final String CHROME = "com.android.chrome";
    private static final Set<String> ELIGIBLE_SYSTEM = new HashSet<>(Arrays.asList(CHROME, "com.google.android.youtube"));
    final Context context;
    final DevicePolicyManager dpm;
    final ComponentName admin;
    final boolean owner;
    boolean usage;
    final boolean overlay;
    final boolean profile;
    final boolean web;
    final Map<String, ApplicationInfo> apps = new TreeMap<>();
    final Set<String> protectedApps = new HashSet<>();
    final PackageManager pm;

    DeviceInventory(Context context) {
        this.context = context;
        pm = context.getPackageManager();
        admin = new ComponentName(context, GuardianAdmin.class);
        dpm = context.getSystemService(DevicePolicyManager.class);
        owner = dpm != null && dpm.isDeviceOwnerApp(context.getPackageName());
        profile = dpm != null && dpm.isProfileOwnerApp(context.getPackageName());
        overlay = Settings.canDrawOverlays(context);
        usage = hasUsageAccess(context) && sharing(context, owner);
        for (ResolveInfo app : pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0))
            apps.put(app.activityInfo.packageName, app.activityInfo.applicationInfo);
        for (ResolveInfo home : pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0))
            protectedApps.add(home.activityInfo.packageName);
        protectedApps.add(context.getPackageName());
        protectedApps.addAll(Arrays.asList("com.android.vending", "com.google.android.gms", "com.android.settings",
            "com.android.systemui", "com.android.phone", "com.google.android.permissioncontroller",
            "com.android.permissioncontroller", "com.android.emergency", "com.google.android.apps.safetyhub"));
        for (Intent intent : Arrays.asList(new Intent(Intent.ACTION_DIAL, android.net.Uri.parse("tel:")),
                new Intent(Intent.ACTION_SENDTO, android.net.Uri.parse("smsto:")), new Intent(Settings.ACTION_SETTINGS))) {
            for (ResolveInfo handler : pm.queryIntentActivities(intent, 0)) protectedApps.add(handler.activityInfo.packageName);
        }
        for (ResolveInfo service : pm.queryIntentServices(new Intent(android.net.VpnService.SERVICE_INTERFACE), 0))
            protectedApps.add(service.serviceInfo.packageName);
        protectedApps.add(Telephony.Sms.getDefaultSmsPackage(context));
        TelecomManager telecom = context.getSystemService(TelecomManager.class);
        if (telecom != null) {
            protectedApps.add(telecom.getDefaultDialerPackage());
            if (android.os.Build.VERSION.SDK_INT >= 29) protectedApps.add(telecom.getSystemDialerPackage());
        }
        InputMethodManager keyboards = context.getSystemService(InputMethodManager.class);
        for (InputMethodInfo keyboard : keyboards.getEnabledInputMethodList()) protectedApps.add(keyboard.getPackageName());
        if (dpm != null && dpm.getActiveAdmins() != null) {
            for (ComponentName component : dpm.getActiveAdmins()) protectedApps.add(component.getPackageName());
        }
        if (owner) protectedApps.add(dpm.getAlwaysOnVpnPackage(admin));
        String accessibility = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (accessibility != null) for (String service : accessibility.split(":")) {
            ComponentName component = ComponentName.unflattenFromString(service);
            if (component != null) protectedApps.add(component.getPackageName());
        }
        boolean supportedChrome = false;
        try {
            String v = pm.getPackageInfo(CHROME, 0).versionName;
            supportedChrome = v != null && Integer.parseInt(v.split("\\.")[0]) >= 86;
        } catch (PackageManager.NameNotFoundException | NumberFormatException ignored) { }
        web = owner && supportedChrome;
    }

    static boolean hasUsageAccess(Context c) {
        AppOpsManager ops = c.getSystemService(AppOpsManager.class);
        return ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), c.getPackageName()) == AppOpsManager.MODE_ALLOWED;
    }

    static boolean sharing(Context c, boolean owner) {
        // Existing managed installs already disclosed daily reporting when granting usage access.
        return c.getSharedPreferences("family_choices", Context.MODE_PRIVATE).getBoolean("usage", owner);
    }

    static void share(Context c, boolean enabled) {
        c.getSharedPreferences("family_choices", Context.MODE_PRIVATE).edit().putBoolean("usage", enabled).apply();
        if (!enabled) FamilyGate.stop(c);
        DeviceWorker.signal(c);
    }

    boolean gate() { return !owner && !profile && usage && overlay && FamilyGate.ready(context); }

    boolean blockable(String pkg) {
        ApplicationInfo info = apps.get(pkg);
        return info != null && !protectedApps.contains(pkg) &&
            ((info.flags & ApplicationInfo.FLAG_SYSTEM) == 0 || ELIGIBLE_SYSTEM.contains(pkg));
    }

    Set<String> entertainmentPackages() {
        Set<String> result = new TreeSet<>();
        for (ApplicationInfo app : apps.values()) {
            int category = app.category;
            if (blockable(app.packageName) && (category == ApplicationInfo.CATEGORY_GAME ||
                category == ApplicationInfo.CATEGORY_AUDIO || category == ApplicationInfo.CATEGORY_VIDEO ||
                category == ApplicationInfo.CATEGORY_SOCIAL || ELIGIBLE_SYSTEM.contains(app.packageName)))
                result.add(app.packageName);
        }
        return result;
    }

    boolean suspended(String pkg) throws PackageManager.NameNotFoundException {
        if (android.os.Build.VERSION.SDK_INT >= 29) return pm.isPackageSuspended(pkg);
        return (pm.getApplicationInfo(pkg, 0).flags & ApplicationInfo.FLAG_SUSPENDED) != 0;
    }

    JSONObject capabilities() throws Exception {
        boolean enhanced = gate();
        return new JSONObject().put("suspend", owner).put("usage", usage)
            .put("schedules", true).put("web", web).put("filtered_browser", !owner && FamilyBrowser.available())
            .put("kiosk", owner || enhanced).put("gate", enhanced).put("overlay", overlay)
            .put("notifications", Notice.enabled(context)).put("profile_owner", profile)
            .put("admin", dpm != null && dpm.isAdminActive(admin))
            .put("background", !context.getSystemService(android.app.ActivityManager.class).isBackgroundRestricted());
    }

    JSONArray rows(Map<String, Long> seconds) throws Exception {
        JSONArray result = new JSONArray();
        for (ApplicationInfo info : apps.values()) {
            try {
                String label = info.loadLabel(pm).toString();
                JSONObject app = new JSONObject().put("package_name", info.packageName)
                    .put("label", label.substring(0, Math.min(label.length(), 128))).put("suspended", suspended(info.packageName))
                    .put("system", (info.flags & ApplicationInfo.FLAG_SYSTEM) != 0).put("blockable", blockable(info.packageName));
                if (usage) app.put("usage_seconds", seconds.getOrDefault(info.packageName, 0L));
                result.put(app);
            } catch (PackageManager.NameNotFoundException ignored) { /* Removed while reading inventory. */ }
        }
        return result;
    }

    void addIcons(JSONArray rows) throws Exception {
        int remaining = 1024 * 1024;
        for (int index = 0; index < rows.length() && remaining > 8192; index++) {
            JSONObject row = rows.getJSONObject(index);
            try {
                android.graphics.drawable.Drawable icon = pm.getApplicationIcon(row.getString("package_name"));
                android.graphics.Bitmap bitmap = android.graphics.Bitmap.createBitmap(32, 32, android.graphics.Bitmap.Config.ARGB_8888);
                icon.setBounds(0, 0, 32, 32);
                icon.draw(new android.graphics.Canvas(bitmap));
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out);
                bitmap.recycle();
                String encoded = Vault.encode(out.toByteArray());
                if (encoded.length() <= 8192) { row.put("icon_png", encoded); remaining -= encoded.length(); }
            } catch (PackageManager.NameNotFoundException | android.content.res.Resources.NotFoundException ignored) { }
        }
    }

    // Count only foreground intervals during the selected local calendar day. Screen-off,
    // shutdown and keyguard events close intervals. No raw activity event is retained.
    Map<String, Long> usageSeconds(ZonedDateTime now) {
        Map<String, Long> millis = new HashMap<>();
        if (!usage) return millis;
        long end = now.toInstant().toEpochMilli();
        long start = now.toLocalDate().atStartOfDay(now.getZone()).toInstant().toEpochMilli();
        UsageEvents events;
        try { events = context.getSystemService(UsageStatsManager.class).queryEvents(start - 86400000L, end); }
        catch (SecurityException denied) { events = null; }
        if (events == null) { usage = false; return millis; }
        Map<String, Long> opened = new HashMap<>();
        UsageEvents.Event event = new UsageEvents.Event();
        while (events.hasNextEvent()) {
            events.getNextEvent(event);
            int type = event.getEventType();
            long time = event.getTimeStamp();
            if (type == UsageEvents.Event.SCREEN_NON_INTERACTIVE || type == UsageEvents.Event.KEYGUARD_SHOWN || type == 26) {
                for (String pkg : new HashSet<>(opened.keySet())) close(millis, opened, pkg, time, start);
            } else if (apps.containsKey(event.getPackageName())) {
                if (type == UsageEvents.Event.MOVE_TO_FOREGROUND) opened.putIfAbsent(event.getPackageName(), time);
                if (type == UsageEvents.Event.MOVE_TO_BACKGROUND) close(millis, opened, event.getPackageName(), time, start);
            }
        }
        for (String pkg : new HashSet<>(opened.keySet())) close(millis, opened, pkg, end, start);
        millis.replaceAll((pkg, value) -> value / 1000L);
        return millis;
    }

    private static void close(Map<String, Long> totals, Map<String, Long> opened, String pkg, long time, long start) {
        Long since = opened.remove(pkg);
        if (since != null) totals.merge(pkg, Math.max(0L, time - Math.max(since, start)), Long::sum);
    }
}
