# Website protection for Kids 1.3.0

**Release candidate, version code 4.** Android 9 and later, target API 36. This checkout has no automatic publication step. A family installing the previously approved 1.2.0 APK still gets browser-only filtering in personal modes.

## Family setup

1. Install the signed update in place. Keep the current app and data. New families can use the existing Standard or Enhanced invitation and pairing flow. Check the device name and last sync.
2. Allow notifications on the child phone. Open **Website protection → Set up website protection** together. Read the separate DNS notice, choose **Allow local VPN** and approve Android’s connection request. Android supports one active VPN per user/profile. Review any existing VPN before deciding which to use. The website feature itself needs neither Usage Access nor an overlay.
3. The parent chooses the device, then **Website restrictions**. Paste a link such as `https://m.youtube.com/watch?v=example`. Confirm the detected website and scope. **Add** stages multiple sites. **Save website rules** also accepts a valid pending entry. Confirm and check the latest website report. **Find a rule** is optional.
4. For an existing `m.youtube.com` entry, choose **use youtube.com** and save to include other YouTube addresses. Older subdomain-only entries keep their stored scope. To unblock a site in blocklist mode, remove the covering entry and save. In allowlist mode, add the site and any essential supporting domains. An empty allowlist denies all covered lookups and can break apps. To turn off all restrictions choose an empty **blocklist**.
5. A DNS refusal can look like a name or network error in another browser. The Kids family browser explains a denied address. A site already open may keep playing, and a newly unblocked site may need a fresh lookup. Try a new tab after caches expire. The phone needs no restart to receive changes.
6. To stop the local VPN, choose **Disconnect local VPN** or use Android VPN settings. To restore, check notifications and network access and complete the VPN setup again. On restrictive phones check the app’s background battery settings. A force-stop or loss of sign-in may require reopening Kids. Guardian recovery and unlink release the VPN and clear the per-link choice. Other app protections have their own permissions.

## Enforcement and boundaries

