# Family Protection verification report

16 December 2026 · Local checkout · Android candidate 1.1.0 (code 2) · Public preview 1.0.0 (code 1)

**IMPLEMENTED AND VERIFIED** covers only the local checks below. **BLOCKED** applies to production promotion. No hosted project, physical phone or real family was used for these tests.

## Recorded results

| Check | Result and evidence |
| --- | --- |
| TypeScript and lint | TypeScript with --noEmit --incremental false and scoped ESLint passed. No repository-wide lint claim. |
| npm run build | Next.js 15.5.25 production build passed, 39 pages including the version API, privacy and fallback routes. |
| node scripts/test-device-dashboard.mjs | 9 groups passed in headless Chrome with isolated auth/RPC fixtures. Guest download, QR, App Links fallback, privacy, Gujarati, child routes, empty family, two children, three devices, search, delayed responses, offline reports, recovery before pairing, revoke, consent, managed availability, time rules, requests, filtering, nickname, stale evidence, permission loss and unlink. Includes 320px, touch, tablet and desktop. |
| node scripts/test-device-db.mjs | 4 suites passed in PGlite. device_upgrade applies 029 over a populated 028 installation. device_control, device_notifications and family_protection exercise roles, other families, policy validation, receipts, expiry, cancellation, replay, managed preflight, outbox, permission loss, unknown operations and recovery. |
| node scripts/test-device-transport.mjs | 3 passed with test credentials and mocked endpoints. FCM wake fields, scoped OAuth assertion and Web Push provider/payload checks including permission loss. |
| node scripts/test-device-safety.mjs | 3 passed. Production Android sources and manifest checked for destructive operations, permission bypasses, managed-only suspension, launch and QR handling, upgrade identity and recovery cleanup order. This static guard supplements runtime tests and cannot prove every future Android behavior. |
| node scripts/test-kids-release.mjs | 5 passed before resume. Signing identity, malformed metadata, untested management, six allowed QR extras, signer/debug/callback requirements, digest, redirect and immutability checks. |
| node scripts/kids-release.mjs check | Previous read-only check verified the signed public preview. It was marked prerelease and mutable. No promotion. Candidate checks refused debug and unsigned APKs. |
| node scripts/test-shorts-feed.mjs | 9 baseline checks passed before resume. Unchanged expensive checks were retained. |
| Gradle | JDK 17, Gradle 8.13 and SDK 36. App debug, debug instrumentation, fixture debug and **unsigned** release assembly passed. Debug and release lint each reported zero errors and one JavaScript warning for WatchActivity. Review catalog playback and WebView isolation before release. |
| :app:testDebugUnitTest | 6 passed. Rule overlap, extra time and expiration, daily rollover and permission loss, offline temporary expiration, pairing parser and domain boundaries. |
| android-child/tests/TimeRulesTest.java | 8 passed. Inclusive start, exclusive end, overnight weekday, equal boundaries and US daylight saving transitions. |
| node scripts/test-device-personal.mjs | Passed on two isolated runs including final visibility checks. See personal fixture below. |
| node scripts/test-device-android.mjs | Passed on an isolated managed emulator with production Java policy code and local PostgreSQL functions. See managed fixture below. |
| git diff --check | Passed for tracked edits. New documentation links and new files were checked separately. |

The historical preview and Shorts checks are carried forward from this implementation session. A new signed candidate requires its own verification. A successful local build does not confirm that a continuous integration system, device or store will accept it.

## Personal fixture

Use an isolated disposable Android API 37 JrujuPolicyTests emulator with a fresh v1 debug installation from the pre-upgrade revision, the same debug certificate and no owner. Build v2 debug, AndroidTest and the fixture module. The script requires JRUJU_TEST_SERIAL set to that emulator's serial, validates the AVD name and debug version and isolates the emulator offline. This is developer QA only. It is separate from family installation.

- Seeded a synthetic child, link, secret, installation identifier, recovery verifier and data sentinel under the original package using Android Keystore. Updated v1 in place to v2. Checked continuity, survival of the fixture app, no automatic Enhanced start and no automatic usage sharing.
- Granted test-only app operations and notifications on this emulator. The production service showed a visible restriction on launching com.jrujutv.fixture and on the already foreground fixture. Android reported no suspension in both personal-mode cases. Checked protected companion and Settings, stale rule rejection, restoration, withdrawal of sharing and local recovery.
- Checked that the encrypted enrollment remains while awaiting recovery confirmation. Simulated a successful confirmation and verified the installation and independent sentinel remained. Database tests exercise the server half separately. This does not test actual guardian networking or guarantee the state of all photos, accounts and installed apps on every OEM phone.

## Optional managed fixture

A separate empty JrujuPolicyTests API 37 emulator was prepared with the developer-only Device Owner fixture for the same package and GuardianAdmin receiver. Install the debug app, instrumentation and fixture on this isolated image and target only its serial with JRUJU_TEST_SERIAL. Neither test is a family onboarding procedure. Both emulators have been stopped.

