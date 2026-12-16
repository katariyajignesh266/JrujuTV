// Optional smoke check only for the dedicated, blank emulator. Never accepts a phone serial.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const exe=join(process.env.LOCALAPPDATA,'Android','Sdk','platform-tools','adb.exe');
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
export async function exerciseAndroid(control){
  assert.ok(adb('emu','avd','name').split(/\s/)[0]==='OnePlusStageTest');
  assert.ok(/ranchu|goldfish/.test(shell('getprop','ro.hardware')));
  assert.equal(shell('getprop','sys.boot_completed'),'1');
  assert.match(adb('install','-r','scratch/oneplus/JrujuTV-Test-1.1.0.apk'),/Success/);
  assert.match(shell('dumpsys','package',pkg),/versionCode=2\s/);
  shell('wm','density','130');
  shell('input','keyevent','KEYCODE_WAKEUP');
  shell('wm','dismiss-keyguard');
  shell('pm','grant',pkg,'android.permission.POST_NOTIFICATIONS');
  shell('am','start','-W','-n',pkg+'/com.jrujutv.kids.MainActivity');
  await delay(1500);
  await tap(nodes(ui()).find(n=>n.includes('Continue with a guardian')));
  const form=nodes(ui());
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
    if(devices[0]?.last_seen && devices[0]?.app_version==='1.1.0'){
      const d=devices[0];
      assert.equal(d.management_mode,'standard');
      assert.ok(!d.capabilities.gate && !d.capabilities.suspend && !d.capabilities.usage);
      console.log('PASS real signed staging APK installation, local TLS, child login, consent, manual code, first Android worker sync and Standard defaults on API '+shell('getprop','ro.build.version.sdk'));
      await control({action:'unlink',device:d.id,version:d.version});
      await tap(nodes(ui()).find(n=>n.includes('text="Sync device"')));
      for(let j=0;j<15;j++){
        await delay(1000);
        if((await control({action:'devices'})).devices[0].state==='revoked'){
          console.log('PASS Android cleanup and unlink receipt on isolated emulator');return;
        }
      }
      throw new Error('Test unlink receipt outstanding');
    }
  }
  throw new Error('No Android sync observed. Check the isolated test UI.');
}
