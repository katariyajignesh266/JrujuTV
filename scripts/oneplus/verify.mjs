import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

export async function exercise({origin,challenge,port,cert,request}){
  let token;
  const control=async (body,status=200)=>{
    const res=await fetch(origin+'/control',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(res.status,status,'control '+body.action);
    return res.json();
  };
  const phone=(path,body,access='',status=200)=>new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',method:'POST',port,path,ca:cert.toString(),headers:{'content-type':'application/json',authorization:'Bearer '+access,apikey:'local-oneplus-stage'}},res=>{
      let data='';
      res.on('data',chunk=>data+=chunk);
      res.on('end',()=>{
        try{
          assert.equal(res.statusCode,status,'local phone '+path+' '+(body.p_action||''));
          resolve(JSON.parse(data));
        }catch(e){reject(e)}
      });
    });
    req.on('error',reject);
    req.end(JSON.stringify(body));
  });
  await control({action:'devices'},401);
  await control({action:'login',pin:'invalid'},401);
  ({token}=await control({action:'login',pin:challenge}));
  await control({action:'pair'},403);
  await control({action:'erase'},403);
  await phone('/control',{action:'pair'},'',403);
  await phone('/rest/v1/rpc/dc_device',{p_action:'sync'},'',401);
  console.log('PASS TLS, protected local console, consent and rejected unauthorized routes');
  const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>p && existsSync(p));
  assert.ok(chrome);
  const browser=await puppeteer.launch({executablePath:chrome,headless:true,args:['--disable-background-networking','--no-first-run']});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.setRequestInterception(true);
    page.on('request',r=>r.url().startsWith(origin+'/') ? r.continue():r.abort());
    await page.goto(origin);
    await page.type('#pin',challenge);
    await page.click('#enter');
    await page.waitForSelector('#consent',{visible:true});
    await page.click('#consent');
    await page.click('#pair');
    await page.waitForSelector('#reveal',{visible:true});
    await page.click('#reveal');
    await page.waitForSelector('#qr svg',{visible:true});
    assert.equal(await page.evaluate(()=>document.querySelector('#qr svg') instanceof SVGSVGElement),true);
    const {password,code}=await page.evaluate(()=>({password:document.querySelector('#password').textContent,code:document.querySelector('#code').textContent}));
    assert.ok(/^[0-9A-F]{12}$/.test(code));
    await phone('/functions/v1/child-login',{username:'oneplus',password:'invalid'},'',401);
    const {session}=await phone('/functions/v1/child-login',{username:'oneplus',password});
    const fresh=await phone('/auth/v1/token?grant_type=refresh_token',{refresh_token:session.refresh_token});
    const deviceSecret=randomBytes(32).toString('hex');
    let device=null;
    const call=(action,body={},status=200)=>phone('/rest/v1/rpc/dc_device',{p_action:action,p_device:device,p_secret:deviceSecret,p_body:body},fresh.access_token,status);
    const linked=await call('redeem',{code,installation_id:randomUUID(),name:'OnePlus staging fixture',manufacturer:'Test',model:'Fixture',android_version:'14'});
    device=linked.device_id;
    assert.ok(device);
    await phone('/functions/v1/child-login',{username:'oneplus',password},'',401);
    await call('wipe',{},403);
    console.log('PASS Gujarati parent console, synthetic sign-in, refresh, invitation, QR display and one-use link');
    const pkg='com.instagram.android';
    const sync={sync_sequence:1,management_mode:'enhanced',capabilities:{suspend:false,gate:true,notifications:true,usage:true,overlay:true,admin:false,background:true,kiosk:true,schedules:true,filtered_browser:true,profile_owner:false,web:false},app_version:'1.1.0',apps:[{package_name:pkg,label:'Synthetic app',system:false,suspended:false,blockable:true,usage_seconds:60}],gate_version:0,gated:[]};
    await call('sync',sync);
    await page.click('#refresh');
    await page.waitForFunction(()=>document.querySelector('#phones')?.innerText.includes('Synthetic app'));
    page.on('dialog',async d=>d.accept());
    await page.click('#phones article button');
    await page.waitForFunction(()=>document.querySelector('#phones article button')?.innerText==='Allow');
    const state=await call('sync');
    assert.deepEqual(state.policy.blocked,[pkg]);
    const receipt={command_id:state.command_id,version:state.version,status:'applied',actual:{[pkg]:false},gate_version:state.version,gated:[pkg]};
    await call('ack',receipt);
    await call('sync',{...sync,sync_sequence:2,gate_version:state.version,gated:[pkg],encountered:[pkg]});
    const report=await control({action:'dashboard',device});
    assert.ok(report.apps[0].encountered_at && report.apps[0].gated && !report.apps[0].suspended);
    await control({action:'allow',device,version:state.version,package_name:pkg});
    const clear=await call('sync');
    assert.deepEqual(clear.policy.blocked,[]);
    await call('ack',{...receipt,command_id:clear.command_id,version:clear.version,gate_version:clear.version,gated:[]});
    await control({action:'unlink',device,version:clear.version});
    const ending=await call('sync');
    assert.equal(ending.unlink,true);
    await call('ack',{...receipt,command_id:ending.command_id,version:ending.version,gate_version:ending.version,gated:[],cleanup_verified:true});
    assert.equal((await control({action:'devices'})).devices[0].state,'revoked');
    console.log('PASS staged migration 029, simulated Enhanced report, restrict, encounter, allow and confirmed test unlink');
  } finally { await browser.close() }
}
