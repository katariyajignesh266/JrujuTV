-- Apply after 027. The outbox contains references, never a copy of device credentials.
create table device_control.notification_deliveries (
  event_id uuid not null references device_control.events(id) on delete cascade,
  subscription_id uuid not null references public.push_subscriptions(id) on delete cascade,
  attempts integer not null default 0,
  next_attempt timestamptz default now(),
  lease uuid,
  primary key(event_id, subscription_id)
);
alter table device_control.notification_deliveries enable row level security;
revoke all on device_control.notification_deliveries from public, anon, authenticated;
create index dc_notifications_due on device_control.notification_deliveries(next_attempt)
  where next_attempt is not null;
create index dc_active_last_seen on device_control.devices(last_seen) where state = 'active';

create function device_control.enqueue_notice() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind not in ('paired','protection_changed','new_app','limit_reached','access_requested','unlinked','offline')
    then return new; end if;
  -- Batch noisy app/permission changes. Every event is still available in device history.
  if new.kind in ('new_app','limit_reached','protection_changed','access_requested') and exists (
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
create trigger dc_notify_event after insert on device_control.events
  for each row execute function device_control.enqueue_notice();

create function public.dc_claim_notices() returns table(
  event_id uuid, subscription_id uuid, lease_id uuid, endpoint text, p256dh text,
  auth text, kind text, occurred_at timestamptz
) language sql security definer set search_path = '' as $$
  with ready as (
    select q.event_id,q.subscription_id from device_control.notification_deliveries q
    join device_control.events e on e.id=q.event_id
    where q.next_attempt<=now() and q.attempts<6 and e.created_at>now()-interval '24 hours'
    order by q.next_attempt limit 20 for update of q skip locked
  ), claimed as (
    update device_control.notification_deliveries q set attempts=q.attempts+1,
      next_attempt=now()+interval '90 seconds',lease=gen_random_uuid() from ready r
    where (r.event_id,r.subscription_id)=(q.event_id,q.subscription_id) returning q.*
  )
  select q.event_id,s.id,q.lease,s.endpoint,s.p256dh,s.auth,e.kind,e.created_at
  from claimed q join device_control.events e on e.id=q.event_id
  join public.children c on c.id=e.child_id and c.parent_id=e.parent_id
  join public.push_subscriptions s on s.id=q.subscription_id and s.parent_id=c.parent_id;
$$;

create function public.dc_finish_notice(p_event uuid,p_subscription uuid,p_lease uuid,p_retry boolean)
returns void language sql security definer set search_path = '' as $$
  update device_control.notification_deliveries
  set lease=null, next_attempt=case when p_retry and attempts<6
    then now()+make_interval(secs=>least(3600,30*(2^attempts)::int)) end
  where event_id=p_event and subscription_id=p_subscription and lease=p_lease;
$$;

-- Also used before delete-account starts deleting any sibling accounts.
create function public.dc_has_managed_devices(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select from device_control.devices where state<>'revoked' and (parent_id=p_user or child_id=p_user));
$$;

create function public.dc_maintenance() returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Emit one notice per continuous 24-hour absence. A reconnect starts a new interval.
  insert into device_control.events(device_id,child_id,parent_id,kind)
    select d.id,d.child_id,d.parent_id,'offline' from device_control.devices d
    where d.state='active' and d.last_seen < now()-interval '24 hours'
      and not exists(select from device_control.events e where e.device_id=d.id and e.kind='offline'
                     and e.created_at >= d.last_seen)
      and d.last_seen > now()-interval '30 days'
    order by d.last_seen limit 100 for update of d skip locked;
  update device_control.commands set status='expired',lease_id=null,next_push=null
    where expires_at<=now() and status in ('pending','dispatched','applying');
  delete from device_control.pairings where expires_at < now()-interval '1 day';
  delete from device_control.throttles where since < now()-interval '1 day';
  delete from device_control.usage where day < current_date-30;
  delete from device_control.events where created_at < now()-interval '30 days';
  delete from device_control.requests where resolved_at < now()-interval '30 days';
  delete from device_control.commands c using device_control.devices d
    where c.device_id=d.id and c.version<d.version and c.created_at < now()-interval '30 days';
end $$;

revoke all on function public.dc_claim_notices(), public.dc_finish_notice(uuid,uuid,uuid,boolean),
  public.dc_has_managed_devices(uuid), public.dc_maintenance() from public,anon,authenticated;
grant execute on function public.dc_claim_notices(), public.dc_finish_notice(uuid,uuid,uuid,boolean),
  public.dc_has_managed_devices(uuid), public.dc_maintenance() to service_role;
