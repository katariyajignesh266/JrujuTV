package com.jrujutv.kids;

import android.os.Bundle;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.util.Objects;

final class ChromeRules {
    private static final String BLOCK = "URLBlocklist";
    private static final String ALLOW = "URLAllowlist";

    static void apply(DeviceInventory inventory, Vault vault, JSONObject rule) throws Exception {
        boolean allowlist = rule != null && "allowlist".equals(rule.optString("mode"));
        JSONArray domains = rule == null ? new JSONArray() : rule.optJSONArray("domains");
        if (domains == null) domains = new JSONArray();
        domains = new JSONArray(DomainPolicy.expanded(domains));
        boolean required = allowlist || domains.length() > 0;
        if (!required && !vault.data.has("chromeOwned")) return;
        if (!inventory.web) {
            if (!required && inventory.owner && !inventory.apps.containsKey(DeviceInventory.CHROME)) {
                // A disabled browser can retain its configuration. Attempt normal DPM cleanup.
            } else throw new UnsupportedOperationException("Managed Chrome 86 or later is required.");
        }
        Bundle current = inventory.dpm.getApplicationRestrictions(inventory.admin, DeviceInventory.CHROME);
        if (current == null) current = new Bundle();
        if (!vault.data.has("chromeOwned")) {
            if (current.containsKey(BLOCK) || current.containsKey(ALLOW))
                throw new IOException("Chrome already has managed URL rules. Ask the device administrator to review them.");
            vault.data.put("chromeOwned", true);
            vault.save();
        }
        String blocks = required ? (allowlist ? new JSONArray().put("*").toString() : domains.toString()) : null;
        String allows = required && allowlist ? domains.toString() : null;
        if (!Objects.equals(current.getString(BLOCK), blocks) || !Objects.equals(current.getString(ALLOW), allows)) {
            set(current, BLOCK, blocks); set(current, ALLOW, allows);
            inventory.dpm.setApplicationRestrictions(inventory.admin, DeviceInventory.CHROME, current);
        }
        Bundle actual = inventory.dpm.getApplicationRestrictions(inventory.admin, DeviceInventory.CHROME);
        if (actual == null) actual = new Bundle();
        if (!Objects.equals(actual.getString(BLOCK), blocks) || !Objects.equals(actual.getString(ALLOW), allows))
            throw new IOException("Android did not confirm the managed Chrome configuration.");
        if (!required) { vault.data.remove("chromeOwned"); vault.save(); }
    }
    private static void set(Bundle values, String key, String value) {
        if (value == null) values.remove(key); else values.putString(key, value);
    }
}
