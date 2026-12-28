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
    FamilyRules rules;
    final Map<String, String> gated = new TreeMap<>();
    final JSONObject explanations = new JSONObject();

    static Set<String> strings(JSONArray list) throws Exception { return FamilyRules.strings(list); }
    void problem(String state, String detail) {
        if ("applied".equals(status)) { status = state; reason = detail; }
    }
    void apply(JSONObject policy, ZonedDateTime now, Map<String, Long> usage) throws Exception {
        Set<String> entertainment = policy.optBoolean("kiosk") ? inventory.entertainmentPackages() : Collections.emptySet();
        rules = new FamilyRules(policy, now, usage, inventory.usage, entertainment);
        if (rules.usageMissing) problem("permission_required", "Usage sharing and Android Usage Access are needed for daily limits.");
        Set<String> eligible = new TreeSet<>();
        for (String pkg : rules.reasons.keySet()) {
            if (inventory.blockable(pkg)) {
                eligible.add(pkg);
                explanations.put(pkg, rules.explain(pkg));
            } else problem("unsupported", "Protected or unavailable app: " + pkg);
        }
        if (inventory.owner) {
            applyManaged(eligible);
        } else {
            if (!strings(vault.data.optJSONArray("owned")).isEmpty() || vault.data.has("chromeOwned"))
                problem("permission_required", "The previous managed restrictions need administrator review.");
            if (inventory.gate()) {
                for (String pkg : eligible) gated.put(pkg, rules.explain(pkg));
                if (!FamilyGate.install(inventory.context, vault.data.optInt("version"), gated)) {
                    gated.clear();
                    problem("permission_required", "Enhanced protection is unavailable. Check Android permissions.");
                }
            } else if (!rules.requiresRestriction.isEmpty() || policy.optBoolean("kiosk")) {
                problem("permission_required", "App restriction screens are off. Check Enhanced setup and Android permissions.");
            } else if ("applied".equals(status) && (policy.optJSONArray("schedules") != null && policy.getJSONArray("schedules").length() > 0
                       || policy.optJSONObject("limits") != null && policy.getJSONObject("limits").length() > 0)) {
                reason = "Reminders only. Enhanced protection is off.";
            }
            JSONObject web = policy.optJSONObject("web");
            if (web != null && ("allowlist".equals(web.optString("mode")) || web.getJSONArray("domains").length() > 0)
                && !FamilyBrowser.available() && !WebsiteVpn.running(inventory.context, vault))
                problem("unsupported", "Set up website protection or enable Android System WebView to use the family browser.");
        }
        for (String pkg : inventory.apps.keySet()) {
            try { actual.put(pkg, inventory.suspended(pkg)); } catch (PackageManager.NameNotFoundException ignored) { }
        }
        if (inventory.owner) {
            try { ChromeRules.apply(inventory, vault, policy.optJSONObject("web")); }
            catch (UnsupportedOperationException e) { problem("unsupported", e.getMessage()); }
            catch (SecurityException e) { problem("permission_required", "Chrome management permission is required."); }
            catch (Exception e) { problem("failed", "Android could not verify the Chrome URL settings."); }
        }
    }
    private void applyManaged(Set<String> wanted) throws Exception {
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
    }
    private void saveOwned(Set<String> owned) throws Exception {
        vault.data.put("owned", new JSONArray(owned));
        vault.save();
    }
}
