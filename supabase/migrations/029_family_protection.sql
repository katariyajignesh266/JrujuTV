-- Apply after 027 and 028 in one transaction. Keep the existing RPC signatures,
-- family relationships, credentials, policy versions, command IDs and notification outbox.
alter table device_control.devices
  add column app_version text,
  add column gate_version bigint,
  add column gate_observed_at timestamptz;
alter table device_control.apps
  add column gated boolean,
  add column encountered_at timestamptz;
alter table device_control.commands
  add column attempt_at timestamptz,
  add column accepted_at timestamptz,
  add column fetched_at timestamptz,
  add column applying_at timestamptz;
alter table device_control.pairings
  add column session_id uuid not null default gen_random_uuid(),
  add column managed boolean not null default false,
  add column cancelled_at timestamptz,
  add column consumed_at timestamptz,
  add column bound_device uuid references device_control.devices on delete set null;
create index dc_pairing_device on device_control.pairings(bound_device) where bound_device is not null;
create index dc_managed_preflight on device_control.pairings(code_hash) where managed and code_hash is not null;

-- Android Setup Wizard can reach this point before a child is signed in.
-- Return one bit only. Neither authenticate, reserve, redeem nor change device state.
-- Use the same indexed hash lookup for invalid, missing and well-formed inputs.
create function public.dc_managed_ready(p_code text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select from device_control.pairings p
      join public.children c on c.id=p.child_id and c.parent_id=p.parent_id
      join public.profiles g on g.id=c.parent_id
    where p.managed and p.code_hash is not null
      and p.code_hash=sha256(convert_to(case when octet_length(p_code)=64 and p_code ~ '^[0-9A-F]{64}$'
        then p_code else '' end,'UTF8'))
      and p.consumed_at is null and p.cancelled_at is null and p.expires_at>statement_timestamp()
  )
$$;
revoke all on function public.dc_managed_ready(text) from public;
grant execute on function public.dc_managed_ready(text) to anon,authenticated;

create or replace function device_control.describe_device(d device_control.devices) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object('id',d.id,'child_id',d.child_id,'name',d.name,'manufacturer',d.manufacturer,
    'model',d.model,'android_version',d.android_version,'state',d.state,'management_mode',d.management_mode,
    'app_version',d.app_version,'push_registered',d.fcm_token is not null,
    'gate_version',d.gate_version,'gate_observed_at',d.gate_observed_at,
    'capabilities',d.capabilities,'last_seen',d.last_seen,'version',d.version,'inventory_at',d.inventory_at)
$$;

-- Require a recent interactive sign-in for optional managed setup and permanent
-- removal of a revoked CLOUD record. A refresh-token exchange is insufficient.
create function device_control.recent_sign_in() returns boolean
language sql stable set search_path='' as $$
  select exists(
    select from jsonb_array_elements(auth.jwt()->'amr') entry
    where entry->>'method' in ('password','otp','oauth','totp')
      and (entry->>'timestamp')::bigint between extract(epoch from now())-900 and extract(epoch from now())+30
  )
$$;

-- Android is responsible for checking default apps, active admins and other
-- dynamic protections before applying any policy. Also reject known critical
-- packages here, even if the installation accidentally marked them eligible.
create function device_control.safe_target(pkg text) returns boolean
language sql immutable set search_path='' as $$
  select pkg not in (
    'android','com.jrujutv.kids','com.android.settings','com.android.systemui',
    'com.android.phone','com.android.dialer','com.google.android.dialer',
    'com.android.emergency','com.google.android.apps.safetyhub',
    'com.android.packageinstaller','com.google.android.packageinstaller',
    'com.android.permissioncontroller','com.google.android.permissioncontroller',
    'com.google.android.gms','com.android.vending'
  )
$$;

