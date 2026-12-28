package com.jrujutv.kids;

import android.net.ConnectivityManager;
import android.net.DnsResolver;
import android.net.LinkProperties;
import android.net.Network;
import android.net.VpnService;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.Handler;
import androidx.annotation.RequiresApi;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.*;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.*;
import java.util.function.Consumer;

/** Resolves permitted questions on Android's underlying network. No third-party resolver,
 * traffic logs, DNS history, persisted cache, or fallback from encrypted to plain DNS. */
final class NetworkDns implements AutoCloseable {
    private final Handler io;
    private final VpnService vpn;
    private final ConnectivityManager connectivity;
    private final Set<CancellationSignal> pending = new HashSet<>();
    private final ThreadPoolExecutor legacy = new ThreadPoolExecutor(8, 8, 20, TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(64));
    private boolean closed;

    NetworkDns(VpnService vpn, Handler io) {
        this.vpn = vpn;
        this.io = io;
        connectivity = vpn.getSystemService(ConnectivityManager.class);
        legacy.allowCoreThreadTimeOut(true);
    }

    // All entries and completions run on the tunnel handler, including timeouts.
    void resolve(Network network, byte[] query, Consumer<byte[]> reply) {
        if (closed || network == null) { reply.accept(null); return; }
        CancellationSignal cancel = new CancellationSignal();
        pending.add(cancel);
        Runnable timeout = () -> {
            if (pending.remove(cancel)) {
                cancel.cancel();
                reply.accept(null);
            }
        };
        io.postDelayed(timeout, 6500);
        Consumer<byte[]> complete = answer -> {
            if (!pending.remove(cancel)) return;
            io.removeCallbacks(timeout);
            if (answer != null && answer.length >= 12) {
                // The system resolver can replace the original transaction ID.
                answer[0] = query[0];
                answer[1] = query[1];
            }
            reply.accept(answer);
        };
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                platform(network, query, cancel, complete);
            } else {
                legacy.execute(() -> {
                    if (cancel.isCanceled()) return;
                    byte[] result = null;
                    try { result = exchange(network, query, cancel); }
                    catch (IOException | RuntimeException unavailable) { /* signal a transient DNS failure */ }
                    byte[] answer = result;
                    io.post(() -> complete.accept(answer));
                });
            }
        } catch (RuntimeException unavailable) { complete.accept(null); }
    }

    @RequiresApi(29)
    private void platform(Network network, byte[] query, CancellationSignal cancel, Consumer<byte[]> complete) {
        DnsResolver.getInstance().rawQuery(network, query, DnsResolver.FLAG_EMPTY, io::post, cancel,
            new DnsResolver.Callback<byte[]>() {
                @Override public void onAnswer(byte[] answer, int rcode) { complete.accept(answer); }
                @Override public void onError(DnsResolver.DnsException error) { complete.accept(null); }
            });
    }

    // Android 9 has no rawQuery API. Bind to the selected network and its own DNS servers.
    private byte[] exchange(Network network, byte[] query, CancellationSignal cancel) throws IOException {
        LinkProperties link = connectivity.getLinkProperties(network);
        if (link == null || link.isPrivateDnsActive() || link.getPrivateDnsServerName() != null) return null;
        for (InetAddress server : link.getDnsServers()) {
            if (cancel.isCanceled()) return null;
            InetSocketAddress target = new InetSocketAddress(server, 53);
            try (DatagramSocket udp = new DatagramSocket()) {
                if (!vpn.protect(udp)) return null;
                network.bindSocket(udp);
                udp.connect(target);
                udp.setSoTimeout(1600);
                udp.send(new DatagramPacket(query, query.length));
                DatagramPacket response = new DatagramPacket(new byte[65535], 65535);
                udp.receive(response);
                if (response.getLength() < 12 || !matches(query, response.getData())) continue;
                if ((response.getData()[2] & 2) == 0) return Arrays.copyOf(response.getData(), response.getLength());
                try (Socket tcp = new Socket()) {
                    if (!vpn.protect(tcp)) return null;
                    network.bindSocket(tcp);
                    tcp.connect(target, 1500);
                    tcp.setSoTimeout(1500);
                    DataOutputStream out = new DataOutputStream(tcp.getOutputStream());
                    out.writeShort(query.length);
                    out.write(query);
                    DataInputStream in = new DataInputStream(tcp.getInputStream());
                    byte[] bytes = new byte[in.readUnsignedShort()];
                    in.readFully(bytes);
                    if (bytes.length >= 12 && matches(query, bytes)) return bytes;
                }
            } catch (IOException unavailable) { /* try the next network-provided server */ }
        }
        return null;
    }

    private static boolean matches(byte[] query, byte[] response) {
        return response[0] == query[0] && response[1] == query[1];
    }
    @Override public void close() {
        closed = true;
        for (CancellationSignal signal : pending) signal.cancel();
        pending.clear();
        legacy.shutdownNow();
    }
}
