package com.jrujutv.kids;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import java.time.ZonedDateTime;
import java.util.*;
import static org.junit.Assert.*;

public class FamilyRulesTest {
    private static final String GAME = "org.example.game";
    private final ZonedDateTime time = ZonedDateTime.parse("2026-12-01T00:30+05:30[Asia/Kolkata]");
    private JSONObject schedule(String name, int day, String start, String end) throws Exception {
        return new JSONObject().put("name", name).put("enabled", true)
            .put("days", new JSONArray().put(day)).put("start", start).put("end", end)
            .put("packages", new JSONArray().put(GAME));
    }
    private FamilyRules rules(JSONObject p, ZonedDateTime now, boolean usage, long seconds) throws Exception {
        return new FamilyRules(p, now, Map.of(GAME, seconds), usage, Set.of(GAME));
    }
    @Test public void overlapAndEndExclusive() throws Exception {
        JSONObject p = new JSONObject().put("schedules", new JSONArray()
            .put(schedule("Bedtime", 1, "22:00", "07:00")).put(schedule("Study", 2, "00:30", "01:30")));
        FamilyRules both = rules(p, time, false, 0);
        assertTrue(both.explain(GAME).contains("Bedtime · Study"));
        assertTrue(both.explain(GAME).contains("07:00"));
        assertEquals(time.plusHours(1), both.next);
        assertEquals("Bedtime", rules(p, both.next, false, 0).reasons.get(GAME));
        assertTrue(rules(p, time.plusMinutes(390), false, 0).reasons.isEmpty());
    }
    @Test public void temporaryGrantWinsAcrossAllRulesThenExpires() throws Exception {
        JSONObject p = new JSONObject().put("blocked", new JSONArray().put(GAME)).put("kiosk", true)
            .put("limits", new JSONObject().put(GAME, 1))
            .put("temporary", new JSONObject().put(GAME, time.plusMinutes(11).toOffsetDateTime().toString()))
            .put("schedules", new JSONArray().put(schedule("Bedtime", 1, "22:00", "07:00")))
            .put("overrides", new JSONObject().put(GAME, time.plusMinutes(10).toOffsetDateTime().toString()));
        FamilyRules grant = rules(p, time, true, 60);
        assertEquals(time.plusMinutes(10), grant.next);
        assertTrue(grant.reasons.isEmpty() && grant.reached.isEmpty() && grant.inSchedule.isEmpty());
        assertTrue(rules(p, grant.next, true, 60).explain(GAME).contains("Temporary"));
        FamilyRules expired = rules(p, time.plusMinutes(11), true, 61);
        assertFalse(expired.explain(GAME).contains("Temporary"));
        assertTrue(expired.explain(GAME).contains("Parent rule"));
        p.remove("blocked");
        assertTrue(rules(p, time.plusMinutes(11), true, 61).explain(GAME).contains("Daily limit"));
    }
    @Test public void dailyLimitRequiresPermissionAndResetsAtLocalMidnight() throws Exception {
        JSONObject p = new JSONObject().put("limits", new JSONObject().put(GAME, 1));
        assertTrue(rules(p, time, false, 900).usageMissing);
        assertTrue(rules(p, time, false, 900).reasons.isEmpty());
        assertEquals(time.plusSeconds(1), rules(p, time, true, 59).next);
        FamilyRules reached = rules(p, time, true, 60);
        assertEquals(Set.of(GAME), reached.reached);
        assertEquals(time.toLocalDate().plusDays(1).atStartOfDay(time.getZone()), reached.next);
        assertTrue(rules(p, reached.next, true, 0).reasons.isEmpty());
    }
    @Test public void offlineTemporaryRuleEndsWithoutAnotherCommand() throws Exception {
        JSONObject p = new JSONObject().put("temporary", new JSONObject().put(GAME, time.plusMinutes(10).toInstant().toString()));
        assertEquals(Set.of(GAME), rules(p, time, false, 0).requiresRestriction);
        assertTrue(rules(p, time.plusMinutes(10), false, 0).reasons.isEmpty());
    }
    @Test public void pairingIsOnlyText() {
        String code = "123456ABCDEF";
        String pairing = "JRUJUTV:PAIR:1:" + code;
        assertEquals(code, Pairing.scan(pairing));
        assertEquals(code, Pairing.manual("123456abcdef "));
        assertTrue(Pairing.managed("A".repeat(64)));
        for (String raw : Arrays.asList(null, "", code, "https://example.com", pairing + "\n", "A".repeat(64),
            "intent:#Intent;action=android.intent.action.FACTORY_RESET;end", pairing + "&wipe=true",
            "{\"android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE\":{}}")) {
            assertThrows(IllegalArgumentException.class, () -> Pairing.scan(raw));
        }
    }
    @Test public void onlyExactDomainsAndSubdomainsMatch() throws Exception {
        JSONObject web = new JSONObject().put("mode","blocklist").put("domains",new JSONArray().put("example.org").put("xn--bcher-kva.de"));
        JSONObject policy = new JSONObject().put("web",web);
        assertFalse(DomainPolicy.permits(policy, "https://sub.Example.org.:443/test"));
        assertFalse(DomainPolicy.permits(policy, "https://bücher.de"));
        assertTrue(DomainPolicy.permits(policy,"https://notexample.org/"));
        web.put("mode","allowlist");
        assertTrue(DomainPolicy.permits(policy,"https://bücher.de/path"));
        for (String url : List.of("http://example.org","intent://example.org","file:///example.org",
            "https://example.org@other.org","https://example.org.other.org","https://example.org\\@other.org",
            "https://example.org:7000","https://example.org%2eother.org","https://127.0.0.1"))
            assertFalse(url, DomainPolicy.permits(policy,url));
    }
}