create or replace function device_control.valid_packages(d uuid,items jsonb) returns boolean
language sql stable set search_path='' as $$
  select jsonb_typeof(items)='array' and jsonb_array_length(items)<=1500
    and not exists(select from jsonb_array_elements(items) x where jsonb_typeof(x)<>'string'
      or not exists(select from device_control.apps a where a.device_id=d and a.package_name=(x#>>'{}') and a.blockable and device_control.safe_target(a.package_name)))
$$;

-- Used only to scope evidence and access requests. The device evaluates local
-- schedule boundaries, actual usage and guardian overrides, including offline.
create function device_control.targeted(p jsonb,pkg text) returns boolean
language sql immutable set search_path='' as $$
  select coalesce((p->'blocked') ? pkg or (p->'limits') ? pkg or (p->>'kiosk')::boolean
    or exists(select from jsonb_array_elements(p->'schedules') s where (s->>'enabled')::boolean and (s->'packages') ? pkg)
    or coalesce(p->'temporary','{}') ? pkg,false)
$$;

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
      where h is null or length(h)>253 or h !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$')
    then raise exception 'Invalid domain policy.'; end if;
  if w<>d.policy->'web' and w<>'{"mode":"blocklist","domains":[]}' and not (d.capabilities @> '{"web":true}' or d.capabilities @> '{"filtered_browser":true}')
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

create or replace function public.dc_parent(p_action text,p_child uuid,p_device uuid default null,p_body jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); d device_control.devices; r device_control.requests;
  invitation device_control.pairings; managed_setup boolean:=coalesce(p_body->>'mode','pair')='managed';
  code text; recovery_code text; expiration timestamptz; v bigint; p jsonb; pkg text; decision text; mins int;
begin
  if actor is null or coalesce(auth.jwt()->'app_metadata'->>'role','')='child'
    or exists(select from public.children where id=actor)
    or not exists(select from public.profiles where id=actor)
    or not exists(select from public.children where id=p_child and parent_id=actor)
    then raise insufficient_privilege using message='Parent authorization required.'; end if;
  if jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>140000 then raise exception 'Invalid body.'; end if;
  -- Only these parent actions can mutate a link. There is no arbitrary command channel.
  if p_body - (case p_action
      when 'pair' then array['mode'] when 'pair_status' then array['session_id'] when 'cancel_pair' then array['session_id']
      when 'policy' then array['expected_version','policy']
      when 'rename' then array['expected_version','name']
      when 'resolve' then array['expected_version','request_id','decision','minutes']
      when 'grant_time' then array['expected_version','package_name','minutes']
      when 'restrict_time' then array['expected_version','package_name','minutes']
      when 'revoke_time' then array['expected_version','package_name']
      when 'cancel_restriction' then array['expected_version','package_name']
      when 'sync' then array['expected_version'] when 'unlink' then array['expected_version']
      else array[]::text[] end)<>'{}' then raise exception 'Unknown action parameter.'; end if;
  if (p_action='erase' or (p_action='pair' and managed_setup)) and not device_control.recent_sign_in()
    then raise insufficient_privilege using message='Sign in again to confirm this sensitive action.'; end if;
  if p_action='devices' then
    return jsonb_build_object('devices',coalesce((select jsonb_agg(device_control.describe_device(x) order by x.created_at)
      from device_control.devices x where x.child_id=p_child and x.parent_id=actor),'[]'::jsonb));
  elsif p_action='pair' then
    perform 1 from public.children where id=p_child and parent_id=actor for share;
    if not found then raise insufficient_privilege using message='Child account unavailable.'; end if;
    if not device_control.allow_attempt(actor,'issue',15,interval '10 minutes') then return '{"error":"Too many pairing requests. Try again later."}'; end if;
    if coalesce(p_body->>'mode','pair') not in ('pair','standard','enhanced','managed') then raise exception 'Invalid setup mode.'; end if;
    if managed_setup then
      code:=upper(encode(sha256(convert_to(gen_random_uuid()::text||gen_random_uuid()::text||gen_random_uuid()::text,'UTF8')),'hex'));
    else
      -- First twelve random hex digits precede the UUID version/variant bits.
      code:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,12));
    end if;
    -- UUID segments here contain random bits only, skipping the version and variant.
    recovery_code:=upper(left(gen_random_uuid()::text,8)||right(gen_random_uuid()::text,12)||right(gen_random_uuid()::text,12));
    expiration:=clock_timestamp()+interval '10 minutes';
    insert into device_control.pairings(child_id,parent_id,code_hash,recovery_hash,expires_at,issued_at,managed)
    values(p_child,actor,sha256(convert_to(code,'UTF8')),sha256(convert_to(recovery_code,'UTF8')),expiration,clock_timestamp(),managed_setup)
    on conflict(child_id) do update set parent_id=actor,code_hash=excluded.code_hash,recovery_hash=excluded.recovery_hash,
      expires_at=expiration,issued_at=excluded.issued_at,managed=managed_setup,session_id=excluded.session_id,
      cancelled_at=null,consumed_at=null,bound_device=null returning * into invitation;
    return jsonb_build_object('code',code,'expires_at',expiration,'recovery_code',recovery_code,'session_id',invitation.session_id);
  elsif p_action='pair_status' then
    select * into invitation from device_control.pairings where child_id=p_child and parent_id=actor
      and session_id=(p_body->>'session_id')::uuid;
    return jsonb_build_object('device_id',invitation.bound_device,'status',case
      when invitation.session_id is null then 'superseded'
      when invitation.consumed_at is not null then 'linked'
      when invitation.cancelled_at is not null then 'cancelled'
      when invitation.expires_at<=clock_timestamp() then 'expired'
      else 'waiting' end);
  elsif p_action='cancel_pair' then
    update device_control.pairings set cancelled_at=clock_timestamp(),code_hash=null
      where child_id=p_child and parent_id=actor and code_hash is not null
        and ((not managed and not (p_body ? 'session_id')) or session_id=(p_body->>'session_id')::uuid);
    return '{"ok":true}';
  end if;
  select * into d from device_control.devices where id=p_device and child_id=p_child and parent_id=actor for update;
  if not found then raise insufficient_privilege using message='Device unavailable.'; end if;
  if p_action='dashboard' then
    return jsonb_build_object('device',device_control.describe_device(d),'policy',d.policy,
      'events',coalesce((select jsonb_agg(to_jsonb(e) order by created_at desc) from
        (select kind,detail,created_at from device_control.events where device_id=d.id and parent_id=actor
          order by created_at desc limit 50) e),'[]'::jsonb),
      'apps',coalesce((select jsonb_agg(to_jsonb(a)-'device_id' order by a.label,a.package_name)
        from device_control.apps a where device_id=d.id),'[]'::jsonb),
      'commands',coalesce((select jsonb_agg(to_jsonb(c) order by version desc) from
        (select id,version,case when status in ('pending','dispatched','applying') and expires_at<now() then 'expired'
           when status='pending' and (d.last_seen is null or d.last_seen<now()-interval '30 minutes') then 'offline' else status end status,
          created_at,attempt_at,accepted_at,dispatched_at,fetched_at,applying_at,acknowledged_at,reason,retry_count from device_control.commands
          where device_id=d.id order by version desc limit 50) c),'[]'::jsonb),
      'requests',coalesce((select jsonb_agg(to_jsonb(rq) order by (rq.status='pending') desc,created_at desc) from
        (select id,package_name,status,created_at,resolved_at from device_control.requests where device_id=d.id
          order by (status='pending') desc,created_at desc limit 100) rq),'[]'::jsonb),
      'usage',coalesce((select jsonb_agg(to_jsonb(u) order by day desc,usage_seconds desc) from
        (select day,package_name,usage_seconds from device_control.usage where device_id=d.id and day>=current_date-6
          order by day desc,usage_seconds desc limit 2000) u),'[]'::jsonb));
  elsif p_action='erase' and d.state='revoked' then
    delete from device_control.devices where id=d.id;
    return '{"ok":true}';
  end if;
  if d.state<>'active' then raise exception 'Device cannot accept changes.'; end if;
  if (p_body->>'expected_version')::bigint is distinct from d.version then raise sqlstate '40001' using message='Policy changed. Refresh before editing.'; end if;
  if not device_control.allow_attempt(actor,'change',100,interval '1 minute') then return '{"error":"Too many changes. Try again later."}'; end if;
  p:=d.policy;
  case p_action
  when 'rename' then
    if jsonb_typeof(p_body->'name') is distinct from 'string' or length(trim(p_body->>'name')) not between 1 and 80
      or p_body->>'name' ~ '[[:cntrl:]]' then raise exception 'Choose a device name of 1 to 80 characters.'; end if;
    update device_control.devices set name=trim(p_body->>'name') where id=d.id;
    perform device_control.log_event(d,'renamed');
    perform device_control.touch(d);
    return '{"ok":true}';
  when 'policy' then
    p:=p_body->'policy';
    perform device_control.validate_policy(d,p);
    if p=d.policy then return jsonb_build_object('ok',true,'version',d.version); end if;
    perform device_control.log_event(d,'policy_changed');
  when 'resolve' then
    select * into r from device_control.requests where id=(p_body->>'request_id')::uuid and device_id=d.id and status='pending' for update;
    if not found then raise exception 'Request is no longer pending.'; end if;
    pkg:=r.package_name; decision:=p_body->>'decision';
    if decision='temporary' then
      mins:=(p_body->>'minutes')::int;
      if mins is null or mins not between 1 and 1440 then raise exception 'Choose 1 to 1440 minutes.'; end if;
      p:=jsonb_set(p,array['overrides',pkg],to_jsonb(now()+make_interval(mins=>mins)));
    elsif decision='permanent' then
      p:=jsonb_set(p,'{blocked}',(p->'blocked')-pkg) #- array['limits',pkg] #- array['overrides',pkg] #- array['temporary',pkg];
      p:=jsonb_set(p,'{schedules}',coalesce((select jsonb_agg(jsonb_set(s,'{packages}',(s->'packages')-pkg))
        from jsonb_array_elements(p->'schedules') s),'[]'::jsonb));
    elsif decision is distinct from 'reject' then raise exception 'Invalid decision.'; end if;
    update device_control.requests set status=decision,resolved_at=now() where id=r.id;
    perform device_control.log_event(d,'access_resolved',decision);
    if decision='reject' then perform device_control.touch(d); return '{"ok":true}'; end if;
  when 'grant_time','restrict_time' then
    pkg:=p_body->>'package_name'; mins:=(p_body->>'minutes')::int;
    if mins is null or mins not between 1 and 1440 or not device_control.valid_packages(d.id,jsonb_build_array(pkg))
      then raise exception 'Choose an eligible application and 1 to 1440 minutes.'; end if;
    expiration:=clock_timestamp()+make_interval(mins=>mins);
    if p_action='grant_time' then
      if not device_control.targeted(p,pkg) then raise exception 'Choose a restricted application.'; end if;
      p:=jsonb_set(p,array['overrides',pkg],to_jsonb(expiration));
      perform device_control.log_event(d,'access_resolved','Parent granted additional time');
    else
      if not (d.capabilities @> '{"gate":true}' or d.capabilities @> '{"suspend":true}')
        or d.app_version is null then raise exception 'Update the app and enable app restrictions.'; end if;
      p:=jsonb_set(p,'{temporary}',coalesce(p->'temporary','{}')||jsonb_build_object(pkg,expiration));
      perform device_control.log_event(d,'temporary_restriction');
    end if;
  when 'revoke_time','cancel_restriction' then
    pkg:=p_body->>'package_name';
    if pkg is null then raise exception 'Choose an application.'; end if;
    p:=p #- array[case when p_action='revoke_time' then 'overrides' else 'temporary' end,pkg];
    if p=d.policy then raise exception 'This timed rule is unavailable.'; end if;
    perform device_control.log_event(d,p_action);
  when 'sync' then null;
  when 'unlink' then
    update device_control.devices set state='unlinking' where id=d.id;
    p:='{"blocked":[],"web":{"mode":"blocklist","domains":[]},"timezone":"UTC","limits":{},"schedules":[],"kiosk":false,"overrides":{}}';
    perform device_control.log_event(d,'unlink_requested');
  else raise exception 'Unknown parent action.';
  end case;
  if octet_length(p::text)>120000 then raise exception 'Policy is too large.'; end if;
  v:=device_control.queue(d,p);
  return jsonb_build_object('ok',true,'version',v);
end $$;

-- "gated" is evidence that the personal app restriction was enabled, never
-- Android suspension. Encounter time is the server receipt of a positive report.
-- No app launch log is retained. Late observations cannot advance policy version.
create function device_control.record_gates(d device_control.devices,b jsonb,confirmed boolean) returns void
language plpgsql set search_path='' as $$
declare gated_packages jsonb:=b->'gated'; encounters jsonb:=coalesce(b->'encountered','[]'); v bigint:=(b->>'gate_version')::bigint;
begin
  if not (d.capabilities @> '{"gate":true}') then
    if confirmed and coalesce(gated_packages,'[]')<>'[]' then raise exception 'App restriction permission is unavailable.'; end if;
    if d.gate_version is not null then
      update device_control.apps set gated=null where device_id=d.id and gated is not null;
      update device_control.devices set gate_version=null,gate_observed_at=null where id=d.id;
    end if;
    return;
  end if;
  if confirmed and (v is distinct from d.version or jsonb_typeof(gated_packages) is distinct from 'array')
    then raise exception 'Missing current app restriction report.'; end if;
  if v is null or v<0 or v>d.version or v<d.gate_version or gated_packages is null then return; end if;
  if jsonb_typeof(gated_packages)<>'array' or jsonb_typeof(encounters)<>'array'
    or jsonb_array_length(gated_packages)>1500 or jsonb_array_length(encounters)>1500
    or exists(select from jsonb_array_elements(gated_packages||encounters) e
      where jsonb_typeof(e)<>'string' or length(e#>>'{}')>255)
    then raise exception 'Invalid app restriction report.'; end if;
  if confirmed and (not device_control.valid_packages(d.id,gated_packages) or exists(
    select from jsonb_array_elements_text(gated_packages) pkg where not device_control.targeted(d.policy,pkg)
      or (d.policy#>>array['overrides',pkg])::timestamptz>now()))
    then raise exception 'Unexpected application restriction.'; end if;
  if encounters<>'[]' then
    update device_control.apps a set encountered_at=clock_timestamp() where a.device_id=d.id and a.blockable
      and encounters ? a.package_name and device_control.safe_target(a.package_name)
      and (a.gated or device_control.targeted(d.policy,a.package_name));
  end if;
  -- While a newer policy is pending retain the previous report with its old version.
  if v<>d.version then return; end if;
  update device_control.apps a set gated=(a.blockable and gated_packages ? a.package_name
      and device_control.safe_target(a.package_name) and device_control.targeted(d.policy,a.package_name))
    where a.device_id=d.id and (a.gated is distinct from (gated_packages ? a.package_name) or a.gated);
  update device_control.devices set gate_version=v,gate_observed_at=clock_timestamp() where id=d.id;
end $$;

-- Batch permission losses separately. An ordinary settings change during setup
-- must never swallow the first warning that permission was subsequently lost.
create or replace function device_control.enqueue_notice() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.kind not in ('paired','permission_lost','protection_changed','new_app','limit_reached','access_requested','unlinked','offline')
    then return new; end if;
  if new.kind in ('new_app','limit_reached','protection_changed','permission_lost','access_requested') and exists (
    select from device_control.events e join device_control.notification_deliveries q on q.event_id=e.id
    where e.device_id=new.device_id and e.kind=new.kind and e.id<>new.id
    and e.created_at >= new.created_at - interval '5 minutes'
  ) then return new; end if;
  insert into device_control.notification_deliveries(event_id,subscription_id)
    select new.id, s.id from public.push_subscriptions s
    join public.children c on c.parent_id=s.parent_id and c.id=new.child_id
    where s.parent_id=new.parent_id;
  return new;
end $$;

create or replace function public.dc_device(p_action text,p_device uuid default null,p_secret text default null,p_body jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare child uuid:=auth.uid(); guardian uuid; d device_control.devices; pairing device_control.pairings;
  c device_control.commands; token text; install_id uuid; caps jsonb; next_mode text; pkg text; outcome text;
  actual jsonb; req_id uuid; seq bigint; fresh boolean; previous_policy jsonb; losses text;
begin
  if child is null or coalesce(auth.jwt()->'app_metadata'->>'role','')<>'child' then
    raise insufficient_privilege using message='Child authentication required.'; end if;
  select parent_id into guardian from public.children where id=child;
  if guardian is null or guardian::text is distinct from (auth.jwt()->'app_metadata'->>'parent_id')
    then raise insufficient_privilege using message='Child account unavailable.'; end if;
  if jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>4194304 then raise exception 'Invalid device submission.'; end if;
  -- No opaque device command, intent or URL is forwarded. Accept only the
  -- fields understood by each operation, including v1 lost-response retries.
  if p_body - (case
      when p_action in ('resume','redeem') then array['installation_id','code','name','model','manufacturer','android_version','mode']
      when p_action='recovered' then array['cleanup_verified']
      when p_action='request' then array['package_name']
      when p_action='sync' then array['sync_sequence','management_mode','capabilities','apps','usage_day',
        'app_version','fcm_token','gated','gate_version','encountered']
      when p_action='ack' then array['command_id','version','status','reason','actual','cleanup_verified',
        'external_suspensions','gate_version','gated','encountered']
      else array[]::text[] end)<>'{}' then raise exception 'Unknown device parameter.'; end if;
  if p_action='linked_devices' then
    return jsonb_build_object('devices',coalesce((select jsonb_agg(jsonb_build_object('name',x.name,
        'state',x.state,'last_seen',x.last_seen,'management_mode',x.management_mode) order by x.created_at)
      from device_control.devices x where x.child_id=child and x.parent_id=guardian and x.state<>'revoked'),'[]'::jsonb));
  end if;
  if p_action='resume' then
    select * into d from device_control.devices where installation_id=(p_body->>'installation_id')::uuid
      and state<>'revoked' and child_id=child and parent_id=guardian and secret_hash=sha256(convert_to(p_secret,'UTF8'));
    if not found then raise insufficient_privilege using message='Device authorization failed.'; end if;
    return jsonb_build_object('device_id',d.id,'recovery_hash',encode(d.recovery_hash,'hex'));
  end if;
  if p_action='redeem' then
    if not device_control.allow_attempt(child,'redeem',12,interval '10 minutes') then return '{"error":"Pairing rate limit reached."}'; end if;
    perform 1 from public.children where id=child and parent_id=guardian for share;
    if not found then raise insufficient_privilege using message='Child account unavailable.'; end if;
    -- A single locked row serializes cancellation, replacement and concurrent redemptions.
    select * into pairing from device_control.pairings where child_id=child and parent_id=guardian for update;
    if not found or pairing.expires_at<=clock_timestamp() or pairing.code_hash is null or
      coalesce(p_body->>'mode','pair') not in ('pair','standard','enhanced','managed') or
      pairing.managed<>(coalesce(p_body->>'mode','pair')='managed') or
      pairing.code_hash is distinct from sha256(convert_to(upper(trim(p_body->>'code')),'UTF8'))
      then return '{"error":"Invalid or expired pairing code."}'; end if;
    install_id:=(p_body->>'installation_id')::uuid;
    if install_id is null or exists(select from device_control.devices where installation_id=install_id and state<>'revoked')
      then return '{"error":"Installation is already linked or invalid."}'; end if;
    if coalesce(length(trim(p_body->>'name')),0) not between 1 and 100 or length(p_body->>'manufacturer')>100
      or length(p_body->>'model')>120 or length(p_body->>'android_version')>50 then raise exception 'Invalid device details.'; end if;
    if p_secret is not null and p_secret !~ '^[a-fA-F0-9]{64}$' then raise exception 'Invalid registration secret.'; end if;
    token:=coalesce(p_secret,replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));
    insert into device_control.devices(child_id,parent_id,installation_id,secret_hash,recovery_hash,name,manufacturer,model,android_version,last_seen)
    values(child,guardian,install_id,sha256(convert_to(token,'UTF8')),pairing.recovery_hash,trim(p_body->>'name'),coalesce(p_body->>'manufacturer',''),
      coalesce(p_body->>'model',''),coalesce(p_body->>'android_version',''),now()) returning * into d;
    update device_control.pairings set code_hash=null,consumed_at=clock_timestamp(),bound_device=d.id
      where child_id=child and session_id=pairing.session_id;
    perform device_control.log_event(d,'paired',case when pairing.managed then 'Setup Wizard invitation' else 'Family pairing' end);
    perform device_control.touch(d);
    return jsonb_build_object('device_id',d.id,'secret',token,'recovery_hash',encode(d.recovery_hash,'hex'));
  end if;
  -- A lost final response can be confirmed without reactivating the credential.
  if p_action='recovered' and p_body->'cleanup_verified'='true' and exists(select from device_control.devices
    where id=p_device and child_id=child and parent_id=guardian and state='revoked' and
    cleanup_receipt=sha256(convert_to('JrujuTV cleanup:'||p_secret,'UTF8'))) then return '{"ok":true}'; end if;
  select * into d from device_control.devices where id=p_device and child_id=child and parent_id=guardian
    and state<>'revoked' and secret_hash=sha256(convert_to(p_secret,'UTF8')) for update;
  if not found then raise insufficient_privilege using message='Device authorization failed.'; end if;
  if not device_control.allow_attempt(child,'device:'||d.id,
    120,interval '1 minute') then return '{"error":"Too many device requests."}'; end if;
  if p_action='recovered' then
    if p_body->'cleanup_verified' is distinct from 'true'::jsonb then raise exception 'Confirm cleanup on this device first.'; end if;
    -- Signed-in installation has verified complete local recovery using the parent-held local credential.
    update device_control.commands set status=case when d.state='unlinking' and version=d.version then 'applied' else 'superseded' end,
      acknowledged_at=case when d.state='unlinking' and version=d.version then now() else acknowledged_at end,next_push=null,lease_id=null
      where device_id=d.id and status in ('pending','dispatched','applying');
    update device_control.apps set gated=null where device_id=d.id and gated is not null;
    update device_control.devices set state='revoked',fcm_token=null,secret_hash=null,recovery_hash=null,last_seen=now(),
      gate_version=null,gate_observed_at=null,
      cleanup_receipt=sha256(convert_to('JrujuTV cleanup:'||p_secret,'UTF8')) where id=d.id;
    perform device_control.log_event(d,'unlinked','Local recovery');
    perform device_control.touch(d);
    return '{"ok":true}';
  end if;
  if p_action='sync' then
    seq:=(p_body->>'sync_sequence')::bigint;
    if seq<0 then raise exception 'Invalid sync sequence.'; end if;
    fresh:=d.sync_sequence is null or seq>d.sync_sequence;
    if fresh then
      caps:=coalesce(p_body->'capabilities',d.capabilities);
      if jsonb_typeof(caps)<>'object' or caps-array['suspend','web','usage','kiosk','schedules','gate','notifications',
          'overlay','background','admin','profile_owner','filtered_browser']<>'{}'
        or exists(select from jsonb_each(caps) b where jsonb_typeof(b.value)<>'boolean')
        then raise exception 'Invalid capabilities.'; end if;
      -- Capabilities are scoped observations, never credentials or proof of ownership.
      next_mode:=coalesce(p_body->>'management_mode',d.management_mode);
      if next_mode not in ('device_owner','limited','notification_permission_required','standard','enhanced')
        or length(p_body->>'fcm_token')>4096 or (p_body->>'app_version') !~ '^[A-Za-z0-9.+ _()-]{1,64}$'
        or (next_mode<>'device_owner' and (caps @> '{"suspend":true}' or caps @> '{"web":true}'))
        or (caps @> '{"gate":true}' and (next_mode<>'enhanced' or not caps @> '{"usage":true,"notifications":true,"overlay":true}'))
        or (caps @> '{"profile_owner":true}' and (caps @> '{"gate":true}' or caps @> '{"suspend":true}' or caps @> '{"web":true}'))
        or ((next_mode='notification_permission_required' or caps @> '{"notifications":false}')
          and (p_body ? 'apps' or caps @> '{"usage":true}'))
        then raise exception 'Invalid device status.'; end if;
      if caps<>d.capabilities or next_mode<>d.management_mode then
        losses:=concat_ws(' · ',
          case when d.capabilities @> '{"gate":true}' and not caps @> '{"gate":true}' then 'App restrictions stopped' end,
          case when d.capabilities @> '{"suspend":true}' and not caps @> '{"suspend":true}' then 'App suspension unavailable' end,
          case when d.capabilities @> '{"usage":true}' and not caps @> '{"usage":true}' then 'Usage access off' end,
          case when d.capabilities @> '{"overlay":true}' and caps @> '{"overlay":false}' then 'Display over apps off' end,
          case when next_mode='notification_permission_required' then 'Notifications off' end);
        perform device_control.log_event(d,case when losses='' then 'protection_changed' else 'permission_lost' end,
          concat_ws(' · ',next_mode,nullif(losses,'')));
      end if;
      update device_control.devices set last_seen=now(),management_mode=next_mode,capabilities=caps,sync_sequence=seq,
        app_version=coalesce(p_body->>'app_version',app_version),
        fcm_token=case when p_body ? 'fcm_token' then nullif(p_body->>'fcm_token','') else fcm_token end
        where id=d.id returning * into d;
      if p_body ? 'apps' then
        perform device_control.record_inventory(d,p_body->'apps',
          coalesce((p_body->>'usage_day')::date,(now() at time zone (d.policy->>'timezone'))::date),
          coalesce((caps->>'usage')::boolean,false));
      end if;
      perform device_control.record_gates(d,p_body,false);
    end if;
    select * into c from device_control.commands  where device_id=d.id and version=d.version for update;
    if found and c.status not in ('applied','superseded') and c.expires_at<now() then
      update device_control.commands set status='expired',next_push=null,lease_id=null where id=c.id;
      d.version:=device_control.queue(d,d.policy);
      select * into c from device_control.commands where device_id=d.id and version=d.version;
    end if;
    if c.status in ('pending','dispatched','applying','failed','permission_required','unsupported') then
      -- Re-offer failed policies after reconnect or restoration of management access.
      update device_control.commands set status=case when status='applying' then 'applying' else 'dispatched' end,
        dispatched_at=coalesce(dispatched_at,now()),fetched_at=coalesce(fetched_at,now()),next_push=null,lease_id=null where id=c.id;
    else c.id:=null; end if;
    perform device_control.touch(d);
    return jsonb_build_object('version',d.version,'policy',d.policy,'command_id',c.id,'unlink',d.state='unlinking');
  elsif p_action='request' then
    pkg:=p_body->>'package_name';
    if d.state<>'active' or not device_control.valid_packages(d.id,jsonb_build_array(pkg))
      or not device_control.targeted(d.policy,pkg)
      then raise exception 'Application unavailable for request.'; end if;
    if not device_control.allow_attempt(child,'request',20,interval '1 hour') then return '{"error":"Access request rate limit reached."}'; end if;
    insert into device_control.requests(device_id,package_name) values(d.id,pkg)
      on conflict(device_id,package_name) where status='pending' do nothing returning id into req_id;
    if req_id is not null then perform device_control.log_event(d,'access_requested',pkg); perform device_control.touch(d); end if;
    return '{"ok":true}';
  elsif p_action is distinct from 'ack' then raise exception 'Unknown device action.'; end if;

  select * into c from device_control.commands where device_id=d.id and id=(p_body->>'command_id')::uuid
    and version=(p_body->>'version')::bigint and version=d.version for update;
  if not found then raise insufficient_privilege using message='Command is unavailable or superseded.'; end if;
  outcome:=p_body->>'status'; actual:=coalesce(p_body->'actual','{}');
  if outcome is null or outcome not in ('applying','applied','failed','permission_required','unsupported')
    or jsonb_typeof(actual)<>'object' or length(coalesce(p_body->>'reason',''))>1000
    or exists(select from jsonb_each(actual) a where jsonb_typeof(a.value)<>'boolean' or length(a.key)>255)
    then raise exception 'Invalid acknowledgement.'; end if;
  if c.status=outcome and outcome in ('applied','failed','unsupported','permission_required') then return '{"ok":true}'; end if;
  if c.status not in ('dispatched','applying') or c.expires_at<now() then raise exception 'Command cannot be acknowledged.'; end if;
  if outcome<>'applying' then perform device_control.record_gates(d,p_body,outcome='applied'); end if;
  if outcome='applied' then
    -- A reminder, a delivered push or an OS readback alone cannot confirm a personal gate.
    for pkg in select jsonb_array_elements_text(d.policy->'blocked')
      union select key from jsonb_each_text(d.policy->'temporary') where value::timestamptz>now() loop
      if coalesce((d.policy#>>array['overrides',pkg])::timestamptz,'-infinity')<=now() then
        if d.capabilities @> '{"suspend":true}' then
          if actual->pkg is distinct from 'true'::jsonb then raise exception 'Missing verified suspension for a blocked application.'; end if;
        elsif not (d.capabilities @> '{"gate":true}' and p_body->'gated' ? pkg) then
          raise exception 'Missing verified app restriction.';
        end if;
      end if;
    end loop;
    if d.state='active' then
      select policy into previous_policy from device_control.commands where device_id=d.id and version=d.version-1;
      for pkg in select a.package_name from device_control.apps a where a.device_id=d.id and
        ((previous_policy->'blocked') ? a.package_name or (previous_policy->'temporary') ? a.package_name
          or (d.policy->'overrides') ? a.package_name) loop
        -- An approved exception takes priority. Otherwise another active policy may still restrict this app.
        if ((d.policy#>>array['overrides',pkg])::timestamptz>now() or
          not device_control.targeted(d.policy,pkg))
          and d.capabilities @> '{"suspend":true}' and actual->pkg is distinct from 'false'::jsonb then raise exception 'Missing verified application restoration.'; end if;
      end loop;
    end if;
    if d.state='unlinking' and (p_body->'cleanup_verified' is distinct from 'true'::jsonb
      or jsonb_typeof(coalesce(p_body->'external_suspensions','[]'))<>'array'
      or exists(select from jsonb_each(actual) e where e.value='true'
        and not coalesce(p_body->'external_suspensions','[]') ? e.key))
      then raise exception 'Cleanup has outstanding restrictions.'; end if;
    -- Android checks its locally persisted owned-package ledger for restoration; the server
    -- also requires explicit evidence for previously blocked packages that are still installed.
    for pkg in select a.package_name from device_control.apps a where a.device_id=d.id and a.suspended and a.blockable loop
      if not actual ? pkg then raise exception 'Missing observed application state.'; end if;
    end loop;
  end if;
  if outcome<>'applying' then
    update device_control.apps a set suspended=(e.value#>>'{}')::boolean,updated_at=now()
      from jsonb_each(actual) e where a.device_id=d.id and a.package_name=e.key;
  end if;
  update device_control.commands set status=outcome,reason=nullif(p_body->>'reason',''),
    applying_at=case when outcome='applying' then now() else applying_at end,
    acknowledged_at=case when outcome='applying' then acknowledged_at else now() end,next_push=null,lease_id=null where id=c.id;
  if d.state='unlinking' and outcome='applied' then
    update device_control.apps set gated=null where device_id=d.id and gated is not null;
    update device_control.devices set state='revoked',fcm_token=null,secret_hash=null,recovery_hash=null,last_seen=now(),
      gate_version=null,gate_observed_at=null,
      cleanup_receipt=sha256(convert_to('JrujuTV cleanup:'||p_secret,'UTF8')) where id=d.id;
    perform device_control.log_event(d,'unlinked','Device verified cleanup');
  else update device_control.devices set last_seen=now() where id=d.id; end if;
  perform device_control.touch(d);
  return '{"ok":true}';
end $$;

create or replace function public.dc_claim_push(p_limit int default 20) returns jsonb
language sql security definer set search_path='' as $$
  with candidates as (
    select c.id,d.fcm_token from device_control.commands c join device_control.devices d on d.id=c.device_id
    where c.next_push<=now() and c.retry_count<8 and c.expires_at>now() and d.version=c.version
      and d.fcm_token is not null and d.state<>'revoked' and c.status in ('pending','dispatched')
    order by c.next_push limit greatest(1,least(p_limit,100)) for update of c skip locked
  ), leased as (
    update device_control.commands c set next_push=now()+interval '2 minutes',lease_id=gen_random_uuid(),retry_count=retry_count+1,attempt_at=now(),
      leased_token_hash=sha256(convert_to(candidates.fcm_token,'UTF8'))
    from candidates where c.id=candidates.id returning c.id,c.device_id,c.lease_id,candidates.fcm_token
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'device_id',l.device_id,'lease_id',l.lease_id,'token',l.fcm_token)),'[]')
    from leased l
$$;

create or replace function public.dc_finish_push(p_id uuid,p_lease uuid,p_result text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_result is null or p_result not in ('sent','retry','invalid_token') then raise exception 'Invalid push result.'; end if;
  if p_result='invalid_token' then
    -- Lock device first (the same order as sync). A token refreshed while FCM was in flight survives.
    update device_control.devices d set fcm_token=null from device_control.commands c
      where c.id=p_id and c.lease_id=p_lease and d.id=c.device_id
        and c.leased_token_hash=sha256(convert_to(d.fcm_token,'UTF8'));
  end if;
  update device_control.commands set lease_id=null,leased_token_hash=null,
    status=case when p_result='sent' then 'dispatched' else status end,
    accepted_at=case when p_result='sent' then now() else accepted_at end,
    dispatched_at=case when p_result='sent' then coalesce(dispatched_at,now()) else dispatched_at end,
    next_push=case when retry_count<8 and p_result='retry' then now()+make_interval(secs=>least(3600,15*(2^retry_count)::int))
      else null end
    where id=p_id and lease_id=p_lease and status in ('pending','dispatched');
end $$;

-- Preserve 027 grants on replaced public RPCs. Private helpers remain inaccessible.
revoke all on function device_control.safe_target(text),device_control.recent_sign_in(),
  device_control.targeted(jsonb,text),device_control.record_gates(device_control.devices,jsonb,boolean)
  from public,anon,authenticated;
