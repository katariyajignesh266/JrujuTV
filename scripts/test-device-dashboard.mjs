// Isolated browser integration. The disposable Supabase fixture exercises UI behavior.
// The database authorization and state transition tests live in supabase/tests/device_control.sql.
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdtemp, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const chrome = [
  process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
  '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(file => file && existsSync(file));
assert.ok(chrome, 'Set CHROME_PATH to a Chromium browser to run the dashboard suite.');
const parent = randomUUID(), otherParent = randomUUID();
const children = ['Alex', 'Sam', 'Taylor'].map(display_name => ({ id: randomUUID(), display_name, parent_id: parent }));
const now = new Date().toISOString();
const apiKey = 'local-test-anonymous-key';
const signingKey = randomBytes(32);
const accounts = new Map();
function account(id, role) {
  const user = { id, email: role + '@example.test', aud: 'authenticated', role: 'authenticated',
    app_metadata: { role }, user_metadata: { name: 'Browser Test' }, created_at: now, updated_at: now };
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const data = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ sub: id, exp, role: 'authenticated', app_metadata: { role } });
  const token = data + '.' + createHmac('sha256', signingKey).update(data).digest('base64url');
  accounts.set(token, user);
  const session = { user, access_token: token, refresh_token: randomUUID(), token_type: 'bearer', expires_at: exp, expires_in: 3600 };
  return 'base64-' + encode(session);
}
const parentSession = account(parent, 'parent'), emptySession = account(otherParent, 'parent'), childSession = account(children[0].id, 'child');
const device = (name, childIndex) => ({
  id: randomUUID(), child_id: children[childIndex].id, name, manufacturer: 'Fixture', model: 'Handset',
  android_version: '15', management_mode: 'device_owner', capabilities: { suspend:true, schedules:true, usage:true, web:true, kiosk:false },
  last_seen: childIndex === 1 ? '2020-01-01T00:00:00Z' : now, inventory_at: now, version: 1, state: 'active',
});
const devices = [device('Alex phone',0), device('Alex tablet',0), device('Sam phone',1),
  device('CPH2381',1), device('CPH2381.new',1), device('CPH2381.new1',1)];
