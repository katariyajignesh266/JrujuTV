package com.jrujutv.kids;

import java.net.IDN;
import java.net.URI;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

final class DomainPolicy {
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
        JSONArray domains = web.optJSONArray("domains");
        boolean matched = false;
        if (domains == null) return false;
        for (int i = 0; i < domains.length(); i++) {
            String domain = domains.optString(i);
            if (host.equals(domain) || host.endsWith("." + domain)) { matched = true; break; }
        }
        return "allowlist".equals(web.optString("mode")) ? matched : "blocklist".equals(web.optString("mode")) && !matched;
    }
}
