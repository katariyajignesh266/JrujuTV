begin;
do $$
declare
  parent uuid:=gen_random_uuid(); child uuid:=gen_random_uuid(); phone uuid;
  guardian jsonb:=jsonb_build_object('sub',parent);
  kid jsonb:=jsonb_build_object('sub',child,'app_metadata',jsonb_build_object('role','child','parent_id',parent));
  invitation jsonb; enrollment jsonb; secret text; wanted jsonb; snap jsonb; mode text;
  install jsonb; stale timestamptz:=now()-interval '5 days';
begin
  insert into auth.users(id) values(parent),(child);
  insert into public.profiles(id,full_name,email) values(parent,'Guardian','automatic@example.invalid');
  insert into public.children(id,parent_id,username,display_name) values(child,parent,child::text,'Child');
  if has_function_privilege('authenticated','device_control.device_029(text,uuid,text,jsonb)','execute')
    or has_function_privilege('authenticated','device_control.parent_029(text,uuid,uuid,jsonb)','execute')
    or has_function_privilege('anon','public.dc_device(text,uuid,text,jsonb)','execute')
    then raise exception 'Unexpected direct RPC grant'; end if;
  foreach mode in array array['standard','enhanced'] loop
    perform set_config('request.jwt.claims',guardian::text,true);
    invitation:=public.dc_parent('pair',child,null,jsonb_build_object('mode',mode));
    perform set_config('request.jwt.claims',kid::text,true);
    install:=jsonb_build_object('installation_id',gen_random_uuid(),'name','Test phone');
    enrollment:=public.dc_device('redeem',null,null,install||jsonb_build_object('code',invitation->>'code',
      'mode',case mode when 'standard' then 'enhanced' else 'standard' end));
    phone:=(enrollment->>'device_id')::uuid;
    secret:=enrollment->>'secret';
    if enrollment->>'setup_mode' is distinct from mode or
      public.dc_device('resume',null,secret,install)->>'setup_mode' is distinct from mode
      then raise exception 'Guardian choice lost on redemption or resume'; end if;
  end loop;
  snap:=public.dc_device('sync',phone,secret,'{"sync_sequence":1,"management_mode":"enhanced",
    "app_version":"1.2.0","capabilities":{"usage":true,"notifications":true,"gate":true,"overlay":true,
    "filtered_browser":true,"schedules":true,"kiosk":true},"apps":[{"package_name":"com.agoda.mobile.consumer",
    "label":"Agoda","blockable":true,"system":false,"suspended":false,"usage_seconds":0}]}');
  update device_control.devices set last_seen=stale where id=phone;
  perform set_config('request.jwt.claims',guardian::text,true);
  wanted:=(snap->'policy')||'{"blocked":["com.agoda.mobile.consumer"],"web":{"mode":"blocklist","domains":["example.org"]},
    "limits":{"com.agoda.mobile.consumer":15},"kiosk":true}';
  perform public.dc_parent('policy',child,phone,jsonb_build_object('expected_version',0,'policy',wanted));
  begin
    perform public.dc_device('checkin',phone,secret);
    raise exception 'Guardian must not impersonate a phone';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',kid::text,true);
  begin
    perform public.dc_device('checkin',phone,'wrong');
    raise exception 'Invalid secret accepted';
  exception when insufficient_privilege then null; end;
  if public.dc_device('checkin',phone,secret) is distinct from '{"version":1}'::jsonb
    or (select last_seen from device_control.devices where id=phone)<>stale
    or (select status from device_control.commands where device_id=phone and version=1)<>'pending'
    then raise exception 'Version check claimed or acknowledged a rule'; end if;
  snap:=public.dc_device('sync',phone,secret,'{"sync_sequence":2}');
  if snap->'policy' is distinct from wanted or snap->>'setup_mode' is distinct from 'enhanced'
    or (select last_seen from device_control.devices where id=phone)<=stale
    then raise exception 'Reconnection did not return latest policy and heartbeat'; end if;
  perform public.dc_device('ack',phone,secret,jsonb_build_object('version',1,'command_id',snap->>'command_id',
    'status','applied','gate_version',1,'gated',wanted->'blocked'));
  perform public.dc_device('recovered',phone,secret,'{"cleanup_verified":true}');
  begin
    perform public.dc_device('checkin',phone,secret);
    raise exception 'Revoked phone still has access';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
