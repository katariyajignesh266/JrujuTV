// Offline signer check, read-only upstream audit, and owner-run metadata preparation.
// None of these commands can publish an APK, access a signing key or install software.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkedRelease, mutableReleaseVersion, packageName, repository, signerSha256 } from '../src/constants/kidsArtifact.ts';

const manifest = new URL('../src/constants/kidsArtifact.json', import.meta.url);
const mime = 'application/vnd.android.package-archive';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function check(success, message) {
  if (!success) throw new Error(message);
}

export function verifyManifest(badging, xml, signature) {
  const fields = badging.match(/^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m);
  check(fields?.[1] === packageName && /^sdkVersion:'28'/m.test(badging) &&
    Number(badging.match(/^targetSdkVersion:'(\d+)'/m)?.[1]) >= 36,
  'Wrong package, minimum SDK or target SDK.');
  check(!/application-debuggable/.test(badging) && !/android:(debuggable|testOnly)\([^)]*\)=\(type 0x12\)0x[f1]/i.test(xml),
    'Debug or test-only Android builds are ineligible.');
  check(/Number of signers: 1\r?$/m.test(signature) && /Verified using v[23] scheme .*: true/m.test(signature) &&
    signature.match(/Signer #1 certificate SHA-256 digest: ([\da-f]{64})/i)?.[1].toLowerCase() === signerSha256,
  'The APK must have a valid signature matching the installed v1 signer.');
  for (const component of ['com.jrujutv.kids.GuardianAdmin', 'android.app.action.GET_PROVISIONING_MODE',
    'android.app.action.ADMIN_POLICY_COMPLIANCE', 'android.permission.BIND_DEVICE_ADMIN']) {
    check(xml.includes('"' + component + '"'), 'Missing managed enrollment component ' + component);
  }
  return { packageName, versionName: fields[3], versionCode: Number(fields[2]), minSdk: 28, certificateSha256: signerSha256 };
}

async function inspect(file) {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
    (process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'));
  check(sdk, 'Set ANDROID_HOME to the SDK with build tools 36.0.0.');
  const tools = join(sdk, 'build-tools', '36.0.0');
  const aapt = join(tools, process.platform === 'win32' ? 'aapt.exe' : 'aapt');
  const apk = resolve(file);
  const bytes = await readFile(apk);
  const run = (exe, args) => execFileSync(exe, args, {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const signature = run('java', ['-jar', join(tools, 'lib', 'apksigner.jar'), 'verify', '--verbose', '--print-certs', apk]);
  const badging = run(aapt, ['dump', 'badging', apk]);
  const xml = run(aapt, ['dump', 'xmltree', apk, 'AndroidManifest.xml']);
  return { ...verifyManifest(badging, xml, signature), sizeBytes: bytes.length, sha256: digest(bytes) };
}

export function validateHosting(meta, release) {
  const asset = meta.assets?.find(item => item.name === release.fileName);
  check(meta.tag_name === 'v' + release.version && meta.draft === false && meta.prerelease === !release.stable &&
    meta.immutable === release.immutable && asset?.state === 'uploaded' && asset.content_type === mime &&
    asset.browser_download_url === release.apkUrl && asset.size === release.sizeBytes &&
    asset.digest === 'sha256:' + release.sha256, 'Release status, file, MIME type, size or checksum mismatch.');
}

async function publicBytes(release) {
  const response = await fetch('https://api.github.com/repos/' + repository + '/releases/tags/v' + release.version, {
    redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  check(response.ok, 'GitHub cannot provide the public release.');
  validateHosting(await response.json(), release);
  const request = url => fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(60000) });
  let result = await request(release.apkUrl);
  if ([301, 302, 303, 307, 308].includes(result.status)) {
    const target = new URL(result.headers.get('location'));
    check(target.origin === 'https://release-assets.githubusercontent.com' && !target.username && !target.password,
      'Unexpected release redirect.');
    result = await request(target);
  }
  check(result.status === 200 && result.headers.get('content-type') === mime &&
    Number(result.headers.get('content-length')) === release.sizeBytes, 'APK response is not a direct public Android download.');
  const bytes = Buffer.from(await result.arrayBuffer());
  check(bytes.length === release.sizeBytes && digest(bytes) === release.sha256, 'Downloaded APK checksum mismatch.');
  return bytes;
}

async function main([action, file, flag, extra]) {
  const pinned = JSON.parse(await readFile(manifest, 'utf8'));
  const current = checkedRelease(pinned);
  if (action === 'check' && !file) {
    const bytes = await publicBytes(current);
    const temp = await mkdtemp(join(tmpdir(), 'jrujukids-'));
    try {
      const local = join(temp, current.fileName);
      await writeFile(local, bytes, { flag: 'wx' });
      const actual = await inspect(local);
      check(Object.entries(actual).every(([key, value]) => current[key] === value), 'Published APK differs from the pin.');
      console.log('Verified public APK', current.version, current.stable ? 'stable' : 'preview', current.sha256);
    } finally {
      await rm(temp, { recursive: true });
    }
    return;
  }
  check(['verify', 'prepare'].includes(action) && file && !extra &&
    (!flag || (action === 'prepare' && flag === '--managed-tested')),
  'Usage: node scripts/kids-release.mjs check | verify <signed.apk> | prepare <signed.apk> [--managed-tested]');
  const details = await inspect(file);
  const candidate = {
    ...details, version: details.versionName, stable: true,
    immutable: details.versionName !== mutableReleaseVersion, managedTested: Boolean(flag),
  };
  const release = checkedRelease(candidate);
  const same = release.versionCode === current.versionCode && release.sha256 === current.sha256;
  check(release.versionCode > current.versionCode || same, 'Increase the Android version code for a new APK.');
  check(same || release.version !== current.version, 'Use a new immutable release tag.');
  if (action === 'verify') {
    console.log('Verified candidate', release.version, release.versionCode, release.sha256);
    return;
  }
  await publicBytes(release);
  await writeFile(manifest, JSON.stringify(candidate, null, 2) + '\n');
  console.log('Prepared verified metadata. Review the diff before deploying. Managed enabled:', release.managedReady);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.cmd ? 'Android SDK validation failed. Check the APK, Java and SDK build tools.' : error.message);
    process.exitCode = 1;
  });
}
