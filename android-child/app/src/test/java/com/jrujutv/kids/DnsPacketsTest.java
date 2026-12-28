package com.jrujutv.kids;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;
import java.util.function.Consumer;

import static org.junit.Assert.*;

/** Exercise the actual IP endpoint, with the upstream and the TUN as the test boundaries. */
public class DnsPacketsTest {
    private static final byte[] V4 = { 10, 111, 0, 2 };
    private static final byte[] V6 = { (byte)0xfd, 91, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2 };
    private final List<byte[]> sent = new ArrayList<>();
    private final List<byte[]> lookups = new ArrayList<>();
    private final List<Consumer<byte[]>> completions = new ArrayList<>();
    private DomainPolicy.Rules rules = rules("blocklist", "youtube.com", "chatgpt.com");
    private final DnsPackets packets = new DnsPackets(V4, V6, 1500, h -> rules.permits(h),
        (query, finish) -> { lookups.add(query); completions.add(finish); }, sent::add);

    private static DomainPolicy.Rules rules(String mode, String... hosts) {
        try {
            return new DomainPolicy.Rules(new JSONObject().put("mode", mode)
                .put("domains", new JSONArray(Arrays.asList(hosts))));
        } catch (org.json.JSONException e) { throw new AssertionError(e); }
    }

    private static byte[] query(String name, int type, int udpSize) {
        ByteBuffer b = ByteBuffer.allocate(512);
        b.putInt(0x4d780120).putShort((short)1).putInt(0).putShort((short)(udpSize == 0 ? 0 : 1));
        for (String label : name.split("\\.")) {
            b.put((byte)label.length()).put(label.getBytes(StandardCharsets.US_ASCII));
        }
        b.put((byte)0).putShort((short)type).putShort((short)1);
        if (udpSize != 0) {
            b.put((byte)0).putShort((short)41).putShort((short)udpSize).putInt(0x8000).putShort((short)0);
        }
        return Arrays.copyOf(b.array(), b.position());
    }

    private static byte[] answered(byte[] query, int records) {
        // A response to a simple question without EDNS. Owner names use compression.
        ByteBuffer b = ByteBuffer.allocate(query.length + records * 16);
        b.put(query).putShort(2, (short)0x8180).putShort(6, (short)records);
        for (int i = 0; i < records; i++) {
            b.putShort((short)0xc00c).putInt(0x00010001).putInt(i == 1 ? 5 : 3600)
                .putShort((short)4).putInt(0xc0000201 + i);
        }
        return b.array();
    }

    private static ByteBuffer ip(boolean v6, int protocol, int length) {
        ByteBuffer b = ByteBuffer.allocate((v6 ? 40 : 20) + length);
        if (v6) {
            b.putInt(0x60000000).putShort((short)length).put((byte)protocol).put((byte)64);
            b.put(V6).put(V6).put(23, (byte)1);
        } else {
            b.putShort((short)0x4500).putShort((short)b.capacity()).putInt(0).put((byte)64)
                .put((byte)protocol).putShort((short)0).putInt(0x0a6f0001).put(V4);
        }
        return b.putShort((short)36507).putShort((short)53);
    }

    private static byte[] udp(boolean v6, byte[] payload) {
        return ip(v6, 17, payload.length + 8).putShort((short)(payload.length + 8))
            .putShort((short)0).put(payload).array();
    }

    private static byte[] tcp(boolean v6, int seq, int ack, int flags, byte... data) {
        return ip(v6, 6, data.length + 20).putInt(seq).putInt(ack).put((byte)0x50)
            .put((byte)flags).putShort((short)32768).putInt(0).put(data).array();
    }

    private void send(byte[] frame) { packets.accept(frame, frame.length); }

    private static void verifyChecksum(byte[] packet, int start, int end, int sum) {
        for (int i = start; i < end; i++) {
            sum += (packet[i] & 255) << ((i % 2 == 0) ? 8 : 0);
            sum = (sum & 65535) + (sum >>> 16);
        }
        assertEquals(65535, sum);
    }

