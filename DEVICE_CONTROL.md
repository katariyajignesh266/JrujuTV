# JrujuTV Device Control

**Kids 1.3.0 candidate (build 4)** adds [website protection, setup, release steps and acceptance checks](docs/device-control/WEBSITE_PROTECTION.md). Apply migration 032 after 031. The public APK remains pinned to the previously verified release until the new signed build is tested and published.

Use [the bilingual family guide](docs/device-control/FAMILY_GUIDE.md) for existing Android phones. Standard and Enhanced use ordinary installation and pairing. Neither requires a reset. Fully Managed is separate, optional and limited to supported empty devices. Never erase an existing phone for setup.

[Architecture, privacy and platform research](docs/device-control/ARCHITECTURE.md) · [Migration and deployment](docs/device-control/DEPLOYMENT.md) · [Release and signing](docs/device-control/RELEASE.md) · [QA report](docs/device-control/TEST_REPORT.md) · [Implementation log](docs/device-control/IMPLEMENTATION_PROGRESS.md)

Parents open **Device Control** from the middle mobile tab or desktop sidebar. Choose a child and a device before changing a policy. Android reports the actual state. The dashboard keeps that observation, its timestamp and the desired policy version separate. A command can remain pending while a device is offline.

## Download JrujuTV Kids

For a signed-in child, **Device Control** opens `/download`. The page is public so a family can scan its QR code on the child’s Android device before signing in. The code contains only the page URL. The parent can continue using the web dashboard. The separate `/download-app` page still offers browser installation.

The **Download for Android** link uses `GET /api/download/kids`. It returns a non-cacheable 302 to the pinned GitHub release. GitHub serves the APK directly. No GitHub token, APK copy on Render or child credentials are needed. Android asks the family to confirm installation. Linking still requires the guardian and the child’s credentials in the companion.

