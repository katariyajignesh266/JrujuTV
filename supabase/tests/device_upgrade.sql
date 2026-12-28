-- The PGlite test harness runs this transaction before upgrades 029 and 032
-- and rolls back before the other suites. Never install fixtures in production.
begin;
create temp table saved_upgrade(parent_id uuid, child_id uuid, device_id uuid,
  installation_id uuid, secret text, pending jsonb, device_data jsonb, dashboard jsonb, deliveries integer);

do $$
declare p uuid:=gen_random_uuid(); child uuid:=gen_random_uuid(); installation uuid:=gen_random_uuid();
  invite jsonb; result jsonb; device_id uuid; secret text; policy jsonb; dashboard jsonb;
begin
  insert into auth.users(id) values(p),(child);
  insert into public.profiles(id,full_name,email) values(p,'Parent','upgrade@example.invalid');
  insert into public.children(id,parent_id,username,display_name) values(child,p,child::text,'Child');
  insert into public.push_subscriptions(parent_id,endpoint,p256dh,auth)
    values(p,'https://example.invalid/fixture','public','private');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p)::text,true);
  invite:=public.dc_parent('pair',child);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',child,
    'app_metadata',jsonb_build_object('role','child','parent_id',p))::text,true);
  result:=public.dc_device('redeem',null,null,jsonb_build_object('name','Original phone',
    'code',invite->>'code','installation_id',installation));
  device_id:=(result->>'device_id')::uuid; secret:=result->>'secret';
  perform public.dc_device('sync',device_id,secret,'{"sync_sequence":8,"fcm_token":"original-token",
    "management_mode":"device_owner","capabilities":{"suspend":true,"usage":true,"web":true},
    "apps":[{"package_name":"org.example.app","label":"Example","system":false,
    "blockable":true,"suspended":false,"usage_seconds":300}]}');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p)::text,true);
  policy:=public.dc_parent('dashboard',child,device_id)->'policy'||
    '{"blocked":["org.example.app"],"web":{"mode":"blocklist","domains":["m.youtube.com","xn--bcher-kva.de"]}}';
  perform public.dc_parent('policy',child,device_id,jsonb_build_object('expected_version',0,'policy',policy));
  perform set_config('request.jwt.claims',jsonb_build_object('sub',child,
    'app_metadata',jsonb_build_object('role','child','parent_id',p))::text,true);
  perform public.dc_device('request',device_id,secret,'{"package_name":"org.example.app"}');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p)::text,true);
  dashboard:=public.dc_parent('dashboard',child,device_id);
  insert into saved_upgrade select p,child,device_id,installation,secret,public.dc_parent('pair',child),
    to_jsonb(d),dashboard,(select count(*) from device_control.notification_deliveries)
    from device_control.devices d where d.id=device_id;
end $$;

-- APPLY MIGRATION HERE

do $$
declare s saved_upgrade; result jsonb; snap jsonb;
begin
  select * into strict s from saved_upgrade;
  if not exists (select from device_control.devices d where d.id=s.device_id and to_jsonb(d) @> s.device_data)
    then raise exception 'Upgrade changed the device, policy or credential'; end if;
  snap:=public.dc_parent('dashboard',s.child_id,s.device_id);
  if not snap @> s.dashboard or s.deliveries=0 or (select count(*) from device_control.notification_deliveries)<>s.deliveries
    then raise exception 'Upgrade lost data, policy history, deliveries or subscription'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',s.child_id,
    'app_metadata',jsonb_build_object('role','child','parent_id',s.parent_id))::text,true);
  result:=public.dc_device('resume',null,s.secret,jsonb_build_object('installation_id',s.installation_id));
  if (result->>'device_id')::uuid is distinct from s.device_id then raise exception 'Original sign-in lost'; end if;
  result:=public.dc_device('sync',s.device_id,s.secret,'{"sync_sequence":9,"management_mode":"device_owner",
    "capabilities":{"suspend":true,"usage":true},"app_version":"1.1.0"}');
  if result->'policy' is distinct from s.dashboard->'policy' or result->>'command_id' is distinct from s.dashboard#>>'{commands,0,id}'
    or result#>'{policy,web,domains}' is distinct from '["m.youtube.com","xn--bcher-kva.de"]'::jsonb
    then raise exception 'Queue changed on in-place app update'; end if;
  result:=public.dc_device('redeem',null,null,jsonb_build_object('name','New phone',
    'code',s.pending->>'code','installation_id',gen_random_uuid()));
  if result->>'device_id' is null or (result->>'device_id')::uuid=s.device_id
    then raise exception 'Legacy pairing stopped working'; end if;
end $$;
rollback;
