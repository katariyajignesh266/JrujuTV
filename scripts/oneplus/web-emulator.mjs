// Optional Standard-mode variant of the isolated API 37 emulator test. Always
// invoked after emulator.mjs verifies the disposable AVD and synthetic pairing.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { detectWebsite } from '../../src/app/device-control/website-rules.ts';

export async function exerciseWeb({d,control,savePolicy,shell,ui,tap,nodes,pkg}) {
  const read=()=>control({action:'dashboard',device:d.id});
  const wait=async (predicate,label)=>{
    let report;
    for (let i=0;i<55;i++) {
      report=await read();
      if (predicate(report)) return report;
      await delay(1000);
    }
    const {website_state,website_version,version}=report.device;
    throw new Error(label+' not confirmed: '+JSON.stringify({website_state,website_version,version}));
  };
  const active=({device})=>device.website_state==='active' && device.website_version===device.version;
  const change=async (domains,mode='blocklist')=>{
    const {device,policy}=await read();
    const start=Date.now();
    await savePolicy(d.id,{expected_version:device.version,policy:{...policy,web:{mode,domains}}});
    await wait(report=>active(report) && report.device.version===device.version+1 &&
      report.commands[0]?.status==='applied', 'policy update');
    console.log('PASS '+mode+' ('+domains.length+' entries) on background Standard after '+(Date.now()-start)+'ms');
  };
  // Android resolves the name before ping attempts ICMP. Do not require a public
  // server to accept ICMP or treat an ICMP timeout as a blocked name.
  const resolves=name=>{
    assert.match(name,/^[a-z0-9.]+$/);
    const out=shell('ping -c 1 -W 1 '+name+' 2>&1 || true');
    assert.match(out,/PING |unknown host|bad address|Name or service not known/i);
    return /PING /.test(out);
  };
  // Re-check through the short platform DNS cache interval after a policy change.
  const check=async(name,wanted)=>{
    for (let tries=0; tries<18; tries++) {
      if (resolves(name)===wanted) return;
      await delay(2000);
    }
    assert.equal(resolves(name),wanted,name+' DNS');
  };
  assert.equal(d.website_state,'permission_required');
  const connect=async()=>{
    await tap(nodes(ui()).find(n=>n.includes('Set up website protection')));
    await tap(nodes(ui()).find(n=>/allow local vpn/i.test(n)));
    await delay(1500);
    // Android can retain its own authorization after an app-level disconnect.
    const dialog=ui();
    if (dialog.includes('com.android.vpndialogs')) {
      await tap([...dialog.matchAll(/<node [^>]+/g)].map(m=>m[0]).find(n=>
        n.includes('package="com.android.vpndialogs"') && n.includes('android:id/button1')));
    }
    return wait(active,'VPN');
  };
  await connect();
  console.log('PASS local consent and active DNS report without usage or overlay permissions');
  shell('input','keyevent','HOME');
  await check('example.com',true);
  const youtube=detectWebsite('https://m.youtube.com/watch?v=example').domain;
  assert.equal(youtube,'youtube.com');
  await change([youtube,'chatgpt.com']);
  for (const name of ['m.youtube.com','music.youtube.com','youtu.be','chatgpt.com']) await check(name,false);
  await check('example.com',true);
  await change(['chatgpt.com']);
  await check('m.youtube.com',true);
  await check('chatgpt.com',false);
  await change(['example.com'],'allowlist');
  await check('example.com',true);
  await check('m.youtube.com',false);
  await change([]);
  await check('chatgpt.com',true);
  await check('m.youtube.com',true);
  console.log('PASS system DNS filtering, unrelated lookups, aliases, allowlist, and removal');
  shell('am','start','-W','-n',pkg+'/com.jrujutv.kids.MainActivity');
  await delay(1000);
  for (let i=0;i<2;i++) await tap(nodes(ui()).find(n=>/disconnect local vpn/i.test(n)));
  await wait(({device})=>device.website_state==='inactive','disconnect');
  console.log('PASS voluntary stop and inactive report');
  // No FCM in this fixture. Reconnect to test background unlink of a live VPN
  // separately from the inactive WorkManager fallback (about 15 minutes).
  const result=await connect();
  shell('input','keyevent','HOME');
  await control({action:'unlink',device:d.id,version:result.device.version});
  for(let i=0;i<45;i++){
    if((await control({action:'devices'})).devices[0].state==='revoked'){
      assert.ok(!shell('dumpsys','connectivity').includes('VPN CONNECTED extra: VPN:'+pkg));
      console.log('PASS resumed protection, background unlink, cleanup receipt and VPN removal');
      return;
    }
    await delay(1000);
  }
  throw new Error('Missing cleanup receipt');
}
