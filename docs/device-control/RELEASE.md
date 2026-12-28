# Android release and update runbook

For the **1.3.0 candidate (build 4)**, see the [website protection rollout](WEBSITE_PROTECTION.md). Complete migration 032, VPN disclosures and device testing first. Keep the existing approved artifact pinned until a new release is verified.

The automatic Enhanced release is 1.2.0 (version code 3). Apply migration 030 after 029, install the updated dispatch schedule and deploy the matching guardian dashboard. Test an in-place upgrade from 1.1.0 with a previously active Enhanced link and a separate Standard link. Confirm permission prompts, visible protection, background updates, network recovery and guardian unlink. The staging package and unsigned production assembly are unsuitable for distribution.

## Distribution status on 23 December 2026

The [public GitHub asset](https://github.com/katariyajignesh266/JrujuTV/releases/download/v1.2.0/app-release.apk) is the signed **1.2.0** release. GitHub reported `prerelease=false` and `immutable=false`. The release verifier accepts this exact build and digest for personal phones. Managed enrollment stays disabled. Future stable releases still require immutable tags.

| Verified with GitHub’s public API, Android SDK tools and a direct HTTPS download | Result |
|---|---|
| Android package, version name, code | `com.jrujutv.kids`, 1.2.0, 3 |
| Minimum and target Android SDK | 28 (Android 9), 36 |
| Asset size | 9,470,890 bytes |
| APK SHA-256 | `f7af0e712027827192521f95058db492dd897d34d469dc3633a655a2d18a439a` |
| Signing certificate SHA-256 | `63f06a110989de882b7ebbb345ff2adc66c174f0ad8f13c3aa5f3ccdbe2ef792` |
| Android verification | One signer, APK Signature Scheme v2, no debug flag |
| HTTPS delivery | Public GitHub asset redirect to `release-assets.githubusercontent.com`, status 200, MIME `application/vnd.android.package-archive` |

The upstream file can change after verification. Run `node scripts/kids-release.mjs check` before deployment and recheck after deployment. The redirect sends users directly to GitHub without verifying each download. Setup Wizard enrollment, signed in-place upgrades and physical-device behavior require separate tests.

## Build and verify a candidate

1. Use a reviewed checkout, Node 24, JDK 17, Android SDK platform 36, Build Tools 36.0.0 and Gradle 8.13. Set `ANDROID_HOME`. Keep the original production signing key under the account owner’s control. A different signing key cannot replace an installed APK through this workflow. See [Android app signing](https://developer.android.com/studio/publish/app-signing).
2. Supply `JRUJU_SUPABASE_URL` (HTTPS) and `JRUJU_SUPABASE_PUBLIC_KEY` (publishable client key) as environment settings or in ignored `android-child/config.properties`. Local properties take precedence. Verify the intended deployment target. Use the Android client configuration for the same package in ignored `android-child/app/google-services.json`. Never put privileged Supabase or Firebase credentials in the client.
3. Set `JRUJU_KEYSTORE` to the original keystore’s absolute path outside the repository. Supply `JRUJU_STORE_PASSWORD`, `JRUJU_KEY_ALIAS` and `JRUJU_KEY_PASSWORD` to the Gradle process via a local secret manager or protected CI environment. Never echo these settings, upload the keystore or paste passwords into a shell command. Check that no debug or unsigned output enters the publication directory.
4. Keep the package, notification channel, encrypted preference record, Android Keystore alias, device admin receiver and supported minimum platform compatible. The first Enhanced build uses version 1.1.0 and version code 2. Later packages need a new version tag and monotonically higher code.

Run these engineering checks from the repository root.

~~~text
node scripts/test-kids-release.mjs
node scripts/kids-release.mjs check
gradle -p android-child --no-daemon :app:testDebugUnitTest :app:lintRelease :app:assembleRelease
node scripts/kids-release.mjs verify android-child/app/build/outputs/apk/release/app-release.apk
~~~

`check` is a public, read-only network audit. `verify` checks the candidate locally with [apksigner](https://developer.android.com/studio/command-line/apksigner) and `aapt`. It rejects an unrecognized signer, debug or test builds, incorrect package, incompatible SDK versions, missing provisioning callbacks and version reuse for changed bytes. An unsigned build without the four signing settings is unsuitable for families.

## Authorize distribution separately

1. Test the signed update over v1 on a consenting test phone, preserving app storage. Verify existing linked child, device record, installation secret, notification settings, private data, apps, accounts, permissions, offline recovery and inventory. Confirm Enhanced starts only after local authorization. Repeat with a managed test device for suspension and restoration. Stop if Android refuses the upgrade. Never use removal or data clearing as a fix.
2. Confirm backend compatibility, consent and privacy review, operator contact, monitoring disclosures, release approval and Android developer registration. Confirm the release with the original signer. The tools in this repository perform no publication.
3. An authorized maintainer can enable [immutable releases](https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/immutable-releases), create a draft tag matching the version name (for example `v1.1.0`), attach the verified bytes as `JrujuTV-Kids.apk`, supply accurate release notes and publish as stable. GitHub must serve a public release asset with the Android APK MIME type, matching size and SHA-256. Do not put a private-repository token on a phone or in a public redirect.
4. After authorized publication, run the following on the **same signed bytes**. The tool rechecks the hosted artifact before changing the local pin. Review and deploy the pin alongside the site through the existing Render workflow.

~~~text
node scripts/kids-release.mjs prepare android-child/app/build/outputs/apk/release/app-release.apk
node scripts/test-kids-release.mjs
node scripts/kids-release.mjs check
~~~

`src/constants/kidsArtifact.json` is the approved release pointer. The redirect, public version API, guide and QR share it. A newer GitHub upload never promotes itself. `GET /api/kids/version` exposes a non-cacheable status including `stable`, `immutable`, `managedReady`, Android version code, minimum SDK, size, digests and version-specific URL. Only a higher compatible stable version should be offered. The user confirms the install with Android.

## Separate managed-device gate

Ordinary installation, updates and pairing work independently. Only a compatible, empty, dedicated phone at initial setup is eligible for managed enrollment. A separate reset erases personal data. Android can prompt for a reset on provisioning failure, including a checksum mismatch. Stop at such a prompt. Never attempt this test on a personal phone. See [Android provisioning checksums](https://developer.android.com/reference/android/app/admin/DevicePolicyManager#EXTRA_PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM).

Managed QR generation requires verified higher-version immutable metadata and a recorded compatibility test. In an isolated staging checkout, use the verified release metadata and enable `managedTested` for the controlled test only. Keep that staging change out of the deployment branch. Test the real download chain, accepted checksum, setup disclosures, explicit dedicated mode, ownership readback, guardian binding, cancellation, expiry, retry and recovery before enabling it publicly. Review manufacturer, distribution and policy eligibility separately. After successful verification and approval, rerun `prepare` with `--managed-tested` using the same signed file. Leave the flag off if the OEM cannot follow the HTTPS redirect, the target market is ineligible or tests are incomplete. A normal `prepare` with the currently pinned bytes turns the managed offer back off.

The QR contains a version-specific download URL, URL-safe base64 of the 32-byte APK SHA-256 digest, the minimum version code, admin receiver, request to keep system apps enabled, and only the temporary enrollment code inside the admin extras. Its [Android provisioning extras](https://developer.android.com/reference/android/app/admin/DevicePolicyManager#EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE) carry no family password, recovery code, Wi-Fi credentials or permanent device secret. A revoked or expired session prevents family binding. Android setup authority is separate, so cancelling a code cannot remove ownership already granted by Android.

## Deployment checks and rollback

- Verify `/api/download/kids` redirects to the pin even with untrusted query parameters. Check that `/api/kids/version` matches the served APK.
- Serve `https://jrujutv.onrender.com/.well-known/assetlinks.json` as JSON with no redirect. Its signing certificate must match the APK. Check that the [verified Android App Link](https://developer.android.com/training/app-links/configure-assetlinks) `https://jrujutv.onrender.com/kids/open` opens only the companion home screen. Without a supported installed handler it redirects to `/download#open`. No pairing or recovery credentials belong in these URLs.
- To stop offering a bad update, restore the last reviewed release pointer and web build. Keep recovery endpoints and compatible schemas available. Android will reject a lower version code over a newer install. Fix forward using the same signer and a higher build number.

## Accounts and cost

[Android developer verification](https://developer.android.com/developer-verification) started for participating stores on certified devices in Brazil, Indonesia, Singapore and Thailand on 30 September 2026, with wider rollout planned from 2027. Confirm current country, channel and account eligibility before distribution. Direct APK hosting does not confer Android or Play approval. A full Android Developer Console registration has a US$25 fee. Limited distribution is free for eligible users with a cap of 50 devices. See the [verification FAQ](https://developer.android.com/developer-verification/guides/faq). Review [Google Play monitoring requirements](https://support.google.com/googleplay/android-developer/answer/12955211) and foreground service declarations separately if targeting Play.

GitHub serves the APK bytes. One 1.2.0 download per device uses about 9.47 MB, 94.7 MB, 947 MB and 9.47 GB for 1, 10, 100 and 1,000 devices respectively. Retries, updates and larger APKs increase that traffic. The website has no per-request dependency on GitHub’s API. The release audit uses it only when an operator runs the check.
