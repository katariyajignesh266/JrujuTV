-- Disposable test database only. Changes and fixtures roll back at the end.
begin;
do $$
declare
  par uuid:=gen_random_uuid(); child uuid:=gen_random_uuid(); unrelated uuid:=gen_random_uuid();
  dev uuid:=gen_random_uuid(); sub uuid:=gen_random_uuid(); ev uuid; job record;
begin
  insert into auth.users(id) values(par),(child),(unrelated);
  insert into public.profiles(id,full_name,email) values(par,'P','p@example.invalid'),(unrelated,'Q','q@example.invalid');
  insert into public.children(id,parent_id,username,display_name) values(child,par,child::text,'Test');
  insert into public.push_subscriptions(id,parent_id,endpoint,p256dh,auth) values
    (sub,par,'https://example.invalid/'||sub,'fixture','fixture'),
    (gen_random_uuid(),unrelated,'https://example.invalid/'||unrelated,'fixture','fixture');
  insert into device_control.devices(id,child_id,parent_id,installation_id,name,manufacturer,model,android_version,last_seen)
    values(dev,child,par,gen_random_uuid(),'Test','Test','Test','30',now()-interval '25 hours');
  insert into device_control.events(device_id,parent_id,child_id,kind) values(dev,par,child,'access_requested') returning id into ev;
  insert into device_control.events(device_id,parent_id,child_id,kind) values(dev,par,child,'access_requested');
  if (select count(*) from device_control.notification_deliveries where subscription_id=sub)<>1
    then raise exception 'Repeated alerts failed to coalesce'; end if;
  if exists(select from device_control.notification_deliveries where event_id=ev and subscription_id<>sub)
    then raise exception 'Incorrect notification recipient'; end if;
  select * into strict job from public.dc_claim_notices() where event_id=ev;
  perform public.dc_finish_notice(ev,sub,gen_random_uuid(),false);
  if not exists(select from device_control.notification_deliveries where event_id=ev and lease=job.lease_id)
    then raise exception 'Stale lease affected another worker'; end if;
  perform public.dc_finish_notice(ev,sub,job.lease_id,true);
  if not exists(select from device_control.notification_deliveries where event_id=ev and next_attempt>now() and lease is null)
    then raise exception 'Expected a delayed retry'; end if;
  perform public.dc_maintenance();
  perform public.dc_maintenance();
  if (select count(*) from device_control.events where device_id=dev and kind='offline')<>1 then raise exception 'Duplicate or missing offline event'; end if;
  if not public.dc_has_managed_devices(par) or not public.dc_has_managed_devices(child) or public.dc_has_managed_devices(unrelated)
    then raise exception 'Account deletion preflight failed'; end if;
  if has_function_privilege('authenticated','public.dc_claim_notices()','execute') or
     has_function_privilege('anon','public.dc_maintenance()','execute') then raise exception 'Worker RPC was exposed'; end if;
end $$;
rollback;
