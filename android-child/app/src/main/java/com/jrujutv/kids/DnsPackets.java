package com.jrujutv.kids;

import java.security.SecureRandom;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.function.Predicate;

import static com.jrujutv.kids.DnsQuestion.get;
import static com.jrujutv.kids.DnsQuestion.put;

/** Per-tunnel endpoint for Android's two virtual DNS addresses. No IP forwarding. */
final class DnsPackets {
    interface Upstream {
        /** Schedule a lookup and return immediately. Complete with null on failure or timeout. */
        void resolve(byte[] query, Consumer<byte[]> completion);
    }

    private static final int TCP = 6, UDP = 17, DNS = 53;
    private static final int FIN = 1, SYN = 2, RST = 4, PSH = 8, ACK = 16;
    private static final int MAX_IN_FLIGHT = 64, MAX_CONNECTIONS = 32;
    private final byte[] dns4, dns6;
    private final int mtu;
    private final Predicate<String> permits;
    private final Upstream upstream;
    private final Consumer<byte[]> emit;
    private final AtomicInteger pending = new AtomicInteger();
    private final Map<Peer, Connection> connections = new HashMap<>();
    private final SecureRandom sequence = new SecureRandom();

    DnsPackets(byte[] dns4, byte[] dns6, int mtu, Predicate<String> permits,
               Upstream upstream, Consumer<byte[]> emit) {
        if (dns4.length != 4 || dns6.length != 16 || mtu < 1280 || mtu > 65535)
            throw new IllegalArgumentException("Invalid DNS tunnel addresses or MTU");
        this.dns4 = dns4.clone();
        this.dns6 = dns6.clone();
        this.mtu = mtu;
        this.permits = permits;
        this.upstream = upstream;
        this.emit = emit;
    }

    /** packet belongs to the TUN reader and can be reused as soon as this returns. */
    void accept(byte[] packet, int length) {
        if (length < 20 || length > mtu || length > packet.length) return;
        byte[] server;
        int header, protocol, source;
        switch ((packet[0] & 255) >>> 4) {
            case 4:
                header = (packet[0] & 15) * 4;
                // A normal DNS request fits the TUN MTU. Never interpret IP fragments.
                if (header < 20 || get(packet, 2) != length || (get(packet, 6) & 0xbfff) != 0) return;
                server = dns4;
                protocol = packet[9] & 255;
                source = 12;
                break;
            case 6:
                header = 40;
                if (get(packet, 4) + header != length) return;
                server = dns6;
                protocol = packet[6] & 255;
                source = 8;
                break;
            default: return;
        }
        if (header + 8 > length || (protocol != TCP && protocol != UDP) ||
            get(packet, header + 2) != DNS || get(packet, header) == 0) return;
        for (int i = 0; i < server.length; i++) {
            if (packet[source + server.length + i] != server[i]) return;
        }
        Peer peer = new Peer(server, Arrays.copyOfRange(packet, source, source + server.length),
            get(packet, header));
        if (protocol == UDP) {
            if (header + get(packet, header + 4) != length) return;
            resolve(Arrays.copyOfRange(packet, header + 8, length), mtu - peer.ip - 8, reply -> {
                if (reply == null) return;
                byte[] frame = peer.frame(UDP, reply.length + 8);
                put(frame, peer.ip + 4, reply.length + 8);
                System.arraycopy(reply, 0, frame, peer.ip + 8, reply.length);
                peer.send(frame, UDP);
            });
        } else {
            receiveTcp(peer, packet, header, length);
        }
    }

    private void resolve(byte[] payload, int udpCapacity, Consumer<byte[]> reply) {
        DnsQuestion question = DnsQuestion.parse(payload);
        if (question == null) { reply.accept(null); return; }
        if (!permits.test(question.host)) {
            reply.accept(question.local(DnsQuestion.BLOCKED));
            return;
        }
        if (pending.incrementAndGet() > MAX_IN_FLIGHT) {
            pending.decrementAndGet();
            reply.accept(question.local(DnsQuestion.SERVFAIL));
            return;
        }
        AtomicBoolean completed = new AtomicBoolean();
        Consumer<byte[]> finish = answer -> {
            if (!completed.compareAndSet(false, true)) return;
            pending.decrementAndGet();
            // The policy may have changed while the lookup was in flight.
            reply.accept(permits.test(question.host) ? question.answer(answer, udpCapacity)
                : question.local(DnsQuestion.BLOCKED));
        };
        try { upstream.resolve(payload, finish); }
        catch (RuntimeException unavailable) { finish.accept(null); }
    }

