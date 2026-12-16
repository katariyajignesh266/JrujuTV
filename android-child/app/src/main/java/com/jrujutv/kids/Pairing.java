package com.jrujutv.kids;

import java.util.Locale;
import java.util.regex.Pattern;

/** Text only. Scans never dispatch intents, install apps, or request administrative authority. */
final class Pairing {
    private static final String PREFIX = "JRUJUTV:PAIR:1:";
    private static final Pattern ORDINARY = Pattern.compile("[A-F0-9]{12}");
    static String scan(String raw) {
        if (raw == null || !raw.startsWith(PREFIX) || !ORDINARY.matcher(raw.substring(PREFIX.length())).matches())
            throw new IllegalArgumentException("Scan the one-time family pairing QR only.");
        return raw.substring(PREFIX.length());
    }
    static String manual(String raw) {
        String code = raw.trim().toUpperCase(Locale.ROOT);
        if (!ORDINARY.matcher(code).matches()) throw new IllegalArgumentException("Enter the 12-character pairing code.");
        return code;
    }
    static boolean managed(String raw) { return raw != null && raw.matches("[A-F0-9]{64}"); }
}
