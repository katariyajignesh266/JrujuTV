// The v1 installation identity must survive upgrades. Never substitute the debug signer.
export const signerSha256 = '63f06a110989de882b7ebbb345ff2adc66c174f0ad8f13c3aa5f3ccdbe2ef792';
export const packageName = 'com.jrujutv.kids';
export const repository = 'katariyajignesh266/JrujuTV';
const releases = `https://github.com/${repository}/releases`;
const previewSha256 = 'c694da125b88db00f169cf4ec584bd976d730c1ce95b768868b88dfd5bc73d54';
// These GitHub releases were published without immutability. Only the exact
// verified builds are eligible for personal devices, including on rollback.
const mutableBuilds = [
  { version: '1.2.0', versionCode: 3, sizeBytes: 9470890, sha256: 'f7af0e712027827192521f95058db492dd897d34d469dc3633a655a2d18a439a' },
  { version: '1.3.0', versionCode: 4, sizeBytes: 9516486, sha256: '2bde6fa3da62a77d725a1ee204df031ada0d2e0b7bfd4780af51516b08d07604' },
] as const;

export function mutableBuild(version: string) {
  return mutableBuilds.find(build => build.version === version);
}

type Artifact = {
  packageName: string; version: string; versionName: string; versionCode: number;
  minSdk: number; sizeBytes: number; sha256: string; certificateSha256: string;
  stable: boolean; immutable: boolean; managedTested: boolean;
};

export function checkedRelease(artifact: Artifact) {
  const { version, versionCode, versionName, minSdk, sizeBytes, sha256, certificateSha256,
    stable, immutable, managedTested } = artifact;
  const legacy = version === '1.0.0' && versionName === '1.0' && versionCode === 1 &&
    sha256 === previewSha256 &&
    sizeBytes === 8511672 && stable === false && immutable === false && managedTested === false;
  const pinned = mutableBuild(version);
  const validHosting = pinned
    ? versionCode === pinned.versionCode && sizeBytes === pinned.sizeBytes && sha256 === pinned.sha256 &&
      immutable === false && managedTested === false
    : immutable === true && !mutableBuilds.some(build => build.sha256 === sha256);
  if (artifact.packageName !== packageName || certificateSha256 !== signerSha256 ||
      minSdk !== 28 || !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 ||
      !Number.isSafeInteger(versionCode) || typeof version !== 'string' ||
      !/^\d+\.\d+\.\d+$/.test(version) || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
      (!legacy && (versionCode < 2 || version === '1.0.0' || sha256 === previewSha256 ||
        versionName !== version || stable !== true || !validHosting ||
        typeof managedTested !== 'boolean'))) {
    throw new Error('Release metadata failed validation. Verify the signed Android APK before deployment.');
  }
  // Derive URLs from the validated tag, never accept download locations from request data.
  const fileName = pinned ? 'app-release.apk' : 'JrujuTV-Kids.apk';
  return Object.freeze({
    packageName, version, versionName, versionCode, minSdk, sizeBytes, sha256, certificateSha256,
    stable, immutable, managedReady: stable && immutable && managedTested && versionCode >= 2,
    fileName, size: (sizeBytes / 1_000_000).toFixed(1) + ' MB', android: 'Android 9+',
    apkUrl: `${releases}/download/v${version}/${fileName}`,
    notesUrl: `${releases}/tag/v${version}`,
  });
}

/** Only for Android Setup Wizard on an empty, dedicated device. Never a normal pairing QR. */
export function provisioningQr(artifact: Artifact, code: string): string | null {
  const release = checkedRelease(artifact);
  if (!release.managedReady || typeof code !== 'string' || !/^[A-F0-9]{64}$/.test(code)) return null;
  const digest = release.sha256.match(/../g)!.map(byte => parseInt(byte, 16));
  const checksum = btoa(String.fromCharCode(...digest)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return JSON.stringify({
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': packageName + '/.GuardianAdmin',
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': release.apkUrl,
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM': checksum,
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_MINIMUM_VERSION_CODE': release.versionCode,
    'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
    'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': { jruju_session: code },
  });
}
