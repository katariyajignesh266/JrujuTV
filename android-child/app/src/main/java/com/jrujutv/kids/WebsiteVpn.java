package com.jrujutv.kids;

import android.app.*;
import android.content.*;
import android.net.*;
import android.os.*;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import java.io.FileDescriptor;
import java.io.IOException;
import java.lang.ref.WeakReference;
import java.net.InetAddress;
import java.util.Objects;
import org.json.JSONObject;

/**
 * Local, split-route DNS filter. Only two virtual name server addresses enter the TUN.
 * The system handles all website connections, TLS and routing to the real network.
 * Per-link opt-in is separate from the app gate, device ownership and Android approval.
 */
public final class WebsiteVpn extends VpnService {
    private static final String CHOICE = "website_device";
    private static final int ID = 11, MTU = 1500;
    private static volatile WeakReference<WebsiteVpn> live = new WeakReference<>(null);
    private static volatile String stopped = "interrupted";
    private static SharedPreferences choices(Context c) {
        return c.getSharedPreferences("family_choices", MODE_PRIVATE);
    }
    private static boolean linked(Vault v) {
        return v.data.has("device") && !v.data.optBoolean("recovering");
    }
    static boolean selected(Context c, Vault v) {
        return linked(v) && v.data.optString("device").equals(choices(c).getString(CHOICE, null));
    }
    static boolean conflict(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        NetworkCapabilities caps = cm.getNetworkCapabilities(cm.getActiveNetwork());
        return caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
    }
    static void consent(Context c, Vault v) {
        if (!linked(v)) return;
        choices(c).edit().putString(CHOICE, v.data.optString("device")).apply();
        resume(c, v);
        DeviceWorker.signal(c);
    }
    // Only from the foreground, boot or package replacement. Never request Android consent here.
    static void resume(Context c, Vault v) {
        if (!selected(c, v) || live.get() != null || !Notice.enabled(c) || !v.data.has("policy")) return;
        try {
            if (conflict(c) || prepare(c) != null) return;
            stopped = "starting";
            c.startForegroundService(new Intent(c, WebsiteVpn.class));
        } catch (RuntimeException denied) { stopped = "failed"; }
    }
    static void stop(Context c, boolean forget) {
        if (forget) choices(c).edit().remove(CHOICE).apply();
        WebsiteVpn vpn = live.get();
        if (vpn != null) vpn.disconnect();
        c.stopService(new Intent(c, WebsiteVpn.class));
    }
    static void disable(Context c) {
        choices(c).edit().putString(CHOICE, "").apply();
        stop(c, false);
        DeviceWorker.signal(c);
    }
    static boolean running(Context c, Vault v) {
        WebsiteVpn vpn = live.get();
        return vpn != null && !vpn.closed && selected(c, v) && vpn.owner.equals(v.data.optString("device"));
    }
    static String state(Context c, Vault v) {
        if (!linked(v)) return "inactive";
        if (!Notice.enabled(c)) return "permission_required";
        try {
            if (conflict(c)) return "vpn_conflict";
            if (!selected(c, v)) return "".equals(choices(c).getString(CHOICE, null)) ? "inactive" : "permission_required";
            if (prepare(c) != null) return "permission_required";
            WebsiteVpn vpn = live.get();
            if (vpn == null || !running(c, v)) return stopped;
            if ("active".equals(vpn.status) && vpn.version != v.data.optInt("version", -1)) return "starting";
            return vpn.status;
        } catch (RuntimeException unavailable) { return "interrupted"; }
    }
    static JSONObject report(Context c, Vault v, JSONObject body) throws Exception {
        if (v.data.optBoolean("websiteReporting") && linked(v)) {
            body.put("website_state", state(c, v)).put("website_version", v.data.optInt("version", 0));
        }
        return body;
    }
    static void install(Context c, Vault v) {
        WebsiteVpn vpn = live.get();
        if (vpn == null || !running(c, v)) return;
        int version = v.data.optInt("version", -1);
        if (vpn.version >= version) return;
        JSONObject policy = v.data.optJSONObject("policy");
        JSONObject web = policy == null ? null : policy.optJSONObject("web");
        vpn.io.post(() -> vpn.apply(version, web));
    }

