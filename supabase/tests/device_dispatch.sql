-- PGlite only. No credentials, outbound requests or actual cron jobs.
begin;
create schema vault;
create schema net;
create schema cron;
create table vault.decrypted_secrets(name text primary key, decrypted_secret text);
insert into vault.decrypted_secrets values
  ('device_project_url','https://test-project.supabase.co/'),
  ('device_dispatch_secret',repeat('x',32)), ('device_gateway_jwt','fixture');
create table net.calls(url text,headers jsonb,body jsonb);
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int)
returns void language sql as $$ insert into net.calls values($1,$2,$3) $$;
create function cron.schedule(text,text,text) returns int language sql as $$ select 1 $$;
-- INSTALL SCHEDULE HERE
do $$
declare parent uuid:=gen_random_uuid(); child uuid:=gen_random_uuid(); d device_control.devices;
begin
  insert into auth.users(id) values(parent),(child);
  insert into public.profiles(id,full_name,email) values(parent,'Guardian','dispatch@example.invalid');
  insert into public.children(id,parent_id,username,display_name) values(child,parent,child::text,'Child');
  insert into device_control.devices(child_id,parent_id,installation_id,name,manufacturer,model,android_version)
    values(child,parent,gen_random_uuid(),'Fixture','','','14') returning * into d;
  perform device_control.queue(d,d.policy);
  if exists(select from net.calls) then raise exception 'Unregistered phone triggered dispatch'; end if;
  update device_control.devices set fcm_token='fixture' where id=d.id returning * into d;
  perform device_control.queue(d,d.policy);
  if (select count(*) from net.calls)<>1 or not exists(select from net.calls where
      url='https://test-project.supabase.co/functions/v1/device-dispatch' and body='{}'
      and headers->>'Authorization'='Bearer fixture' and headers->>'x-device-dispatch-secret'=repeat('x',32))
    then raise exception 'Expected one authenticated dispatch'; end if;
  update vault.decrypted_secrets set decrypted_secret='https://example.invalid' where name='device_project_url';
  perform device_control.queue(d,d.policy);
  if (select count(*) from net.calls)<>1 or (select version from device_control.devices where id=d.id)<>3
    then raise exception 'Dispatch failure affected persistence'; end if;
end $$;
rollback;
