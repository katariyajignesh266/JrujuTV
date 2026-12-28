// Optional smoke check only for the dedicated, blank emulator. Never accepts a phone serial.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const exe=join(process.env.ANDROID_HOME || join(process.env.LOCALAPPDATA,'Android','Sdk'),'platform-tools','adb.exe');
const serial='emulator-5594';
const adb=(...args)=>execFileSync(exe,['-s',serial,...args],{encoding:'utf8',timeout:90000,windowsHide:true});
const shell=(...args)=>adb('shell',...args).trim();
const pkg='com.jrujutv.kids.staging';
const ui=()=>shell('uiautomator dump /data/local/tmp/jruju-stage.xml && cat /data/local/tmp/jruju-stage.xml');
const nodes=xml=>[...xml.matchAll(/<node [^>]+/g)].map(m=>m[0]).filter(s=>s.includes('package="'+pkg+'"'));
const tap=async node=>{
  assert.ok(node,'Test control is missing');
  const [a,b,c,d]=node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number);
  shell('input','tap',String(Math.floor((a+c)/2)),String(Math.floor((b+d)/2)));
  await delay(400);
};
export async function exerciseAndroid(control,savePolicy){
  const standard=process.env.JTV_WEB_TEST==='standard';
  assert.ok(adb('emu','avd','name').split(/\s/)[0]==='OnePlusStageTest');
  assert.ok(/ranchu|goldfish/.test(shell('getprop','ro.hardware')));
  assert.equal(shell('getprop','sys.boot_completed'),'1');
  const fixture='com.jrujutv.fixture';
  assert.match(adb('install','-r','android-child/fixture/build/outputs/apk/debug/fixture-debug.apk'),/Success/);
  assert.match(adb('install','-r','scratch/oneplus/JrujuTV-Test-1.3.0.apk'),/Success/);
  assert.match(shell('dumpsys','package',pkg),/versionCode=4\s/);
  shell('wm','density','130');
  shell('input','keyevent','KEYCODE_WAKEUP');
  shell('wm','dismiss-keyguard');
  shell('pm','grant',pkg,'android.permission.POST_NOTIFICATIONS');
  if(!standard){
    shell('appops','set',pkg,'GET_USAGE_STATS','allow');
    shell('appops','set',pkg,'SYSTEM_ALERT_WINDOW','allow');
  }
  shell('am','start','-W','-n',pkg+'/com.jrujutv.kids.MainActivity');
  await delay(1500);
  let form=nodes(ui());
  for(let attempt=0;attempt<3 && form.some(n=>n.includes('Continue with a guardian'));attempt++){
    await tap(form.find(n=>n.includes('Continue with a guardian')));
    form=nodes(ui());
  }
  const fields=form.filter(n=>n.includes('class="android.widget.EditText"'));
  assert.equal(fields.length,4);
  const invitation=await control({action:'pair',consent:true});
  for(const [index,value] of ['oneplus',invitation.password,invitation.code].entries()){
    await tap(fields[index]);
    assert.match(value,/^[a-zA-Z0-9]+$/);
    execFileSync(exe,['-s',serial,'shell'],{input:'input text '+value+'\nexit\n',windowsHide:true,timeout:10000});
    if(shell('dumpsys','input_method').includes('mInputShown=true')) shell('input','keyevent','BACK');
    await delay(400);
  }
  await tap(nodes(ui()).find(n=>n.includes('class="android.widget.CheckBox"')));
  await tap(nodes(ui()).find(n=>n.includes('text="Link device"')));
  for(let i=0;i<24;i++){
    await delay(1200);
    const {devices}=await control({action:'devices'});
    if(devices[0]?.app_version==='1.3.0' && (standard || devices[0]?.capabilities.gate)){
      const d=devices[0];
      if(standard){
        assert.equal(d.management_mode,'standard');
        assert.ok(!d.capabilities.gate && !d.capabilities.usage);
        const {exerciseWeb}=await import('./web-emulator.mjs');
        return exerciseWeb({d,control,savePolicy,shell,ui,tap,nodes,pkg});
      }
      assert.equal(d.management_mode,'enhanced');
      assert.ok(d.capabilities.gate && !d.capabilities.suspend && d.capabilities.usage);
      assert.doesNotMatch(ui(),/Start Enhanced|Stop Enhanced|Stop sharing daily usage/);
      console.log('PASS signed staging APK, local TLS, login, consent, pairing and automatic Enhanced startup on API '+shell('getprop','ro.build.version.sdk'));
      shell('am','start','-W','-n',fixture+'/android.app.Activity');
      const covered=()=>shell('dumpsys','window','windows').includes('JrujuTV family restriction');
      const change=async(action,version,restricted,submit)=>{
        const started=Date.now();
        if(submit) await submit();
        else await control({action,device:d.id,version,package_name:fixture});
        for(let j=0;j<35;j++){
          await delay(1000);
          const data=await control({action:'dashboard',device:d.id});
          if(data.commands[0]?.version===version+1 && data.commands[0].status==='applied'
            && data.apps.find(app=>app.package_name===fixture)?.gated===restricted
            && covered()===restricted){
            console.log('PASS background '+action+' on an already open app in '+(Date.now()-started)+'ms without a push or manual sync');
            return;
          }
        }
        throw new Error('No background '+action+' confirmation');
      };
      await change('restrict',d.version,true);
      await change('allow',d.version+1,false);
      const {policy}=await control({action:'dashboard',device:d.id});
      const hhmm=offset=>new Date(Date.now()+offset*60000).toISOString().slice(11,16);
      const schedules=['Study','Bedtime'].map(name=>({name,id:randomUUID(),enabled:true,
        start:hhmm(-10),end:hhmm(10),days:[1,2,3,4,5,6,7],packages:[fixture]}));
      await change('schedule, limits, website and focus policy',d.version+2,true,()=>savePolicy(d.id,{
        expected_version:d.version+2,policy:{...policy,schedules,timezone:'UTC',kiosk:true,
          limits:{[fixture]:60},web:{mode:'blocklist',domains:['example.org']}}
      }));
      await control({action:'unlink',device:d.id,version:d.version+3});
      for(let j=0;j<35;j++){
        await delay(1000);
        if((await control({action:'devices'})).devices[0].state==='revoked'){
          assert.ok(!covered());
          console.log('PASS Android cleanup and unlink receipt on isolated emulator');return;
        }
      }
      throw new Error('Test unlink receipt outstanding');
    }
  }
  throw new Error('No Android sync observed. Check the isolated test UI.');
}