    private final class Peer {
        final byte[] server, client;
        final int port, ip;

        Peer(byte[] server, byte[] client, int port) {
            this.server = server;
            this.client = client;
            this.port = port;
            ip = server.length == 4 ? 20 : 40;
        }

        @Override public int hashCode() { return 31 * port + Arrays.hashCode(client); }
        @Override public boolean equals(Object obj) {
            return obj instanceof Peer && port == ((Peer)obj).port && Arrays.equals(client, ((Peer)obj).client);
        }

        byte[] frame(int protocol, int size) {
            byte[] frame = new byte[ip + size];
            System.arraycopy(server, 0, frame, ip - server.length * 2, server.length);
            System.arraycopy(client, 0, frame, ip - client.length, client.length);
            if (ip == 20) {
                frame[0] = 0x45;
                put(frame, 2, frame.length);
                put(frame, 6, 0x4000);
                frame[8] = 64;
                frame[9] = (byte)protocol;
                put(frame, 10, ~sum(frame, 0, ip, 0));
            } else {
                frame[0] = 0x60;
                put(frame, 4, size);
                frame[6] = (byte)protocol;
                frame[7] = 64;
            }
            put(frame, ip, DNS);
            put(frame, ip + 2, port);
            return frame;
        }

        void send(byte[] frame, int protocol) {
            // The pseudoheader consists of the two addresses, length and protocol.
            int start = ip - server.length * 2;
            int check = ~sum(frame, start, frame.length, frame.length - ip + protocol) & 0xffff;
            if (protocol == UDP && check == 0) check = 0xffff;
            put(frame, ip + (protocol == UDP ? 6 : 16), check);
            emit.accept(frame);
        }
    }

    private static int sum(byte[] bytes, int start, int end, int initial) {
        long total = initial;
        while (start + 1 < end) {
            total += get(bytes, start);
            start += 2;
        }
        if (start < end) total += (bytes[start] & 255) << 8;
        while (total > 0xffff) total = (total & 0xffff) + (total >>> 16);
        return (int)total;
    }

    // TCP fallback is limited to local Android clients on the TUN. No remote
    // TCP sockets or general-purpose packet routing are involved here.
    private synchronized void receiveTcp(Peer peer, byte[] p, int offset, int length) {
        if (offset + 20 > length) return;
        int data = offset + ((p[offset + 12] & 0xf0) >>> 2);
        if (data < offset + 20 || data > length) return;
        int flags = p[offset + 13] & 255;
        int seq = (get(p, offset + 4) << 16) | get(p, offset + 6);
        int ack = (get(p, offset + 8) << 16) | get(p, offset + 10);
        long now = System.nanoTime();
        connections.values().removeIf(c -> now - c.last > 30_000_000_000L);
        Connection c = connections.get(peer);
        if ((flags & RST) != 0) {
            connections.remove(peer);
            return;
        }
        if ((flags & SYN) != 0) {
            if ((flags & (ACK | FIN)) != 0) return;
            if (c == null || c.rx != seq + 1 || c.established) {
                if (c == null && connections.size() >= MAX_CONNECTIONS) return;
                c = new Connection(peer, seq + 1, sequence.nextInt());
                if (!c.readOptions(p, offset + 20, data)) return;
                connections.put(peer, c);
            }
            c.segment(SYN | ACK, null, 0, 0);
            return;
        }
        if ((flags & ACK) == 0) return;
        if (c == null) {
            new Connection(peer, seq, ack).segment(RST, null, 0, 0);
            return;
        }
        if (ack - c.tx > 0 || ack - c.tx < -65535 || (!c.established && ack != c.tx)) return;
        c.established = true;
        c.last = now;
        if (c.finSent && seq == c.rx && ack == c.tx) {
            connections.remove(peer);
            return;
        }
        if (seq != c.rx || c.finSent) {
            c.segment(ACK, null, 0, 0);
            return;
        }
        c.windowEnd = ack + get(p, offset + 14);
        if (c.unsent.length > 0) c.flush();
        if (c.closed) return;
        boolean fin = (flags & FIN) != 0;
        if (!fin && data == length) return;
        c.rx += length - data + (fin ? 1 : 0);
        c.segment(ACK, null, 0, 0);
        if (data < length) c.consume(p, data, length);
        if (fin) {
            c.closed = true;
            c.finish();
        }
    }