    private final HandlerThread thread = new HandlerThread("website-dns");
    private Handler io;
    private ConnectivityManager cm;
    private String owner;
    private volatile boolean closed;
    private volatile String status = "starting";
    private volatile int version = -1;
    private EnhancedSync sync;
    private NetworkDns resolver;
    private Network network;
    private DomainPolicy.Rules rules;
    private ParcelFileDescriptor tun;
    private boolean alternate;
    private int failures;
    private boolean resolverUnavailable;
    private boolean validated;
    private long retryAfter;
    private boolean registered;
    private final Runnable recheck = this::refreshLink;
    private final ConnectivityManager.NetworkCallback changes = new ConnectivityManager.NetworkCallback() {
        // Let Android finish publishing the default network before looking up its properties.
        private void changed() {
            io.removeCallbacks(recheck);
            io.post(recheck);
        }
        @Override public void onAvailable(Network n) { changed(); }
        @Override public void onLost(Network n) { changed(); }
        @Override public void onLinkPropertiesChanged(Network n, LinkProperties lp) { changed(); }
        @Override public void onCapabilitiesChanged(Network n, NetworkCapabilities nc) { changed(); }
    };

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (live.get() == this && !closed) return START_STICKY;
        try {
            Vault vault = new Vault(this);
            if (closed || !selected(this, vault) || !Notice.enabled(this) || conflict(this) || prepare(this) != null)
                throw new IllegalStateException();
            startForeground(ID, Notice.website(this, R.string.website_starting));
            owner = vault.data.getString("device");
            cm = getSystemService(ConnectivityManager.class);
            thread.start();
            io = new Handler(thread.getLooper());
            resolver = new NetworkDns(this, io);
            sync = new EnhancedSync(this, true);
            live = new WeakReference<>(this);
            cm.registerDefaultNetworkCallback(changes, io);
            registered = true;
            // Read again after publishing the service so a concurrent sync cannot be lost.
            Vault latest = new Vault(this);
            if (!running(this, latest)) throw new IllegalStateException();
            install(this, latest);
            io.post(tick);
            return START_STICKY;
        } catch (Exception denied) {
            stopped = "failed";
            disconnect();
            stopSelf();
            return START_NOT_STICKY;
        }
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (closed) return;
            if (!Notice.enabled(WebsiteVpn.this) || !owner.equals(choices(WebsiteVpn.this).getString(CHOICE, null))) {
                disconnect();
                stopSelf();
                return;
            }
            if (retryAfter != 0 && SystemClock.elapsedRealtime() >= retryAfter) refreshLink();
            boolean awake = getSystemService(PowerManager.class).isInteractive()
                && !getSystemService(KeyguardManager.class).isKeyguardLocked();
            sync.tick(awake, System.currentTimeMillis());
            io.postDelayed(this, 5000);
        }
    };

    private void apply(int next, JSONObject web) {
        if (closed || next <= version) return;
        try {
            DomainPolicy.Rules incoming = new DomainPolicy.Rules(web);
            boolean changed = !incoming.sameAs(rules);
            rules = incoming;
            if (changed) {
                // Prompt Android to invalidate its VPN DNS cache without tearing down app sockets.
                alternate = !alternate;
                retryAfter = 0;
                refresh(true);
            }
            version = next;
            // Also confirm an unchanged web policy when only an app rule changed.
            DeviceWorker.signal(this);
        } catch (RuntimeException invalid) { fail(); }
    }

    private void refreshLink() { refresh(false); }

    private void refresh(boolean replace) {
        if (closed || rules == null) return;
        try {
            // The companion is excluded, so its default network is the physical uplink.
            Network current = cm.getActiveNetwork();
            NetworkCapabilities caps = cm.getNetworkCapabilities(current);
            LinkProperties link = cm.getLinkProperties(current);
            if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                onRevoke();
                return;
            }
            if (!Objects.equals(current, network)) {
                network = current;
                failures = 0;
                resolverUnavailable = false;
                retryAfter = 0;
                replace = true;
            }
            if (current == null || link == null || caps == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                closeRoute();
                publish("offline");
                return;
            }
            if (link.getPrivateDnsServerName() != null || (Build.VERSION.SDK_INT == 28 && link.isPrivateDnsActive())) {
                // Strict Private DNS may bypass the tunnel. Do not override it or downgrade DNS.
                closeRoute();
                publish("private_dns");
                return;
            }
            validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
            if (retryAfter > SystemClock.elapsedRealtime()) return;
            if (replace || tun == null) openRoute();
            retryAfter = 0;
            publish(!validated ? "offline" : resolverUnavailable ? "failed" : "active");
        } catch (Exception failure) { fail(); }
    }

    private synchronized void openRoute() throws Exception {
        if (closed) return;
        InetAddress v4 = InetAddress.getByName(alternate ? "192.0.2.53" : "192.0.2.54");
        InetAddress v6 = InetAddress.getByName(alternate ? "fd74:6a72:756a::53" : "fd74:6a72:756a::54");
        PendingIntent settings = PendingIntent.getActivity(this, ID, new Intent(this, MainActivity.class),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Builder b = new Builder().setSession(getString(R.string.website_title)).setMtu(MTU)
            .setConfigureIntent(settings).setBlocking(false)
            .addAddress("192.0.2.1", 32).addAddress("fd74:6a72:756a::1", 128)
            .addDnsServer(v4).addDnsServer(v6).addRoute(v4, 32).addRoute(v6, 128)
            .setUnderlyingNetworks(new Network[]{network})
            .addDisallowedApplication(getPackageName());
        if (Build.VERSION.SDK_INT >= 29) b.setMetered(false);
        // A strict allowlist must not disable FCM wakeups or essential phone services.
        for (String pkg : new String[]{"com.google.android.gms", "com.android.phone", "com.android.emergency"}) {
            try { b.addDisallowedApplication(pkg); }
            catch (android.content.pm.PackageManager.NameNotFoundException missing) { /* optional system component */ }
        }
        ParcelFileDescriptor next = b.establish();
        if (next == null) throw new IOException("VPN approval lost");
        closeRoute();
        tun = next;
        FileDescriptor fd = next.getFileDescriptor();
        DnsPackets dns = new DnsPackets(v4.getAddress(), v6.getAddress(), MTU, name -> rules.permits(name),
            (query, done) -> resolver.resolve(network, query, answer -> {
                if (tun != next || closed) return;
                done.accept(answer);
                // A network outage is not a tunnel failure. Keep the rules in effect
                // while the system resolver recovers. Do not claim a fresh success
                // merely because the OS revalidated the same network.
                if (answer != null) {
                    failures = 0;
                    if (resolverUnavailable) {
                        resolverUnavailable = false;
                        if (validated) publish("active");
                    }
                } else if (++failures >= 8 && !resolverUnavailable) {
                    resolverUnavailable = true;
                    publish(validated ? "failed" : "offline");
                }
            }), packet -> write(next, packet));
        byte[] buffer = new byte[MTU];
        thread.getLooper().getQueue().addOnFileDescriptorEventListener(fd,
            MessageQueue.OnFileDescriptorEventListener.EVENT_INPUT, (source, events) -> {
                if (tun != next || closed) return 0;
                try {
                    if ((events & MessageQueue.OnFileDescriptorEventListener.EVENT_ERROR) != 0)
                        throw new IOException("VPN interface disconnected");
                    int count = Os.read(source, buffer, 0, buffer.length);
                    if (count <= 0) throw new IOException("VPN interface closed");
                    dns.accept(buffer, count);
                } catch (ErrnoException e) {
                    if (e.errno != OsConstants.EAGAIN && e.errno != OsConstants.EINTR) { fail(); return 0; }
                } catch (IOException | RuntimeException failure) { fail(); return 0; }
                return MessageQueue.OnFileDescriptorEventListener.EVENT_INPUT;
            });
        failures = 0;
    }

    private void write(ParcelFileDescriptor route, byte[] packet) {
        if (closed || tun != route) return;
        try { Os.write(route.getFileDescriptor(), packet, 0, packet.length); }
        catch (ErrnoException e) {
            if (e.errno != OsConstants.EAGAIN && e.errno != OsConstants.EINTR) fail();
        } catch (IOException ignored) { fail(); }
    }
    private void fail() {
        closeRoute();
        retryAfter = SystemClock.elapsedRealtime() + 30_000;
        publish("failed");
    }
    private void publish(String state) {
        if (closed || state.equals(status)) return;
        status = state;
        int text = "active".equals(state) ? R.string.website_active :
            "private_dns".equals(state) ? R.string.website_private : R.string.website_interrupted;
        getSystemService(NotificationManager.class).notify(ID, Notice.website(this, text));
        DeviceWorker.signal(this);
    }
    private synchronized void closeRoute() {
        if (tun == null) return;
        thread.getLooper().getQueue().removeOnFileDescriptorEventListener(tun.getFileDescriptor());
        try { tun.close(); } catch (IOException ignored) { }
        tun = null;
    }
    private synchronized void disconnect() {
        if (closed) return;
        closed = true;
        if (live.get() == this) live.clear();
        closeRoute();
    }
    @Override public void onRevoke() {
        stopped = "interrupted";
        disconnect();
        stopSelf();
    }
    @Override public void onDestroy() {
        disconnect();
        if (registered) cm.unregisterNetworkCallback(changes);
        if (sync != null) sync.close();
        if (io != null) io.post(() -> {
            resolver.close();
            thread.quitSafely();
        });
        if (!"failed".equals(stopped)) stopped = "interrupted";
        stopForeground(STOP_FOREGROUND_REMOVE);
        DeviceWorker.signal(this);
        super.onDestroy();
    }
}
