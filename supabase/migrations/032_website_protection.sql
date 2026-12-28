-- Apply once after 031 in a transaction. Observation is scoped to this
-- installation and policy revision. No DNS names or query history are reported.
create type device_control.website_state as enum
  ('active','inactive','permission_required','interrupted','failed','private_dns','vpn_conflict','starting','offline');
alter table device_control.devices
  add column website_state device_control.website_state,
  add column website_version bigint check (website_version between 0 and version),
  add column website_observed_at timestamptz,
  add constraint dc_website_observation check (num_nonnulls(website_state,website_version,website_observed_at) in (0,3));

-- Clear observations on both parent unlink and local recovery.
create function device_control.clear_website_observation() returns trigger
language plpgsql set search_path='' as $$
begin
  new.website_state:=null;
  new.website_version:=null;
  new.website_observed_at:=null;
  return new;
end $$;
revoke all on function device_control.clear_website_observation() from public,anon,authenticated,service_role;
create trigger dc_clear_website before update of state on device_control.devices
  for each row when (new.state<>'active') execute function device_control.clear_website_observation();

create or replace function device_control.describe_device(d device_control.devices) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',d.id,'child_id',d.child_id,'name',d.name,'manufacturer',d.manufacturer,
    'model',d.model,'android_version',d.android_version,'state',d.state,'management_mode',d.management_mode,
    'app_version',d.app_version,'push_registered',d.fcm_token is not null,
    'gate_version',d.gate_version,'gate_observed_at',d.gate_observed_at,
    'website_state',d.website_state,'website_version',d.website_version,'website_observed_at',d.website_observed_at,
    'capabilities',d.capabilities,'last_seen',d.last_seen,'version',d.version,'inventory_at',d.inventory_at,
    'needs_sign_in',d.state<>'revoked' and not exists (
      select from auth.sessions s where s.user_id=d.child_id
        and (d.sync_session_id is null or s.id=d.sync_session_id)
        and (s.not_after is null or s.not_after>now())))
$$;

