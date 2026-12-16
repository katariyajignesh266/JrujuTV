// Integration test for the disposable Device Owner emulator described in docs/device-control/TEST_REPORT.md.
// PostgreSQL and Android run their production policy code. ADB transports the snapshot and receipt.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createDeviceTestDatabase } from './test-device-db.mjs';

const serial = process.env.JRUJU_TEST_SERIAL;
assert.match(serial ?? '', /^emulator-\d+$/, 'Set JRUJU_TEST_SERIAL to the disposable emulator.');
const adb = (...args) => execFileSync(process.env.ADB || 'adb', ['-s', serial, ...args],
  { encoding: 'utf8', timeout: 45000, windowsHide: true });
assert.match(adb('emu', 'avd', 'name'), /^JrujuPolicyTests\s/m, 'Use the isolated JrujuPolicyTests AVD.');
const pkg = 'com.jrujutv.fixture';
function probe(policy) {
  const snapshot = Buffer.from(JSON.stringify(policy)).toString('base64url');
  const result = adb('shell','am','instrument','-w','-e','snapshot',snapshot,
    'com.jrujutv.kids.test/com.jrujutv.kids.PolicyProbe');
  const receipt = result.match(/^INSTRUMENTATION_RESULT: receipt=(.+)$/m);
  assert.ok(receipt, result);
  return JSON.parse(receipt[1]);
}
function verifyLaunch(blocked) {
  adb('shell','am','start','-W','-n',pkg + '/android.app.Activity');
  const focus = adb('shell','dumpsys','activity','activities')
    .split('\n').find(line => /(?:mResumedActivity:|topResumedActivity=)\s*ActivityRecord/.test(line));
  assert.ok(focus, 'Android did not report the resumed activity.');
  assert.equal(focus.includes(pkg + '/'), !blocked, 'Unexpected foreground activity: ' + focus);
}
const empty = probe({});
assert.equal(empty.owner, true);
assert.equal(empty.fixture_suspended, false);
const db = await createDeviceTestDatabase();
const parent = randomUUID(), child = randomUUID();
let device = null, secret = null;
async function call(asParent, action, body = {}) {
  const claims = asParent ? { sub: parent } : { sub: child, app_metadata: { role: 'child', parent_id: parent } };
  return db.transaction(async tx => {
    await tx.exec('set local role authenticated');
    await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
    const { rows } = asParent
      ? await tx.query('select public.dc_parent($1,$2,$3,$4::jsonb) as result', [action, child, device, JSON.stringify(body)])
      : await tx.query('select public.dc_device($1,$2,$3,$4::jsonb) as result', [action, device, secret, JSON.stringify(body)]);
    assert.ok(!rows[0].result.error, rows[0].result.error);
    return rows[0].result;
  });
}
try {
  await db.query('insert into auth.users(id) values($1),($2)', [parent, child]);
  await db.query("insert into public.profiles(id,full_name,email) values($1,'Parent','test@example.invalid')", [parent]);
  await db.query("insert into public.children(id,parent_id,username,display_name) values($1,$2,'tester','Child')", [child,parent]);
  const invitation = await call(true, 'pair');
  const enrollment = await call(false, 'redeem', { code: invitation.code, installation_id: randomUUID(), name: 'QA emulator' });
  device = enrollment.device_id;
  secret = enrollment.secret;
  await call(false, 'sync', { sync_sequence: 1, management_mode: 'device_owner', capabilities: empty.capabilities,
    apps: [{ package_name: pkg, label: 'QA launch target', system: false, suspended: empty.fixture_suspended, blockable: true }] });
  for (const block of [true, false]) {
    const before = await call(true, 'dashboard');
    const started = performance.now();
    await call(true, 'policy', { expected_version: before.device.version, policy: { ...before.policy, blocked: block ? [pkg] : [] } });
    const snapshot = await call(false, 'sync');
    const cmd = { command_id: snapshot.command_id, version: snapshot.version };
    await call(false, 'ack', { ...cmd, status: 'applying' });
    const report = probe(snapshot.policy);
    assert.equal(report.status, 'applied', report.reason);
    assert.equal(report.fixture_suspended, block);
    verifyLaunch(block);
    const ack = { ...cmd, actual: report.actual, status: report.status, reason: report.reason };
    await call(false, 'ack', ack);
    await call(false, 'ack', ack);
    const after = await call(true, 'dashboard');
    assert.equal(after.commands[0].status, 'applied');
    assert.equal(after.apps.find(a => a.package_name === pkg).suspended, block);
    console.log('PASS', block ? 'suspension' : 'restoration', 'through database, Android readback, launcher and dashboard RPC in', Math.round(performance.now() - started), 'ms');
    if (block) {
      adb('shell','am','force-stop','com.jrujutv.kids');
      verifyLaunch(true);
      assert.equal(probe(snapshot.policy).fixture_suspended, true);
    }
  }
  const self = probe({ blocked: ['com.jrujutv.kids'] });
  assert.equal(self.status, 'unsupported');
  assert.equal(self.actual['com.jrujutv.kids'], false);
  console.log('PASS persisted suspension across process stop, duplicate acknowledgements and protected companion');
} finally {
  try { assert.equal(probe({}).fixture_suspended, false); }
  finally { await db.close(); }
}