The test moved a policy from local PostgreSQL to Android via instrumentation, checked package suspension readback and the actual foreground app after a launcher attempt, persisted suspension across process stop, then restored the fixture. It also checked duplicate acknowledgements, self-protection and cleanup. The final run measured 1,705 ms for suspension and 3,618 ms for restoration including local database, test transport, Android, launcher and dashboard RPC. These are single local observations. There was no Android Setup Wizard enrollment, cloud push or Chrome network request in this test.

## Failures found and corrected

- The resume checkpoint had unverified API 28 compatibility fixes for two API 29 calls and a missing permission-loss transport notification. Both were covered by the final checks.
- Mobile clicks were obstructed by fixed navigation. Scroll margins and centered interactions fixed the layout/test issue. A touch text-selection assumption was removed from the browser fixture.
- Two JVM expiration tests supplied timestamps with the wrong JSON representation. Converted fixture values to strings. The API 37 launcher check now accepts the newer topResumedActivity output.
- The service lifecycle and visible-screen evidence checks were tightened. A fresh personal emulator rerun passed. The verifier's rejection of the unsigned release was expected and remains a publication gate.
- Gradle 8.13 reported deprecated build features. Review those warnings before adopting Gradle 9. Keep the tested toolchain for this release.

## Remaining validation

**IMPLEMENTED BUT NOT VERIFIED** applies to the full cross-service flow with actual accounts, production signatures, OEM permission prompts, Google scanner, real App Links, live push and Setup Wizard. The following is the acceptance checklist. Record build digest, OS, device, observations, timestamps, permission state and failures without collecting private family details.

### REQUIRES PHYSICAL DEVICE VERIFICATION

Start with an authorized **OnePlus CPH2381 running Android 14** using synthetic accounts and a non-destructive test link. Also cover Android 9 minimum, 12 provisioning callbacks on eligible dedicated hardware, 13 notification prompts, 15, 16 and 17 where available and at least one other OEM. No developer setup is required on the family phone. Never remove an existing real link to prepare a test.

| Scenario | Expected evidence and limits |
| --- | --- |
| Signed in-place upgrade | Same package, signer and staging endpoint. Check before and after for installed apps, harmless test file, accounts, child link, recovery, preferences, stored policies and ability to sync. Stop on a signing mismatch. Never clear storage or uninstall. |
| Standard then Enhanced | Test guardian consent and child sign-in, manual code, Play services scanner, wrong/replayed/expired/revoked invitations, pairing retry, second device, notification refusal, Usage Access denied and overlay unavailable. Expect honest capability reports. Check operation with no management role. |
| Target apps | Exercise eligible Instagram, YouTube, Chrome and a game. Test manual restrict/allow, rapid restrict/allow/restrict, already open, Home launch, notification launch, recents, split screen, picture-in-picture, ongoing sound and protected windows. Record any missed screen, bypass and delay. Check Settings, emergency affordances and Home stay available without making an emergency call. |
| Time and requests | Record daily expiry, selected zone, midnight, overlap, study, overnight bedtime, temporary restriction, child request, approval, refusal, early revocation and expiry. Check the visible reason and compare real display and report times. |
| Connectivity and lifecycle | Observe saved local rules offline, reconnect, locked screen, reboot, process stop, battery saver, OEM power management, notification/overlay/usage withdrawal, permission-loss alert and explicit Enhanced restart. Check delayed changes and FCM token renewal. |
| Website rules | Check HTTPS, exact and subdomain matches, internationalized domains, redirects, blocked external schemes, allowlist and browser limitations. Verify other browsers remain outside personal filtering. Test supported managed Chrome separately. |
| Recovery | Use only a disposable link. Test wrong code, pending offline recovery, interrupted server confirmation, reconnect, authorized unlink and retained data. Keep cloud deletion separate. Confirm existing managed rules are released without clearing other administrator state. |
| Optional Setup Wizard | Only compatible new, empty dedicated hardware after distribution review. Check actual QR, download integrity, approval, expiry, interruption, retry, cancellation and authority readback. Use automated negative tests for invalid APKs. Stop at any reset prompt. Never try on a configured personal phone. |

### REQUIRES EXTERNAL CONFIGURATION

Validate the selected staging project with real JWTs, account creation, parent/child sign-in, cross-family denial, linked device visibility, outbox leasing, existing minute job, FCM, web subscriptions, data expiry and operator contact. Check YouTube playback, channels, catalog restrictions, watch history, activity and existing notifications after upgrade. The browser mocks and Shorts checks do not establish those production workflows. Verify the original signing identity, website origin and App Links on a phone. See [deployment](DEPLOYMENT.md) and [release](RELEASE.md).

### UNSUPPORTED BY PLATFORM

An ordinary installation cannot silently obtain Device Owner privileges, universally suspend personal apps, force overlays over protected windows, prevent authorized removal or guarantee real-time background execution. No product path uses a phone reset to resolve these limitations.

### BLOCKED

Public 1.1.0 publication needs authorized signing, physical and staged evidence, privacy/distribution review and release approval. Managed enrollment additionally needs a compatible hardware and distribution path with real Setup Wizard validation. Leave its release flag off. Do not distribute the local unsigned build.
