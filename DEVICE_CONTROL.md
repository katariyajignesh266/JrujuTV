# JrujuTV Device Control

Parents open **Device Control** from the middle mobile tab or desktop sidebar. Choose a child and a device before changing a policy. Android reports the actual state. The dashboard keeps that observation, its timestamp and the desired policy version separate. A command can remain pending while a device is offline.

## Download JrujuTV Kids

For a signed-in child, **Device Control** opens `/download`. The page is public so a family can scan its QR code on the child’s Android device before signing in. The code contains only the page URL. The parent can continue using the web dashboard. The separate `/download-app` page still offers browser installation.

The **Download for Android** link uses `GET /api/download/kids`. It returns a non-cacheable 302 to the pinned GitHub release. GitHub serves the APK directly. No GitHub token, APK copy on Render or child credentials are needed. Android asks the family to confirm installation. Linking still requires the guardian and the child’s credentials in the companion.

For each release, verify the signed APK, minimum Android version, size and GitHub asset name before updating `src/constants/kidsRelease.ts` and the expected release URL in `scripts/test-device-dashboard.mjs`. The current release tag is `v1.0.0` and the Android manifest reports `1.0` (version code 1). Run `node scripts/test-device-dashboard.mjs` to check role navigation, the redirect and pairing UI against the local fixture.

## Install on a staging project

1. Use an existing JrujuTV staging database with the parent/child auth schema, the corrected access-token hook and migration 013 for browser push subscriptions. Use a signed-in parent account and children created by JrujuTV. Confirm child JWTs carry the trusted child role and parent ID under `app_metadata`.
2. Apply the **two new migrations in order** using a database administrator connection. Use `psql -X --single-transaction -v ON_ERROR_STOP=1 -f supabase/migrations/027_device_control.sql`, then the same command with `028_device_notifications.sql`. Set the target using your normal staging connection configuration. The repository also contains historical rollback scripts in its migrations directory. Select the intended files explicitly.
3. On a disposable test database, run `psql -X -v ON_ERROR_STOP=1 -f supabase/tests/device_control.sql` and then `supabase/tests/device_notifications.sql` with the same flags. The fixtures run in rolled-back transactions. The existing `supabase_realtime` publication should include `public.device_control_updates`. Only scoped change timestamps need publication.
4. Deploy `device-dispatch` and the updated `delete-account` **after both migrations** with `supabase functions deploy <function-name> --project-ref <staging-ref>`. Keep JWT verification enabled for the dispatcher and verify the existing child-login function can complete a username/password sign-in. Runtime access to the service role stays in the Edge environment.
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

The debug APK is under android-child/app/build/outputs/apk/debug/. For a signed release, configure an Android keystore through Gradle's local signing configuration, use gradle -p android-child bundleRelease, and keep the keystore and passwords outside the repository. The app targets API 36 and requires supported Device Owner provisioning for operating-system app suspension. A normal child login does not create Device Owner authority.

The isolated Android verification uses the disposable JrujuPolicyTests AVD and generated QA fixture. Run JRUJU_TEST_SERIAL=emulator-5588 node scripts/test-device-android.mjs after installing the app, fixture and instrumentation APKs. This test changes only the disposable emulator and an in-memory database.

## Configure delivery

Enable the Firebase Cloud Messaging API in the Android app's Firebase project. Grant a dedicated server service account the FCM send permission. Store its JSON in the **Edge Function secret** `DEVICE_FCM_SERVICE_ACCOUNT_JSON`. Supply the public Android client configuration separately at `android-child/app/google-services.json`. The worker signs an OAuth assertion for the Firebase Messaging scope and sends a collapsible normal-priority data message through HTTP v1. Android subsequently authenticates to PostgREST to retrieve the snapshot. [Firebase HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api)

Set `DEVICE_DISPATCH_SECRET` to a random secret of at least 32 characters. Reuse the existing Web Push environment values `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`. The parent subscribes using the site's notification settings. The Web Push payload contains generic family activity text, an event ID and a link to Device Control. Notification bodies omit package names, child names and usage history.

