# JrujuTV Device Control checkpoint

## Recovery on December 6, 2026

The original task extends the existing parent website and adds an explicitly linked Android Device Owner companion. The master prompt covers parent navigation, multiple children and devices, pairing, inventory, app suspension and verified acknowledgements, offline enforcement, domains, usage limits, study and bedtime schedules, JrujuTV-only mode, access requests, recovery, privacy, notifications, testing and deployment. Work continues on the existing main checkout from f715fc5. Preserve its unstaged and untracked work. No production operation has been approved.

| Owner | Recovered status | Evidence and next action |
|---|---|---|
| Main | PARTIALLY IMPLEMENTED | Prior review, plan and official references are in chat. The FCM HTTP v1 worker, Web Push queue, maintenance and account deletion preflight are on disk. Finish dispatcher tests, operator guide, review and integration results. |
| Database | COMPLETED BUT NOT VERIFIED | Migrations 027 and 028 passed DDL on disposable PostgreSQL. SQL isolation tests are on disk. Original database agent resumed to finish authorization, command lifecycle and SQL integration checks. |
| Android | PARTIALLY IMPLEMENTED | Java sources, manifest and Gradle configuration present. Prior Gradle log records a successful build. Original Android agent resumed to verify the APK, emulator behavior, recovery and advanced modes. |
| Website | COMPLETED BUT NOT VERIFIED | Role-specific navigation, parent page, dashboard and policies exist. Original web agent resumed to complete browser tests, lint and production build. |
| Firebase, distribution and production | BLOCKED — REQUIRES EXTERNAL ACTION | Staging credentials, distribution decisions and explicit production approval remain outstanding. |

## Files and verification

Website changes are under `src/app/device-control/`, `src/constants/nav.ts`, `src/components/layout/{BottomNavBar,SidebarDrawer}.tsx` and `public/sw.js`. Native sources are under `android-child/`. Backend work is in `supabase/migrations/{027_device_control,028_device_notifications}.sql`, `supabase/tests/device_control.sql`, `supabase/functions/device-dispatch/` and `supabase/functions/delete-account/index.ts`.

The `dc_parent` and `dc_device` RPCs use the signed-in Supabase identity. Device calls additionally require an installation-specific secret after pairing. Private tables hold policy versions and the leased command queue. Parents receive scoped invalidations. Android checks its own authority and reports OS results. FCM carries a wake-up signal. Managed Chrome is the supported browser-filtering scope.

The prior session inspected the working tree and applied the SQL files to PGlite. It ran the existing activity and Shorts checks. SDK 36, Gradle 8.13, emulator and system image downloads were recovered in the task-specific temporary directories. Reuse them on this host. The recovered database harness is under `%TEMP%/jrujutv-db-verification`. Avoid live-data QA scripts until a staging environment has been designated.

## Integrated milestones

- **COMPLETED AND VERIFIED**. Fixed the dispatcher's TypeScript error. Deno checked the deployed entry point. `node --test scripts/test-device-transport.mjs` passed all three tests covering signed OAuth assertions, HTTP v1 signals, token errors, known browser destinations and notification receipts.
- **COMPLETED AND VERIFIED**. The SQL harness passed the existing schema prerequisites, both new migrations and `supabase/tests/device_notifications.sql`. Tests exercised recipient isolation, coalescing, leases, retry scheduling, offline notice deduplication and service-only privileges.
- **COMPLETED AND VERIFIED**. The backend agent ran `supabase/tests/device_control.sql` after adding separate offline recovery verification. Tests switched database roles and exercised multi-child and multi-device isolation, expired/replayed pairing, stale acknowledgements, protected apps, concurrent policy edits and verified cleanup.
- **COMPLETED BUT NOT VERIFIED against hosted services**. [Deployment and recovery](DEVICE_CONTROL.md) and [the Vault-backed dispatcher schedule](supabase/device_dispatch_schedule.sql) are on disk. Production operations require owner approval. The frontend agent passed changed-file ESLint and TypeScript. Production build and browser tests continue. The Android agent owns the recovered APK build, emulator and recovery changes.
- **Next action**. Integrate browser/emulator results and run the final SQL suites after any remaining contract changes. Check the Android staging build and update the feature matrix with observed results.

