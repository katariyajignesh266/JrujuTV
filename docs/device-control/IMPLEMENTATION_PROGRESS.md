# Family Protection implementation log

## Audit and plan

- The personal phone path already used child sign-in, a guardian invitation and an encrypted installation record. Usage access, schedules and app eligibility were incorrectly gated on Device Owner. Policy validation, the UI and receipts all assumed suspension. The download QR only opened the website. The provisioning callback had no family binding. A prior emulator report and a paired OnePlus are historical observations, not results of this revision.
- Existing push uses a named minute job, normal-priority FCM, a data-free wake signal, WorkManager and a web-push outbox. The snapshot version is authoritative. A scheduled job or FCM success cannot establish a device result. Preserve this path, add permission changes and distinct evidence for app screens.
- Retain com.jrujutv.kids, Keystore alias, encrypted preferences, installation identity, account links, Android admin and recovery ledger. Retain managed suspension readback. No deletion, reset, lock, account changes or privilege acquisition in an upgrade.
- Implement shared time rules, Enhanced opt-in and Standard reminders first. Add isolated browser rules, ordinary pairing QR and optional Setup Wizard binding. Extend RPCs with migration 029, integrate the parent and child sites, prepare signing and validate on isolated fixtures. No live changes.
- Baseline checks passed for device database migrations 027/028, notification delivery, transport and Shorts. The release on GitHub is a preview. The installed physical phone, live credentials, release approval and real Setup Wizard are outside local verification.

## Resume checkpoint

The interruption came after the Android setup UI, pairing and update checks were written. The last Android lint run had flagged two API 29 calls on API 28. Source fixes were present but untested. Migration 029, bilingual onboarding, parent controls, the child download and privacy pages, App Links, release verification and dashboard fixtures were already in the tree. The distinct permission-loss event was in SQL and missing in the notification transport. Added its generic notification and test. The initial signed preview check and five release tests passed before interruption. Do not publish this preview as the new build.

Next run the changed alert and dashboard suites, add Android regression tests, exercise the v1 to v2 transition on the disposable emulator, then validate the integrated builds. Migration 029 remains local.

## Backend milestone

The changed transport passed three checks. In-memory PostgreSQL passed device_upgrade, device_control, device_notifications and family_protection including managed preflight, expiry, revocation, misuse, role checks, the separate permission-loss outbox event and recovery. Existing family data and credentials survived the populated migration fixture. No live backend was used. The browser suite is running. Next validate Android app-level evidence against these RPCs.

## Android and mobile QA checkpoint

Added FamilyRulesTest, PersonalProbe, the offline emulator script and test-device-safety. Recovery retries now retain the encrypted record until server confirmation. Changed the network retry queue to keep offline retries separate from local actions. Dashboard tests passed public downloads, App Links fallback, child status, multi-device pairing, managed eligibility and schedule changes. The first run hit fixed navigation over a button, the second hit unreliable triple-click text selection. Added scroll margins, centered real browser clicks and explicit text replacement. Next finish the mobile fixture and Android verification.

## Personal protection milestone

All nine browser groups passed, including 320px, touch, desktop, commands, timeouts, pairing, reporting, permission fallback, nickname and unlink. The three Android source safety checks passed. On the dedicated offline API 37 emulator, installed debug v2 over debug v1 with a synthetic encrypted link. Verified identity, recovery verifier, existing installation, no automatic opt-in, two actual app-screen encounters and no OS suspension. Verified removal, stale rule rejection, usage sharing withdrawal, recovery and a separate data sentinel. Android lint now has zero errors. Two JVM fixture timestamps needed conversion to JSON strings. The managed fixture encountered a renamed resumed-activity field on API 37. Next rerun these affected tests and validate release builds.

## Managed and web verification

The corrected managed test passed suspension, actual foreground launch checks, restoration and duplicate receipt checks against local PostgreSQL. Device Owner was set only on the isolated emulator, using the developer fixture. This does not verify Setup Wizard. Six JVM tests now pass. The Next.js 15.5.25 production build generated 39 pages including the new metadata, privacy and app-open routes. Tightened the per-action device parameter allowlist including v1 resume. Next verify the final migration, release variant and remaining checks.

## Release checkpoint

Final SQL suites and managed integration passed with the stricter input contract. TypeScript, scoped ESLint, 8 standalone schedule checks and unsigned release assembly passed. The unsigned candidate was refused by the APK verifier as expected. The release lint report prompted a service lifecycle fix and localized strings. Next exercise the revised visibility checks on a fresh personal fixture and finish the operator and family guides.

## Final personal-device fixture

The fresh API 37 personal emulator passed the revised visibility and encrypted upgrade checks. Debug and release assembly and lint succeeded. Both variants have one existing JavaScript warning in WatchActivity. The two dedicated test emulators are stopped. No physical device was used. The bilingual guide and signing runbook are in place. Next complete the research, deployment, cost and test reports and verify their links.