    private static ByteBuffer transport(byte[] frame, boolean v6, int protocol) {
        int ip = v6 ? 40 : 20;
        ByteBuffer b = ByteBuffer.wrap(frame);
        assertTrue(frame.length <= 1500);
        assertEquals(v6 ? 6 : 4, b.get(0) >>> 4);
        assertEquals(protocol, b.get(v6 ? 6 : 9));
        assertEquals(frame.length - (v6 ? 40 : 0), b.getShort(v6 ? 4 : 2) & 65535);
        if (!v6) verifyChecksum(frame, 0, 20, 0);
        verifyChecksum(frame, v6 ? 8 : 12, frame.length, protocol + frame.length - ip);
        assertArrayEquals(v6 ? V6 : V4, Arrays.copyOfRange(frame, v6 ? 8 : 12, v6 ? 24 : 16));
        assertEquals(1, b.get(ip - 1));
        assertEquals(53, b.getShort(ip));
        assertEquals(36507, b.getShort(ip + 2) & 65535);
        b.position(ip);
        return b.slice();
    }

    private ByteBuffer udpResponse(boolean v6) {
        ByteBuffer b = transport(sent.remove(0), v6, 17);
        assertEquals(b.remaining(), b.getShort(4) & 65535);
        b.position(8);
        return b.slice();
    }

    @Test public void blockAcrossAddressesTypesAndAliasesWithoutSendingQueries() {
        for (boolean v6 : new boolean[]{false, true}) {
            for (String host : List.of("M.YouTube.COM", "youtu.be", "kids.youtube.com", "chatgpt.com")) {
                for (int type : new int[]{1, 28, 65}) {
                    byte[] q = query(host, type, 1232);
                    send(udp(v6, q));
                    ByteBuffer dns = udpResponse(v6);
                    assertEquals(0x4d788183, dns.getInt());
                    assertEquals(0, dns.getInt(6));
                    assertEquals(1, dns.getShort(10));
                    assertEquals(0x8000, dns.getInt(q.length - 6));
                    assertEquals(15, dns.getShort(q.length)); // Extended DNS error
                    assertEquals(15, dns.getShort(q.length + 4)); // Blocked
                    dns.position(q.length + 6);
                    assertTrue(StandardCharsets.UTF_8.decode(dns).toString().contains("your parent"));
                }
            }
        }
        assertTrue(lookups.isEmpty());
    }

    @Test public void unrelatedDomainStillResolvesAndTtlOnlyShortens() {
        byte[] q = query("notyoutube.com", 1, 0);
        byte[] frame = udp(false, q);
        send(frame);
        Arrays.fill(frame, (byte)0);
        assertArrayEquals(q, lookups.get(0));
        byte[] result = answered(q, 2);
        result[13] = 'N';
        completions.get(0).accept(result);
        ByteBuffer dns = udpResponse(false);
        assertEquals('n', dns.get(13));
        assertEquals(30, dns.getInt(q.length + 6));
        assertEquals(5, dns.getInt(q.length + 22));
        assertEquals(0xc0000202, dns.getInt(q.length + 28));
        assertEquals(3600, ByteBuffer.wrap(result).getInt(q.length + 6));
    }

    @Test public void ednsAdvertisedCapacityAllowsLargerAnswersAndPreservesFlags() {
        byte[] q = query("allowed.example", 1, 1232);
        byte[] a = answered(query("allowed.example", 1, 0), 50);
        byte[] edns = Arrays.copyOf(a, a.length + 11);
        edns[11] = 1;
        System.arraycopy(q, q.length - 11, edns, a.length, 11);
        send(udp(true, q));
        completions.get(0).accept(edns);
        ByteBuffer dns = udpResponse(true);
        assertEquals(50, dns.getShort(6));
        assertEquals(0x8000, dns.getInt(a.length + 5));
        assertEquals(1232, dns.getShort(a.length + 3));
    }

