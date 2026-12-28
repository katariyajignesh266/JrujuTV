import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { checkedRelease, provisioningQr, signerSha256 } from '../src/constants/kidsArtifact.ts';
import { validateHosting, verifyManifest } from './kids-release.mjs';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const pin = JSON.parse(await read('src/constants/kidsArtifact.json'));
const session = '1A'.repeat(32);
const managed = {
  ...pin, version: '1.1.0', versionName: '1.1.0', versionCode: 2,
  sha256: 'fbfe'.repeat(16), stable: true, immutable: true, managedTested: true,
};

test('APK and Android App Links use one signing identity', async () => {
  const release = checkedRelease(pin);
  const [statement] = JSON.parse(await read('public/.well-known/assetlinks.json'));
  assert.equal(statement.target.package_name, release.packageName);
  assert.deepEqual(statement.target.sha256_cert_fingerprints, [signerSha256.toUpperCase().match(/../g).join(':')]);
  assert.equal(release.apkUrl, 'https://github.com/katariyajignesh266/JrujuTV/releases/download/v1.3.0/app-release.apk');
  assert.equal(release.versionName, '1.3.0');
  assert.equal(release.versionCode, 4);
  assert.equal(release.sizeBytes, 9516486);
  assert.equal(release.size, '9.5 MB');
  assert.equal(release.sha256, '2bde6fa3da62a77d725a1ee204df031ada0d2e0b7bfd4780af51516b08d07604');
  assert.equal(release.stable, true);
  assert.equal(release.immutable, false);
  assert.equal(release.managedReady, false);
  assert.equal(provisioningQr(pin, session), null);
});

test('The v1.3.0 tag only accepts the verified signed asset', () => {
  for (const invalid of [{ sha256: 'a'.repeat(64) }, { versionCode: 3 }, { sizeBytes: 9516487 },
    { stable: false }, { immutable: true }, { managedTested: true }, { versionName: '1.3.1' },
    { version: '1.3.1', versionName: '1.3.1' }]) {
    assert.throws(() => checkedRelease({ ...pin, ...invalid }));
  }
  const release = checkedRelease({ ...pin, fileName: 'other.apk', apkUrl: 'https://example.invalid/' });
  const asset = { name: 'app-release.apk', state: 'uploaded', content_type: 'application/vnd.android.package-archive',
    browser_download_url: checkedRelease(pin).apkUrl, size: pin.sizeBytes, digest: 'sha256:' + pin.sha256 };
  const meta = { tag_name: 'v1.3.0', draft: false, prerelease: false, immutable: false, assets: [asset] };
  validateHosting(meta, release);
  assert.throws(() => validateHosting({ ...meta, assets: [{ ...asset, name: 'JrujuTV-Kids.apk' }] }, release));
});

test('A rollback uses the previous exact build and cannot relabel either APK', () => {
  const previous = { ...pin, version: '1.2.0', versionName: '1.2.0', versionCode: 3, sizeBytes: 9470890,
    sha256: 'f7af0e712027827192521f95058db492dd897d34d469dc3633a655a2d18a439a' };
  assert.equal(checkedRelease(previous).apkUrl, 'https://github.com/katariyajignesh266/JrujuTV/releases/download/v1.2.0/app-release.apk');
  assert.throws(() => checkedRelease({ ...previous, sha256: pin.sha256 }));
  assert.throws(() => checkedRelease({ ...pin, sha256: previous.sha256 }));
  assert.throws(() => checkedRelease({ ...managed, sha256: pin.sha256 }));
});

test('Reject bad metadata, old signatures and untested managed enrollment', () => {
  for (const invalid of [{ sha256: 'baddigest' }, { versionCode: 1 }, { version: 'latest' },
    { version: '1.0.0', versionName: '1.0.0' }, { packageName: 'com.example.wrong' },
    { certificateSha256: '0'.repeat(64) }, { stable: false }, { immutable: false }, { managedTested: 'true' }]) {
    assert.throws(() => provisioningQr({ ...managed, ...invalid }, session));
  }
  assert.equal(provisioningQr({ ...managed, managedTested: false }, session), null);
  for (const invalid of [null, '', 'A'.repeat(12), 'A'.repeat(32), session.toLowerCase(), session + '?wipe=yes']) {
    assert.equal(provisioningQr(managed, invalid), null);
  }
});

test('Only six Setup Wizard extras, immutable APK digest and a one-use pairing secret', () => {
  const qr = JSON.parse(provisioningQr(managed, session));
  const prefix = 'android.app.extra.PROVISIONING_';
  assert.deepEqual(qr, {
    [prefix + 'DEVICE_ADMIN_COMPONENT_NAME']: 'com.jrujutv.kids/.GuardianAdmin',
    [prefix + 'DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION']: checkedRelease(managed).apkUrl,
    [prefix + 'DEVICE_ADMIN_PACKAGE_CHECKSUM']: Buffer.from(managed.sha256, 'hex').toString('base64url'),
    [prefix + 'DEVICE_ADMIN_MINIMUM_VERSION_CODE']: 2,
    [prefix + 'LEAVE_ALL_SYSTEM_APPS_ENABLED']: true,
    [prefix + 'ADMIN_EXTRAS_BUNDLE']: { jruju_session: session },
  });
});

test('Signed release manifest checks reject debug, wrong signer and missing owner callback', () => {
  const badging = "package: name='com.jrujutv.kids' versionCode='2' versionName='1.1.0'\nsdkVersion:'28'\ntargetSdkVersion:'36'";
  const xml = '"com.jrujutv.kids.GuardianAdmin" "android.app.action.GET_PROVISIONING_MODE" ' +
    '"android.app.action.ADMIN_POLICY_COMPLIANCE" "android.permission.BIND_DEVICE_ADMIN"';
  const signer = 'Number of signers: 1\nVerified using v2 scheme (APK Signature Scheme v2): true\nSigner #1 certificate SHA-256 digest: ' + signerSha256;
  assert.equal(verifyManifest(badging, xml, signer).versionCode, 2);
  assert.throws(() => verifyManifest(badging + '\napplication-debuggable', xml, signer));
  assert.throws(() => verifyManifest(badging, xml, signer.replace(signerSha256, 'f'.repeat(64))));
  assert.throws(() => verifyManifest(badging, xml.replace('GET_PROVISIONING_MODE', 'OTHER'), signer));
  assert.throws(() => verifyManifest(badging.replace('28', '30'), xml, signer));
});

test('GitHub release verification rejects checksum mismatch, mutable tags and redirects to unrelated URLs', () => {
  const release = checkedRelease(managed);
  const asset = { name: release.fileName, state: 'uploaded', content_type: 'application/vnd.android.package-archive',
    browser_download_url: release.apkUrl, size: release.sizeBytes, digest: 'sha256:' + release.sha256 };
  const meta = { tag_name: 'v1.1.0', draft: false, prerelease: false, immutable: true, assets: [asset] };
  validateHosting(meta, release);
  for (const invalid of [{ digest: 'sha256:' + '00'.repeat(32) }, { browser_download_url: 'https://example.invalid/file.apk' },
    { content_type: 'text/html' }, { size: 0 }]) {
    assert.throws(() => validateHosting({ ...meta, assets: [{ ...asset, ...invalid }] }, release));
  }
  assert.throws(() => validateHosting({ ...meta, immutable: false }, release));
  assert.throws(() => validateHosting({ ...meta, prerelease: true }, release));
});