- The dashboard parses HTTP(S) links locally with the URL parser and the public and private sections of the Public Suffix List. It stores ASCII names, including Punycode, with label-boundary matching. Common mobile and www prefixes collapse where safe. Service-specific and tenant hosts stay narrow. YouTube groups `youtube.com`, `youtu.be` and `youtube-nocookie.com` without grouping unrelated Google services. ChatGPT groups `chatgpt.com` and its subdomains. Generic redirects are evaluated at the destination when a new lookup occurs. Shared short links can require the final address. Copied paths, query strings and fragments never enter the policy.
- The [Android VPN service](https://developer.android.com/develop/connectivity/vpn) advertises two virtual DNS servers and only their /32 and /128 routes. Normal app connections remain on Android’s network. A bounded local endpoint handles DNS over UDP and TCP for both IP families, including HTTPS records. Blocked names receive NXDOMAIN with no negative SOA and an EDNS Blocked explanation where supported. Positive record lifetimes are capped at 30 seconds in forwarded answers. Browser caches and existing TCP/QUIC connections have their own lifetimes. A rule change rotates the virtual servers and hands over to a fresh interface. No TLS interception, certificate installation, browsing logs or public DNS provider is added.
- Allowed lookups use [DnsResolver.rawQuery](https://developer.android.com/reference/android/net/DnsResolver) on the underlying network on Android 10+. Android 9 uses protected sockets bound to the network’s resolvers, including TCP retry for truncated replies. Filtering pauses with strict [Private DNS](https://developer.android.com/reference/android/net/LinkProperties#getPrivateDnsServerName()) or active encrypted DNS on Android 9. Review this with the family. Never silently downgrade encrypted DNS. Browser DoH, app-specific DNS, proxy browsers, direct IPs, cached pages and other profiles can bypass DNS rules. The status does not detect every browser setting.
- Chrome, Firefox, Edge, Brave, Opera, Samsung Internet, DuckDuckGo, future browsers, private tabs, WebViews and other apps in the same Android profile are in scope when using Android DNS. There is no per-browser installation list. DNS filtering also affects app lookups for blocked domains. The companion UID, Google Play services, Android telephony and the emergency component are excluded for control, recovery, delivery and essential services. The curated Kids player remains separate. The HTTPS-only family browser checks navigation directly. Existing managed Chrome rules are retained and verified via Android configuration readback.
- The approved VPN uses a visible [systemExempted foreground service](https://developer.android.com/develop/background-work/services/fgs/service-types#system-exempted), with `BIND_VPN_SERVICE` protecting the Android service and the corresponding foreground-service permission. No exact alarm, root, accessibility service or Device Owner setup is needed. Always-on lockdown is unsupported because split routing is intentional. Boot and package replacement attempt to restore consented protection after unlock, subject to [background start restrictions](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start). No guarantee covers a powered-off, force-stopped or OEM-restricted app.
- FCM signals, encrypted local policy storage, WorkManager, the authenticated policy RPC and its command receipts are shared with app controls. One visible service checks versions about every 10–15 seconds while awake, with backoff on failure and roughly five-minute full reports. Android can delay any timer. Network changes wake the probe. Doze, an offline device or revoked consent can delay synchronization. A tunnel error releases the route and schedules a retry. Repeated upstream failures keep local blocks installed and mark the resolver unhealthy until an answer arrives. Device-specific policies never require a parent-triggered sync.
- Migration 032 adds a nullable website state, policy revision and server observation timestamp to the private device record. It negotiates support on enrollment and sync, validates report fields on authenticated sync and final acknowledgements, rejects future revisions, ignores stale deliveries and removes observations on unlink. The existing parent projection exposes these fields. Old clients still work. Old app gates, a sent push or a command receipt alone cannot establish website protection. The dashboard requires a recent active report matching the desired policy version. A fresh report describes the DNS filter at observation time and cannot certify a browser page was blocked.

## Deployment

1. Back up the intended database, check applied migrations and deploy only missing prerequisites through 031. Apply [032](../../supabase/migrations/032_website_protection.sql) once using the existing deployment credentials. Verify a linked 1.2.0 device still syncs and no saved policies were rewritten. Keep the existing JWT hooks, scoped Realtime publication and dispatch schedule. No new Edge Function, third-party DNS service, server secret or DNS database is required.
2. Use the same Supabase project for the site and Android build. Verify the existing FCM HTTP v1 dispatch and Firebase client settings. Run the web checks below, deploy the built site through the existing Render workflow and check /health and /device-control. Verify sign-in, pending rules and reports on staging before production.
3. Use JDK 17, SDK 36 and Gradle 8.13. Supply the public Supabase config and Firebase Android client file as described in the [release runbook](RELEASE.md). For signing, inject the original keystore and its three matching secrets through the existing four protected environment settings. Verify the candidate with the release script. Unsigned and debug APKs cannot update a signed installation. Do not uninstall an older version to work around a signer mismatch.
4. Complete the physical tests below and the [Google Play VPN declaration and disclosure review](https://support.google.com/googleplay/android-developer/answer/12564964) for Play distribution. Publish only the authorized, verified signed asset. Follow the runbook to prepare the pin from those exact hosted bytes and redeploy the download pointer. Keep managed provisioning disabled pending its independent checks.
5. For rollback, stop offering the candidate and keep 032 for installed clients. To remove rules, save an empty blocklist and check the device receipt, or disconnect the VPN locally. Preserve recovery access. A dashboard rollback alone cannot stop the phone’s VPN.

~~~text
psql -X --single-transaction -v ON_ERROR_STOP=1 -f supabase/migrations/032_website_protection.sql
npm ci
node scripts/test-device-db.mjs
node --test scripts/test-device-safety.mjs scripts/test-device-transport.mjs scripts/test-kids-release.mjs scripts/test-website-rules.mjs
node scripts/test-device-dashboard.mjs
npm run build
gradle -p android-child :app:testDebugUnitTest :app:lintRelease :app:assembleRelease
node scripts/kids-release.mjs verify android-child/app/build/outputs/apk/release/app-release.apk
~~~

## Validation evidence

Local testing used an isolated Android API 37 Google Play x86-64 emulator, synthetic Standard pairing, a separate staging application ID, local TLS and actual Postgres RPCs in PGlite. FCM was excluded from the emulator build. The public app, production project, release signing material and family accounts were left alone.

| Check | Observed result |
| --- | --- |
| Chrome 145.0.7632.218 | Fresh navigation to `https://m.youtube.com/` returned `DNS_PROBE_FINISHED_NXDOMAIN` in regular and Incognito tabs. ChatGPT also showed a DNS failure in a regular tab. During the earlier policy change Chrome loaded YouTube once despite a blocked system lookup. Existing sessions can retain access. |
| Reboot with test server stopped | Android started the consented VPN after boot and unlock without opening Kids. The emulator deferred boot delivery by roughly a minute. Mobile YouTube, Music, youtu.be and ChatGPT failed DNS resolution. example.com still resolved. |
| Background policy edits | The Standard fixture verified Android DNS with no overlay or Usage Access. Adding two sites, removing YouTube, enabling an example.com allowlist and clearing it received matching reports in about 1.1, 3.1, 15.2 and 14.2 seconds respectively on one run. Lookups were checked separately after cache expiry. These timings are observations, not delivery guarantees. |
| Offline and interrupted states | Database tests covered stale versions, revoked permissions, pending changes, later recovery, separate installations and app-gate independence. A resolver outage in an earlier emulator run exposed route cycling. The updated service keeps the route on upstream timeouts and marks protection unhealthy. A repeat of that extended outage is unverified. |
| Voluntary disconnect | The dashboard RPC reported inactive. With the VPN off, Standard mode and no FCM, the test’s 45-second unlink check timed out. The server recorded the applied cleanup about 14 minutes after the previous contact, consistent with periodic maintenance. |
| Final Standard rerun | All eight checks passed. The emulator confirmed each policy revision in 3.1–11.2 seconds while Kids was in the background. DNS lookups also verified block, allow and removal after cache expiry. Disconnect produced an inactive report. After explicit reconnection, the parent unlinked the device with Kids in the background. The device reached revoked state and Android removed the VPN. |
| Other checks | Next.js production build, 11 desktop Chrome dashboard fixture groups, 9 database suites, 18 Node tests and 17 Android unit tests passed. Android debug, test, fixture and unsigned release APKs built. Release lint reported zero errors and one pre-existing JavaScript warning in WatchActivity. The dashboard fixture used simulated phone reports. |

The browser observations cover the emulator only. Other browsers, managed Chrome, real FCM delivery, signed upgrades, real Wi-Fi/mobile handoffs, strict DNS variants and manufacturer-specific power behavior still require device testing. The Android VPN build excludes production credentials from the local test harness. To repeat the Standard staging test, use the dedicated blank OnePlusStageTest emulator on port 5594, the signed staging build and a reachable staging host, build the fixture APK, set `JTV_WEB_TEST=standard` and run `scripts/oneplus/stage.ps1 -Action Emulator`. The default staging test remains Enhanced. Use a dedicated test image for each run.

## Real-device acceptance checklist

Use two consenting test phones with independent policies. Record app/browser/OS versions, network, protection status, policy revision, time to receipt and observed outcome. Keep personal browsing and credentials out of evidence.

1. Upgrade one linked phone in place and pair another from scratch. Verify accounts, device identity, previous rules, data and existing app features. Compare Standard without Usage Access or overlay and Enhanced with its existing permissions. Decline VPN approval once, check permission guidance, then approve.
2. Confirm an unrelated site and both target sites load before blocking. Paste the mobile YouTube video URL on one phone’s dashboard. Check the preview, save and stay in Chrome on that phone. Check the other device remains unchanged.
3. Test cold navigation to the root, www, mobile, music, kids, short link and a fresh redirect. Repeat for ChatGPT, an internationalized domain and unrelated sites. Repeat with active streams, cached pages and after opening a new tab. Record cached playback separately.
4. Repeat in Chrome Incognito, Firefox private mode, Edge, Brave, Opera, Samsung Internet, DuckDuckGo, the family browser, a WebView and a newly installed browser. Distinguish Android DNS, browser Secure DNS, private relays and strict Private DNS. Check that HTTPS trust remains intact.
5. Remove YouTube and save. Verify fresh lookups recover without reopening Kids, while ChatGPT stays blocked. Test a narrow allowlist, dependencies and an empty allowlist, then restore an empty blocklist. Confirm control traffic still reaches the phone throughout.
6. With a block active, minimize Kids, swipe it away, lock and unlock, restart and unlock, then update in place. Check the persistent notification, local block, current report and recovery after each step.
7. Switch Wi-Fi to mobile and back on IPv4 and IPv6. Go offline, change the rule remotely and verify the dashboard stays unconfirmed. Reconnect and check automatic receipt and enforcement. Repeat under battery restrictions and with FCM unavailable.
8. Disconnect or revoke VPN approval, test a second VPN, disable notifications, end the child session and test stale status. Restore each separately. Check the parent never gets an active report from the app gate alone.
9. Recheck app restrictions, timed exceptions, screen time, study, bedtime, focus, activity reports, notifications, sign-in and pairing. Test guardian unlink and offline recovery with subsequent reconnect. Confirm tunnel removal and no consent inheritance on a different link.

## File inventory

### New files

- [android-child/app/src/main/java/com/jrujutv/kids/DnsPackets.java](../../android-child/app/src/main/java/com/jrujutv/kids/DnsPackets.java)
- [android-child/app/src/main/java/com/jrujutv/kids/DnsQuestion.java](../../android-child/app/src/main/java/com/jrujutv/kids/DnsQuestion.java)
- [android-child/app/src/main/java/com/jrujutv/kids/NetworkDns.java](../../android-child/app/src/main/java/com/jrujutv/kids/NetworkDns.java)
- [android-child/app/src/main/java/com/jrujutv/kids/WebsiteVpn.java](../../android-child/app/src/main/java/com/jrujutv/kids/WebsiteVpn.java)
- [android-child/app/src/test/java/com/jrujutv/kids/DnsPacketsTest.java](../../android-child/app/src/test/java/com/jrujutv/kids/DnsPacketsTest.java)
- [docs/device-control/WEBSITE_PROTECTION.md](../../docs/device-control/WEBSITE_PROTECTION.md)
- [scripts/oneplus/web-emulator.mjs](../../scripts/oneplus/web-emulator.mjs)
- [scripts/test-website-rules.mjs](../../scripts/test-website-rules.mjs)
- [src/app/device-control/website-report.ts](../../src/app/device-control/website-report.ts)
- [src/app/device-control/website-rules.ts](../../src/app/device-control/website-rules.ts)
- [src/app/device-control/WebsiteRestrictions.tsx](../../src/app/device-control/WebsiteRestrictions.tsx)
- [supabase/migrations/032_website_protection.sql](../../supabase/migrations/032_website_protection.sql)
- [supabase/tests/website_protection.sql](../../supabase/tests/website_protection.sql)

### Modified files

- [android-child/app/build.gradle](../../android-child/app/build.gradle)
- [android-child/app/src/main/AndroidManifest.xml](../../android-child/app/src/main/AndroidManifest.xml)
- [android-child/app/src/main/java/com/jrujutv/kids/ChromeRules.java](../../android-child/app/src/main/java/com/jrujutv/kids/ChromeRules.java)
- [android-child/app/src/main/java/com/jrujutv/kids/DeviceApi.java](../../android-child/app/src/main/java/com/jrujutv/kids/DeviceApi.java)
- [android-child/app/src/main/java/com/jrujutv/kids/DeviceEvents.java](../../android-child/app/src/main/java/com/jrujutv/kids/DeviceEvents.java)
- [android-child/app/src/main/java/com/jrujutv/kids/DeviceWorker.java](../../android-child/app/src/main/java/com/jrujutv/kids/DeviceWorker.java)
- [android-child/app/src/main/java/com/jrujutv/kids/DomainPolicy.java](../../android-child/app/src/main/java/com/jrujutv/kids/DomainPolicy.java)
- [android-child/app/src/main/java/com/jrujutv/kids/EnhancedSync.java](../../android-child/app/src/main/java/com/jrujutv/kids/EnhancedSync.java)
- [android-child/app/src/main/java/com/jrujutv/kids/FamilyBrowser.java](../../android-child/app/src/main/java/com/jrujutv/kids/FamilyBrowser.java)
- [android-child/app/src/main/java/com/jrujutv/kids/MainActivity.java](../../android-child/app/src/main/java/com/jrujutv/kids/MainActivity.java)
- [android-child/app/src/main/java/com/jrujutv/kids/Notice.java](../../android-child/app/src/main/java/com/jrujutv/kids/Notice.java)
- [android-child/app/src/main/java/com/jrujutv/kids/PolicyEngine.java](../../android-child/app/src/main/java/com/jrujutv/kids/PolicyEngine.java)
- [android-child/app/src/main/res/values-gu/strings.xml](../../android-child/app/src/main/res/values-gu/strings.xml)
- [android-child/app/src/main/res/values/strings.xml](../../android-child/app/src/main/res/values/strings.xml)
- [DEVICE_CONTROL.md](../../DEVICE_CONTROL.md)
- [docs/device-control/ARCHITECTURE.md](../../docs/device-control/ARCHITECTURE.md)
- [docs/device-control/DEPLOYMENT.md](../../docs/device-control/DEPLOYMENT.md)
- [docs/device-control/FAMILY_GUIDE.md](../../docs/device-control/FAMILY_GUIDE.md)
- [docs/device-control/RELEASE.md](../../docs/device-control/RELEASE.md)
- [docs/device-control/TEST_REPORT.md](../../docs/device-control/TEST_REPORT.md)
- [package-lock.json](../../package-lock.json)
- [package.json](../../package.json)
- [scripts/oneplus/emulator.mjs](../../scripts/oneplus/emulator.mjs)
- [scripts/oneplus/index.html](../../scripts/oneplus/index.html)
- [scripts/oneplus/prepare.mjs](../../scripts/oneplus/prepare.mjs)
- [scripts/oneplus/server.mjs](../../scripts/oneplus/server.mjs)
- [scripts/oneplus/stage.ps1](../../scripts/oneplus/stage.ps1)
- [scripts/oneplus/verify-apk.ps1](../../scripts/oneplus/verify-apk.ps1)
- [scripts/oneplus/verify.mjs](../../scripts/oneplus/verify.mjs)
- [scripts/test-device-dashboard.mjs](../../scripts/test-device-dashboard.mjs)
- [scripts/test-device-db.mjs](../../scripts/test-device-db.mjs)
- [scripts/test-device-personal.mjs](../../scripts/test-device-personal.mjs)
- [src/app/device-control/device-data.ts](../../src/app/device-control/device-data.ts)
- [src/app/device-control/DeviceControl.module.css](../../src/app/device-control/DeviceControl.module.css)
- [src/app/device-control/DeviceControl.tsx](../../src/app/device-control/DeviceControl.tsx)
- [src/app/device-control/DevicePanels.tsx](../../src/app/device-control/DevicePanels.tsx)
- [src/app/device-control/PairDevice.tsx](../../src/app/device-control/PairDevice.tsx)
- [src/app/download/DownloadActions.tsx](../../src/app/download/DownloadActions.tsx)
- [src/app/download/SetupGuide.tsx](../../src/app/download/SetupGuide.tsx)
- [supabase/tests/device_upgrade.sql](../../supabase/tests/device_upgrade.sql)