    @Test public void noLocalCacheAndRulesCheckedAgainOnCompletion() {
        byte[] q = query("chatgpt.com", 1, 0);
        send(udp(true, q));
        assertEquals(3, udpResponse(true).get(3) & 15);
        rules = rules("blocklist", "youtube.com");
        send(udp(true, q));
        completions.get(0).accept(answered(q, 1));
        assertEquals(0, udpResponse(true).get(3) & 15);
        send(udp(true, q));
        rules = rules("allowlist", "youtube.com");
        completions.get(1).accept(answered(q, 1));
        assertEquals(3, udpResponse(true).get(3) & 15);
        send(udp(true, query("m.youtube.com", 1, 0)));
        assertEquals(3, lookups.size());
    }

    @Test public void invalidResponsesAndTimeoutsGiveServfailOnlyOnce() {
        byte[] q = query("allowed.example", 1, 0);
        for (int index : new int[]{0, 2, 5, 13, q.length - 3, q.length, q.length + 11, -1}) {
            send(udp(false, q));
            byte[] result = answered(q, 1);
            if (index >= 0) result[index] ^= (byte)0x80;
            Consumer<byte[]> finish = completions.remove(0);
            finish.accept(index < 0 ? null : result);
            finish.accept(answered(q, 1));
            assertEquals(2, udpResponse(false).get(3) & 15);
            assertTrue(sent.isEmpty());
        }
    }

    @Test public void boundedPendingQueriesRecoverAfterTimeout() {
        byte[] frame = udp(false, query("allowed.example", 1, 0));
        for (int i = 0; i < 100; i++) send(frame);
        assertEquals(64, lookups.size());
        assertEquals(36, sent.size());
        for (Consumer<byte[]> finish : completions) finish.accept(null);
        send(frame);
        assertEquals(65, lookups.size());
    }

    @Test public void rejectNonDnsFragmentsAndMalformedQuestions() {
        for (boolean v6 : new boolean[]{false, true}) {
            byte[] valid = udp(v6, query("good.example", 1, 0));
            int ip = v6 ? 40 : 20;
            for (int index : new int[]{ip - 1, v6 ? 6 : 7, ip + 3, ip + 5, ip + 13, ip + 20}) {
                byte[] bad = valid.clone();
                bad[index] ^= (byte)0x80;
                send(bad);
            }
            for (int i = 0; i < valid.length; i++) send(Arrays.copyOf(valid, i));
            byte[] name = query("good.example", 1, 0);
            name[14] = '.';
            send(udp(v6, name));
        }
        assertTrue(lookups.isEmpty() && sent.isEmpty());
    }

    @Test public void udpTruncationThenTcpSegmentedQueryAndResponse() {
        for (boolean v6 : new boolean[]{false, true}) {
            byte[] q = query("allowed.example", 1, 0);
            byte[] result = answered(q, 100);
            send(udp(v6, q));
            completions.remove(0).accept(result);
            assertEquals(0x8380, udpResponse(v6).getShort(2) & 65535);
            send(tcp(v6, -2, 0, 2));
            ByteBuffer syn = transport(sent.remove(0), v6, 6);
            assertEquals(0x12, syn.get(13));
            assertEquals(-1, syn.getInt(8));
            int serverSeq = syn.getInt(4) + 1;
            send(tcp(v6, -1, serverSeq, 16, (byte)0));
            assertEquals(0, transport(sent.remove(0), v6, 6).getInt(8));
            send(tcp(v6, 0, serverSeq, 24, ByteBuffer.allocate(1 + q.length).put((byte)q.length).put(q).array()));
            assertEquals(1 + q.length, transport(sent.remove(0), v6, 6).getInt(8));
            completions.remove(0).accept(result);
            ByteBuffer received = ByteBuffer.allocate(result.length + 2);
            assertEquals(v6 ? 2 : 4, sent.size());
            while (!sent.isEmpty()) {
                ByteBuffer segment = transport(sent.remove(0), v6, 6);
                assertEquals(serverSeq + received.position(), segment.getInt(4));
                segment.position(20);
                received.put(segment);
            }
            assertEquals(result.length, received.getShort(0));
            assertEquals(100, received.getShort(8));
            assertEquals(received.capacity(), received.position());
            int next = serverSeq + received.position();
            send(tcp(v6, 1 + q.length, next, 17));
            assertEquals(16, transport(sent.remove(0), v6, 6).get(13));
            assertEquals(17, transport(sent.remove(0), v6, 6).get(13));
            send(tcp(v6, 2 + q.length, next + 1, 16));
            assertTrue(sent.isEmpty());
        }
    }

