// Prevent adding device-destructive tools through any Android entry point, including
// updates, onboarding, Setup Wizard, scanned codes, background sync and recovery.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = 'android-child/app/src/main';
const java = root + '/java/com/jrujutv/kids';
const read = path => readFileSync(path,'utf8');
const code = name => read(java + '/' + name + '.java');
test('Enhanced has no child stop action and keeps home, request and recovery',()=>{
  const controls = ['MainActivity','Notice','FamilyGate'].map(code).join('\n');
  assert.doesNotMatch(controls,/STOP_ENHANCED|stop_enhanced|(?:Start|Stop) Enhanced protection|Agree and start/);
  assert.doesNotMatch(code('MainActivity'),/FamilyGate\.stop\(/);
  assert.doesNotMatch(code('Notice'),/PendingIntent\.getService|\.addAction\(/);
  assert.match(code('FamilyGate'),/R\.string\.home/);
  assert.match(code('FamilyGate'),/R\.string\.ask_parent/);
  assert.match(code('MainActivity'),/matchesRecoveryCode/);
  assert.match(code('DeviceEvents'),/FamilyGate\.startIfAllowed/);
  assert.match(code('FamilyGate'),/START_STICKY/);
});
const denied = /\b(?:wipeData|wipeDevice|clearApplicationUserData|clearPackagePreferredActivities|uninstall|deletePackage|removeAccount\w*|removeUser\w*|removeActiveAdmin|clearDeviceOwnerApp|resetPassword\w*|setFactoryResetProtectionPolicy|setMaximumFailedPasswordsForWipe|setApplicationHidden|setUninstallBlocked|lockNow|reboot|ACTION_FACTORY_RESET|ACTION_MASTER_CLEAR|FACTORY_RESET|MASTER_CLEAR|ACTION_UNINSTALL_PACKAGE|ACTION_DELETE|REQUEST_DELETE_PACKAGES|MASTER_CLEAR_NOTIFICATION|MANAGE_USERS|INSTALL_PACKAGES|REQUEST_INSTALL_PACKAGES|WRITE_SECURE_SETTINGS|MANAGE_EXTERNAL_STORAGE|BIND_ACCESSIBILITY_SERVICE|Runtime\.getRuntime|ProcessBuilder|DexClassLoader)\b|wipe-data|android\.intent\.action\.DELETE/i;
test('Android has no device wipe, removal, privilege bypass or destructive configuration path',()=>{
  const paths = readdirSync(root,{recursive:true}).filter(f=>/\.(?:java|kt|xml|cpp|c|so)$/.test(f));
  assert.ok(paths.length>=20);
  for(const file of paths) assert.doesNotMatch(read(join(root,file)).replace(/^\s*\/\/.*$/gm,''), denied, file);
  assert.match(read(root+'/res/xml/device_admin.xml'),/<uses-policies\s*\/>/);
  assert.doesNotMatch(read(root+'/AndroidManifest.xml'),/QUERY_ALL_PACKAGES|READ_CONTACTS|RECORD_AUDIO|READ_SMS|READ_MEDIA_|android.permission.CAMERA/);
});
test('only guarded managed suspension is reachable, normal launch and QR never execute input',()=>{
  const policy=code('PolicyEngine');
  assert.match(policy,/if \(inventory\.owner\)\s*\{\s*applyManaged/);
  assert.match(policy,/setPackagesSuspended/);
  assert.match(policy,/boolean verified = inventory\.suspended/);
  assert.doesNotMatch(code('MainActivity'),/getIntent\(|parseUri\(|DevicePolicyManager\.ACTION_/);
  assert.doesNotMatch(code('Pairing'),/android\.|Intent|exec\(/);
  assert.match(code('ProvisionActivity'),/managedReady\(code\)/);
  assert.match(code('DeviceApi'),/Pairing\.manual\(code\)/);
  assert.match(code('MainActivity'),/Pairing\.scan\(/);
  assert.match(code('DeviceEvents'),/ACTION_MY_PACKAGE_REPLACED/);
  assert.doesNotMatch(code('DeviceEvents'),/clearEnrollment|\.clear\(|\.remove\(/);
});
test('upgrades retain identity and only completed recovery clears local enrollment',()=>{
  assert.match(read('android-child/app/build.gradle'),/applicationId 'com\.jrujutv\.kids'/);
  assert.match(code('Vault'),/jrujutv\.kids\.enrollment\.v1/);
  assert.match(code('Vault'),/getSharedPreferences\("enrollment"/);
  assert.match(code('Vault'),/installationId\(\)[\s\S]*data\.put\("installation", id\)/);
  const worker=code('DeviceWorker');
  assert.match(worker,/restore\(c, vault\);[\s\S]*?api\.rpc\("recovered"[\s\S]*?finishRecovery\(c, vault\)/);
  assert.match(worker,/if \(unlink && engine\.status\.equals\("applied"\)\) finishRecovery/);
  assert.doesNotMatch(code('MainActivity'),/\.clearEnrollment\(|\.finishRecovery\(/);
});
