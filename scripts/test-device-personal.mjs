// Offline, disposable emulator only. Start with a fresh debug v1 in order to exercise
// Android's in-place update and encrypted storage. Does not remove apps or clear data.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const serial = process.env.JRUJU_TEST_SERIAL;
assert.match(serial || '', /^emulator-\d+$/);
const adb = (...args) => execFileSync(process.env.ADB || 'adb', ['-s',serial,...args],
  { encoding:'utf8', windowsHide:true, timeout:90000 }).trim();
const shell = (...args) => adb('shell',...args);
const pkg = 'com.jrujutv.kids';
const fixture = 'com.jrujutv.fixture';
const install = file => assert.match(adb('install','-r',file),/Success/);
const probe = step => {
  const output = shell('am','instrument','-w','-e','family_step',step,
    pkg + '.test/com.jrujutv.kids.PolicyProbe');
  const result = output.match(/^INSTRUMENTATION_RESULT: receipt=(.+)$/m);
  assert.ok(result,output);
  return JSON.parse(result[1]);
};
assert.match(adb('emu','avd','name'),/^JrujuPolicyTests\s/m);
assert.equal(shell('getprop','sys.boot_completed'),'1');
assert.match(shell('getprop','ro.hardware'),/ranchu|goldfish/);
assert.ok(Number(shell('getprop','ro.build.version.sdk')) >= 33);
const old = shell('dumpsys','package',pkg);
assert.match(old, /DEBUGGABLE/);
assert.match(old, /versionCode=1\s/);
assert.doesNotMatch(shell('dpm','list-owners'),/DeviceOwner/);
shell('cmd','connectivity','airplane-mode','enable');
await delay(1000);
assert.equal(shell('settings','get','global','airplane_mode_on'),'1');
install('android-child/fixture/build/outputs/apk/debug/fixture-debug.apk');
install('android-child/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk');
assert.equal(probe('seed').seeded,true);
console.log('PASS v1 encrypted QA family link created on the offline emulator');
install('android-child/app/build/outputs/apk/debug/app-debug.apk');
assert.match(shell('dumpsys','package',pkg), /versionCode=3\s/);
assert.match(shell('pm','path',fixture),/^package:/);
// Grant test permissions on this isolated emulator only. Actual permission prompts
// and the Play services scanner still need physical verification.
shell('pm','grant',pkg,'android.permission.POST_NOTIFICATIONS');
shell('appops','set',pkg,'GET_USAGE_STATS','allow');
shell('appops','set',pkg,'SYSTEM_ALERT_WINDOW','allow');
shell('input','keyevent','KEYCODE_WAKEUP');
shell('wm','dismiss-keyguard');
assert.deepEqual(probe('verify'),{upgrade:true,encounters:2,recovery:true});
console.log('PASS v1→v3 identity, credentials, mode isolation, automatic start, launch and already-open fixture, restoration, stale version, withdrawal, recovery, installation continuity');
