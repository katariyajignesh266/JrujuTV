package com.jrujutv.kids;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** A single ordinary Internet DNS question. Exists only for a pending lookup. */
final class DnsQuestion {
    static final int MAX_QUERY = 8192;
    static final int SERVFAIL = 2, BLOCKED = 3;
    private static final int TRUNCATED = 0x0200;
    private static final int QUERY_FLAGS = 0x0130; // RD, AD and CD
    private static final int TTL_SECONDS = 30;
    private static final byte[] EXPLANATION =
        "This website has been blocked by your parent.".getBytes(StandardCharsets.UTF_8);

    final String host;
    private final byte[] query;
    private final int end;
    private final int edns;

    private DnsQuestion(String host, byte[] query, int end, int edns) {
        this.host = host;
        this.query = query;
        this.end = end;
        this.edns = edns;
    }

    static int get(byte[] b, int offset) {
        return ((b[offset] & 255) << 8) | (b[offset + 1] & 255);
    }

    static void put(byte[] b, int offset, int value) {
        b[offset] = (byte)(value >>> 8);
        b[offset + 1] = (byte)value;
    }

    static DnsQuestion parse(byte[] q) {
        // No updates, replies, multiple questions or extra resource records.
        if (q.length < 17 || q.length > MAX_QUERY || (get(q, 2) & ~QUERY_FLAGS) != 0 ||
            get(q, 4) != 1 || get(q, 6) != 0 || get(q, 8) != 0 || get(q, 10) > 1) return null;
        StringBuilder name = new StringBuilder();
        int i = 12;
        while (true) {
            if (i >= q.length || i - 12 >= 255) return null;
            int length = q[i++] & 255;
            if (length == 0) break;
            // No earlier names exist for a compression pointer in the first question.
            if (length > 63 || i + length > q.length) return null;
            if (name.length() > 0) name.append('.');
            for (int j = 0; j < length; j++) {
                int c = q[i++] & 255;
                if (c <= 32 || c >= 127 || c == '.') return null;
                name.append((char)c);
            }
        }
        if (i + 4 > q.length || get(q, i) == 0 || get(q, i + 2) != 1) return null;
        i += 4;
        int edns = 0;
        if (get(q, 10) == 1) {
            if (i + 11 > q.length || q[i] != 0 || get(q, i + 1) != 41 ||
                i + 11 + get(q, i + 9) != q.length) return null;
            edns = Math.max(512, get(q, i + 3));
        } else if (i != q.length) return null;
        return new DnsQuestion(name.toString().toLowerCase(Locale.ROOT), q, i, edns);
    }

    // No SOA in the synthetic negative answer, so resolvers should not cache
    // the block (RFC 2308). EDNS clients can display RFC 8914's Blocked reason.
    byte[] local(int result) {
        int options = result == BLOCKED ? 6 + EXPLANATION.length : 0;
        byte[] reply = new byte[end + (edns == 0 ? 0 : 11 + options)];
        System.arraycopy(query, 0, reply, 0, end);
        put(reply, 2, 0x8080 | (get(query, 2) & 0x0110) | result);
        if (edns != 0) {
            put(reply, end + 1, 41);
            put(reply, end + 3, 1232);
            reply[end + 7] = (byte)(query[end + 7] & 0x80); // copy DO
            put(reply, end + 9, options);
            if (options > 0) {
                put(reply, end + 11, 15); // Extended DNS Error
                put(reply, end + 13, 2 + EXPLANATION.length);
                put(reply, end + 15, 15); // Blocked
                System.arraycopy(EXPLANATION, 0, reply, end + 17, EXPLANATION.length);
            }
        }
        return reply;
    }

    byte[] answer(byte[] upstream, int udpCapacity) {
        if (upstream == null || upstream.length < end || upstream.length > 65535 ||
            get(upstream, 0) != get(query, 0) || (get(upstream, 2) & 0xf800) != 0x8000 ||
            get(upstream, 4) != 1 || get(upstream, end - 4) != get(query, end - 4) ||
            get(upstream, end - 2) != 1) return local(SERVFAIL);
        // Compare labels as well as text, accepting resolver case normalization.
        for (int i = 12; i < end - 4; i++) {
            if (query[i] == upstream[i]) continue;
            int lower = query[i] | 32;
            if (lower < 'a' || lower > 'z' || lower != (upstream[i] | 32)) return local(SERVFAIL);
        }
        int limit = Math.min(udpCapacity, edns == 0 ? 512 : edns);
        if (udpCapacity > 0 && (upstream.length > limit || (get(upstream, 2) & TRUNCATED) != 0))
            return local(TRUNCATED);
        byte[] reply = upstream.clone();
        System.arraycopy(query, 12, reply, 12, end - 12);
        // Bound platform cache lifetimes after a policy change. Leave the OPT
        // flags and DNSSEC signature data intact. Never increase a shorter TTL.
        int count = get(reply, 6) + get(reply, 8) + get(reply, 10);
        int at = end;
        for (int i = 0; i < count; i++) {
            at = skipName(reply, at);
            if (at < 0 || at + 10 > reply.length) return local(SERVFAIL);
            int type = get(reply, at);
            if (type != 41 && type != 250 &&
                    (get(reply, at + 4) != 0 || get(reply, at + 6) > TTL_SECONDS)) {
                put(reply, at + 4, 0);
                put(reply, at + 6, TTL_SECONDS);
            }
            at += 10 + get(reply, at + 8);
        }
        return at == reply.length ? reply : local(SERVFAIL);
    }

    private static int skipName(byte[] bytes, int start) {
        int i = start;
        while (i < bytes.length && i - start < 255) {
            int size = bytes[i++] & 255;
            if (size == 0) return i;
            if ((size & 0xc0) == 0xc0 && i < bytes.length) {
                int pointer = get(bytes, i - 1) & 0x3fff;
                return pointer >= 12 && pointer < start ? i + 1 : -1;
            }
            if (size > 63) return -1;
            i += size;
        }
        return -1;
    }
}