    private final class Connection {
        final Peer peer;
        long last = System.nanoTime();
        int rx, tx, waiting, mss, windowEnd;
        boolean established, closed, finSent;
        byte[] partial = new byte[0];
        byte[] unsent = new byte[0];

        Connection(Peer peer, int rx, int tx) {
            this.peer = peer;
            this.rx = rx;
            this.tx = tx;
            this.mss = peer.ip == 20 ? 536 : 1220;
        }

        boolean readOptions(byte[] p, int i, int end) {
            while (i < end) {
                int kind = p[i++] & 255;
                if (kind == 0) break;
                if (kind == 1) continue;
                if (i == end) return false;
                int length = p[i++] & 255;
                if (length < 2 || i + length - 2 > end) return false;
                if (kind == 2) {
                    if (length != 4 || get(p, i) < 256) return false;
                    mss = Math.min(get(p, i), mtu - peer.ip - 20);
                }
                i += length - 2;
            }
            return true;
        }

        void consume(byte[] p, int from, int to) {
            byte[] bytes = Arrays.copyOf(partial, partial.length + to - from);
            System.arraycopy(p, from, bytes, partial.length, to - from);
            int at = 0;
            while (at + 2 <= bytes.length) {
                int size = get(bytes, at);
                if (size < 17 || size > DnsQuestion.MAX_QUERY || waiting >= 8) { reset(); return; }
                if (at + 2 + size > bytes.length) break;
                waiting++;
                resolve(Arrays.copyOfRange(bytes, at + 2, at + 2 + size), 0, this::answer);
                if (connections.get(peer) != this) return;
                at += 2 + size;
            }
            // Retain only the unfinished frame, never a list of previous lookups.
            partial = Arrays.copyOfRange(bytes, at, bytes.length);
        }

        void answer(byte[] dns) {
            synchronized (DnsPackets.this) {
                if (connections.get(peer) != this) return;
                if (dns == null || unsent.length + dns.length > 65535) { reset(); return; }
                waiting--;
                int start = unsent.length;
                unsent = Arrays.copyOf(unsent, start + 2 + dns.length);
                put(unsent, start, dns.length);
                System.arraycopy(dns, 0, unsent, start + 2, dns.length);
                flush();
            }
        }

        void flush() {
            int pos = 0;
            while (pos < unsent.length && windowEnd - tx > 0) {
                int count = Math.min(Math.min(mss, windowEnd - tx), unsent.length - pos);
                segment(ACK | (pos + count == unsent.length ? PSH : 0), unsent, pos, count);
                pos += count;
                tx += count;
            }
            if (pos > 0) unsent = Arrays.copyOfRange(unsent, pos, unsent.length);
            finish();
        }

        void finish() {
            if (closed && waiting == 0 && unsent.length == 0 && !finSent && connections.get(peer) == this) {
                segment(FIN | ACK, null, 0, 0);
                tx++;
                finSent = true;
            }
        }

        void reset() {
            connections.remove(peer);
            segment(RST | ACK, null, 0, 0);
        }

        void segment(int flags, byte[] bytes, int from, int count) {
            boolean syn = (flags & SYN) != 0;
            int header = syn ? 24 : 20;
            int ip = peer.ip;
            byte[] frame = peer.frame(TCP, header + count);
            int seq = syn ? tx - 1 : tx;
            put(frame, ip + 4, seq >>> 16); put(frame, ip + 6, seq);
            if ((flags & ACK) != 0) {
                put(frame, ip + 8, rx >>> 16); put(frame, ip + 10, rx);
            }
            frame[ip + 12] = (byte)(header << 2);
            frame[ip + 13] = (byte)flags;
            put(frame, ip + 14, 16384);
            if (syn) {
                put(frame, ip + 20, 0x0204); // MSS
                put(frame, ip + 22, mtu - ip - 20);
            }
            if (count != 0) System.arraycopy(bytes, from, frame, ip + header, count);
            peer.send(frame, TCP);
        }
    }
}
