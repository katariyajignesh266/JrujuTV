-- Only the RPCs and a parent-readable invalidation feed are exposed through PostgREST.
create schema device_control;
revoke all on schema device_control from public, anon, authenticated;

create table device_control.devices (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.children(id) on delete cascade,
  parent_id uuid not null references public.profiles(id) on delete cascade,
  installation_id uuid not null,
  secret_hash bytea, recovery_hash bytea, cleanup_receipt bytea,
  name text not null, manufacturer text not null, model text not null, android_version text not null,
  state text not null default 'active' check (state in ('active','unlinking','revoked')),
  management_mode text not null default 'limited',
  capabilities jsonb not null default '{}',
  version bigint not null default 0,
  policy jsonb not null default '{"blocked":[],"web":{"mode":"blocklist","domains":[]},"timezone":"UTC","limits":{},"schedules":[],"kiosk":false,"overrides":{}}',
  last_seen timestamptz, fcm_token text, inventory_at timestamptz, sync_sequence bigint,
  created_at timestamptz not null default now()
);
create unique index dc_linked_installation on device_control.devices(installation_id) where state <> 'revoked';
create index dc_devices_by_child on device_control.devices(child_id,parent_id);

create table device_control.pairings (
  child_id uuid primary key references public.children(id) on delete cascade,
  parent_id uuid not null references public.profiles(id) on delete cascade,
  code_hash bytea, recovery_hash bytea not null, expires_at timestamptz not null, issued_at timestamptz not null
);
create table device_control.throttles (
  actor uuid not null references auth.users(id) on delete cascade,
  bucket text not null, since timestamptz not null, attempts integer not null,
  primary key (actor,bucket)
);
create table device_control.apps (
  device_id uuid not null references device_control.devices on delete cascade,
  package_name text not null, label text not null, system boolean not null, icon_png text,
  blockable boolean not null, suspended boolean, usage_seconds integer,
  updated_at timestamptz not null, primary key(device_id,package_name)
);
create table device_control.usage (
  device_id uuid not null references device_control.devices on delete cascade,
  day date not null, package_name text not null, usage_seconds integer not null,
  primary key(device_id,day,package_name)
);
create table device_control.commands (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references device_control.devices on delete cascade,
  version bigint not null, policy jsonb not null, parent_id uuid not null,
  status text not null default 'pending' check (status in
   ('pending','dispatched','applying','applied','failed','unsupported','permission_required','expired','superseded')),
  created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '7 days',
  dispatched_at timestamptz, acknowledged_at timestamptz, reason text,
  retry_count int not null default 0, next_push timestamptz default now(), lease_id uuid, leased_token_hash bytea,
  unique(device_id,version)
);
create index dc_push_due on device_control.commands(next_push) where next_push is not null;
create table device_control.requests (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references device_control.devices on delete cascade,
  package_name text not null, status text not null default 'pending', created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index dc_one_open_request on device_control.requests(device_id,package_name) where status='pending';
create table device_control.events (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references device_control.devices on delete cascade,
  child_id uuid not null, parent_id uuid not null, kind text not null, detail text,
  created_at timestamptz not null default now()
);
create index dc_events_by_device on device_control.events(device_id,created_at desc);
create table public.device_control_updates (
  id uuid primary key references device_control.devices on delete cascade,
  child_id uuid not null, parent_id uuid not null, changed_at timestamptz not null
);
create index dc_updates_by_child on public.device_control_updates(child_id);
alter table public.device_control_updates enable row level security;
revoke all on public.device_control_updates from public,anon,authenticated;
grant select on public.device_control_updates to authenticated;
create policy dc_read_own_updates on public.device_control_updates for select to authenticated
using (parent_id=(select auth.uid()) and coalesce((select auth.jwt())->'app_metadata'->>'role','') <> 'child'
 and exists(select from public.children c where c.id=child_id and c.parent_id=(select auth.uid()))
 and not exists(select from public.children c where c.id=(select auth.uid())));

do $$ declare t text; begin
  foreach t in array array['devices','pairings','throttles','apps','usage','commands','requests','events'] loop
    execute format('alter table device_control.%I enable row level security',t);
    execute format('revoke all on device_control.%I from public, anon, authenticated',t);
  end loop;
  if exists(select from pg_publication where pubname='supabase_realtime' and not puballtables) then
    alter publication supabase_realtime add table public.device_control_updates;
  end if;
end $$;

-- Cascading account deletion must not orphan Android-enforced restrictions.
create function device_control.guard_device_delete() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.state <> 'revoked' then raise exception 'Complete device recovery or unlink before deletion.'; end if;
  return old;
end $$;
create trigger dc_safe_device_delete before delete on device_control.devices
for each row execute function device_control.guard_device_delete();

create function device_control.guard_child_transfer() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if (new.id,new.parent_id) is distinct from (old.id,old.parent_id) and exists(
    select from device_control.devices where child_id=old.id and state<>'revoked')
    then raise exception 'Unlink managed devices before transferring a child account.'; end if;
  return new;
end $$;
create trigger dc_guard_child_transfer before update of id,parent_id on public.children
for each row execute function device_control.guard_child_transfer();

create function device_control.touch(d device_control.devices) returns void
language sql set search_path='' as $$
  insert into public.device_control_updates values(d.id,d.child_id,d.parent_id,clock_timestamp())
  on conflict(id) do update set changed_at=excluded.changed_at
$$;
create function device_control.log_event(d device_control.devices,k text,msg text default null) returns void
language sql set search_path='' as $$
  insert into device_control.events(device_id,child_id,parent_id,kind,detail) values(d.id,d.child_id,d.parent_id,k,msg)
$$;
create function device_control.describe_device(d device_control.devices) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object('id',d.id,'child_id',d.child_id,'name',d.name,'manufacturer',d.manufacturer,
    'model',d.model,'android_version',d.android_version,'state',d.state,'management_mode',d.management_mode,
    'capabilities',d.capabilities,'last_seen',d.last_seen,'version',d.version,'inventory_at',d.inventory_at)
$$;
create function device_control.allow_attempt(actor_id uuid,k text,maximum int,window_size interval) returns boolean
language plpgsql set search_path='' as $$
declare used int;
begin
  insert into device_control.throttles as t values(actor_id,k,clock_timestamp(),1)
  on conflict(actor,bucket) do update set
    attempts=case when t.since < clock_timestamp()-window_size then 1 else least(t.attempts+1,maximum+1) end,
    since=case when t.since < clock_timestamp()-window_size then clock_timestamp() else t.since end
  returning attempts into used;
  return used <= maximum;
end $$;

create function device_control.queue(d device_control.devices,new_policy jsonb) returns bigint
language plpgsql set search_path='' as $$
declare v bigint;
begin
  update device_control.commands set status='superseded',next_push=null,lease_id=null
  where device_id=d.id and status in ('pending','dispatched','applying');
  update device_control.devices set version=version+1,policy=new_policy where id=d.id returning version into v;
  insert into device_control.commands(device_id,version,policy,parent_id) values(d.id,v,new_policy,d.parent_id);
  perform device_control.touch(d);
  return v;
end $$;

create function device_control.valid_packages(d uuid,items jsonb) returns boolean
language sql stable set search_path='' as $$
  select jsonb_typeof(items)='array' and jsonb_array_length(items)<=1500
    and not exists(select from jsonb_array_elements(items) x where jsonb_typeof(x)<>'string'
      or not exists(select from device_control.apps a where a.device_id=d and a.package_name=(x#>>'{}') and a.blockable))
$$;
create function device_control.validate_policy(d device_control.devices,p jsonb) returns void
language plpgsql set search_path='' as $$
declare s jsonb; k text; v jsonb; w jsonb:=p->'web';
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>120000
    or not p ?& array['blocked','web','limits','timezone','schedules','kiosk','overrides']
    or (p-array['blocked','web','limits','timezone','schedules','kiosk','overrides'])<>'{}'
    or jsonb_typeof(p->'kiosk')<>'boolean' or jsonb_typeof(p->'limits')<>'object'
    or jsonb_typeof(p->'schedules')<>'array' or jsonb_typeof(p->'overrides')<>'object'
    or p->'overrides' is distinct from d.policy->'overrides'
    or not exists(select from pg_timezone_names where name=p->>'timezone')
    then raise exception 'Invalid policy snapshot.'; end if;
  -- Permit removing an uninstalled app from a saved policy. Check newly restricted packages.
  if jsonb_typeof(p->'blocked')<>'array' or jsonb_array_length(p->'blocked')>1500 or exists(
    select from jsonb_array_elements(p->'blocked') x where jsonb_typeof(x)<>'string' or
    (not (d.policy->'blocked') @> jsonb_build_array(x) and not exists(select from device_control.apps a
    where a.device_id=d.id and a.package_name=(x#>>'{}') and a.blockable))) then raise exception 'App is missing or protected.'; end if;
  if (p->'blocked') <> (d.policy->'blocked') and jsonb_array_length(p->'blocked')>0
    and not coalesce((d.capabilities->>'suspend')::boolean,false) then raise exception 'App suspension is unavailable.'; end if;
  if jsonb_typeof(w)<>'object' or not w ?& array['mode','domains'] or (w-array['mode','domains'])<>'{}'
    or coalesce(w->>'mode','') not in ('blocklist','allowlist') or jsonb_typeof(w->'domains')<>'array'
    or jsonb_array_length(w->'domains')>250 or exists(select from jsonb_array_elements_text(w->'domains') h
      where h is null or length(h)>253 or h !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$')
    then raise exception 'Invalid domain policy.'; end if;
  if w<>d.policy->'web' and w<>'{"mode":"blocklist","domains":[]}' and not coalesce((d.capabilities->>'web')::boolean,false)
    then raise exception 'Website filtering is unavailable.'; end if;
  if (p->>'kiosk')::boolean and not coalesce((d.capabilities->>'kiosk')::boolean,false)
    then raise exception 'Dedicated mode is unavailable.'; end if;
  for k,v in select * from jsonb_each(p->'limits') loop
    if jsonb_typeof(v)<>'number' or (v#>>'{}') !~ '^[0-9]{1,4}$' or (v#>>'{}')::int not between 1 and 1440
      or (d.policy#>array['limits',k] is distinct from v and not device_control.valid_packages(d.id,jsonb_build_array(k)))
      then raise exception 'Invalid application time limit.'; end if;
  end loop;
  if p->'limits'<>d.policy->'limits' and p->'limits'<>'{}' and
    not (coalesce((d.capabilities->>'usage')::boolean,false) and coalesce((d.capabilities->>'suspend')::boolean,false))
    then raise exception 'Screen-time enforcement is unavailable.'; end if;
  if jsonb_array_length(p->'schedules')>32 then raise exception 'Too many schedules.'; end if;
  for s in select * from jsonb_array_elements(p->'schedules') loop
    if (s-'id'-'name'-'enabled'-'days'-'start'-'end'-'packages')<>'{}'
      or not s ?& array['id','name','enabled','days','start','end','packages']
      or (s->>'id')::uuid is null or coalesce(s->>'name','') not in ('Study','Bedtime')
      or jsonb_typeof(s->'enabled')<>'boolean' or jsonb_typeof(s->'days')<>'array'
      or jsonb_array_length(s->'days') not between 1 and 7
      or exists(select from jsonb_array_elements(s->'days') n where n::text !~ '^[1-7]$')
      or coalesce(s->>'start','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(s->>'end','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or s->>'start'=s->>'end'
      or (not d.policy->'schedules' @> jsonb_build_array(s) and not device_control.valid_packages(d.id,s->'packages'))
      then raise exception 'Invalid schedule.'; end if;
  end loop;
  if p->'schedules'<>d.policy->'schedules' and p->'schedules'<>'[]' and not coalesce((d.capabilities->>'schedules')::boolean,false)
    then raise exception 'Schedules are unavailable.'; end if;
end $$;

create function public.dc_parent(p_action text,p_child uuid,p_device uuid default null,p_body jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); d device_control.devices; r device_control.requests;
  code text; recovery_code text; expiration timestamptz; v bigint; p jsonb; pkg text; decision text; mins int;
begin
  if actor is null or coalesce(auth.jwt()->'app_metadata'->>'role','')='child'
    or exists(select from public.children where id=actor)
    or not exists(select from public.profiles where id=actor)
    or not exists(select from public.children where id=p_child and parent_id=actor)
    then raise insufficient_privilege using message='Parent authorization required.'; end if;
  if jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>140000 then raise exception 'Invalid body.'; end if;
  if p_action='devices' then
    return jsonb_build_object('devices',coalesce((select jsonb_agg(device_control.describe_device(x) order by x.created_at)
      from device_control.devices x where x.child_id=p_child and x.parent_id=actor),'[]'::jsonb));
  elsif p_action='pair' then
    if not device_control.allow_attempt(actor,'issue',15,interval '10 minutes') then return '{"error":"Too many pairing requests. Try again later."}'; end if;
    -- First twelve random hex digits precede the UUID version/variant bits.
    code:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,12));
    -- UUID segments here contain random bits only, skipping the version and variant.
    recovery_code:=upper(left(gen_random_uuid()::text,8)||right(gen_random_uuid()::text,12)||right(gen_random_uuid()::text,12));
    expiration:=clock_timestamp()+interval '10 minutes';
    insert into device_control.pairings values(p_child,actor,sha256(convert_to(code,'UTF8')),
      sha256(convert_to(recovery_code,'UTF8')),expiration,clock_timestamp())
    on conflict(child_id) do update set parent_id=actor,code_hash=excluded.code_hash,recovery_hash=excluded.recovery_hash,
      expires_at=expiration,issued_at=excluded.issued_at;
    return jsonb_build_object('code',code,'expires_at',expiration,'recovery_code',recovery_code);
  elsif p_action='cancel_pair' then
    delete from device_control.pairings where child_id=p_child and parent_id=actor;
    return '{"ok":true}';
  end if;
  select * into d from device_control.devices where id=p_device and child_id=p_child and parent_id=actor for update;
  if not found then raise insufficient_privilege using message='Device unavailable.'; end if;
  if p_action='dashboard' then
    return jsonb_build_object('device',device_control.describe_device(d),'policy',d.policy,
      'apps',coalesce((select jsonb_agg(to_jsonb(a)-'device_id' order by a.label,a.package_name)
        from device_control.apps a where device_id=d.id),'[]'::jsonb),
      'commands',coalesce((select jsonb_agg(to_jsonb(c) order by version desc) from
        (select id,version,case when status in ('pending','dispatched','applying') and expires_at<now() then 'expired'
           when status='pending' and (d.last_seen is null or d.last_seen<now()-interval '30 minutes') then 'offline' else status end status,
          created_at,dispatched_at,acknowledged_at,reason,retry_count from device_control.commands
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
      p:=jsonb_set(p,'{blocked}',(p->'blocked')-pkg) #- array['limits',pkg] #- array['overrides',pkg];
      p:=jsonb_set(p,'{schedules}',coalesce((select jsonb_agg(jsonb_set(s,'{packages}',(s->'packages')-pkg))
        from jsonb_array_elements(p->'schedules') s),'[]'::jsonb));
    elsif decision is distinct from 'reject' then raise exception 'Invalid decision.'; end if;
    update device_control.requests set status=decision,resolved_at=now() where id=r.id;
    perform device_control.log_event(d,'access_resolved',decision);
    if decision='reject' then perform device_control.touch(d); return '{"ok":true}'; end if;
  when 'grant_time' then
    pkg:=p_body->>'package_name'; mins:=(p_body->>'minutes')::int;
    if mins is null or mins not between 1 and 1440 or not coalesce((d.capabilities->>'suspend')::boolean,false)
      or not exists(select from device_control.apps a where a.device_id=d.id and a.package_name=pkg and a.blockable)
      or not ((p->'blocked') ? pkg or (p->'limits') ? pkg or exists(select from jsonb_array_elements(p->'schedules') s
        where (s->>'enabled')::boolean and (s->'packages') ? pkg))
      then raise exception 'Choose a restricted application and 1 to 1440 minutes.'; end if;
    p:=jsonb_set(p,array['overrides',pkg],to_jsonb(now()+make_interval(mins=>mins)));
    perform device_control.log_event(d,'access_resolved','Parent granted additional time');
  when 'sync' then null;
  when 'unlink' then
    update device_control.devices set state='unlinking' where id=d.id;
    p:='{"blocked":[],"web":{"mode":"blocklist","domains":[]},"timezone":"UTC","limits":{},"schedules":[],"kiosk":false,"overrides":{}}';
    perform device_control.log_event(d,'unlink_requested');
  else raise exception 'Unknown parent action.';
  end case;
  v:=device_control.queue(d,p);
  return jsonb_build_object('ok',true,'version',v);
end $$;

create function device_control.record_inventory(d device_control.devices,items jsonb,usage_date date,usage_ok boolean) returns void
language plpgsql set search_path='' as $$
declare new_count int;
begin
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items)>1500 or exists(
    select from jsonb_array_elements(items) a where jsonb_typeof(a)<>'object'
      or coalesce(a->>'package_name','') !~ '^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$'
      or length(a->>'package_name')>255 or coalesce(length(a->>'label'),0) not between 1 and 256
      or jsonb_typeof(a->'system') is distinct from 'boolean' or jsonb_typeof(a->'blockable') is distinct from 'boolean'
      or coalesce(jsonb_typeof(a->'suspended'),'null') not in ('boolean','null')
      or (a->>'usage_seconds' is not null and (not usage_ok or (a->>'usage_seconds')::int not between 0 and 100800))
      or (a->>'icon_png' is not null and (length(a->>'icon_png')>8192 or a->>'icon_png' !~ '^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$')))
    then raise exception 'Invalid application inventory.'; end if;
  select count(*) into new_count from jsonb_array_elements(items) i where not exists(
    select from device_control.apps a where a.device_id=d.id and a.package_name=i->>'package_name');
  if new_count>0 and d.inventory_at is not null then perform device_control.log_event(d,'new_app',new_count::text); end if;
  insert into device_control.apps as old(device_id,package_name,label,system,icon_png,blockable,suspended,usage_seconds,updated_at)
    select d.id,a.package_name,a.label,a.system,a.icon_png,a.blockable,a.suspended,a.usage_seconds,now()
    from jsonb_to_recordset(items) a(package_name text,label text,system boolean,icon_png text,blockable boolean,suspended boolean,usage_seconds int)
    on conflict(device_id,package_name) do update set label=excluded.label,system=excluded.system,
    icon_png=coalesce(excluded.icon_png,old.icon_png),blockable=excluded.blockable,suspended=excluded.suspended,
    usage_seconds=excluded.usage_seconds,updated_at=excluded.updated_at;
  delete from device_control.apps a where a.device_id=d.id and not exists
    (select from jsonb_array_elements(items) i where i->>'package_name'=a.package_name);
  if usage_ok then
    if usage_date is null or abs(usage_date-(now() at time zone (d.policy->>'timezone'))::date)>1 then raise exception 'Invalid usage day.'; end if;
    if exists(select from device_control.apps a where a.device_id=d.id and a.usage_seconds>=60*(d.policy#>>array['limits',a.package_name])::int
      and not exists(select from device_control.usage u where u.device_id=d.id and u.package_name=a.package_name
        and u.day=usage_date and u.usage_seconds>=60*(d.policy#>>array['limits',a.package_name])::int))
      then perform device_control.log_event(d,'limit_reached'); end if;
    insert into device_control.usage as u select device_id,usage_date,package_name,usage_seconds from device_control.apps
      where device_id=d.id and usage_seconds is not null and usage_seconds>0
      on conflict(device_id,day,package_name) do update set usage_seconds=greatest(u.usage_seconds,excluded.usage_seconds);
  end if;
  update device_control.devices set inventory_at=now() where id=d.id;
end $$;

create function public.dc_device(p_action text,p_device uuid default null,p_secret text default null,p_body jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare child uuid:=auth.uid(); guardian uuid; d device_control.devices; pairing device_control.pairings;
  c device_control.commands; token text; install_id uuid; caps jsonb; next_mode text; pkg text; outcome text;
  actual jsonb; req_id uuid; seq bigint; fresh boolean; previous_policy jsonb;
begin
  if child is null or coalesce(auth.jwt()->'app_metadata'->>'role','')<>'child' then
    raise insufficient_privilege using message='Child authentication required.'; end if;
  select parent_id into guardian from public.children where id=child;
  if guardian is null or guardian::text is distinct from (auth.jwt()->'app_metadata'->>'parent_id')
    then raise insufficient_privilege using message='Child account unavailable.'; end if;
  if jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>4194304 then raise exception 'Invalid device submission.'; end if;
  if p_action='resume' then
    select * into d from device_control.devices where installation_id=(p_body->>'installation_id')::uuid
      and state<>'revoked' and child_id=child and parent_id=guardian and secret_hash=sha256(convert_to(p_secret,'UTF8'));
    if not found then raise insufficient_privilege using message='Device authorization failed.'; end if;
    return jsonb_build_object('device_id',d.id,'recovery_hash',encode(d.recovery_hash,'hex'));
  end if;
  if p_action='redeem' then
    if not device_control.allow_attempt(child,'redeem',12,interval '10 minutes') then return '{"error":"Pairing rate limit reached."}'; end if;
    select * into pairing from device_control.pairings where child_id=child and parent_id=guardian for update;
    if not found or pairing.expires_at<=clock_timestamp() or pairing.code_hash is null or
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
    delete from device_control.pairings where child_id=child;
    perform device_control.log_event(d,'paired');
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
    update device_control.devices set state='revoked',fcm_token=null,secret_hash=null,recovery_hash=null,last_seen=now(),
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
    if jsonb_typeof(caps)<>'object' or caps-array['suspend','web','usage','kiosk','schedules']<>'{}'
      or exists(select from jsonb_each(caps) b where jsonb_typeof(b.value)<>'boolean')
      then raise exception 'Invalid capabilities.'; end if;
    next_mode:=coalesce(p_body->>'management_mode',d.management_mode);
    if length(next_mode)>64 or length(p_body->>'fcm_token')>4096 then raise exception 'Invalid device status.'; end if;
    if (caps<>d.capabilities or next_mode<>d.management_mode) then
      perform device_control.log_event(d,'protection_changed',next_mode);
    end if;
    update device_control.devices set last_seen=now(),management_mode=next_mode,capabilities=caps,sync_sequence=seq,
      fcm_token=case when p_body ? 'fcm_token' then nullif(p_body->>'fcm_token','') else fcm_token end where id=d.id;
    if p_body ? 'apps' then perform device_control.record_inventory(d,p_body->'apps',
      coalesce((p_body->>'usage_day')::date,(now() at time zone (d.policy->>'timezone'))::date),
      coalesce((caps->>'usage')::boolean,false)); end if;
    end if;
    select * into c from device_control.commands where device_id=d.id and version=d.version for update;
    if found and c.status not in ('applied','superseded') and c.expires_at<now() then
      update device_control.commands set status='expired',next_push=null,lease_id=null where id=c.id;
      d.version:=device_control.queue(d,d.policy);
      select * into c from device_control.commands where device_id=d.id and version=d.version;
    end if;
    if c.status in ('pending','dispatched','applying','failed','permission_required','unsupported') then
      -- Re-offer failed policies after reconnect or restoration of management access.
      update device_control.commands set status=case when status='applying' then 'applying' else 'dispatched' end,
        dispatched_at=coalesce(dispatched_at,now()),next_push=null,lease_id=null where id=c.id;
    else c.id:=null; end if;
    perform device_control.touch(d);
    return jsonb_build_object('version',d.version,'policy',d.policy,'command_id',c.id,'unlink',d.state='unlinking');
  elsif p_action='request' then
    pkg:=p_body->>'package_name';
    if d.state<>'active' or not exists(select from device_control.apps where device_id=d.id and package_name=pkg and
      (suspended or (d.policy->'blocked') ? pkg or (d.policy->'limits') ? pkg or
      exists(select from jsonb_array_elements(d.policy->'schedules') s where (s->'packages') ? pkg)))
      then raise exception 'Application unavailable for request.'; end if;
    if not device_control.allow_attempt(child,'request',20,interval '1 hour') then return '{"error":"Access request rate limit reached."}'; end if;
    insert into device_control.requests(device_id,package_name) values(d.id,pkg)
      on conflict(device_id,package_name) where status='pending' do nothing returning id into req_id;
    if req_id is not null then perform device_control.log_event(d,'access_requested',pkg); perform device_control.touch(d); end if;
    return '{"ok":true}';
  elsif p_action<>'ack' then raise exception 'Unknown device action.'; end if;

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
  if outcome='applied' then
    -- Check explicit always-block rules against the individual observed package results.
    for pkg in select jsonb_array_elements_text(d.policy->'blocked') loop
      if coalesce((d.policy#>>array['overrides',pkg])::timestamptz,'-infinity') <=now() and actual->pkg is distinct from 'true'::jsonb then
        raise exception 'Missing verified suspension for a blocked application.'; end if;
    end loop;
    if d.state='active' then
      select policy into previous_policy from device_control.commands where device_id=d.id and version=d.version-1;
      for pkg in select a.package_name from device_control.apps a where a.device_id=d.id and
        ((previous_policy->'blocked') ? a.package_name or (d.policy->'overrides') ? a.package_name) loop
        -- An approved exception takes priority. Otherwise another active policy may still restrict this app.
        if ((d.policy#>>array['overrides',pkg])::timestamptz>now() or
          (not (d.policy->'blocked') ? pkg and not (d.policy->'limits') ? pkg and not (d.policy->>'kiosk')::boolean
           and not exists(select from jsonb_array_elements(d.policy->'schedules') s
             where (s->>'enabled')::boolean and (s->'packages') ? pkg)))
          and actual->pkg is distinct from 'false'::jsonb then raise exception 'Missing verified application restoration.'; end if;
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
    acknowledged_at=case when outcome='applying' then acknowledged_at else now() end,next_push=null,lease_id=null where id=c.id;
  if d.state='unlinking' and outcome='applied' then
    update device_control.devices set state='revoked',fcm_token=null,secret_hash=null,recovery_hash=null,last_seen=now(),
      cleanup_receipt=sha256(convert_to('JrujuTV cleanup:'||p_secret,'UTF8')) where id=d.id;
    perform device_control.log_event(d,'unlinked','Device verified cleanup');
  else update device_control.devices set last_seen=now() where id=d.id; end if;
  perform device_control.touch(d);
  return '{"ok":true}';
end $$;

-- A leased push is a wake-up hint. Delivery cannot confirm operating-system enforcement.
create function public.dc_claim_push(p_limit int default 20) returns jsonb
language sql security definer set search_path='' as $$
  with candidates as (
    select c.id,d.fcm_token from device_control.commands c join device_control.devices d on d.id=c.device_id
    where c.next_push<=now() and c.retry_count<8 and c.expires_at>now() and d.version=c.version
      and d.fcm_token is not null and d.state<>'revoked' and c.status in ('pending','dispatched')
    order by c.next_push limit greatest(1,least(p_limit,100)) for update of c skip locked
  ), leased as (
    update device_control.commands c set next_push=now()+interval '2 minutes',lease_id=gen_random_uuid(),retry_count=retry_count+1,
      leased_token_hash=sha256(convert_to(candidates.fcm_token,'UTF8'))
    from candidates where c.id=candidates.id returning c.id,c.device_id,c.lease_id,candidates.fcm_token
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'device_id',l.device_id,'lease_id',l.lease_id,'token',l.fcm_token)),'[]')
    from leased l
$$;
create function public.dc_finish_push(p_id uuid,p_lease uuid,p_result text) returns void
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
    dispatched_at=case when p_result='sent' then coalesce(dispatched_at,now()) else dispatched_at end,
    next_push=case when retry_count<8 and p_result='retry' then now()+make_interval(secs=>least(3600,15*(2^retry_count)::int))
      else null end
    where id=p_id and lease_id=p_lease and status in ('pending','dispatched');
end $$;
revoke all on all functions in schema device_control from public,anon,authenticated;
revoke all on function public.dc_parent(text,uuid,uuid,jsonb), public.dc_device(text,uuid,text,jsonb),
 public.dc_claim_push(integer),public.dc_finish_push(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.dc_parent(text,uuid,uuid,jsonb),public.dc_device(text,uuid,text,jsonb) to authenticated;
grant execute on function public.dc_claim_push(integer),public.dc_finish_push(uuid,uuid,text) to service_role;
