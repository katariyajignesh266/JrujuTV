package com.jrujutv.kids;

import org.json.JSONArray;
import org.json.JSONObject;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;

/** Pure evaluation shared by reminders, the visible personal screen and managed suspension. */
final class FamilyRules {
    final Map<String, String> reasons = new TreeMap<>();
    final Set<String> requiresRestriction = new TreeSet<>();
    final Set<String> reached = new TreeSet<>();
    final Set<String> inSchedule = new TreeSet<>();
    private final Map<String, ZonedDateTime> until = new HashMap<>();
    private final Set<String> indefinite = new HashSet<>();
    private final ZonedDateTime now;
    ZonedDateTime next;
    boolean usageMissing;

    static Set<String> strings(JSONArray list) throws Exception {
        Set<String> names = new TreeSet<>();
        if (list != null) for (int i = 0; i < list.length(); i++) names.add(list.getString(i));
        return names;
    }

    FamilyRules(JSONObject policy, ZonedDateTime now, Map<String, Long> seconds,
                boolean usage, Set<String> entertainment) throws Exception {
        this.now = now;
        ZonedDateTime midnight = now.toLocalDate().plusDays(1).atStartOfDay(now.getZone());
        next = midnight;
        for (String pkg : strings(policy.optJSONArray("blocked"))) add(pkg, "Parent rule", null, true);
        if (policy.optBoolean("kiosk"))
            for (String pkg : entertainment) add(pkg, "JrujuTV focus", null, true);

        JSONObject temporary = policy.optJSONObject("temporary");
        if (temporary != null) for (Iterator<String> it = temporary.keys(); it.hasNext();) {
            String pkg = it.next();
            ZonedDateTime end = expiry(temporary, pkg);
            if (end.isAfter(now)) add(pkg, "Temporary restriction", end, true);
        }
        JSONArray schedules = policy.optJSONArray("schedules");
        if (schedules != null) for (int i = 0; i < schedules.length(); i++) {
            JSONObject schedule = schedules.getJSONObject(i);
            if (!schedule.getBoolean("enabled")) continue;
            Set<Integer> days = new HashSet<>();
            JSONArray sequence = schedule.getJSONArray("days");
            for (int j = 0; j < sequence.length(); j++) days.add(sequence.getInt(j));
            LocalTime start = LocalTime.parse(schedule.getString("start"));
            LocalTime end = LocalTime.parse(schedule.getString("end"));
            if (days.contains(now.getDayOfWeek().getValue())) consider(now.with(start));
            if (!TimeRules.active(days, start, end, now)) continue;
            ZonedDateTime finish = (now.toLocalTime().isBefore(end) ? now : now.plusDays(1)).with(end);
            consider(finish);
            for (String pkg : strings(schedule.getJSONArray("packages"))) {
                inSchedule.add(pkg);
                add(pkg, schedule.getString("name"), finish, false);
            }
        }
        JSONObject limits = policy.optJSONObject("limits");
        if (limits != null) for (Iterator<String> it = limits.keys(); it.hasNext();) {
            String pkg = it.next();
            if (!usage) { usageMissing = true; continue; }
            long remaining = 60L * limits.getInt(pkg) - seconds.getOrDefault(pkg, 0L);
            if (remaining > 0) consider(now.plusSeconds(remaining));
            else { reached.add(pkg); add(pkg, "Daily limit", midnight, false); }
        }
        JSONObject overrides = policy.optJSONObject("overrides");
        if (overrides != null) for (Iterator<String> it = overrides.keys(); it.hasNext();) {
            String pkg = it.next();
            if (expiry(overrides, pkg).isAfter(now)) {
                reasons.remove(pkg);
                requiresRestriction.remove(pkg);
                inSchedule.remove(pkg);
                reached.remove(pkg);
            }
        }
    }

    private ZonedDateTime expiry(JSONObject obj, String pkg) throws Exception {
        ZonedDateTime end = OffsetDateTime.parse(obj.getString(pkg)).atZoneSameInstant(now.getZone());
        consider(end);
        return end;
    }
    private void consider(ZonedDateTime transition) {
        if (transition.isAfter(now) && transition.isBefore(next)) next = transition;
    }
    private void add(String pkg, String reason, ZonedDateTime end, boolean manual) {
        reasons.merge(pkg, reason, (a, b) -> a + " · " + b);
        if (manual) requiresRestriction.add(pkg);
        if (end == null) indefinite.add(pkg);
        else until.merge(pkg, end, (a, b) -> a.isAfter(b) ? a : b);
    }

    String explain(String pkg) {
        if (!reasons.containsKey(pkg)) return "";
        String when = indefinite.contains(pkg) ? "Ask your parent for access."
            : "Current rules end " + until.get(pkg).format(DateTimeFormatter.ofPattern("EEE HH:mm z"))
                + ". Other rules may start before then.";
        return reasons.get(pkg) + "\n" + when;
    }
}
