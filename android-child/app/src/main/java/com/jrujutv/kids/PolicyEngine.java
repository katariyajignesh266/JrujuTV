package com.jrujutv.kids;

import android.content.pm.PackageManager;
import org.json.JSONArray;
import org.json.JSONObject;
import java.time.*;
import java.util.*;

final class PolicyEngine {
    final DeviceInventory inventory;
    final Vault vault;
    final JSONObject actual = new JSONObject();
    String status = "applied";
    String reason = "";

    PolicyEngine(DeviceInventory inventory, Vault vault) { this.inventory = inventory; this.vault = vault; }
    static Set<String> strings(JSONArray list) throws Exception {
        Set<String> set = new TreeSet<>();
        if (list != null) for (int i = 0; i < list.length(); i++) set.add(list.getString(i));
        return set;
    }
    void problem(String state, String detail) {
        if ("applied".equals(status)) { status = state; reason = detail; }
    }
    void apply(JSONObject policy, ZonedDateTime now, Map<String, Long> usage) throws Exception {
        Set<String> wanted = strings(policy.optJSONArray("blocked"));
        if (policy.optBoolean("kiosk")) {
            if (inventory.owner) wanted.addAll(inventory.entertainmentPackages());
            else problem("permission_required", "JrujuTV Only Mode requires a fully managed device.");
        }
        JSONArray schedules = policy.optJSONArray("schedules");
        if (schedules != null) for (int i = 0; i < schedules.length(); i++) {
            JSONObject schedule = schedules.getJSONObject(i);
            if (!schedule.getBoolean("enabled")) continue;
            Set<Integer> days = new HashSet<>();
            JSONArray sequence = schedule.getJSONArray("days");
            for (int j = 0; j < sequence.length(); j++) days.add(sequence.getInt(j));
            if (TimeRules.active(days, LocalTime.parse(schedule.getString("start")), LocalTime.parse(schedule.getString("end")), now))
                wanted.addAll(strings(schedule.getJSONArray("packages")));
        }
        JSONObject limits = policy.optJSONObject("limits");
        if (limits != null) {
            Iterator<String> keys = limits.keys();
            while (keys.hasNext()) {
                String pkg = keys.next();
                if (!inventory.usage) { problem("permission_required", "Android usage access is required for daily limits."); continue; }
                if (usage.getOrDefault(pkg, 0L) >= 60L * limits.getInt(pkg)) wanted.add(pkg);
            }
        }
        JSONObject overrides = policy.optJSONObject("overrides");
        if (overrides != null) for (Iterator<String> it = overrides.keys(); it.hasNext();) {
            String pkg = it.next();
            if (OffsetDateTime.parse(overrides.getString(pkg)).toInstant().isAfter(now.toInstant())) wanted.remove(pkg);
        }
        Set<String> owned = strings(vault.data.optJSONArray("owned"));
        Set<String> packages = new TreeSet<>(owned);
        packages.addAll(wanted);
        for (String pkg : packages) {
            boolean block = wanted.contains(pkg);
            if (!inventory.owner) { problem("permission_required", "Fully managed Device Owner provisioning is required."); continue; }
            try {
                boolean before = inventory.suspended(pkg);
                if (block && !inventory.blockable(pkg)) {
                    problem("unsupported", "Protected or unavailable application: " + pkg);
                    block = false; // Release any suspension we previously placed on a now-essential app.
                }
                if (block && before && !owned.contains(pkg)) {
                    actual.put(pkg, true);
                    problem("unsupported", "Another administrator controls suspension of " + pkg);
                    continue;
                }
                if (block && !owned.contains(pkg)) { owned.add(pkg); saveOwned(owned); }
                if (before != block && (block || owned.contains(pkg))) {
                    String[] failed = inventory.dpm.setPackagesSuspended(inventory.admin, new String[]{pkg}, block);
                    if (failed.length > 0) problem("failed", "Android declined suspension change for " + pkg);
                }
                boolean verified = inventory.suspended(pkg);
                actual.put(pkg, verified);
                if (verified != block) problem("failed", "Android could not confirm the requested state for " + pkg);
                if (!verified && !block && owned.remove(pkg)) saveOwned(owned);
            } catch (PackageManager.NameNotFoundException e) {
                if (block) problem("unsupported", "Application is no longer installed: " + pkg);
                if (owned.remove(pkg)) saveOwned(owned);
            } catch (SecurityException e) {
                problem("permission_required", "Device management authority was lost.");
            } catch (IllegalArgumentException | IllegalStateException e) {
                problem("failed", "Android rejected a restriction change for " + pkg);
            }
        }
        for (String pkg : inventory.apps.keySet()) {
            try { actual.put(pkg, inventory.suspended(pkg)); } catch (PackageManager.NameNotFoundException ignored) { }
        }
        try { ChromeRules.apply(inventory, vault, policy.optJSONObject("web")); }
        catch (UnsupportedOperationException e) { problem("unsupported", e.getMessage()); }
        catch (SecurityException e) { problem("permission_required", "Chrome management permission is required."); }
        catch (Exception e) { problem("failed", "Android could not verify the Chrome URL settings."); }
    }
    private void saveOwned(Set<String> owned) throws Exception {
        vault.data.put("owned", new JSONArray(owned));
        vault.save();
    }
}