    @Test public void tcpHonorsLocalReceiverWindowAndNegotiatedMss() {
        byte[] syn = tcp(false, 100, 0, 2, (byte)2, (byte)4, (byte)1, (byte)44); // MSS 300
        syn[32] = 0x60;
        send(syn);
        int serverSeq = transport(sent.remove(0), false, 6).getInt(4) + 1;
        byte[] q = query("allowed.example", 1, 0);
        byte[] frame = tcp(false, 101, serverSeq, 24,
            ByteBuffer.allocate(2 + q.length).putShort((short)q.length).put(q).array());
        ByteBuffer.wrap(frame).putShort(34, (short)500);
        send(frame);
        assertEquals(16, transport(sent.remove(0), false, 6).get(13));
        byte[] answer = answered(q, 50);
        completions.get(0).accept(answer);
        assertEquals(2, sent.size());
        assertEquals(300, transport(sent.remove(0), false, 6).remaining() - 20);
        assertEquals(200, transport(sent.remove(0), false, 6).remaining() - 20);
        send(tcp(false, 103 + q.length, serverSeq + 500, 16));
        assertEquals(300, transport(sent.remove(0), false, 6).remaining() - 20);
        assertEquals(answer.length + 2 - 800, transport(sent.remove(0), false, 6).remaining() - 20);
    }

    @Test public void pipelinedTcpBlockedAndAllowedOnTheSameSocket() {
        send(tcp(false, 100, 0, 2));
        int serverSeq = transport(sent.remove(0), false, 6).getInt(4) + 1;
        byte[] blocked = query("M.youtube.com", 65, 0);
        byte[] allowed = query("allowed.example", 1, 0);
        ByteBuffer both = ByteBuffer.allocate(blocked.length + allowed.length + 4);
        both.putShort((short)blocked.length).put(blocked).putShort((short)allowed.length).put(allowed);
        send(tcp(false, 101, serverSeq, 24, both.array()));
        assertEquals(16, transport(sent.remove(0), false, 6).get(13));
        assertEquals(3, transport(sent.remove(0), false, 6).get(25) & 15);
        assertEquals(1, lookups.size());
        assertArrayEquals(allowed, lookups.get(0));
        completions.remove(0).accept(answered(allowed, 1));
        assertEquals(0, transport(sent.remove(0), false, 6).get(25) & 15);
    }

    @Test public void malformedLengthsAndRecordCountsRemainBounded() {
        Random rng = new Random(5328);
        byte[] q = query("example.com", 1, 0);
        DnsQuestion question = DnsQuestion.parse(q);
        assertNotNull(question);
        for (int i = 0; i < 2000; i++) {
            byte[] noise = new byte[rng.nextInt(1800)];
            rng.nextBytes(noise);
            send(noise);
            send(udp(i % 2 == 0, noise));
            byte[] reply = Arrays.copyOf(answered(q, 1), q.length + noise.length);
            System.arraycopy(noise, 0, reply, q.length, noise.length);
            assertNotNull(question.answer(reply, 0));
        }
    }
}
