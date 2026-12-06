package com.jrujutv.kids;

import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.Set;

final class TimeRules {
    static boolean active(Set<Integer> days, LocalTime start, LocalTime end, ZonedDateTime now) {
        LocalTime time = now.toLocalTime();
        if (start.equals(end)) return false;
        int today = now.getDayOfWeek().getValue();
        if (start.isBefore(end)) return days.contains(today) && !time.isBefore(start) && time.isBefore(end);
        if (!time.isBefore(start)) return days.contains(today);
        return time.isBefore(end) && days.contains(now.minusDays(1).getDayOfWeek().getValue());
    }
}