The signed [JrujuTV Kids 1.2.0 release](https://github.com/katariyajignesh266/JrujuTV/releases/tag/v1.2.0) uses `app-release.apk` (build 3, 9.5 MB). It supports manual and QR pairing. Automatic Enhanced setup and background version checks require migration 030. The dashboard shows the phone’s reported version separately from the available download. Use the release runbook and the verified metadata generator for `src/constants/kidsArtifact.json`. Managed provisioning remains disabled for this release.

## Install on a staging project

1. Use an existing JrujuTV staging database with the parent/child auth schema, the corrected access-token hook and migration 013 for browser push subscriptions. Use a signed-in parent account and children created by JrujuTV. Confirm child JWTs carry the trusted child role and parent ID under `app_metadata`.
2. Check which migrations are already installed. Apply only missing migrations 027, 028, 029, [030](supabase/migrations/030_enhanced_auto_sync.sql) and [031](supabase/migrations/031_device_sync_recovery.sql) in that order. For the 029 step on an installation through 028, use `psql -X --single-transaction -v ON_ERROR_STOP=1 -f supabase/migrations/029_family_protection.sql`. Use the intended staging connection. The migrations directory also contains historical rollback scripts. Never run the entire directory indiscriminately.
3. Run `node scripts/test-device-db.mjs` against the bundled in-memory database for all nine suites, including populated upgrades, website reporting, Chrome access after session renewal and simulated dispatch. The existing staging `supabase_realtime` publication should include `public.device_control_updates`. Only scoped change timestamps need publication.
4. Update the staging `device-dispatch` Edge Function after migration 029. Verify the existing delete-account guard, JWT hook and child-login function. Keep JWT verification enabled and service-role credentials exclusively in the server environment.
5. Keep the existing Render build, start command and health probe. Use the staging project's `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. The existing server routes retain their own environment requirements. Run `npm ci`, `npm run build`, then `npm start`. Sign in and test `/device-control`. The dashboard calls the RPCs through the signed-in Supabase client.

## Build the Android companion

Use JDK 17, Android SDK 36 and Gradle 8.13. Create an ignored android-child/config.properties file with the staging Supabase URL and publishable client key.

~~~properties
JRUJU_SUPABASE_URL=https://your-project.supabase.co
JRUJU_SUPABASE_PUBLIC_KEY=your-anon-or-publishable-key
~~~

The values are compiled into the client as public configuration. Service-role keys, Firebase service-account JSON and recovery secrets stay out of this file. Build the debug APK and disposable-device test artifacts with:

~~~powershell
gradle -p android-child testDebugUnitTest assembleDebug assembleDebugAndroidTest :fixture:assembleDebug
~~~

Debug output is under `android-child/app/build/outputs/apk/debug/`. See the release runbook for the original signer, environment and artifact checks. The app targets API 36 and supports API 28+. Ordinary pairing never requests Android ownership.

The isolated Android tests run on JrujuPolicyTests with a synthetic app fixture. See the QA report for the personal and managed test prerequisites.

## Configure delivery

Enable the Firebase Cloud Messaging API in the Android app's Firebase project. Grant a dedicated server service account the FCM send permission. Store its JSON in the **Edge Function secret** `DEVICE_FCM_SERVICE_ACCOUNT_JSON`. Supply the public Android client configuration separately at `android-child/app/google-services.json`. The worker signs an OAuth assertion for the Firebase Messaging scope and sends a collapsible normal-priority data message through HTTP v1. Android subsequently authenticates to PostgREST to retrieve the snapshot. [Firebase HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api)

Set `DEVICE_DISPATCH_SECRET` to a random secret of at least 32 characters. Reuse the existing Web Push environment values `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`. The parent subscribes using the site's notification settings. The Web Push payload contains generic family activity text, an event ID and a link to Device Control. Notification bodies omit package names, child names and usage history.

Enable Supabase Cron, Vault and pg_net. In Vault, store `device_project_url` (the canonical HTTPS project URL), `device_gateway_jwt` (a gateway-accepted JWT such as the project's legacy anon JWT) and `device_dispatch_secret` (the same random secret used by the worker). Install [the schedule](supabase/device_dispatch_schedule.sql) on staging after reviewing the target. The schedule installs an immediate post-commit dispatch trigger for commands with a push registration and retains the once-a-minute retry job. Verify successful HTTP responses in the pg_net response log and inspect the Edge logs for failures. Each run claims up to 20 commands and 20 browser notices. Check backlog and latency at the intended fleet size. Missing FCM or VAPID configuration is reported as `unconfigured` for that transport. [Scheduling Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions)

## Pair, operate and recover

1. In the parent dashboard select the intended child, read the device-data disclosure and generate a pairing code. Save the separate offline recovery code privately. Generating a replacement pairing code invalidates the older invitation.
2. On the existing phone, install or update in place. Sign in as the child and pair using the code or ordinary QR with guardian approval. Keep monitoring visible. Reports require permission and usage sharing. With Kids 1.2.0 and migration 030, the guardian’s Enhanced invitation and setup consent enable automatic startup after Android permissions. Standard stays separate. Use the status in the device report to decide which controls are available.
3. Select the registered device. Check the management mode, capabilities, last contact and installed inventory. Choose an eligible nonessential app and confirm the change. In Enhanced, check for the visible family screen on launch and its matching report. On a fully managed test device, check Android's launcher behavior and suspension readback. In Standard, expect reminders only. Repeat after allowing the app. Test a second phone and a second child separately.
4. Use **Device settings → Unlink** while the device is reachable. Wait for confirmed cleanup before erasing the device record or deleting the account. If the phone is offline, use the local parent recovery action and the saved recovery code. Reconnect it so the companion can complete the receipt. Keep the authorized parent session available until recovery finishes. A permanently lost device cannot provide confirmation.

## Data and enforcement boundaries

The private database schema stores a per-installation credential digest, app inventory, policies, access requests, command history and authorized usage aggregates. A family can erase the record after confirmed cleanup. Daily usage, event history, resolved requests and superseded historical commands are pruned after about 30 days. The current device, policy and current command persist until removal. Pairing and throttling records are short-lived. Backups follow the host's configured retention. Inventory includes eligible launcher apps visible through Android's package visibility rules. Protected apps and essential system services stay available. [Android package visibility](https://developer.android.com/training/package-visibility)

Standard and Enhanced offer domain rules inside the Kids family browser. Managed devices can receive supported Chrome settings. From Kids 1.3, a separately approved local VPN filters Android DNS for other browsers and apps in this profile. Cached pages and independent resolvers can bypass DNS rules. App usage estimates foreground intervals. Android can delay background work, limit changes and expiration. Managed suspensions can persist until released. Enhanced screens stop with their foreground service. [Android device-management APIs](https://developer.android.com/reference/android/app/admin/DevicePolicyManager)

## Release and rollback

Before distribution, complete operator contact, consent, privacy and retention review, Play or alternative distribution checks and physical-device testing. A separate system reset destroys data and is outside this product. Only consider managed QR on a new, empty dedicated device. See the release runbook for the independent approval gates.

For rollback, stop new offers and keep compatible RPCs, recovery, notifications and the named dispatcher running for existing phones. Retain migration 029 and stored policy history. See the deployment guide for safe rollback. A web rollback alone cannot remove Android restrictions.