### December 6 verification update

- The production web build and repository lint passed. Chrome exercised role guards, three devices, rapid switching, offline and error states, browser history, parental recovery code handling and advanced policy submissions. The web agent is checking the updated dedicated-mode disclosure.
- Both latest SQL suites passed together. The portable runner is now `node scripts/test-device-db.mjs` after `npm ci`. It uses an in-memory PostgreSQL implementation and authenticated database roles.
- Android JVM tests passed eight schedule and timezone boundary checks. The first AVD had an unusable data partition. An independent, freshly initialized API 30 test AVD, `JrujuPolicyTests` on emulator-5588, booted. Android confirmed the JrujuTV Kids test installation is its Device Owner. The reviewed APK was installed only on that disposable AVD.
- Next run `scripts/test-device-android.mjs` with the test APKs installed. The test connects parent/device RPCs to Android policy instrumentation and verifies launcher behavior. The Android agent owns final companion builds, recovery verification and limited entertainment mode. Production enrollment and deployed push have not been exercised.
- Final local verification on December 6, 2026. The disposable Android integration test passed suspension, Android readback, launcher blocking, restoration, duplicate acknowledgements, process-stop persistence and protected companion handling on the API 30 Device Owner emulator.
- Android Gradle 8.13 with SDK 36 and JDK 17 passed testDebugUnitTest, assembleDebug, assembleDebugAndroidTest and the fixture debug build.
- npm lint, npm build, the dashboard browser suite, existing Shorts and activity suites, both database suites, and the push transport tests passed.
- Production services remain outside this workspace. Firebase, deployed Supabase Edge Functions, staging migration application, Play review, guardian-consent configuration and a physical or organization-provisioned Android device require external setup. No production service or real family account was changed.

## Hosted Device Control RPC fix — December 6, 2026

- **Objective:** Resolve the parent dashboard error shown at `/device-control`: PostgREST could not find `public.dc_parent(p_action, p_body, p_child, p_device)`.
- **Approval:** The user explicitly approved applying migrations `027_device_control.sql` and `028_device_notifications.sql` to the Supabase project shown in the screenshot.
- **Target:** Supabase project `liortxbcrqjqborqqchh`, `JrujuTV / main Production`.
- **Applied:** Migration 027 created the device-control schema, tables, security policies and parent/device RPCs. Migration 028 created the notification outbox, trigger and service RPCs. `NOTIFY pgrst, 'reload schema'` ran successfully.
- **Verification:** SQL checks found `public.dc_parent(text,uuid,uuid,jsonb)`, `public.dc_device(text,uuid,text,jsonb)`, `public.dc_claim_notices()` and `public.dc_finish_notice(uuid,uuid,uuid,boolean)`. `has_function_privilege` confirmed authenticated can execute `dc_parent`; RLS is enabled on `device_control.devices` and `device_control.notification_deliveries`. After reloading the local dashboard, the schema-cache error disappeared and the page showed “No devices linked.” No device registration or family data was created.
- **Editor recovery:** The first 028 editor attempt retained stale SQL and failed. I inspected the target database, confirmed the notification table was absent, cleared the editor buffer, applied 028 once, and verified the resulting table/RPCs.
- **Continuation agent status:** No sub-agents were active or restorable in this continuation. Earlier Android, backend and frontend work and test results remain recorded above; no duplicate agent work was started.
- **Local repository:** Before this checkpoint update, branch `main` was clean at `eba6ec0` (`docs(device-control): record Android build and verification`). No application source changes were needed for this hosted schema-cache issue.
- **Remaining:** The dashboard fix is complete. A linked Android device is still required to verify pairing, inventory and enforcement end to end. Firebase, push deployment and physical-device checks remain external setup items already documented above. No approval is pending.
- **Latest safe checkpoint / next action:** Both approved migrations and the PostgREST schema refresh succeeded; the page now loads without the missing-RPC error. No further action is required for this screenshot issue.
- **Final read-only security check:** All nine private `device_control` tables and `public.device_control_updates` have RLS enabled. The remaining push, maintenance and notification RPCs exist; service-role execution grants for the push and notice claim RPCs are present. No further database changes were made by this check.
