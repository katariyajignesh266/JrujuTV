package com.jrujutv.kids;

import java.net.IDN;
import java.net.URI;
import java.util.Locale;
import java.util.LinkedHashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

final class DomainPolicy {
    // Stored hosts are already ASCII. Keep legacy subdomain-only entries scoped as saved.
    static Set<String> expanded(JSONArray domains) {
        Set<String> hosts = new LinkedHashSet<>();
        for (int i = 0; i < domains.length(); i++) hosts.add(domains.optString(i));
        if (hosts.contains("youtube.com")) {
            hosts.add("youtu.be");
            hosts.add("youtube-nocookie.com");
        }
        return hosts;
    }

    /** Immutable read snapshot shared by DNS and the restricted browser. */
    static final class Rules {
        private final Set<String> hosts;
        private final boolean allowOnly;
        Rules(JSONObject web) {
            if (web == null || web.optJSONArray("domains") == null ||
                !("allowlist".equals(web.optString("mode")) || "blocklist".equals(web.optString("mode"))))
                throw new IllegalArgumentException("Missing website policy");
            hosts = expanded(web.optJSONArray("domains"));
            allowOnly = "allowlist".equals(web.optString("mode"));
        }
        boolean sameAs(Rules other) {
            return other != null && allowOnly == other.allowOnly && hosts.equals(other.hosts);
        }
        boolean permits(String host) {
            String name = host.toLowerCase(Locale.ROOT);
            if (name.endsWith(".")) name = name.substring(0, name.length() - 1);
            while (!hosts.contains(name)) {
                int dot = name.indexOf('.');
                if (dot < 0) return !allowOnly;
                name = name.substring(dot + 1);
            }
            return allowOnly;
        }
    }

    static String normalize(String url) {
        try {
            URI uri = new URI(url);
            String authority = uri.getRawAuthority();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.isOpaque() || authority == null
                || authority.contains("@") || authority.contains("%") || authority.contains("\\")) return null;
            String host = IDN.toASCII(authority.replaceFirst(":443$", ""), IDN.USE_STD3_ASCII_RULES)
                .toLowerCase(Locale.ROOT).replaceFirst("\\.$", "");
            if (host.length() > 253 || !host.matches("([a-z0-9-]+\\.)+[a-z][a-z0-9-]*")) return null;
            return "https://" + host + url.substring(url.indexOf("//") + 2 + authority.length());
        } catch (Exception invalid) { return null; }
    }
    static boolean permits(JSONObject policy, String url) {
        String canonical = normalize(url);
        if (canonical == null || policy == null) return false;
        String host = URI.create(canonical).getHost();
        JSONObject web = policy.optJSONObject("web");
        if (host == null || web == null) return false;
        try { return new Rules(web).permits(host); }
        catch (IllegalArgumentException invalid) { return false; }
    }
}
