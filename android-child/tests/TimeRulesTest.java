package com.jrujutv.kids;

import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.Set;

public final class TimeRulesTest {
    private static int checks;
    private static void verify(boolean expected, Set<Integer> days, String start, String end, String time) {
        boolean actual = TimeRules.active(days, LocalTime.parse(start), LocalTime.parse(end), ZonedDateTime.parse(time));
        if (actual != expected) throw new AssertionError(time + " expected " + expected);
        checks++;
    }
    public static void main(String[] args) {
        Set<Integer> monday = Set.of(1);
        verify(true, monday, "10:00", "12:00", "2026-11-30T10:00+05:30[Asia/Kolkata]");
        verify(false, monday, "10:00", "12:00", "2026-11-30T12:00+05:30[Asia/Kolkata]");
        verify(true, monday, "22:00", "07:00", "2026-12-01T01:00+05:30[Asia/Kolkata]");
        verify(false, monday, "22:00", "07:00", "2026-11-30T06:59+05:30[Asia/Kolkata]");
        verify(false, monday, "22:00", "07:00", "2026-12-01T07:00+05:30[Asia/Kolkata]");
        verify(false, monday, "10:00", "10:00", "2026-11-30T10:00Z");
        verify(true, Set.of(6), "22:00", "07:00", "2026-11-01T01:30-05:00[America/New_York]");
        verify(true, Set.of(6), "22:00", "07:00", "2026-03-08T03:00-04:00[America/New_York]");
        System.out.println(checks + " schedule boundary and DST checks passed");
    }
}
