-- Operator step after deployment. Populate the three named Vault secrets first.
-- Requires Supabase Cron, pg_net and Vault. This script does not create or change credentials.
do $$
declare k text;
begin
  foreach k in array array['device_project_url','device_gateway_jwt','device_dispatch_secret'] loop
    if not exists(select from vault.decrypted_secrets where name=k and length(decrypted_secret)>0)
      then raise exception 'Missing Vault secret %', k; end if;
  end loop;
  if not exists(select from vault.decrypted_secrets where name='device_dispatch_secret' and length(decrypted_secret)>=32)
    then raise exception 'Dispatcher secret must be at least 32 characters'; end if;
  if not exists(select from vault.decrypted_secrets where name='device_project_url' and
    decrypted_secret ~ '^https://[a-z0-9-]+\.supabase\.co/?$')
    then raise exception 'Expected the canonical HTTPS Supabase project URL'; end if;
end $$;

-- pg_net starts the request only after commit. The minute job remains the
-- retry path for transport failures and also services notices and maintenance.
create or replace function device_control.dispatch_now() returns void
language plpgsql security definer set search_path='' as $$
declare project text;
begin
  select decrypted_secret into project from vault.decrypted_secrets where name='device_project_url';
  if project is null or project !~ '^https://[a-z0-9-]+\.supabase\.co/?$' then
    raise exception 'Invalid dispatch project';
  end if;
  perform net.http_post(
    url := rtrim(project,'/') ||
      '/functions/v1/device-dispatch',
    headers := jsonb_build_object('Content-Type','application/json',
      'Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='device_gateway_jwt'),
      'x-device-dispatch-secret',(select decrypted_secret from vault.decrypted_secrets where name='device_dispatch_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 45000
  );
end $$;
revoke all on function device_control.dispatch_now() from public,anon,authenticated;

create or replace function device_control.notify_policy_ready() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from device_control.devices where id=new.device_id and fcm_token is not null) then
    perform device_control.dispatch_now();
  end if;
  return new;
exception when others then
  -- An unavailable push transport must never roll back a parent's saved rule.
  raise warning 'Device dispatch deferred to the next scheduled run';
  return new;
end $$;
revoke all on function device_control.notify_policy_ready() from public,anon,authenticated;
create or replace trigger dc_policy_ready after insert on device_control.commands
  for each row execute function device_control.notify_policy_ready();
select cron.schedule('jrujutv-device-dispatch','* * * * *', $job$
  select device_control.dispatch_now();
$job$);