## Architecture and deployment milestone

Recorded the three modes, consumer research, Android authority boundaries, separate QR and recovery flows and permission model in ARCHITECTURE.md. DEPLOYMENT.md covers a staged additive migration, existing dispatcher, review of child data processing, rollback and indicative costs at four fleet sizes. Corrected the main guide to distinguish visible screens and managed suspension. Next finish the evidence matrix and file inventory.

## Change inventory

Paths are relative to the repository root. Android Java files use package com.jrujutv.kids under android-child/app/src with the named source set.

| Area | Modified | New |
| --- | --- | --- |
| Android project | android-child/.gitignore, app/build.gradle, main/AndroidManifest.xml | main/res/values/strings.xml, main/res/values-gu/strings.xml, main/res/xml/data_rules.xml |
| Android main Java | DeviceApi.java, DeviceEvents.java, DeviceInventory.java, DeviceWorker.java, MainActivity.java, Notice.java, PolicyEngine.java, ProvisionActivity.java, WatchActivity.java | DomainPolicy.java, FamilyBrowser.java, FamilyGate.java, FamilyRules.java, Pairing.java, ReleaseCheck.java |
| Android QA | androidTest/PolicyProbe.java | androidTest/PersonalProbe.java, test/FamilyRulesTest.java |
| src/app/device-control | DeviceControl.module.css, DeviceControl.tsx, DevicePanels.tsx, device-data.ts | PairDevice.tsx |
| src/app/download | Download.module.css, DownloadActions.tsx, SetupGuide.tsx, page.tsx | privacy/page.tsx |
| Public release | src/constants/kidsRelease.ts, src/middleware.ts | public/.well-known/assetlinks.json, src/app/api/kids/version/route.ts, src/app/kids/open/route.ts, src/constants/kidsArtifact.json, src/constants/kidsArtifact.ts |
| supabase | functions/device-dispatch/transport.ts, tests/device_control.sql | migrations/029_family_protection.sql, tests/device_upgrade.sql, tests/family_protection.sql |
| scripts | test-device-android.mjs, test-device-dashboard.mjs, test-device-db.mjs, test-device-transport.mjs | kids-release.mjs, test-device-personal.mjs, test-device-safety.mjs, test-kids-release.mjs |
| Documentation | DEVICE_CONTROL.md | docs/device-control/ARCHITECTURE.md, DEPLOYMENT.md, FAMILY_GUIDE.md, IMPLEMENTATION_PROGRESS.md, RELEASE.md, TEST_REPORT.md |

## Conditional release handoff

The [test report](TEST_REPORT.md) records the automated results, failures fixed and remaining hardware work. Local implementation and QA are complete for the available fixtures. Migration 029 is tested locally only. The public pointer stays on 1.0.0 preview. Release 1.1.0 remains unsigned and managed QR remains disabled. No live schema, job, distribution, account, key, billing or linked phone changes were made.

The next action is to authorize an isolated staging target with synthetic accounts and provide the original signing configuration via the owner's secure build environment. Then follow [deployment](DEPLOYMENT.md) and [signing](RELEASE.md), test first on a consenting OnePlus CPH2381 Android 14 with a test link, and record physical observations before rollout. Verify operator identity, consent and market eligibility before any real-child pilot. Real Setup Wizard testing is a separate gate limited to new, empty dedicated hardware.

Final review matched all 30 modified and 31 new files to the inventory. All 23 local documentation links across seven guides resolved. Tracked changes passed git diff --check and new files passed whitespace and conflict-marker checks. The managed fixture timings in TEST_REPORT.md are local measurements only.

## OnePlus staging authorization

The owner authorized isolated staging and a signed test APK only. The Android properties, web environment and linked CLI all point at the same live project. The other listed project is inactive and has no staging designation. Neither project was changed. Two password-protected signing stores exist but no usable production signing environment was found. The staging build uses a new test-only signer, separate application ID and private HTTPS endpoint. It omits the production links, messaging setup and management entry points. The first offline attempt lacked two transitive scanner dependencies. Retrying with the standard Android dependency repositories.

## Signed OnePlus test build

Resolved the scanner dependencies and added the explicit subdomain exclusion required by Android lint. The test assembly passed with zero errors and two version advisories. The initial test verifier expected v2 and a literal resource path. The SDK actually produced a v3 signature and shortened resource paths. Verified the v3 signer against its exported staging certificate, verified the embedded TLS certificate by digest, and confirmed staging package identity and exclusion of managed and live components. Published only to the ignored local scratch/oneplus directory. Created a user-private local database and a Gujarati console. Fixed missing SVG namespace in the pairing QR. The local Chrome and HTTPS test passed synthetic sign-in, authenticated pairing, access restriction evidence, restoration and non-destructive unlink. Next check the actual signed APK in an isolated Android emulator.
