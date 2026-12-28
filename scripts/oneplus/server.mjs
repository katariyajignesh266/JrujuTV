import { createServer as http } from 'node:http';
import { createServer as https, request } from 'node:https';
import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual, X509Certificate } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react';
import { createDeviceTestDatabase } from '../test-device-db.mjs';

const emulator = process.argv[2] === 'Emulator';
const check = process.argv[2] === 'Check' || emulator;
assert.ok(check || process.argv[2] === 'Start');
const home = join(process.env.LOCALAPPDATA,'JrujuTV','OnePlus-1.1.0');
const meta = JSON.parse(readFileSync(join(home,'device-1.3.0.json'),'utf8'));
assert.match(meta.ip,/^(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.[0-9.]+$/);
// AVD's 10.0.2.2 alias reaches a server bound only to the host loopback interface.
const addr = check && (!emulator || meta.ip==='10.0.2.2') ? '127.0.0.1' : meta.ip;
const port = 48631;
const name = join(home,'server-'+meta.ip);
const cert = new X509Certificate(readFileSync(name+'.cer'));
assert.equal(createHash('sha256').update(cert.raw).digest('hex'),meta.cert);
assert.equal(cert.checkIP(meta.ip),meta.ip);
assert.ok(Date.now()<Date.parse(cert.validTo));
const tls = {pfx:readFileSync(name+'.p12'),passphrase:process.env.JTV_LOCAL_TLS,minVersion:'TLSv1.2'};
const auth = Buffer.from(process.env.JTV_LOCAL_AUTH,'base64');
delete process.env.JTV_LOCAL_AUTH;
delete process.env.JTV_LOCAL_TLS;
assert.equal(auth.length,32);
const key = check ? randomBytes(32) : auth;
const secret = () => randomBytes(32).toString('base64url');
const digest = s => createHmac('sha256',key).update(s).digest();
const same = (a,b) => typeof a==='string' && typeof b==='string' && timingSafeEqual(digest(a),digest(b));
const loopback = '127.0.0.1';
const challenge = String(randomInt(1000000000,10000000000));
const parentSession = secret();
let pairLogin;
const path = join(home,'oneplus-db');
const pg = {extensions:{citext}};
async function emptyFamily() {
  const db=await createDeviceTestDatabase();
  const p=randomUUID(),c=randomUUID();
  await db.query('insert into auth.users(id) values($1),($2)',[p,c]);
  await db.query("insert into public.profiles(id,full_name,email) values($1,'Test','local@example.invalid')",[p]);
  await db.query("insert into public.children(id,parent_id,username,display_name) values($1,$2,'oneplus','Test')",[c,p]);
  await db.exec('create table local_session(id text primary key, until_at timestamptz not null)');
  return db;
}
async function openLocal() {
  if(!existsSync(join(path,'PG_VERSION'))){
    const source=await emptyFamily();
    const seed=await source.dumpDataDir();
    await source.close();
    const fresh=new PGlite(path,{...pg,loadDataDir:seed});
    await fresh.waitReady;
    await fresh.close();
  }
  const stored=new PGlite(path,pg);
  await stored.exec('create table if not exists auth.sessions(id uuid primary key, user_id uuid references auth.users(id), not_after timestamptz)');
  for (const [column,migration] of [['setup_mode','030_enhanced_auto_sync'],['sync_session_id','031_device_sync_recovery'],['website_state','032_website_protection']]) {
    const schema=await stored.query("select 1 from information_schema.columns where table_schema='device_control' and table_name='devices' and column_name=$1",[column]);
    if(!schema.rows.length) await stored.exec('begin;\n'+readFileSync('supabase/migrations/'+migration+'.sql','utf8')+'\ncommit;');
  }
  return stored;
}
if(check && !emulator && !existsSync(join(path,'PG_VERSION'))){
  const initial=await openLocal();
  assert.equal((await initial.query("select id from public.children where username='oneplus'")).rows.length,1);
  await initial.close();
  console.log('PASS first-use local data directory created and reopened');
}
// Phone test state is never used by the smoke tests.
const db=check ? await emptyFamily() : await openLocal();
const {rows:[{id:child,parent_id:parent}]}=await db.query("select id,parent_id from public.children where username='oneplus'");
const fail = status => {throw Object.assign(new Error('Request rejected'),{status})};
const permitted = (condition,status=403) => {if(!condition)fail(status)};
const rpc = (guardian,action,device,credential,body={}) => db.transaction(async tx=>{
  const claims=guardian ? {sub:parent} : {sub:child,app_metadata:{role:'child',parent_id:parent}};
  await tx.exec('set local role authenticated');
  await tx.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify(claims)]);
  const args=[action,guardian?child:device,guardian?device:credential,JSON.stringify(body)];
  const {rows:[{result}]}=await tx.query(guardian?'select public.dc_parent($1,$2,$3,$4::jsonb) as result':'select public.dc_device($1,$2,$3,$4::jsonb) as result',args);
  if(result?.error)fail(409);
  return result;
});
const guardian = (action,dev=null,body={}) => rpc(true,action,dev,null,body);
async function control(b) {
  if(b.action==='devices') return guardian('devices');
  if(b.action==='pair'){
    permitted(b.consent===true);
    const invitation=await guardian('pair',null,{mode:emulator && process.env.JTV_WEB_TEST==='standard'?'standard':'enhanced'});
    const password=String(randomInt(1000000000,10000000000));
    pairLogin={password,until:Date.parse(invitation.expires_at)};
    const qr=renderToStaticMarkup(createElement(QRCodeSVG,{xmlns:'http://www.w3.org/2000/svg',value:'JRUJUTV:PAIR:1:'+invitation.code,size:186,marginSize:4}));
    return {...invitation,qr,password};
  }
  if(b.action==='cancel_pair') {
    pairLogin=null;
    return guardian('cancel_pair',null,{session_id:b.session_id});
  }
  permitted(['dashboard','restrict','allow','unlink','approve','reject'].includes(b.action));
  const data=await guardian('dashboard',b.device);
  if(b.action==='dashboard'){
    for (const app of data.apps) delete app.icon_png;
    return data;
  }
  permitted(b.version===data.device.version,409);
  const v={expected_version:b.version};
  if(b.action==='unlink') return guardian('unlink',b.device,v);
  if(b.action==='approve'||b.action==='reject') return guardian('resolve',b.device,{...v,request_id:b.request,decision:b.action==='approve'?'temporary':'reject',minutes:5});
  const pkg=b.package_name;
  permitted(data.apps.some(item=>item.package_name===pkg && (item.blockable||b.action==='allow')));
  const policy=data.policy;
  const blocked=new Set(policy.blocked);
  if(b.action==='restrict') {
    permitted(data.device.capabilities.gate===true);
    blocked.add(pkg);
  } else blocked.delete(pkg);
  policy.blocked=[...blocked];
  return guardian('policy',b.device,{...v,policy});
}
const activeAccess=new Map();
async function session(refresh) {
  if(!refresh){
    refresh=secret();
    await db.query("insert into local_session values($1,now()+interval '14 days')",[digest(refresh).toString('hex')]);
  } else {
    const {rows}=await db.query('select id from local_session where id=$1 and until_at>now()',[digest(refresh).toString('hex')]);
    permitted(rows.length===1,401);
  }
  const token=secret();
  await db.query("insert into auth.sessions(id,user_id,not_after) values($1,$2,now()+interval '1 hour') on conflict(id) do update set not_after=excluded.not_after",[child,child]);
  activeAccess.set(token,Date.now()+3600000);
  return {access_token:token,refresh_token:refresh,expires_in:3600,user:{id:child,app_metadata:{role:'child',parent_id:parent}}};
}
async function phone(req,b) {
  permitted(req.headers.apikey==='local-oneplus-stage');
  if(req.url==='/functions/v1/child-login'){
    permitted(pairLogin && pairLogin.until>Date.now() && b.username==='oneplus' && same(b.password,pairLogin.password),401);
    return {session:await session()};
  }
  if(req.url==='/auth/v1/token?grant_type=refresh_token'){
    permitted(typeof b.refresh_token==='string'&&b.refresh_token.length===43,401);
    return session(b.refresh_token);
  }
  permitted(req.url==='/rest/v1/rpc/dc_device');
  const bearer=req.headers.authorization;
  permitted(bearer?.startsWith('Bearer ') && activeAccess.get(bearer.slice(7))>Date.now(),401);
  permitted(['redeem','resume','checkin','sync','ack','request','recovered'].includes(b.p_action));
  permitted(!b.p_body?.mode && !b.p_body?.fcm_token && !b.p_body?.capabilities?.suspend && b.p_body?.management_mode!=='device_owner');
  const out=await rpc(false,b.p_action,b.p_device??null,b.p_secret??null,b.p_body);
  if(b.p_action==='redeem') pairLogin=null;
  return out;
}
const adminFiles={'/':['text/html','index.html'],'/console.js':['text/javascript','console.js'],'/test.css':['text/css','test.css']};
let origin;
const quota=new Map();
function limit(name,max){
  const minute=Math.floor(Date.now()/60000);
  const item=quota.get(name);
  const count=item?.minute===minute?item.count+1:1;
  quota.set(name,{minute,count});
  permitted(count<=max,429);
}
function handler(local){
  return async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
    res.setHeader('Content-Type','application/json');
    try {
      if(emulator && !local) permitted(req.socket.remoteAddress===addr);
      permitted(req.headers.host===(local?new URL(origin).host:(emulator?meta.ip:addr)+':'+res.socket.localPort));
      limit(req.socket.remoteAddress,180);
      if(local && req.method==='GET' && Object.hasOwn(adminFiles,req.url)){
        const [mime,file]=adminFiles[req.url];
        res.setHeader('Content-Type',mime+';charset=utf-8');
        return res.end(readFileSync(new URL(file,import.meta.url)));
      }
      permitted(req.method==='POST' && req.headers['content-type']?.split(';')[0]==='application/json');
      if(local) permitted(req.headers.origin===origin && req.url==='/control');
      else permitted(!req.headers.origin);
      if(req.url==='/functions/v1/child-login')limit('login',10);
      const chunks=[];
      let bytes=0;
      for await(const chunk of req){
        bytes+=chunk.length;
        permitted(bytes<=(local?4096:2*1024*1024),413);
        chunks.push(chunk);
      }
      const body=JSON.parse(Buffer.concat(chunks).toString());
      permitted(body && typeof body==='object' && !Array.isArray(body),400);
      let reply;
      if(!local) reply=await phone(req,body);
      else if(body.action==='login'){
        limit('control-login',10);
        permitted(same(body.pin,challenge),401);
        reply={token:parentSession};
      } else {
        permitted(same(req.headers.authorization,'Bearer '+parentSession),401);
        reply=await control(body);
      }
      res.end(JSON.stringify(reply));
    } catch(err) {
      res.statusCode=err.status || (err.code==='42501'?403:400);
      res.end('{"error":"Check the local test session, permissions and current rule version."}');
    }
  };
}
const panel=http({requestTimeout:15000},handler(true));
const api=https({...tls,requestTimeout:20000},handler(false));
api.maxConnections=12;
api.listen(check && !emulator ? 0 : port,addr);
await once(api,'listening');
panel.listen(check?0:48630,loopback);
await once(panel,'listening');
origin='http://'+loopback+':'+panel.address().port;
async function close(){
  const done=[api,panel].map(s=>new Promise(resolve=>{s.close(resolve);s.closeAllConnections()}));
  await Promise.all(done);
  await db.close();
}
if(check){
  try {
    if(emulator){
      const {exerciseAndroid}=await import('./emulator.mjs');
      await exerciseAndroid(control, (device,body)=>guardian('policy',device,body));
    } else {
      const {exercise}=await import('./verify.mjs');
      await exercise({origin,challenge,port:api.address().port,cert,request});
    }
  } finally { await close() }
} else {
  console.log('JrujuTV Test 1.3.0 | private local server | Ctrl+C to stop');
  console.log('Open '+origin+' on this computer. Enter this temporary console PIN: '+challenge);
  console.log('Only use a trusted private Wi-Fi network. Automatic stop after two hours.');
  let done=false;
  const stop=async()=>{if(done)return;done=true;await close();process.exit(0)};
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  setTimeout(stop,7200000).unref();
}