-- Preserve 029 validation. Normalized ASCII (including IDN A-labels) is the
-- wire format. A phone with the local DNS filter can accept web policies even
-- without WebView or managed Chrome, including while VPN consent is pending.
create or replace function device_control.validate_policy(d device_control.devices,p jsonb) returns void
language plpgsql set search_path='' as $$
declare s jsonb; k text; v jsonb; w jsonb:=p->'web';
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>120000
    or not p ?& array['blocked','web','limits','timezone','schedules','kiosk','overrides']
    or (p-array['blocked','web','limits','timezone','schedules','kiosk','overrides','temporary'])<>'{}'
    or jsonb_typeof(p->'kiosk')<>'boolean' or jsonb_typeof(p->'limits')<>'object'
    or jsonb_typeof(p->'schedules')<>'array' or jsonb_typeof(p->'overrides')<>'object'
    or p->'overrides' is distinct from d.policy->'overrides'
    or coalesce(p->'temporary','{}') is distinct from coalesce(d.policy->'temporary','{}')
    or not exists(select from pg_timezone_names where name=p->>'timezone')
    then raise exception 'Invalid policy snapshot.'; end if;
  -- Permit removing an uninstalled app from a saved policy. Check newly restricted packages.
  if jsonb_typeof(p->'blocked')<>'array' or jsonb_array_length(p->'blocked')>1500 or exists(
    select from jsonb_array_elements(p->'blocked') x where jsonb_typeof(x)<>'string' or
    (not (d.policy->'blocked') @> jsonb_build_array(x) and not device_control.valid_packages(d.id,jsonb_build_array(x)))) then raise exception 'App is missing or protected.'; end if;
  if not (d.policy->'blocked' @> (p->'blocked')) and not (d.capabilities @> '{"suspend":true}' or d.capabilities @> '{"gate":true}')
    then raise exception 'App restrictions are unavailable. Check permissions on the phone.'; end if;
  if jsonb_typeof(w)<>'object' or not w ?& array['mode','domains'] or (w-array['mode','domains'])<>'{}'
    or coalesce(w->>'mode','') not in ('blocklist','allowlist') or jsonb_typeof(w->'domains')<>'array'
    or jsonb_array_length(w->'domains')>250
    or (w<>d.policy->'web' and jsonb_array_length(w->'domains')<>(select count(distinct h) from jsonb_array_elements_text(w->'domains') h))
    or exists(select from jsonb_array_elements_text(w->'domains') h
      where h is null or length(h)>253 or h collate "C" !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$')
    then raise exception 'Invalid domain policy.'; end if;
  if w<>d.policy->'web' and w<>'{"mode":"blocklist","domains":[]}'
    and d.website_state is null and not (d.capabilities @> '{"web":true}' or d.capabilities @> '{"filtered_browser":true}')
    then raise exception 'Website filtering is unavailable.'; end if;
  if (p->>'kiosk')::boolean and p->'kiosk'<>d.policy->'kiosk' and not (d.capabilities @> '{"kiosk":true}')
    then raise exception 'Dedicated mode is unavailable.'; end if;
  for k,v in select * from jsonb_each(p->'limits') loop
    if jsonb_typeof(v)<>'number' or (v#>>'{}') !~ '^[0-9]{1,4}$' or (v#>>'{}')::int not between 1 and 1440
      or (d.policy#>array['limits',k] is distinct from v and not device_control.valid_packages(d.id,jsonb_build_array(k)))
      then raise exception 'Invalid application time limit.'; end if;
  end loop;
  if not (d.policy->'limits' @> (p->'limits')) and not (d.capabilities @> '{"usage":true}')
    then raise exception 'Usage access is required for daily limits.'; end if;
  if jsonb_array_length(p->'schedules')>32 then raise exception 'Too many schedules.'; end if;
  for s in select * from jsonb_array_elements(p->'schedules') loop
    if (s-'id'-'name'-'enabled'-'days'-'start'-'end'-'packages')<>'{}'
      or not s ?& array['id','name','enabled','days','start','end','packages']
      or jsonb_typeof(s->'packages')<>'array' or (s->>'id')::uuid is null or coalesce(s->>'name','') not in ('Study','Bedtime')
      or jsonb_typeof(s->'enabled')<>'boolean' or jsonb_typeof(s->'days')<>'array'
      or jsonb_array_length(s->'days') not between 1 and 7
      or exists(select from jsonb_array_elements(s->'days') n where n::text !~ '^[1-7]$')
      or coalesce(s->>'start','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(s->>'end','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or s->>'start'=s->>'end'
      or (not d.policy->'schedules' @> jsonb_build_array(s) and not device_control.valid_packages(d.id,s->'packages'))
      then raise exception 'Invalid schedule.'; end if;
    if (s->>'enabled')::boolean and not (d.policy->'schedules' @> jsonb_build_array(s)) and not (d.capabilities @> '{"schedules":true}')
      then raise exception 'Schedules are unavailable.'; end if;
  end loop;
end $$;

-- Keep the authenticated 030 handler and all of its credential, sequence,
-- command, inventory and recovery checks. The old entry point becomes private.
alter function public.dc_device(text,uuid,text,jsonb) set schema device_control;
alter function device_control.dc_device(text,uuid,text,jsonb) rename to device_030;
revoke all on function device_control.device_030(text,uuid,text,jsonb) from public,anon,authenticated,service_role;

create function public.dc_device(p_action text,p_device uuid default null,p_secret text default null,p_body jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  d device_control.devices;
  report boolean:=p_body ?| array['website_state','website_version'];
  fresh boolean:=false;
  observed device_control.website_state;
  revision bigint;
  result jsonb;
begin
  if p_action in ('sync','ack') then
    if report then
      if jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>4194304
        or jsonb_typeof(p_body->'website_state') is distinct from 'string' or length(p_body->>'website_state')>32
        or jsonb_typeof(p_body->'website_version') is distinct from 'number'
        or (p_body->>'website_version') !~ '^[0-9]{1,18}$'
        or (p_action='sync' and jsonb_typeof(p_body->'sync_sequence') is distinct from 'number')
        or (p_action='ack' and p_body->>'status'='applying')
        then raise exception 'Invalid website protection report.'; end if;
      observed:=(p_body->>'website_state')::device_control.website_state;
      revision:=(p_body->>'website_version')::bigint;
      p_body:=p_body-array['website_state','website_version'];
    end if;

    -- Serialize with the same device lock used by sync. Assess freshness
    -- *before* the delegated handler advances the sequence or closes a command.
    -- An idempotent retry must never refresh an old successful observation.
    if p_action='sync' or report then
      select * into d from device_control.devices
        where id=p_device and child_id=auth.uid() and state='active'
          and auth.jwt()#>>'{app_metadata,role}'='child'
          and parent_id::text=auth.jwt()#>>'{app_metadata,parent_id}'
          and secret_hash=sha256(convert_to(p_secret,'UTF8')) for update;
      if found then
        fresh:=case when p_action='sync' then
          d.sync_sequence is null or (p_body->>'sync_sequence')::bigint>d.sync_sequence
          else exists(select from device_control.commands
            where device_id=d.id and version=d.version and status in ('dispatched','applying')) end;
      end if;
    end if;
  end if;

  result:=device_control.device_030(p_action,p_device,p_secret,p_body);
  if result ? 'error' then return result; end if;
  if p_action in ('redeem','resume','sync') then
    result:=result||jsonb_build_object('website_supported',true);
  end if;
  if fresh and (report or d.website_state is not null) then
    if revision>d.version then raise exception 'Unknown website policy revision.'; end if;
    -- Reported version may trail the desired policy, e.g. a reconnecting
    -- device first reports its cached rules. Never stamp it with the new version.
    if observed='active' and not exists (
      select from device_control.devices where id=d.id and capabilities @> '{"notifications":true}'
        and management_mode<>'notification_permission_required'
    ) then observed:='permission_required'; end if;

    -- A fresh legacy sync (e.g. a downgrade) clears any old DNS signal.
    update device_control.devices set website_state=observed,website_version=revision,
      website_observed_at=case when report then clock_timestamp() end
      where id=d.id and state='active';
    if d.website_state in ('active','starting') and (observed is null or observed not in ('active','starting'))
      and d.policy->'web'<>'{"mode":"blocklist","domains":[]}' then
      perform device_control.log_event(d,'permission_lost','Website protection interrupted');
    end if;
    -- The underlying handler already invalidated the parent view within
    -- this transaction. No second Realtime write or polling-side update.
  end if;
  return result;
end $$;
revoke all on function public.dc_device(text,uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.dc_device(text,uuid,text,jsonb) to authenticated;
notify pgrst, 'reload schema';
