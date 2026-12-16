'use strict';
const el = id=>document.getElementById(id);
const display = (id,value)=>{el(id).textContent=value};
const time = value=>value ? new Date(value).toLocaleString('en-IN') : '—';
let token='', invitation=null, busy=false;
async function call(action,data={}){
  const response=await fetch('/control',{method:'POST',cache:'no-store',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify({action,...data})});
  if(!response.ok) throw new Error('Declined');
  return response.json();
}
async function run(fn){
  if(busy)return;
  busy=true;
  display('notice','');
  try {await fn()} catch {
    display('notice','કામ પૂરું થયું નથી. PIN, સ્થાનિક સર્વર અને ફોનનું જોડાણ તપાસો. Refresh કરીને ફરી પ્રયત્ન કરો.');
  } finally {busy=false}
}
function hide(){
  for(const field of ['qr','code','password','recovery','expiry']) display(field,'');
  el('invite').hidden=true;
  el('details').hidden=true;
  el('reveal').hidden=false;
  el('pair').disabled=false;
  invitation=null;
}
function add(root,type,value){
  const item=document.createElement(type);
  item.textContent=value;root.append(item);return item;
}
function command(root,label,action,d,extra={},plain=false){
  const btn=add(root,'button',label);
  if(plain)btn.className='plain';
  btn.onclick=()=>run(async()=>{
    if(!window.confirm(d.name+' · '+label+'?'))return;
    await call(action,{device:d.id,version:d.version,...extra});
    await refresh();
    display('notice','વિનંતી સાચવી. ફોનમાં Sync device દબાવો. પછી Refresh કરીને સ્થિતિ જુઓ.');
  });
  return btn;
}
async function refresh(){
  const {devices}=await call('devices');
  const active=devices.filter(d=>d.state!=='revoked');
  if(active.length) hide();
  el('new').hidden=active.length>0;
  const list=document.createDocumentFragment();
  if(!active.length) add(list,'p','ફોન જોડાયા પછી Refresh દબાવો.');
  for(const info of active){
    const {device:d,commands,apps,policy,requests}=await call('dashboard',{device:info.id});
    const section=add(list,'article','');
    add(section,'h3',d.name+' · '+d.management_mode+' · '+d.state);
    add(section,'p','છેલ્લો સંપર્ક '+time(d.last_seen)+' · '+(d.model||'')+' · Android '+(d.android_version||'—'));
    const cmd=commands[0];
    if(cmd)add(section,'p','Rule '+d.version+' · '+cmd.status+' '+(cmd.reason||''));
    if(d.state!=='active'){add(section,'p','ફોનમાં Sync device દબાવીને unlink પૂર્ણ કરો.');continue}
    if(!d.capabilities.gate)add(section,'p','Enhanced બંધ છે. ફોનમાં જરૂરી મંજૂરીઓ સાથે તેને શરૂ કરો અને Sync device દબાવો.');
    for(const r of requests.filter(r=>r.status==='pending')){
      add(section,'p','વિનંતી · '+r.package_name);
      command(section,'૫ મિનિટ આપો','approve',d,{request:r.id});
      command(section,'ના પાડો','reject',d,{request:r.id},true);
    }
    for(const app of apps){
      const pkg=app.package_name;
      const restricted=policy.blocked.includes(pkg);
      add(section,'h3',app.label+' · '+pkg);
      add(section,'p','Parent rule · '+(restricted?'Restrict':'Allow')+' · Enhanced screen rule · '+
        (d.gate_version!==d.version?'awaiting sync':app.gated?'enabled':'off'));
      add(section,'p','છેલ્લી સ્ક્રીનનો રિપોર્ટ '+time(app.encountered_at));
      if(app.usage_seconds!=null)add(section,'p','વપરાશ '+Math.floor(app.usage_seconds/60)+' મિનિટ');
      if(restricted||app.blockable)command(section,restricted?'Allow':'Restrict',restricted?'allow':'restrict',d,{package_name:pkg}).disabled=!restricted&&!d.capabilities.gate;
    }
    if(!apps.length)add(section,'p','આ ફોન પર કોઈ યોગ્ય ટેસ્ટ ઍપનો રિપોર્ટ મળ્યો નથી.');
    add(section,'hr','');
    command(section,'Unlink test phone','unlink',d,{},true);
  }
  el('phones').replaceChildren(list);
}
el('enter').onclick=()=>run(async()=>{
  const pin=el('pin').value;
  el('pin').value='';
  token=(await call('login',{pin})).token;
  el('login').hidden=true;el('dashboard').hidden=false;
  await refresh();
});
el('pin').onkeydown=e=>{if(e.key==='Enter')el('enter').click()};
el('pair').onclick=()=>run(async()=>{
  if(!el('consent').checked){display('notice','સંમતિ પહેલાં જરૂરી છે.');return}
  invitation=await call('pair',{consent:true});
  display('recovery',invitation.recovery_code);
  el('invite').hidden=false;
  el('pair').disabled=true;
});
el('reveal').onclick=()=>{
  if(!invitation)return;
  el('details').hidden=false;el('reveal').hidden=true;
  display('password',invitation.password);display('code',invitation.code);
  display('expiry','કોડ વાપરવાની છેલ્લી તારીખ અને સમય '+time(invitation.expires_at));
  const svg=new DOMParser().parseFromString(invitation.qr,'image/svg+xml').documentElement;
  if(svg.localName==='svg')el('qr').replaceChildren(document.importNode(svg,true));
};
el('cancel').onclick=()=>run(async()=>{await call('cancel_pair',{session_id:invitation.session_id});hide()});
el('refresh').onclick=()=>run(refresh);
setInterval(()=>{if(invitation && Date.now()>=Date.parse(invitation.expires_at))hide()},1000);
