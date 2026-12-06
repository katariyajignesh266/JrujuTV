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

select cron.schedule('jrujutv-device-dispatch','* * * * *', $job$
  select net.http_post(
    url := rtrim((select decrypted_secret from vault.decrypted_secrets where name='device_project_url'),'/') ||
      '/functions/v1/device-dispatch',
    headers := jsonb_build_object('Content-Type','application/json',
      'Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='device_gateway_jwt'),
      'x-device-dispatch-secret',(select decrypted_secret from vault.decrypted_secrets where name='device_dispatch_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 45000
  );
$job$);
