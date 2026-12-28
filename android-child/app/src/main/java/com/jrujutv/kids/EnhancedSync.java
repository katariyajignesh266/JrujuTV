package com.jrujutv.kids;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.SystemClock;
import org.json.JSONObject;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** The visible app gate owns the probe when both services run. The website
 * service also covers Standard links without usage access or overlays. */
final class EnhancedSync implements AutoCloseable {
    private static final long PROBE_MS = 10_000L;
    private static final long REPORT_MS = 5 * 60_000L;
    private final Context context;
    private final boolean website;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private final AtomicBoolean wake = new AtomicBoolean();
    private final ConnectivityManager network;
    private final ConnectivityManager.NetworkCallback changes = new ConnectivityManager.NetworkCallback() {
        @Override public void onAvailable(Network available) { wake.set(true); }
    };
    private boolean wasAwake;
    private volatile boolean closed;
    private volatile long next;
    private volatile long report;
    volatile long boundary = Long.MAX_VALUE;
    private long backoff;

    EnhancedSync(Context c) { this(c, false); }
    EnhancedSync(Context c, boolean website) {
        this.website = website;
        context = c.getApplicationContext();
        network = c.getSystemService(ConnectivityManager.class);
        try { network.registerDefaultNetworkCallback(changes); }
        catch (RuntimeException ignored) { /* Scheduled checks still run. */ }
    }

    void tick(boolean awake, long wallTime) {
        if (website && FamilyGate.ready(context)) return;
        if (awake && !wasAwake) wake.set(true);
        wasAwake = awake;
        long elapsed = SystemClock.elapsedRealtime();
        boolean due = wallTime >= boundary;
        if (closed || (!due && !wake.get() && elapsed < next) || !busy.compareAndSet(false, true)) return;
        wake.set(false);
        if (due) boundary = Long.MAX_VALUE;
        io.execute(() -> {
            try {
                synchronized (DeviceWorker.LOCK) {
                    if (closed) return;
                    boolean gate = FamilyGate.ready(context);
                    if ((website && gate) || (!website && !gate)) return;
                    Vault vault = new Vault(context);
                    if (website ? !WebsiteVpn.running(context, vault) : !FamilyGate.configured(vault)) return;
                    boolean probe = vault.data.optBoolean("checkin");
                    if (due || elapsed >= report || !probe || new DeviceApi(vault)
                            .rpc("checkin", new JSONObject()).getInt("version") > vault.data.optInt("version", -1)) {
                        DeviceWorker.synchronize(context, vault);
                        report = SystemClock.elapsedRealtime() + REPORT_MS;
                    }
                    long interval = vault.data.optBoolean("checkin") ? PROBE_MS : 30_000L;
                    next = awake ? Math.min(report, SystemClock.elapsedRealtime() + interval) : report;
                    backoff = 0;
                }
            } catch (Exception offline) {
                // Retry a full sync even if the previous attempt saved a new
                // version locally but lost its final acknowledgement.
                report = 0;
                backoff = backoff == 0 ? PROBE_MS : Math.min(REPORT_MS, backoff * 2);
                next = SystemClock.elapsedRealtime() + backoff;
            } finally { busy.set(false); }
        });
    }

    @Override public void close() {
        closed = true;
        try { network.unregisterNetworkCallback(changes); }
        catch (RuntimeException ignored) { }
        // An in-flight unlink must be allowed to finish its cleanup receipt.
        io.shutdown();
    }
}