Enable Supabase Cron, Vault and pg_net. In Vault, store `device_project_url` (the canonical HTTPS project URL), `device_gateway_jwt` (a gateway-accepted JWT such as the project's legacy anon JWT) and `device_dispatch_secret` (the same random secret used by the worker). Install [the schedule](supabase/device_dispatch_schedule.sql) on staging after reviewing the target. A named job dispatches once a minute. Verify successful HTTP responses in the pg_net response log and inspect the Edge logs for failures. Each run claims up to 20 commands and 20 browser notices. Check backlog and latency at the intended fleet size. Missing FCM or VAPID configuration is reported as `unconfigured` for that transport. [Scheduling Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions)

## Pair, operate and recover

1. In the parent dashboard select the intended child, read the device-data disclosure and generate a pairing code. Save the separate offline recovery code privately. Generating a replacement pairing code invalidates the older invitation.
2. Install the configured JrujuTV Kids APK on the authorized device. Follow the Android guide for dedicated-device provisioning. The child signs in and enters the pairing code. Allow the visible management notification. Enable Android usage access only when the family wants usage reports or daily limits.
3. Select the registered device. Check the management mode, capabilities, last contact and installed inventory. To verify a block, choose an eligible nonessential app, confirm the change, observe Android's launcher behavior and wait for the matching device acknowledgement. Repeat after allowing the app. Test a second phone and a second child separately.
4. Use **Device settings → Unlink** while the device is reachable. Wait for confirmed cleanup before erasing the device record or deleting the account. If the phone is offline, use the local parent recovery action and the saved recovery code. Reconnect it so the companion can complete the receipt. Keep the authorized parent session available until recovery finishes. A permanently lost device cannot provide confirmation.

## Data and enforcement boundaries

The private database schema stores a per-installation credential digest, app inventory, policies, access requests, command history and authorized usage aggregates. A family can erase the record after confirmed cleanup. Daily usage, event history, resolved requests and superseded historical commands are pruned after about 30 days. The current device, policy and current command persist until removal. Pairing and throttling records are short-lived. Backups follow the host's configured retention. Inventory includes eligible launcher apps visible through Android's package visibility rules. Protected apps and essential system services stay available. [Android package visibility](https://developer.android.com/training/package-visibility)

Managed Chrome receives enterprise URL rules. Other browsers, in-app web traffic, captive-portal surfaces and private network traffic are outside that feature's scope. HTTPS content and DNS requests are not inspected. App usage is an estimate of foreground intervals. Daily limits, timed grants and schedules are reevaluated when Android permits background work and during synchronization. Device clock changes, a force-stop and background restrictions can delay transitions. Android maintains an applied package suspension between runs. [Android device-management APIs](https://developer.android.com/reference/android/app/admin/DevicePolicyManager)

## Release and rollback

Before distributing to families, publish the operator's privacy and retention notice, named contact and guardian deletion process. Determine the applicable consent mechanism for the audience and jurisdictions. The pairing flow records authorization to link a child account. Independent legal and Play review of guardian verification, children's data, package visibility, monitoring disclosure, target audience and Data Safety declarations is outstanding. Device Owner enrollment requires a suitable dedicated device and can require a new or freshly reset device. A factory reset requires separate explicit authorization. [Google Play monitoring declaration](https://support.google.com/googleplay/android-developer/answer/12955211) · [Google Play target SDK requirements](https://support.google.com/googleplay/android-developer/answer/11926878) · [FTC COPPA guidance](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions)

For rollback, stop issuing new pairing codes. Keep the companion, RPCs, dispatcher and recovery UI available until every managed device has acknowledged cleanup. Verify revoked devices reject policy fetches. Then unschedule the named job with `select cron.unschedule('jrujutv-device-dispatch')` and restore the preceding web/Edge versions. Retain the additive tables while auditing recovery. Any production migration, credential change, data removal or production rollout requires owner approval. A web rollback alone cannot remove an Android restriction.
