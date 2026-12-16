-- Disposable in-memory PostgreSQL or staging test transaction only.
begin;
create function pg_temp.as_user(actor uuid,parent uuid default null,method text default 'otp',age int default 0)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated',
    'amr',jsonb_build_array(jsonb_build_object('method',method,'timestamp',floor(extract(epoch from now()))-age)),
    'app_metadata',case when parent is null then '{}'::jsonb else jsonb_build_object('role','child','parent_id',parent) end)::text,true);
end $$;

create function pg_temp.expect(ok boolean,msg text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Failed: %',msg; end if; end $$;

create function pg_temp.parent_denied(action text,child uuid,device uuid,body jsonb) returns void
language plpgsql as $$
begin
  begin
    perform public.dc_parent(action,child,device,body);
  exception when insufficient_privilege or raise_exception or serialization_failure then return;
  end;
  raise exception 'Parent action should be denied: %',action;
end $$;
create function pg_temp.device_denied(action text,device uuid,secret text,body jsonb) returns void
language plpgsql as $$
begin
  begin
    perform public.dc_device(action,device,secret,body);
  exception when insufficient_privilege or raise_exception then return;
  end;
  raise exception 'Device action should be denied: %',action;
end $$;

do $$
declare
  parent uuid:=gen_random_uuid(); child uuid:=gen_random_uuid(); sibling uuid:=gen_random_uuid();
  invitation jsonb; old_session jsonb; session jsonb; payload jsonb; handshake jsonb; child_devices jsonb;
  dev uuid; secret text; cmd text; snap jsonb;
begin
  insert into auth.users(id) values(parent),(child),(sibling);
  insert into public.profiles(id,full_name,email) values(parent,'Parent','sessions@example.invalid');
  insert into public.children(id,parent_id,username,display_name) values(child,parent,child::text,'A'),(sibling,parent,sibling::text,'B');
  perform pg_temp.as_user(parent,null,'token_refresh');
  perform pg_temp.parent_denied('pair',child,null,'{"mode":"managed"}');
  perform pg_temp.as_user(parent,null,'otp',901);
  perform pg_temp.parent_denied('pair',child,null,'{"mode":"managed"}');
  invitation:=public.dc_parent('pair',child);
  old_session:=jsonb_build_object('session_id',invitation->>'session_id');
  perform pg_temp.expect(length(invitation->>'code')=12,'normal pairing still works with an existing parent session');
  perform pg_temp.expect(not public.dc_managed_ready(invitation->>'code'),'ordinary code rejected by Setup Wizard preflight');
  perform pg_temp.as_user(parent,null,'oauth');
  invitation:=public.dc_parent('pair',child,null,'{"mode":"managed"}');
  session:=jsonb_build_object('session_id',invitation->>'session_id');
  perform pg_temp.expect(invitation->>'code' ~ '^[0-9A-F]{64}$' and invitation->>'code'<>invitation->>'recovery_code'
    and (invitation->>'expires_at')::timestamptz<clock_timestamp()+interval '11 minutes','short-lived managed credential');
  set local role anon;
  perform pg_temp.expect(public.dc_managed_ready(invitation->>'code') and public.dc_managed_ready(invitation->>'code')
    and not public.dc_managed_ready(null) and not public.dc_managed_ready(repeat('F',64))
    and not public.dc_managed_ready('invalid') and not public.dc_managed_ready(invitation->>'recovery_code')
    and not has_function_privilege('anon','public.dc_device(text,uuid,text,jsonb)','execute'),
    'pre-sign-in check is boolean only, non-consuming and limited to managed invitations');
  reset role;
  perform pg_temp.expect(public.dc_parent('pair_status',child,null,old_session)->>'status'='superseded','old session superseded');
  perform public.dc_parent('cancel_pair',child,null,old_session);
  perform pg_temp.expect(public.dc_parent('pair_status',child,null,session)->>'status'='waiting','old cancel cannot revoke new invitation');
  perform public.dc_parent('cancel_pair',child,null,session);
  perform pg_temp.expect(not public.dc_managed_ready(invitation->>'code'),'revoked QR fails preflight');
  perform pg_temp.expect(public.dc_parent('pair_status',child,null,session)->>'status'='cancelled','managed cancellation');
  payload:=jsonb_build_object('installation_id',gen_random_uuid(),'name','Dedicated phone','mode','managed','code',invitation->>'code');
  perform pg_temp.as_user(child,parent);
  perform pg_temp.expect(public.dc_device('redeem',null,null,payload) ? 'error','cancelled enrollment cannot bind');
  perform pg_temp.as_user(parent);
  invitation:=public.dc_parent('pair',child,null,'{"mode":"managed"}');
  session:=jsonb_build_object('session_id',invitation->>'session_id');
  update device_control.pairings set expires_at=now()-interval '1 second' where child_id=child;
  perform pg_temp.expect(not public.dc_managed_ready(invitation->>'code'),'expired QR fails preflight');
  perform pg_temp.expect(public.dc_parent('pair_status',child,null,session)->>'status'='expired','expiry visible to parent');
  perform pg_temp.as_user(child,parent);
  perform pg_temp.expect(public.dc_device('redeem',null,null,payload||jsonb_build_object('code',invitation->>'code')) ? 'error','expired QR');
  perform pg_temp.as_user(parent);
  invitation:=public.dc_parent('pair',child,null,'{"mode":"managed"}');
  session:=jsonb_build_object('session_id',invitation->>'session_id');
  payload:=payload||jsonb_build_object('code',invitation->>'code');
  perform pg_temp.as_user(sibling,parent);
  perform pg_temp.expect(public.dc_device('redeem',null,null,payload) ? 'error','sibling cannot redeem');
  perform pg_temp.as_user(child,parent);
  perform pg_temp.expect(public.dc_device('redeem',null,null,payload-'mode') ? 'error','no managed invitation as ordinary pairing');
  perform pg_temp.device_denied('redeem',null,null,payload||'{"wipe":true}');
  handshake:=public.dc_device('redeem',null,null,payload);
  perform pg_temp.expect(not public.dc_managed_ready(invitation->>'code'),'consumed QR fails preflight');
  dev:=(handshake->>'device_id')::uuid; secret:=handshake->>'secret';
  perform pg_temp.expect(dev is not null and public.dc_device('redeem',null,null,
    payload||jsonb_build_object('installation_id',gen_random_uuid())) ? 'error','QR consumed once even with another installation');
  perform pg_temp.expect(public.dc_device('resume',null,secret,payload)->>'device_id'=dev::text,'resume a lost response');
  child_devices:=public.dc_device('linked_devices')->'devices';
  perform pg_temp.expect(jsonb_array_length(child_devices)=1 and (child_devices->0)-array['state','name','last_seen','management_mode']='{}'
    and child_devices#>>'{0,management_mode}'='limited','pairing is not proof of management, minimal child view');
  perform pg_temp.as_user(sibling,parent);
  perform pg_temp.expect(public.dc_device('linked_devices')->'devices'='[]','child device list isolation');
  perform pg_temp.as_user(parent);
  perform pg_temp.device_denied('linked_devices',null,null,'{}');
  perform pg_temp.expect(public.dc_parent('pair_status',child,null,session)=jsonb_build_object('status','linked','device_id',dev),
    'only the bound device is returned');
  snap:=public.dc_parent('dashboard',child,dev);
  foreach cmd in array array['wipe','factory_reset','uninstall','clear_data','remove_account','delete_device','erase'] loop
    perform pg_temp.parent_denied(cmd,child,dev,'{}');
    perform pg_temp.parent_denied('policy',child,dev,jsonb_build_object('expected_version',0,
      'policy',(snap->'policy')||jsonb_build_object(cmd,true)));
    perform pg_temp.parent_denied('unlink',child,dev,jsonb_build_object('expected_version',0,cmd,true));
    perform pg_temp.parent_denied('pair',child,null,jsonb_build_object(cmd,true));
    perform pg_temp.as_user(child,parent);
    perform pg_temp.device_denied(cmd,dev,secret,'{}');
    perform pg_temp.device_denied('sync',dev,secret,jsonb_build_object('sync_sequence',2,cmd,true));
    perform pg_temp.device_denied('ack',dev,secret,jsonb_build_object('status','applied',cmd,true));
    perform pg_temp.device_denied('resume',null,secret,payload||jsonb_build_object(cmd,true));
    perform pg_temp.device_denied('linked_devices',null,null,jsonb_build_object(cmd,true));
    perform pg_temp.device_denied('recovered',dev,secret,jsonb_build_object('cleanup_verified',true,cmd,true));
    perform pg_temp.as_user(parent);
  end loop;
  perform pg_temp.expect(public.dc_parent('dashboard',child,dev)=snap,'rejected requests leave enrollment and commands unchanged');
  perform pg_temp.as_user(child,parent);
  perform pg_temp.device_denied('recovered',dev,secret,'{"cleanup_verified":false}');
  perform public.dc_device('recovered',dev,secret,'{"cleanup_verified":true}');
  perform pg_temp.expect(public.dc_device('linked_devices')->'devices'='[]','recovered device hidden from child list');
  perform pg_temp.as_user(parent,null,'token_refresh');
  perform pg_temp.parent_denied('erase',child,dev,'{}');
  perform pg_temp.expect(public.dc_parent('dashboard',child,dev)#>>'{device,state}'='revoked'
    and exists(select from public.children where id=child and parent_id=parent),
    'local recovery retains account, family relationship and revoked record');
end $$;

do $$
declare
  parent uuid:=gen_random_uuid(); child uuid:=gen_random_uuid(); invitation jsonb; enrollment jsonb; dev uuid; secret text;
  snap jsonb; desired jsonb; grant_body jsonb; result jsonb; ack jsonb; job jsonb; linked jsonb; policy_body jsonb;
  app jsonb:='{"package_name":"org.example.game","label":"Game","system":false,"blockable":true,"suspended":false,"usage_seconds":510}';
  caps jsonb:='{"suspend":false,"usage":true,"schedules":true,"gate":false,"notifications":true,
    "overlay":false,"background":true,"admin":false,"profile_owner":false,"web":false,"filtered_browser":true,"kiosk":false}';
  details jsonb; request_id uuid; schedule jsonb;
begin
  insert into auth.users(id) values(parent),(child);
  insert into public.profiles(id,full_name,email) values(parent,'Parent','personal@example.invalid');
  insert into public.children(id,parent_id,username,display_name) values(child,parent,child::text,'Child');
  insert into public.push_subscriptions(parent_id,endpoint,p256dh,auth)
    values(parent,'https://example.invalid/parent','test','test');
  perform pg_temp.as_user(parent);
  invitation:=public.dc_parent('pair',child);
  perform pg_temp.as_user(child,parent);
  details:=jsonb_build_object('name','Personal','installation_id',gen_random_uuid(),'code',invitation->>'code');
  perform pg_temp.expect(public.dc_device('redeem',null,null,details||'{"mode":"managed"}') ? 'error','no ordinary code as managed enrollment');
  enrollment:=public.dc_device('redeem',null,null,details);
  dev:=(enrollment->>'device_id')::uuid; secret:=enrollment->>'secret';
  details:=jsonb_build_object('sync_sequence',1,'management_mode','standard','capabilities',caps,'app_version','1.1.0',
    'fcm_token','private-token','apps',jsonb_build_array(app,app||'{"package_name":"com.android.settings","label":"Settings"}'));
  perform pg_temp.device_denied('sync',dev,secret,details||jsonb_build_object('capabilities',caps||'{"suspend":true}'));
  perform pg_temp.device_denied('sync',dev,secret,details||jsonb_build_object('capabilities',caps||'{"usage":false}'));
  perform public.dc_device('sync',dev,secret,details);
  perform pg_temp.as_user(parent);
  snap:=public.dc_parent('dashboard',child,dev);
  perform pg_temp.expect(snap#>>'{device,app_version}'='1.1.0' and snap#>>'{device,push_registered}'='true'
    and snap::text not like '%private-token%' and snap#>>'{apps,0,usage_seconds}'='510','standard usage, version, no token exposed');
  perform public.dc_parent('rename',child,dev,'{"name":"Family phone","expected_version":0}');
  perform pg_temp.expect(public.dc_parent('devices',child)#>>'{devices,0,name}'='Family phone','device nickname');
  perform pg_temp.parent_denied('policy',child,dev,jsonb_build_object('expected_version',0,'policy',snap->'policy'||'{"blocked":["org.example.game"]}'));
  schedule:=jsonb_build_object('id',gen_random_uuid(),'name','Bedtime','enabled',true,'days','[1,3,7]'::jsonb,
    'start','21:00','end','07:00','packages','["org.example.game"]'::jsonb);
  desired:=snap->'policy'||jsonb_build_object('timezone','Asia/Kolkata','limits','{"org.example.game":15}'::jsonb,
    'web','{"mode":"blocklist","domains":["example.com","xn--bcher-kva.example"]}'::jsonb,'schedules',jsonb_build_array(schedule));
  policy_body:=jsonb_build_object('expected_version',0,'policy',desired);
  perform pg_temp.parent_denied('policy',child,dev,jsonb_set(policy_body,'{policy,web,domains}','["a.example","a.example"]'));
  perform pg_temp.parent_denied('policy',child,dev,jsonb_set(policy_body,'{policy,schedules,0,reset}','true'));
  perform public.dc_parent('policy',child,dev,policy_body);
  perform pg_temp.as_user(child,parent);
  result:=public.dc_device('sync',dev,secret);
  perform pg_temp.expect(result->'policy'=desired,'reminder-only limit, schedule and local browser rule');
  ack:=jsonb_build_object('command_id',result->>'command_id','version',1,'status','applied','reason','Reminders only');
  perform public.dc_device('ack',dev,secret,ack);
  caps:=caps||'{"overlay":true,"gate":true,"kiosk":true}';
  details:=jsonb_build_object('sync_sequence',2,'management_mode','enhanced','capabilities',caps,'gate_version',1,'gated','[]'::jsonb);
  perform public.dc_device('sync',dev,secret,details);
  perform pg_temp.as_user(parent);
  perform pg_temp.parent_denied('policy',child,dev,jsonb_build_object('expected_version',1,'policy',desired||'{"blocked":["com.android.settings"]}'));
  perform pg_temp.parent_denied('policy',child,dev,jsonb_build_object('expected_version',1,'policy',desired||'{"temporary":{"org.example.game":"2099-01-01"}}'));
  desired:=desired||'{"blocked":["org.example.game"]}';
  perform public.dc_parent('policy',child,dev,jsonb_build_object('expected_version',1,'policy',desired));
  job:=public.dc_claim_push()->0;
  perform public.dc_finish_push((job->>'id')::uuid,(job->>'lease_id')::uuid,'sent');
  snap:=public.dc_parent('dashboard',child,dev);
  perform pg_temp.expect(snap#>>'{commands,0,attempt_at}' is not null and snap#>>'{commands,0,accepted_at}' is not null
    and snap#>>'{commands,0,acknowledged_at}' is null and snap#>>'{apps,0,gated}'='false'
    and snap#>>'{device,gate_version}'='1','push accepted does not confirm restriction');
  perform pg_temp.as_user(child,parent);
  result:=public.dc_device('sync',dev,secret);
  ack:=jsonb_build_object('command_id',result->>'command_id','version',2,'status','applying');
  perform public.dc_device('ack',dev,secret,ack);
  ack:=ack||'{"status":"applied","actual":{"org.example.game":false}}';
  perform pg_temp.device_denied('ack',dev,secret,ack||'{"actual":{"org.example.game":true}}');
  perform pg_temp.device_denied('ack',dev,secret,ack||'{"gate_version":1,"gated":["org.example.game"]}');
  perform pg_temp.device_denied('ack',dev,secret,ack||'{"gate_version":2,"gated":[]}');
  perform pg_temp.device_denied('ack',dev,secret,ack||'{"gate_version":2,"gated":["com.android.settings","org.example.game"]}');
  ack:=ack||'{"gate_version":2,"gated":["org.example.game"]}';
  perform public.dc_device('ack',dev,secret,ack);
  perform public.dc_device('ack',dev,secret,ack);
  perform pg_temp.as_user(parent);
  snap:=public.dc_parent('dashboard',child,dev);
  perform pg_temp.expect(snap#>>'{apps,0,gated}'='true' and snap#>>'{apps,0,suspended}'='false' and snap#>>'{apps,0,encountered_at}' is null
    and snap#>>'{commands,0,fetched_at}' is not null and snap#>>'{commands,0,applying_at}' is not null
    and snap#>>'{commands,0,acknowledged_at}' is not null,'gate enabled is neither a suspension nor an encounter');
  perform pg_temp.as_user(child,parent);
  perform public.dc_device('sync',dev,secret,details||'{"sync_sequence":3,"gate_version":2,"gated":["org.example.game"],"encountered":["org.example.game","com.android.settings"]}');
  perform public.dc_device('sync',dev,secret,details);
  perform public.dc_device('request',dev,secret,'{"package_name":"org.example.game"}');
  perform pg_temp.as_user(parent);
  snap:=public.dc_parent('dashboard',child,dev);
  perform pg_temp.expect(snap#>>'{apps,0,encountered_at}' is not null and snap#>>'{apps,1,encountered_at}' is null
    and snap#>>'{apps,0,gated}'='true','scoped encounter and stale sync ignored');
  request_id:=(snap#>>'{requests,0,id}')::uuid;
  perform public.dc_parent('resolve',child,dev,jsonb_build_object('expected_version',2,'request_id',request_id,'decision','temporary','minutes',15));
  perform pg_temp.as_user(child,parent);
  result:=public.dc_device('sync',dev,secret);
  ack:=jsonb_build_object('command_id',result->>'command_id','version',3,'gate_version',3,'status','applied');
  perform pg_temp.device_denied('ack',dev,secret,ack||'{"gated":["org.example.game"]}');
  perform public.dc_device('ack',dev,secret,ack||'{"gated":[]}');
  perform pg_temp.as_user(parent);
  snap:=public.dc_parent('dashboard',child,dev);
  perform pg_temp.expect(snap#>>'{apps,0,gated}'='false' and (snap#>>'{policy,overrides,org.example.game}')::timestamptz>now(),
    'guardian approval and explicit gate restoration');
  grant_body:='{"expected_version":3,"package_name":"org.example.game"}';
  perform public.dc_parent('revoke_time',child,dev,grant_body);
  perform public.dc_parent('restrict_time',child,dev,grant_body||'{"expected_version":4,"minutes":10}');
  perform public.dc_parent('grant_time',child,dev,grant_body||'{"expected_version":5,"minutes":5}');
  snap:=public.dc_parent('dashboard',child,dev);
  perform pg_temp.expect((snap#>>'{policy,temporary,org.example.game}')::timestamptz>(snap#>>'{policy,overrides,org.example.game}')::timestamptz,
    'independent timed restrictions and overrides');
  perform pg_temp.as_user(child,parent);
  perform pg_temp.device_denied('ack',dev,secret,ack||'{"gated":[]}');
  perform public.dc_device('sync',dev,secret,'{"sync_sequence":4,"management_mode":"notification_permission_required",
      "capabilities":{"notifications":false,"usage":false,"schedules":false,"gate":false}}');
  perform pg_temp.as_user(parent);
  snap:=public.dc_parent('dashboard',child,dev);
  perform pg_temp.expect(snap#>>'{apps,0,gated}' is null and snap#>>'{device,gate_version}' is null
    and snap#>>'{apps,0,encountered_at}' is not null and exists(select from jsonb_array_elements(snap->'events') e
      where e->>'kind'='permission_lost' and e->>'detail' like '%App restrictions stopped%'),'permission loss clears state, preserves history');
  perform pg_temp.expect((select count(*) from device_control.notification_deliveries q
    join device_control.events e on q.event_id=e.id where e.device_id=dev and e.kind='permission_lost')=1,
    'permission loss alert reaches the parent even just after a healthy state change');
  perform pg_temp.parent_denied('restrict_time',child,dev,grant_body||'{"expected_version":6,"minutes":10}');
  perform public.dc_parent('cancel_restriction',child,dev,grant_body||'{"expected_version":6}');
  desired:=snap->'policy'||'{"blocked":[],"schedules":[],"limits":{},"web":{"mode":"blocklist","domains":[]},"temporary":{}}';
  perform public.dc_parent('policy',child,dev,jsonb_build_object('expected_version',7,'policy',desired));
  perform public.dc_parent('unlink',child,dev,'{"expected_version":8}');
  perform pg_temp.as_user(child,parent);
  result:=public.dc_device('sync',dev,secret);
  perform pg_temp.expect(result->>'unlink'='true' and result->'policy'='{"blocked":[],"schedules":[],"limits":{},"web":{"mode":"blocklist","domains":[]},"timezone":"UTC","overrides":{},"kiosk":false}',
    'unlink distributes only an empty policy');
  ack:=jsonb_build_object('command_id',result->>'command_id','version',9,'status','applied');
  perform pg_temp.device_denied('ack',dev,secret,ack);
  perform public.dc_device('recovered',dev,secret,'{"cleanup_verified":true}');
  perform pg_temp.as_user(parent);
  snap:=public.dc_parent('dashboard',child,dev);
  perform pg_temp.expect(snap#>>'{device,state}'='revoked' and jsonb_array_length(snap->'apps')=2
    and jsonb_array_length(snap->'requests')=1 and jsonb_array_length(snap->'usage')>0,
    'unlink preserves device and usage records');
end $$;
rollback;
