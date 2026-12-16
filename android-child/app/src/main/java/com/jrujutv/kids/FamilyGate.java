package com.jrujutv.kids;

import android.app.*;
import android.app.usage.*;
import android.content.*;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import java.lang.ref.WeakReference;
import java.util.*;
import java.util.concurrent.*;
import org.json.JSONObject;

/** Started only by a visible activity, after the family accepts the disclosure.
 * Never starts an activity on its own or reads a window, screen or typed content.
 */
public final class FamilyGate extends Service {
    static final String STOP = "com.jrujutv.kids.STOP_ENHANCED";
    // Android owns the service. Neither a worker nor a pending reply should
    // keep a stopped window and its Context alive through a static root.
    private static volatile WeakReference<FamilyGate> active = new WeakReference<>(null);
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ScheduledExecutorService local = Executors.newSingleThreadScheduledExecutor();
    private final Set<String> encounters = new TreeSet<>();
    private volatile Map<String,String> rules = Collections.emptyMap();
    private volatile int version = -1;
    private long cursor;
    private String foreground;
    private View cover;
    private String showing;
    private String shownReason;
    private boolean locked;
    private WindowManager windows;

    private static boolean permitted(Context c) {
        return Notice.enabled(c) && DeviceInventory.sharing(c, false)
            && Settings.canDrawOverlays(c) && DeviceInventory.hasUsageAccess(c);
    }
    static boolean ready(Context c) { return active.get() != null && permitted(c); }

    static void stop(Context c) {
        FamilyGate service = active.get();
        active.clear();
        if (service != null) service.main.post(service::hide);
        c.stopService(new Intent(c, FamilyGate.class));
    }