devices[1].capabilities.kiosk = true;
const inventory = devices.map((d, i) => ({
  device: d, policy: { blocked: [], limits: {}, timezone: 'UTC', overrides: {}, schedules: [], kiosk:false, web: { mode:'blocklist', domains:[] } },
  apps: ['YouTube','Chrome', d.name + ' app'].map((label,j) => ({ package_name: ['com.google.android.youtube','com.android.chrome','org.example.fixture' + i][j],
    label, blockable: true, system: false, suspended: false, updated_at: now, usage_seconds: 300 })),
  commands: [], requests: [], usage: [],
}));
let rejectList = false, waitForSam = false;
let familyRead;
const requests = [];
const pairCode = 'AB1234AB1234';
const invitation = randomUUID();
let pairStatus = 'waiting';
const fixture = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const user = accounts.get(req.headers.authorization?.replace(/^Bearer /, ''));
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods','GET,HEAD,POST,PATCH,OPTIONS');
  const send = (value, status = 200) => {
    res.writeHead(status, { 'Content-Type':'application/json' }); res.end(JSON.stringify(value));
  };
  if (req.method === 'OPTIONS') return send({});
  if (url.pathname === '/auth/v1/logout') return send({});
  if (url.pathname === '/auth/v1/user') return send(user ?? {}, user ? 200 : 401);
  if (url.pathname === '/rest/v1/profiles') return send(user ? [{ id:user.id }] : []);
  if (url.pathname === '/rest/v1/children' && url.searchParams.has('parent_id')) await familyRead;
  if (url.pathname === '/rest/v1/children') return send(children.filter(child =>
    (url.searchParams.get('parent_id') === 'eq.' + user?.id && child.parent_id === user.id) ||
    (url.searchParams.get('id') === 'eq.' + user?.id && child.id === user.id)));
  if (url.pathname === '/rest/v1/rpc/dc_device') {
    let body = '';
    for await (const chunk of req) body += chunk;
    assert.equal(user?.id, children[0].id);
    assert.equal(JSON.parse(body).p_action, 'linked_devices');
    return send({ devices: devices.filter(d => d.child_id === user.id).map(({ name, state, management_mode, last_seen }) =>
      ({ name, state, management_mode, last_seen })) });
  }
  if (url.pathname === '/rest/v1/rpc/dc_parent') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const rpc = JSON.parse(body);
    requests.push(rpc);
    if (user?.id !== parent || !children.some(child => child.id === rpc.p_child)) return send({message:'Forbidden'},403);
    const d = inventory.find(entry => entry.device.id === rpc.p_device && entry.device.child_id === rpc.p_child);
    if (rpc.p_action === 'devices') {
      if (rejectList) return send({message:'Fixture list error'},400);
      if (rpc.p_child === children[1].id && waitForSam) await delay(800);
      return send({ devices: devices.filter(device => device.child_id === rpc.p_child) });
    }
    if (rpc.p_action === 'pair') {
      assert.deepEqual(rpc.p_body, {mode: pairStatus === 'waiting' ? 'standard' : 'enhanced'});
      return send({ setup_mode:rpc.p_body.mode, session_id:invitation, code:pairCode, expires_at:new Date(Date.now()+600000).toISOString(), recovery_code:'0123456789ABCDEF0123456789ABCDEF' });
    }
    if (rpc.p_action === 'pair_status') {
      assert.deepEqual(rpc.p_body, {session_id:invitation});
      return send({status:pairStatus, device_id:pairStatus === 'linked' ? devices[0].id : null});
    }
    if (rpc.p_action === 'cancel_pair') {
      assert.deepEqual(rpc.p_body, {session_id:invitation});
      return send({ok:true});
    }
    if (!d) return send({message:'Missing device'},403);
    if (rpc.p_action === 'dashboard') return send(d);
    if (rpc.p_action === 'policy') {
      assert.equal(rpc.p_body.expected_version,d.device.version);
      d.policy = rpc.p_body.policy; d.device.version++;
      d.commands.unshift({id:randomUUID(), version:d.device.version, status:'pending', created_at:now, retry_count:0});
      return send({ok:true});
    }
    if (rpc.p_action === 'grant_time') {
      assert.equal(rpc.p_body.expected_version, d.device.version);
      d.policy.overrides[rpc.p_body.package_name] = new Date(Date.now() + rpc.p_body.minutes * 60000).toISOString();
      d.device.version++;
      return send({ok:true});
    }
    assert.equal(rpc.p_body.expected_version,d.device.version);
    if (rpc.p_action === 'restrict_time') {
      d.policy.temporary = { [rpc.p_body.package_name]: new Date(Date.now() + rpc.p_body.minutes * 60000).toISOString() };
    } else if (rpc.p_action === 'cancel_restriction') {
      delete d.policy.temporary[rpc.p_body.package_name];
    } else if (rpc.p_action === 'revoke_time') {
      delete d.policy.overrides[rpc.p_body.package_name];
    } else if (rpc.p_action === 'rename') {
      d.device.name = rpc.p_body.name;
      return send({ok:true});
    } else if (rpc.p_action === 'unlink') {
      assert.deepEqual(rpc.p_body, {expected_version:d.device.version});
      d.device.state = 'unlinking';
    } else if (rpc.p_action === 'resolve') {
      const request = d.requests.find(r => r.id === rpc.p_body.request_id);
      request.status = rpc.p_body.decision;
    } else return send({message:'Unknown action'},400);
    d.device.version++;
    return send({ok:true});
  }
  return send([]);
});
async function serve(server) {
  await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
  return 'http://127.0.0.1:' + server.address().port;
}
const fixtureUrl = await serve(fixture);
const workspace = await mkdtemp(path.join(tmpdir(), 'jruju-dashboard-'));
let nextApp, browser, http;
try {
  for (const name of ['package.json','next.config.js','tsconfig.json','postcss.config.js','tailwind.config.js','src','supabase/functions/_shared']) {
    await cp(path.join(root,name),path.join(workspace,name),{recursive:true});
  }
  for (const name of ['node_modules','public']) await symlink(path.join(root,name),path.join(workspace,name),'junction');
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL:fixtureUrl, SUPABASE_URL:fixtureUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY:apiKey, SUPABASE_SERVICE_ROLE_KEY:'local-test-server-key', KEEP_ALIVE_ENABLED:'false',
    NEXT_TELEMETRY_DISABLED:'1' });
  const next = (await import('next')).default;
  nextApp = next({ dev:true, dir:workspace, hostname:'127.0.0.1' });
  await nextApp.prepare();
  const handler = nextApp.getRequestHandler();
  http = createServer((req,res) => handler(req,res));
  const origin = await serve(http);
  browser = await puppeteer.launch({ executablePath:chrome, headless:true });
  const openPage = async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(35000);
    page.setDefaultNavigationTimeout(100000);
    await page.setRequestInterception(true);
    page.on('request', req => {
      const allowed = /^(http:\/\/127\.0\.0\.1:|data:|blob:)/.test(req.url());
      void (allowed ? req.continue() : req.abort());
    });
    await page.setViewport({width:375,height:812,isMobile:true,deviceScaleFactor:1});
    return page;
  };
  let page = await openPage();
  const go = () => page.goto(origin+'/device-control',{ waitUntil:'domcontentloaded' });
  const session = value => page.browserContext().setCookie({name:'sb-127-auth-token',value,domain:'127.0.0.1',path:'/'});
  const has = async text => {
    try {
      await page.waitForFunction(needle => document.querySelector('#main-content')?.innerText.toLowerCase().includes(needle.toLowerCase()),{},text);
    } catch (error) {
      throw new Error('Missing dashboard text "' + text + '". Rendered content: ' + (await body()).slice(0,2000), { cause:error });
    }
  };
  const click = async text => {
    const selector = '::-p-aria(' + text + '[role="button"])';
    // A visible element may still sit under the fixed mobile navigation.
    const element = await page.waitForSelector(selector, {visible:true});
    await element.evaluate(el => el.scrollIntoView({block:'center', behavior:'instant'}));
    await page.locator(selector).click();
  };
  const body = () => page.$eval('#main-content',el => el.innerText);
  const switchChild = async index => {
    await page.waitForSelector('main header select', { visible:true });
    await page.select('main header select',children[index].id);
  };
  const nav = 'nav[aria-label="Mobile navigation"]';
  const center = nav + ' li:nth-child(3) a';
  const apk = 'https://github.com/katariyajignesh266/JrujuTV/releases/download/v1.3.0/app-release.apk';
  const versionResponse = await fetch(origin + '/api/kids/version');
  assert.equal(versionResponse.headers.get('cache-control'),'no-store');
  const metadata = await versionResponse.json();
  assert.equal(metadata.packageName,'com.jrujutv.kids');
  assert.equal(metadata.apkUrl,apk);
  assert.equal(metadata.version,'1.3.0');
  assert.equal(metadata.versionName,'1.3.0');
  assert.equal(metadata.versionCode,4);
  assert.equal(metadata.fileName,'app-release.apk');
  assert.equal(metadata.sizeBytes,9516486);
  assert.equal(metadata.sha256,'2bde6fa3da62a77d725a1ee204df031ada0d2e0b7bfd4780af51516b08d07604');
  assert.equal(metadata.stable,true);
  assert.equal(metadata.immutable,false);
  assert.equal(metadata.managedReady,false);
  assert.match(metadata.sha256,/^[a-f0-9]{64}$/);
  const fallback = await fetch(origin + '/kids/open?url=https://example.test/', {redirect:'manual'});
  assert.equal(fallback.status,302);
  assert.equal(new URL(fallback.headers.get('location'),origin).href,origin + '/download#open');
  const links = await (await fetch(origin + '/.well-known/assetlinks.json')).json();
  assert.ok(links.some(({target}) => target.package_name === metadata.packageName &&
    target.sha256_cert_fingerprints.some(sha=>sha.replaceAll(':','').toLowerCase() === metadata.certificateSha256)));
  for (const method of ['GET', 'HEAD']) {
    const response = await fetch(origin + '/api/download/kids?url=https://example.test/', { method, redirect:'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), apk);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.text(), '');
  }
  await go();
  // The route can stream its public loading state before the server redirect.
  await page.waitForFunction(() => location.pathname === '/auth/login');
  await page.goto(origin + '/download');
  await has('JrujuTV Kids');
  await has('Version 1.3.0');
  await has('Signed release APK');
  await has('9.5 MB');
  assert.doesNotMatch(await body(),/preview|1\.0\.0|8\.5 MB/i);
  assert.ok(await page.$('main a[href="https://github.com/katariyajignesh266/JrujuTV/releases/tag/v1.3.0"]'));
  assert.match(await page.$eval(center,a=>a.href), /\/videos$/);
  assert.equal(await page.$eval('main a[download]',a=>a.getAttribute('href')), '/api/download/kids');
  assert.equal(await page.$eval('main a[download]',a=>a.download),'app-release.apk');
  assert.ok(await page.$('main a[href="https://jrujutv.onrender.com/kids/open"]'));
  await click('Check file'); await has(metadata.sha256);
  await has('Android app version 1.3.0 (build 4)');
  await has('app-release.apk · 9,516,486 bytes');
  await click('Close dialog');
  await click('Show QR code');
  await page.waitForSelector('dialog[open] svg[role="img"]');
  await has('JrujuTV Kids 1.3.0 download guide');
  assert.ok((await body()).includes(origin + '/download'));
  await page.keyboard.press('Escape');
  await click('Privacy Policy');
  await has('What your family shares');
  await has('Kids 1.3.0 or later');
  await click('Close dialog');
  await click('ગુજરાતી');
  await has('પેરિંગ કોડ મેળવો');
  await page.click('main details summary');
  await has('ડાઉનલોડનો સ્રોત');
  await click('English');
  console.log('PASS public APK redirect, guest navigation, QR link, privacy and bilingual guide');
  await session(childSession); await go();
  await page.waitForFunction(() => location.pathname === '/download');
  await page.waitForSelector(center+'[aria-current="page"][href="/download"]');
  assert.deepEqual(await page.$$eval(nav+' li a',links=>links.map(a=>a.getAttribute('aria-label'))), ['Home','Shorts','Device Control','Channels','You']);
  await page.goto(origin + '/download-app');
  await has('Version 1.3.0');
  await page.waitForSelector(center+'[href="/download"]');
  assert.equal(await page.$eval(center,a=>a.hasAttribute('aria-current')),false);
  await page.click(center);
  await has('Installation guide');
  await click('Check linked devices'); await has('Alex tablet');
  assert.match(await body(),/Alex phone/);
  assert.doesNotMatch(await body(),/Sam phone/);
  for (const width of [320,390,768,1366]) {
    await page.setViewport({width,height:850});
    const visibleNav = width < 768 ? nav : 'nav[aria-label="Primary navigation"]';
    await page.waitForSelector(visibleNav+' a[href="/download"][aria-current="page"]',{visible:true});
    assert.equal(await page.evaluate(() => ['main','main section','main a[download]'].every(selector=>{
      const el = document.querySelector(selector);
      return el.scrollWidth <= el.clientWidth;
    })), true, 'Download page overflow at ' + width);
  }
  assert.equal(requests.length,0,'Child download must not call parent RPCs');
  // Only sign out the child's browser. Global sign-out would also revoke the
  // separate Android session once its current access token expires.
  await page.locator('button[aria-label^="Profile:"]').click();
  const signedOut = page.waitForRequest(req => req.method() === 'POST' && req.url().includes('/auth/v1/logout'));
  await page.locator('::-p-aria(Log out[role="menuitem"])').click();
  const logout = await signedOut;
  assert.equal(new URL(logout.url()).searchParams.get('scope'),'local');
  await page.waitForFunction(()=>!document.cookie.includes('sb-127-auth-token='));
  console.log('PASS child web logout preserves the independent Kids device session');
  await page.setViewport({width:375,height:812,isMobile:true,deviceScaleFactor:1});
  console.log('PASS child Device Control navigation, deep link guard and responsive download page');
  await session(emptySession); await go(); await has('Add a child to get started');
  await session(parentSession);
  await page.goto(origin + '/', { waitUntil:'domcontentloaded' });
  await page.waitForSelector(center+'[href="/device-control"]', {visible:true});
  // Home must give way to the dashboard even while the family query is pending.
  let releaseFamily;
  familyRead = new Promise(resolve => { releaseFamily = resolve; });
  try {
    await page.click(center);
    await page.waitForSelector(center+'[aria-current="page"]', {visible:true});
    await page.waitForSelector('main [aria-label="Loading device information"]', {visible:true});
    assert.equal(await page.$eval('main h1', el => el.textContent), 'Device Control');
    assert.equal(await page.$('main header select'), null);
    assert.equal(await page.$eval('main button', el => el.disabled), true);
    assert.equal(requests.length, 0);
  } finally {
    releaseFamily();
  }
  await has('Alex phone app');
  console.log('PASS Home to Device Control opens before the family response and then loads the dashboard');
  assert.deepEqual(await page.$$eval(nav+' li a',links=>links.map(a=>a.getAttribute('aria-label'))), ['Home','Shorts','Device Control','Channels','You']);
  assert.equal(await page.$eval(nav+' li:nth-child(3) a',a=>a.getAttribute('aria-current')),'page');
  await page.$eval(nav+' li:nth-child(4) a',a=>a.click());
  await page.waitForFunction(()=>location.pathname==='/channels');
  await page.goBack(); await has('Alex phone app');
  await switchChild(1); await has('Sam phone app');
  for (const phone of [devices[5], devices[3]]) {
    const picker = 'main select:has(option[value="' + phone.id + '"])';
    await page.select(picker, phone.id);
    await has(phone.name + ' app');
    await page.close();
    const before = requests.length;
    page = await openPage();
    await go(); await has(phone.name + ' app');
    assert.equal(await page.$eval('main header select',el=>el.value), children[1].id);
    assert.equal(await page.$eval(picker,el=>el.value), phone.id);
    assert.ok(requests.slice(before).every(r => r.p_child === children[1].id &&
      (r.p_action !== 'dashboard' || r.p_device === phone.id)), 'Must open the saved phone directly');
  }
  await switchChild(2); await has('first device');
  await go(); await has('CPH2381 app');
  // Remove the extra phones. A saved ID must still belong to the current list.
  devices.splice(3); inventory.splice(3);
  await go(); await has('Sam phone app');
  await switchChild(0); await has('Alex phone app');
  console.log('PASS last child and phone across closed tabs, changed selection, empty child and removed phone');
  for (const width of [320,768,1366]) {
    await page.setViewport({width,height:850});
    await has('Alex phone app');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth), true);
    const visibleNav = width < 768 ? nav : 'nav[aria-label="Primary navigation"]';
    await page.waitForSelector(visibleNav+' a[aria-label="Device Control"]',{visible:true});
  }
  console.log('PASS empty family; five tabs; active route; browser back; 320px, tablet and desktop layouts');
  await page.type('input[aria-label="Search installed apps"]','youtube'); await has('YouTube');
  assert.ok(!(await body()).includes('com.android.chrome'));
  await page.select('section[aria-label="Manage apps"] label:nth-last-child(2) select','Blocked');
  await has('No apps match');
  await page.select('section[aria-label="Manage apps"] label:nth-last-child(2) select','All');
  await click('Block'); await click('Confirm'); await has('Requested · Android suspension');
  assert.match(await body(),/Android reports no suspension/);
  assert.doesNotMatch(await body(),/Android suspension confirmed/);
  assert.deepEqual(inventory.map(d=>d.policy.blocked.length),[1,0,0]);
  await page.select('main label:has(option[value="'+devices[1].id+'"]) select',devices[1].id);
  await has('Alex tablet app'); assert.ok(!(await body()).includes('Requested · Android suspension'));
  await switchChild(1); await has('Sam phone app'); await has('Linked · awaiting contact');
  await page.type('input[aria-label="Search installed apps"]','chrome'); await click('Block'); await click('Confirm'); await has('Requested · Android suspension');
  assert.deepEqual(inventory.map(d=>d.policy.blocked),[['com.google.android.youtube'],[],['com.android.chrome']]);
  await switchChild(0); await has('Alex phone app');
  waitForSam = true; await switchChild(1); await page.waitForSelector('[aria-label="Loading device information"]');
  await switchChild(0); await has('Alex phone app'); await delay(950);
  assert.ok(!(await body()).includes('Sam phone'));
  console.log('PASS search/filter; desired versus confirmed state; two children and three devices; out-of-order responses; loading and offline status');
  await page.setViewport({width:360,height:740,isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await has('Alex phone app');
  await switchChild(2); await has('first device');
  await click('Link device'); await page.waitForSelector('dialog[open]');
  if (process.env.JRUJU_DASHBOARD_PREVIEWS) await page.screenshot({path:path.join(process.env.JRUJU_DASHBOARD_PREVIEWS,'setup.png')});
  assert.equal(await page.$eval('dialog button:disabled',el=>el.textContent),'Generate pairing code');
  assert.equal(await page.$eval('dialog input[type=radio]:checked',el=>el.value),'enhanced');
  assert.equal(await page.$eval('dialog a[href="/download"]',a=>a.textContent),'Download JrujuTV Kids 1.3.0 & read the privacy policy');
  await click('ગુજરાતી');
  await page.waitForFunction(()=>document.querySelector('dialog')?.innerText.includes('Enhanced આપમેળે શરૂ થાય છે'));
  assert.match(await page.$eval('dialog a[href="/download"]',a=>a.textContent),/Kids 1\.3\.0 ડાઉનલોડ/);
  await click('English');
  await page.tap('dialog input[value=managed]');
  await page.waitForFunction(()=>document.querySelector('dialog')?.innerText.includes('Unavailable until a compatible signed release'));
  assert.equal(await page.$eval('dialog button:disabled',el=>el.textContent),'Create enrollment QR');
  assert.equal(await page.$('dialog svg[role="img"]'),null);
  await page.tap('dialog input[value=standard]');
  assert.ok(!requests.some(r=>r.p_action==='pair'));
  await page.click('dialog input[type="checkbox"]'); await click('Generate pairing code');
  await page.waitForFunction(()=>document.querySelector('dialog')?.innerText.includes('guardian recovery code privately'));
  assert.ok(!(await page.$eval('dialog',d=>d.innerText)).includes(pairCode));
  await page.click('dialog input[type="checkbox"]');
  await page.waitForFunction(code=>document.querySelector('dialog')?.innerText.includes(code),{},pairCode);
  assert.equal(await page.$eval('dialog svg[role="img"] title',el=>el.textContent),'One-time account pairing');
  assert.equal(await page.$eval('dialog',el=>el.scrollWidth <= el.clientWidth),true);
  assert.ok(!page.url().includes(pairCode));
  await click('Revoke code'); await page.waitForSelector('dialog',{hidden:true});
  rejectList = true; await switchChild(0); await has('Fixture list error');
  rejectList = false; await click('Try again'); await has('Alex phone app');
  await click('Activity report'); await has('Version 2'); assert.match(await body(),/pending/i);
  assert.ok(requests.some(r=>r.p_action==='cancel_pair' && r.p_child===children[2].id));
  console.log('PASS no devices; consent and private recovery before pairing; revoke; error retry; pending command history');
  await click('Manage apps');
  await page.click('input[aria-label="Select YouTube"]');
  await click('Grant additional time'); await click('Confirm'); await has('Access until');
  assert.ok(requests.some(r=>r.p_action==='grant_time' && r.p_body.package_name==='com.google.android.youtube' && r.p_body.minutes===15));
  await click('Website restrictions');
  await page.waitForSelector('input[placeholder="example.com"]');
  await page.type('input[placeholder="example.com"]','example.com');
  await click('Add');
  await page.waitForSelector('[aria-label="Remove example.com"]');
  await click('Save website rules');
  await click('Confirm');
  await has('Website rules saved');
  assert.deepEqual(inventory[0].policy.web.domains,['example.com']);
  await click('Screen time'); await click('Set limit'); await click('Save screen time'); await click('Confirm');
  await has('remaining at last sync');
  await click('Bedtime mode'); await click('Add schedule');
  await page.click('fieldset:nth-of-type(2) input'); await click('Save schedule'); await click('Confirm');
  await has('21:00 – 07:00');
  assert.equal(inventory[0].policy.schedules[0].name,'Bedtime');
  assert.equal(await page.$eval('button[title="Dedicated mode unavailable on this device"]',el=>el.disabled),true);
  await page.select('main label:has(option[value="'+devices[1].id+'"]) select',devices[1].id);
  await has('Alex tablet app'); await click('JrujuTV only mode'); await has('unclassified apps');
  await click('Enable dedicated mode'); await click('Confirm'); await has('Disable dedicated mode');
  assert.equal(inventory[1].policy.kiosk,true); assert.equal(inventory[0].policy.kiosk,false);
  await page.setOfflineMode(true); await has('This browser is offline');
  assert.equal(await page.$eval('nav[aria-label="Device actions"]',el=>Boolean(el)),true);
  await page.setOfflineMode(false);
  console.log('PASS temporary override; domain policy; screen time; overnight schedule; capability-gated dedicated mode and confirmation; offline browser notice');
  pairStatus = 'linked';
  await click('Link device'); await page.click('dialog input[type="checkbox"]'); await click('Generate pairing code');
  await page.waitForFunction(()=>document.querySelector('dialog')?.innerText.includes('Device linked'));
  assert.equal(await page.$('dialog svg[role="img"]'),null);
  await click('View device'); await has('Alex phone app');
  console.log('PASS personal setup guide selection, Gujarati, mobile touch, QR isolation, managed release gate and enrollment tracking');
  const enhanced = inventory[2];
  Object.assign(enhanced.device, {management_mode:'enhanced',app_version:'1.2.0',push_registered:true,
    last_seen:new Date(Date.now()-5*86400000).toISOString(), gate_observed_at:now,gate_version:enhanced.device.version,
    capabilities:{gate:true,notifications:true,usage:true,overlay:true,background:true,schedules:true,filtered_browser:true,suspend:false,kiosk:true}});
  enhanced.policy.blocked = [];
  for (const app of enhanced.apps) app.gated = false;
  await switchChild(1); await has('Enhanced Family Protection');
  await has('Installed · Kids 1.2.0');
  await has('Download Kids 1.3.0');
  await has('You can still save supported changes');
  if (process.env.JRUJU_DASHBOARD_PREVIEWS) await page.screenshot({path:path.join(process.env.JRUJU_DASHBOARD_PREVIEWS,'enhanced.png'),fullPage:true});
  await page.type('input[aria-label="Search installed apps"]','chrome');
  await click('Restrict'); await click('Confirm'); await has('Requested · App restriction');
  await has('Waiting for device confirmation');
  assert.doesNotMatch(await body(),/Android suspension confirmed|Restriction encountered/);
  enhanced.device.needs_sign_in = true;
  enhanced.commands[0].status = 'dispatched';
  await switchChild(0); await has('Alex phone app'); await switchChild(1);
  await has('Linked · sign-in needed'); await has('Saved · waiting for Kids sign-in');
  await has('Sign in again'); assert.doesNotMatch(await body(), /Recently connected|awaiting contact/i);
  enhanced.device.needs_sign_in = false;
  await switchChild(0); await has('Alex phone app'); await switchChild(1); await has('Linked · awaiting contact');
  assert.doesNotMatch(await body(), /session has ended/i);
  await page.type('input[aria-label="Search installed apps"]','chrome');
  await page.click('input[aria-label="Select Chrome"]');
  await click('Restrict temporarily'); await click('Confirm'); await has('Temporary rule until');
  assert.ok(requests.some(r=>r.p_action==='restrict_time' && r.p_body.package_name==='com.android.chrome' && r.p_body.minutes===15));
  await click('Cancel rule'); await click('Confirm');
  await page.waitForFunction(()=>!document.querySelector('main')?.innerText.includes('Temporary rule until'));
  enhanced.device.gate_version = enhanced.device.version;
  enhanced.device.last_seen = now;
  enhanced.commands[0] = {id:randomUUID(),version:enhanced.device.version,status:'applied',created_at:now,retry_count:0};
  enhanced.apps[1].gated = true; enhanced.apps[1].encountered_at = now;
  enhanced.requests = [{id:randomUUID(),package_name:'com.android.chrome',status:'pending',created_at:now}];
  await switchChild(0); await has('Alex phone app'); await switchChild(1); await has('Restriction encountered');
  assert.match(await body(),/Restriction enabled ·/); assert.doesNotMatch(await body(),/Android suspension confirmed/);
  await click('Review access requests (1)'); await click('Allow 15m'); await click('Confirm');
  await has('temporary ·');
  assert.equal(enhanced.requests[0].status,'temporary');
  await click('Website restrictions'); await has('JrujuTV Kids browser only');
  await page.type('input[placeholder="example.com"]','bücher.de');
  await click('Add'); await page.waitForSelector('[aria-label="Remove xn--bcher-kva.de"]');
  await page.type('input[placeholder="example.com"]','xn--bcher-kva.de');
  await click('Add'); await has('already listed');
  await click('Device settings'); await has('Restriction screen running');
  await has('Download JrujuTV Kids 1.3.0 and view the update guide');
  await page.locator('input[maxlength="80"]').fill('Living room');
  assert.equal(await page.$eval('input[maxlength="80"]', el=>el.value), 'Living room');
  await click('Save nickname'); await click('Confirm');
  await has('Device nickname saved');
  assert.equal(enhanced.device.name,'Living room');
  console.log('PASS Enhanced rules, stale reports, encountered vs Android suspension, temporary restrictions, requests, IDN filtering, nickname');
  Object.assign(enhanced.device, {management_mode:'standard',gate_version:null,gate_observed_at:null});
  Object.assign(enhanced.device.capabilities,{gate:false,overlay:false,kiosk:false});
  enhanced.apps[1].gated = null;
  await switchChild(0); await has('Alex phone app'); await switchChild(1); await has('App restrictions are off');
  assert.equal(await page.$eval('input[aria-label="Select YouTube"]',el=>el.disabled),true);
  await click('Allow'); await click('Confirm');
  await page.waitForFunction(()=>!document.querySelector('main')?.innerText.includes('Requested · App restriction'));
  assert.deepEqual(enhanced.policy.blocked,[]);
  await click('Screen time'); await has('Reminders only');
  await click('Set limit'); await click('Save screen time'); await click('Confirm'); await has('remaining at last sync');
  await click('Study mode'); await has('Reminders only');
  await click('Add schedule'); await page.click('fieldset:nth-of-type(2) input');
  await click('Save schedule'); await click('Confirm'); await has('16:00 – 17:00');
  await click('Pause'); await click('Confirm'); await has('Paused');
  // New Kids on a Standard phone, no managed Chrome or Android WebView.
  Object.assign(enhanced.device, { app_version: '1.3.0', website_state:'permission_required',
    website_version:enhanced.device.version,website_observed_at:now });
  enhanced.device.capabilities.filtered_browser = false;
  enhanced.policy.web.domains = ['m.youtube.com'];
  const reopenWeb = async () => {
    await switchChild(0); await has('Alex phone app'); await switchChild(1); await has('Installed · Kids 1.3.0');
    await click('Website restrictions'); await page.waitForSelector('section[aria-label="Website restrictions"] form');
  };
  const entry = 'input[placeholder="example.com"]';
  await reopenWeb();
  assert.doesNotMatch(await body(),/Download Kids 1\.3\.0/);
  await has('Permission required'); await has('approve the local VPN');
  await has('use youtube.com');
  assert.deepEqual(enhanced.policy.web.domains,['m.youtube.com']);
  await click('use youtube.com'); await has('Includes youtu.be');
  await page.type(entry,'https://chatgpt.com/c/private-conversation?token=never-send');
  await has('Block chatgpt.com and all its subdomains');
  await click('Save website rules'); await click('Confirm'); await has('Website rules saved');
  await page.waitForSelector('[aria-label="Remove chatgpt.com"]');
  assert.deepEqual(enhanced.policy.web.domains,['chatgpt.com','youtube.com']);
  assert.ok(!JSON.stringify(requests).includes('private-conversation'));
  enhanced.device.website_state='active';
  enhanced.commands[0].status='applied';
  await reopenWeb(); await has('Synchronization pending');
  assert.doesNotMatch(await body(), /Protection active|Restrictions applied/);
  enhanced.device.website_version=enhanced.device.version;
  await reopenWeb(); await has('Restrictions applied to Android DNS lookups');
  await page.type('section[aria-label="Website restrictions"] input[type=search]','YOUTUBE');
  assert.equal(await page.$('[aria-label="Remove chatgpt.com"]'),null);
  await click('Remove youtube.com'); await click('Save website rules'); await click('Confirm');
  await has('Website rules saved'); await has('Synchronization pending');
  await page.waitForSelector(entry + ':enabled');
  assert.deepEqual(enhanced.policy.web.domains,['chatgpt.com']);
  assert.deepEqual(inventory[0].policy.web.domains,['example.com']);
  await page.type(entry,'https://m.youtube.com/watch?v=another-secret');
  await has('Block youtube.com and all its subdomains');
  await click('Add'); await has('Includes youtu.be');
  await page.select('section[aria-label="Website restrictions"] select','allowlist');
  await has('An empty list blocks all covered sites');
  for (const width of [320,390,768,1366]) {
    await page.setViewport({width,height:850,isMobile:true,hasTouch:true,deviceScaleFactor:1});
    assert.equal(await page.$eval('section[aria-label="Website restrictions"]',el=>el.scrollWidth<=el.clientWidth),true,'Website editor overflow at '+width);
    if (process.env.JRUJU_DASHBOARD_PREVIEWS) await (await page.$('section[aria-label="Website restrictions"]'))
      .screenshot({path:path.join(process.env.JRUJU_DASHBOARD_PREVIEWS,'web-'+width+'.png')});
  }
  await click('Save website rules');
  await page.waitForFunction(()=>document.querySelector('dialog')?.innerText.includes('This can interrupt apps and sign-in'));
  await click('Confirm');
  await has('Website rules saved');
  assert.deepEqual(enhanced.policy.web,{mode:'allowlist',domains:['chatgpt.com','youtube.com']});
  assert.ok(!JSON.stringify(requests).includes('another-secret'));
  enhanced.device.website_state='vpn_conflict';
  await reopenWeb(); await has('Another VPN is in use');
  assert.doesNotMatch(await body(), /Protection active|Restrictions applied/);
  console.log('PASS Standard VPN setup, legacy expansion, paste, search, remove, allowlist, versioned reporting, private URL exclusion and responsive editor');
  await click('Device settings'); await click('Unlink device'); await click('Cancel');
  assert.ok(!requests.some(r=>r.p_action==='unlink'));
  await click('Unlink device'); await click('Confirm'); await has('Waiting for the phone to confirm');
  assert.equal(requests.filter(r=>r.p_action==='unlink').length,1);
  assert.ok(!requests.some(r=>r.p_action==='erase'));
  console.log('PASS Standard reminders, permission loss, rule removal, study pause, cancel and non-destructive unlink');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  http?.closeAllConnections(); http?.close();
  fixture.closeAllConnections(); fixture.close();
  await nextApp?.close();
  // Remove only the unique test directory this process just created.
  await rm(workspace,{recursive:true,force:true,maxRetries:3,retryDelay:300});
}
process.exit(process.exitCode || 0);
