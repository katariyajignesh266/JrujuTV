begin;
do $$
declare
  parent uuid:=gen_random_uuid(); child uuid:=gen_random_uuid(); phone uuid;
  app_session uuid:=gen_random_uuid(); browser_session uuid:=gen_random_uuid();
  guardian jsonb:=jsonb_build_object('sub',parent);
  kid jsonb:=jsonb_build_object('sub',child,'session_id',app_session,
    'app_metadata',jsonb_build_object('role','child','parent_id',parent));
  invitation jsonb; enrollment jsonb; secret text; initial jsonb; blocked jsonb;
  snap jsonb; job jsonb; report jsonb; stale timestamptz:=now()-interval '4 hours';
begin
  insert into auth.users(id) values(parent),(child);
  insert into public.profiles(id,full_name,email) values(parent,'Guardian','reconnect@example.invalid');
  insert into public.children(id,parent_id,username,display_name) values(child,parent,child::text,'Child');
  insert into auth.sessions(id,user_id) values(app_session,child),(browser_session,child);
  perform set_config('request.jwt.claims',guardian::text,true);
  invitation:=public.dc_parent('pair',child,null,'{"mode":"enhanced"}');
  perform set_config('request.jwt.claims',kid::text,true);
  enrollment:=public.dc_device('redeem',null,null,jsonb_build_object('installation_id',gen_random_uuid(),
    'name','Test phone','code',invitation->>'code','mode','enhanced'));
  phone:=(enrollment->>'device_id')::uuid;
  secret:=enrollment->>'secret';
  snap:=public.dc_device('sync',phone,secret,'{"sync_sequence":1,"management_mode":"enhanced",
    "app_version":"1.2.0","fcm_token":"fixture","capabilities":{"usage":true,"notifications":true,"gate":true,"overlay":true},
    "apps":[{"package_name":"com.android.chrome","label":"Chrome","blockable":true,"system":false,"suspended":false}]}');
  initial:=snap->'policy';
  blocked:=initial||'{"blocked":["com.android.chrome"]}';
  perform set_config('request.jwt.claims',guardian::text,true);
  perform public.dc_parent('policy',child,phone,jsonb_build_object('expected_version',0,'policy',blocked));
  perform set_config('request.jwt.claims',kid::text,true);
  snap:=public.dc_device('sync',phone,secret,'{"sync_sequence":2}');
  perform public.dc_device('ack',phone,secret,jsonb_build_object('version',1,'command_id',snap->>'command_id',
    'status','applied','gate_version',1,'gated',blocked->'blocked'));
  update device_control.devices set last_seen=stale where id=phone;
  perform set_config('request.jwt.claims',guardian::text,true);
  delete from auth.sessions where id=browser_session;
  report:=public.dc_parent('dashboard',child,phone);
  if report#>>'{device,needs_sign_in}' is distinct from 'false' or report::text like '%'||app_session::text||'%'
    then raise exception 'Browser sign-out affected the phone or exposed its session'; end if;
  insert into auth.sessions(id,user_id) values(browser_session,child);
  delete from auth.sessions where id=app_session;
  report:=public.dc_parent('dashboard',child,phone);
  if report#>>'{device,needs_sign_in}' is distinct from 'true'
    then raise exception 'A browser session hid a revoked Android session'; end if;
  perform public.dc_parent('policy',child,phone,jsonb_build_object('expected_version',1,'policy',initial));
  job:=public.dc_claim_push()->0;
  perform public.dc_finish_push((job->>'id')::uuid,(job->>'lease_id')::uuid,'sent');
  if not exists(select from device_control.commands where device_id=phone and version=2 and next_push>now()
      and status='dispatched' and fetched_at is null and acknowledged_at is null)
    or (select last_seen from device_control.devices where id=phone)<>stale
    then raise exception 'Accepted push lost retry or fabricated contact'; end if;
  update device_control.commands set next_push=now() where device_id=phone and version=2;
  job:=public.dc_claim_push()->0;
  if job is null then raise exception 'Missed push did not retry'; end if;
  app_session:=gen_random_uuid();
  insert into auth.sessions(id,user_id) values(app_session,child);
  kid:=kid||jsonb_build_object('session_id',app_session);
  perform set_config('request.jwt.claims',kid::text,true);
  snap:=public.dc_device('sync',phone,secret,'{"sync_sequence":3,"gate_version":1,"gated":["com.android.chrome"]}');
  perform public.dc_finish_push((job->>'id')::uuid,(job->>'lease_id')::uuid,'sent');
  if snap->'policy' is distinct from initial or snap->>'version'<>'2'
    or exists(select from device_control.commands where device_id=phone and next_push is not null)
    then raise exception 'Fresh session did not fetch Allow or a late push rescheduled it'; end if;
  perform public.dc_device('ack',phone,secret,jsonb_build_object('version',2,'command_id',snap->>'command_id',
    'status','applied','gate_version',2,'gated','[]'::jsonb));
  perform set_config('request.jwt.claims',guardian::text,true);
  report:=public.dc_parent('dashboard',child,phone);
  if report#>>'{device,needs_sign_in}' is distinct from 'false' or report#>>'{apps,0,gated}' is distinct from 'false'
    or report#>>'{commands,0,status}' is distinct from 'applied' or report#>>'{device,gate_version}' is distinct from '2'
    then raise exception 'Chrome did not recover after sign-in'; end if;
end $$;
rollback;