    static boolean install(Context c, int v, Map<String,String> decisions) {
        FamilyGate service = active.get();
        if (service == null || !permitted(c)) return false;
        synchronized (service.encounters) {
            if (v < service.version) return false;
            if (v != service.version) service.encounters.clear();
            service.version = v;
            service.rules = Collections.unmodifiableMap(new HashMap<>(decisions));
        }
        service.main.post(() -> {
            if (service.showing != null && !Objects.equals(service.shownReason, service.rules.get(service.showing))) service.hide();
        });
        return active.get() == service;
    }
    static Set<String> observed(int v) {
        FamilyGate s = active.get();
        if (s == null) return Collections.emptySet();
        synchronized (s.encounters) {
            return v == s.version ? new TreeSet<>(s.encounters) : Collections.emptySet();
        }
    }
    static void delivered(int v, Set<String> sent) {
        FamilyGate s = active.get();
        if (s != null) synchronized (s.encounters) { if (v == s.version) s.encounters.removeAll(sent); }
    }

    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || STOP.equals(intent.getAction()) || !permitted(this)) {
            stop(this);
            return START_NOT_STICKY;
        }
        if (active.get() == this) return START_NOT_STICKY;
        try {
            Vault vault = new Vault(this);
            DevicePolicyManagerCheck.ensurePersonal(this, vault);
            windows = getSystemService(WindowManager.class);
            startForeground(8, Notice.enhanced(this));
            active = new WeakReference<>(this);
            DeviceWorker.signal(this);
            local.scheduleWithFixedDelay(this::check, 0, 1200, TimeUnit.MILLISECONDS);
        } catch (Exception denied) { stop(this); }
        // A force stop, reboot or process death needs fresh user activation.
        return START_NOT_STICKY;
    }

    private static final class DevicePolicyManagerCheck {
        static void ensurePersonal(Context c, Vault vault) {
            android.app.admin.DevicePolicyManager dpm = c.getSystemService(android.app.admin.DevicePolicyManager.class);
            if (!vault.data.has("device") || vault.data.optBoolean("recovering") ||
                dpm.isDeviceOwnerApp(c.getPackageName()) || dpm.isProfileOwnerApp(c.getPackageName()))
                throw new IllegalStateException("Personal device link required.");
        }
    }
    @Override public void onDestroy() {
        if (active.get() == this) active.clear();
        local.shutdownNow();
        main.removeCallbacksAndMessages(null);
        hide();
        stopForeground(STOP_FOREGROUND_REMOVE);
        DeviceWorker.signal(this);
        super.onDestroy();
    }

    private boolean unlocked() {
        return getSystemService(PowerManager.class).isInteractive()
            && !getSystemService(KeyguardManager.class).isKeyguardLocked();
    }

    // Examine only the last foreground package transition. Never retain an event stream.
    private void check() {
        if (active.get() != this) return;
        try {
            if (!permitted(this)) { stop(this); return; }
            long end = System.currentTimeMillis();
            if (rules.isEmpty() || !unlocked()) {
                if (!unlocked()) locked = true;
                cursor = 0;
                foreground = null;
                main.post(this::hide);
                return;
            }
            if (locked) { locked = false; cursor = end - 4000; }
            if (cursor <= 0 || cursor > end || end - cursor > 15000) {
                cursor = end - 3600000;
                foreground = null;
            }
            UsageEvents events = getSystemService(UsageStatsManager.class).queryEvents(cursor, end);
            if (events == null) { stop(this); return; }
            cursor = end;
            UsageEvents.Event event = new UsageEvents.Event();
            while (events.hasNextEvent()) {
                events.getNextEvent(event);
                int type = event.getEventType();
                if (type == UsageEvents.Event.MOVE_TO_FOREGROUND) foreground = event.getPackageName();
                else if ((type == UsageEvents.Event.MOVE_TO_BACKGROUND && Objects.equals(foreground, event.getPackageName()))
                    || type == UsageEvents.Event.SCREEN_NON_INTERACTIVE || type == UsageEvents.Event.KEYGUARD_SHOWN
                    || type == 26) foreground = null;
            }
            String pkg = foreground;
            String reason = pkg == null ? null : rules.get(pkg);
            main.post(() -> display(pkg, reason));
        } catch (RuntimeException unavailable) { stop(this); }
    }

    private void hide() {
        if (cover != null) {
            try { windows.removeViewImmediate(cover); } catch (IllegalArgumentException ignored) { }
        }
        cover = null;
        showing = null;
        shownReason = null;
    }
    private void display(String pkg, String reason) {
        if (active.get() != this || reason == null || !reason.equals(rules.get(pkg)) || !unlocked()) { hide(); return; }
        if (pkg.equals(showing) && reason.equals(shownReason)) return;
        hide();
        try {
            // Re-evaluate the current dialer, Home, SMS, input methods and other protected roles.
            DeviceInventory inventory = new DeviceInventory(this);
            if (!inventory.blockable(pkg) || !inventory.gate()) { DeviceWorker.signal(this); return; }
            String app = inventory.apps.get(pkg).loadLabel(inventory.pm).toString();
            LinearLayout content = new LinearLayout(this);
            content.setOrientation(LinearLayout.VERTICAL);
            content.setGravity(Gravity.CENTER);
            int pad = Math.round(getResources().getDisplayMetrics().density * 24);
            content.setPadding(pad, pad, pad, pad);
            label(content, getString(R.string.family_rule), 17);
            label(content, getString(R.string.restricted, app), 26);
            label(content, reason, 17);
            action(content, getString(R.string.home), () -> {
                hide();
                try { startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
                catch (ActivityNotFoundException | SecurityException ignored) { stop(this); }
            });
            action(content, getString(R.string.ask_parent), () -> request(pkg));
            action(content, getString(R.string.stop_enhanced), () -> stop(this));
            ScrollView screen = new ScrollView(this);
            screen.setFillViewport(true);
            screen.addView(content);
            screen.setBackgroundColor(Color.rgb(31, 30, 62));
            WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_SECURE,
                PixelFormat.OPAQUE);
            params.setTitle("JrujuTV family restriction");
            windows.addView(screen, params);
            cover = screen;
            showing = pkg;
            shownReason = reason;
            int shownVersion = version;
            screen.postDelayed(() -> {
                if (cover != screen || !screen.isShown() || !screen.isAttachedToWindow() || !unlocked()
                    || screen.getWindowVisibility() != View.VISIBLE || !screen.isLaidOut()
                    || !screen.getGlobalVisibleRect(new android.graphics.Rect()) || !ready(this)) return;
                synchronized (encounters) {
                    if (version == shownVersion && encounters.add(pkg)) DeviceWorker.encounter(this);
                }
            }, 300);
        } catch (Exception rejected) { stop(this); }
    }
    private void request(String pkg) {
        // Network work must never delay overlay dismissal when the user changes apps.
        new Thread(() -> {
            String result;
            try {
                synchronized (DeviceWorker.LOCK) {
                    Vault v = new Vault(this);
                    if (active.get() != this || !rules.containsKey(pkg) || v.data.optBoolean("recovering"))
                        throw new IllegalStateException();
                    new DeviceApi(v).rpc("request", new JSONObject().put("package_name", pkg));
                }
                result = "Request sent to your parent.";
            } catch (Exception failure) { result = "Request not sent. Check your connection or open JrujuTV Kids."; }
            String text = result;
            main.post(() -> Toast.makeText(this, text, Toast.LENGTH_LONG).show());
        }, "family-request").start();
    }
    private void label(LinearLayout page, String value, int size) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setGravity(Gravity.CENTER);
        text.setTextSize(size);
        text.setTextColor(Color.WHITE);
        text.setPadding(0, 12, 0, 24);
        page.addView(text);
    }
    private Button action(LinearLayout page, String title, Runnable click) {
        Button b = new Button(this);
        b.setText(title);
        b.setAllCaps(false);
        b.setOnClickListener(v -> click.run());
        page.addView(b, LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        return b;
    }
}
