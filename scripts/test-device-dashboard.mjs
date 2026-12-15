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
const devices = [device('Alex phone',0), device('Alex tablet',0), device('Sam phone',1)];
devices[1].capabilities.kiosk = true;
const inventory = devices.map((d, i) => ({
  device: d, policy: { blocked: [], limits: {}, timezone: 'UTC', overrides: {}, schedules: [], kiosk:false, web: { mode:'blocklist', domains:[] } },
  apps: ['YouTube','Chrome', d.name + ' app'].map((label,j) => ({ package_name: ['com.google.android.youtube','com.android.chrome','org.example.fixture' + i][j],
    label, blockable: true, system: false, suspended: false, updated_at: now, usage_seconds: 300 })),
  commands: [], requests: [], usage: [],
}));
let rejectList = false, waitForSam = false;
const requests = [];
const pairCode = 'AB1234AB1234';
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
  if (url.pathname === '/auth/v1/user') return send(user ?? {}, user ? 200 : 401);
  if (url.pathname === '/rest/v1/profiles') return send(user ? [{ id:user.id }] : []);
  if (url.pathname === '/rest/v1/children') return send(children.filter(child =>
    (url.searchParams.get('parent_id') === 'eq.' + user?.id && child.parent_id === user.id) ||
    (url.searchParams.get('id') === 'eq.' + user?.id && child.id === user.id)));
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
    if (rpc.p_action === 'pair') return send({ code:pairCode, expires_at:new Date(Date.now()+600000).toISOString(), recovery_code:'0123456789ABCDEF0123456789ABCDEF' });
    if (rpc.p_action === 'cancel_pair') return send({ok:true});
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
    return send({message:'Unknown action'},400);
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
  const page = await browser.newPage();
  page.setDefaultTimeout(35000);
  page.setDefaultNavigationTimeout(100000);
  await page.setRequestInterception(true);
  page.on('request', req => {
    const allowed = /^(http:\/\/127\.0\.0\.1:|data:|blob:)/.test(req.url());
    void (allowed ? req.continue() : req.abort());
  });
  await page.setViewport({width:375,height:812,isMobile:true,deviceScaleFactor:1});
  const go = () => page.goto(origin+'/device-control',{ waitUntil:'domcontentloaded' });
  const session = value => page.browserContext().setCookie({name:'sb-127-auth-token',value,domain:'127.0.0.1',path:'/'});
  const has = async text => {
    try {
      await page.waitForFunction(needle => document.querySelector('#main-content')?.innerText.toLowerCase().includes(needle.toLowerCase()),{},text);
    } catch (error) {
      throw new Error('Missing dashboard text "' + text + '". Rendered content: ' + (await body()).slice(0,2000), { cause:error });
    }
  };
  const click = text => page.locator('::-p-aria(' + text + '[role="button"])').click();
  const body = () => page.$eval('#main-content',el => el.innerText);
  const switchChild = async index => {
    await page.select('main header select',children[index].id);
  };
  const nav = 'nav[aria-label="Mobile navigation"]';
  const center = nav + ' li:nth-child(3) a';
  const apk = 'https://github.com/katariyajignesh266/JrujuTV/releases/download/v1.0.0/JrujuTV-Kids.apk';
  for (const method of ['GET', 'HEAD']) {
    const response = await fetch(origin + '/api/download/kids?url=https://example.test/', { method, redirect:'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), apk);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.text(), '');
  }
  await go();
  assert.equal(new URL(page.url()).pathname,'/auth/login');
  await page.goto(origin + '/download');
  await has('JrujuTV Kids');
  assert.match(await page.$eval(center,a=>a.href), /\/videos$/);
  assert.equal(await page.$eval('main a[download]',a=>a.getAttribute('href')), '/api/download/kids');
  await click('Show QR code');
  await page.waitForSelector('dialog[open] svg[role="img"]');
  assert.ok((await body()).includes(origin + '/download'));
  await page.keyboard.press('Escape');
  await click('Privacy Policy');
  await has('What your family shares');
  await click('Close dialog');
  await click('ગુજરાતી');
  await has('પેરિંગ કોડ મેળવો');
  await page.click('main details summary');
  await has('ડાઉનલોડનો સ્રોત');
  await click('English');
  console.log('PASS public APK redirect, guest navigation, QR link, privacy and bilingual guide');
  await session(childSession); await go();
  assert.equal(new URL(page.url()).pathname,'/download');
  await page.waitForSelector(center+'[aria-current="page"][href="/download"]');
  assert.deepEqual(await page.$$eval(nav+' li a',links=>links.map(a=>a.getAttribute('aria-label'))), ['Home','Shorts','Device Control','Channels','You']);
  await page.goto(origin + '/download-app');
  await page.waitForSelector(center+'[href="/download"]');
  assert.equal(await page.$eval(center,a=>a.hasAttribute('aria-current')),false);
  await page.click(center);
  await has('Installation guide');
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
  await page.setViewport({width:375,height:812,isMobile:true,deviceScaleFactor:1});
  console.log('PASS child Device Control navigation, deep link guard and responsive download page');
  await session(emptySession); await go(); await has('Add a child to get started');
  await session(parentSession); await go(); await has('Alex phone app');
  assert.deepEqual(await page.$$eval(nav+' li a',links=>links.map(a=>a.getAttribute('aria-label'))), ['Home','Shorts','Device Control','Channels','You']);
  assert.equal(await page.$eval(nav+' li:nth-child(3) a',a=>a.getAttribute('aria-current')),'page');
  await page.$eval(nav+' li:nth-child(4) a',a=>a.click());
  await page.waitForFunction(()=>location.pathname==='/channels');
  await page.goBack(); await has('Alex phone app');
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
  await click('Block'); await click('Confirm'); await has('Requested: blocked');
  assert.match(await body(),/Device: allowed/);
  assert.deepEqual(inventory.map(d=>d.policy.blocked.length),[1,0,0]);
  await page.select('main label:has(option[value="'+devices[1].id+'"]) select',devices[1].id);
  await has('Alex tablet app'); assert.ok(!(await body()).includes('Requested: blocked'));
  await switchChild(1); await has('Sam phone app'); await has('Offline / last known');
  await page.type('input[aria-label="Search installed apps"]','chrome'); await click('Block'); await click('Confirm'); await has('Requested: blocked');
  assert.deepEqual(inventory.map(d=>d.policy.blocked),[['com.google.android.youtube'],[],['com.android.chrome']]);
  await switchChild(0); await has('Alex phone app');
  waitForSam = true; await switchChild(1); await page.waitForSelector('[aria-label="Loading device information"]');
  await switchChild(0); await has('Alex phone app'); await delay(950);
  assert.ok(!(await body()).includes('Sam phone'));
  console.log('PASS search/filter; desired versus confirmed state; two children and three devices; out-of-order responses; loading and offline status');
  await switchChild(2); await has('first device');
  await click('Link device'); await page.waitForSelector('dialog[open]');
  assert.equal(await page.$eval('dialog button:disabled',el=>el.textContent),'Generate pairing code');
  await page.click('dialog input[type="checkbox"]'); await click('Generate pairing code');
  await page.waitForFunction(()=>document.querySelector('dialog')?.innerText.includes('guardian recovery code privately'));
  assert.ok(!(await page.$eval('dialog',d=>d.innerText)).includes(pairCode));
  await page.click('dialog input[type="checkbox"]');
  await page.waitForFunction(code=>document.querySelector('dialog')?.innerText.includes(code),{},pairCode);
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
  await page.type('input[placeholder="example.com"]','example.com');
  await click('Add domain'); await click('Save website rules'); await click('Confirm');
  await has('Remove example.com');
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
