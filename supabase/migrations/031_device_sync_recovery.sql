-- Keep account sign-out separate from device enrollment. A session ID is
-- diagnostic only. It never authorizes requests or replaces the device secret.
alter table device_control.devices add column sync_session_id uuid;

create function device_control.remember_sync_session() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.state='revoked' then
    new.sync_session_id:=null;
  elsif new.sync_sequence is distinct from old.sync_sequence and auth.uid()=new.child_id then
    new.sync_session_id:=nullif(auth.jwt()->>'session_id','')::uuid;
  end if;
  return new;
end $$;
revoke all on function device_control.remember_sync_session() from public,anon,authenticated,service_role;
create trigger dc_remember_sync_session before update of sync_sequence,state on device_control.devices
  for each row execute function device_control.remember_sync_session();

-- Only the authorized parent's existing device projections get a boolean.
-- Until the first fresh report, warn only if the child has no valid sessions.
create or replace function device_control.describe_device(d device_control.devices) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',d.id,'child_id',d.child_id,'name',d.name,'manufacturer',d.manufacturer,
    'model',d.model,'android_version',d.android_version,'state',d.state,'management_mode',d.management_mode,
    'app_version',d.app_version,'push_registered',d.fcm_token is not null,
    'gate_version',d.gate_version,'gate_observed_at',d.gate_observed_at,
    'capabilities',d.capabilities,'last_seen',d.last_seen,'version',d.version,'inventory_at',d.inventory_at,
    'needs_sign_in',d.state<>'revoked' and not exists (
      select from auth.sessions s where s.user_id=d.child_id
        and (d.sync_session_id is null or s.id=d.sync_session_id)
        and (s.not_after is null or s.not_after>now())))
$$;

-- A successful send only means FCM accepted the wake-up. Keep bounded
-- retries until the phone fetches the policy. The existing sync transaction
-- clears both next_push and lease_id, including when a push is in flight.
create or replace function public.dc_finish_push(p_id uuid,p_lease uuid,p_result text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_result is null or p_result not in ('sent','retry','invalid_token') then raise exception 'Invalid push result.'; end if;
  if p_result='invalid_token' then
    update device_control.devices d set fcm_token=null from device_control.commands c
      where c.id=p_id and c.lease_id=p_lease and d.id=c.device_id
        and c.leased_token_hash=sha256(convert_to(d.fcm_token,'UTF8'));
  end if;
  update device_control.commands set lease_id=null,leased_token_hash=null,
    status=case when p_result='sent' then 'dispatched' else status end,
    accepted_at=case when p_result='sent' then now() else accepted_at end,
    dispatched_at=case when p_result='sent' then coalesce(dispatched_at,now()) else dispatched_at end,
    next_push=case when retry_count<8 and fetched_at is null and p_result in ('sent','retry')
      then now()+make_interval(secs=>least(3600,15*(2^retry_count)::int)) end
    where id=p_id and lease_id=p_lease and status in ('pending','dispatched');
end $$;

-- Resume only the most recent outstanding delivery. Preserve policy versions,
-- receipts and retry counts. Never requeue an acknowledged or superseded rule.
update device_control.commands c set next_push=now()
from device_control.devices d
where d.id=c.device_id and d.version=c.version and d.state<>'revoked' and d.fcm_token is not null
  and c.status='dispatched' and c.fetched_at is null and c.acknowledged_at is null
  and c.next_push is null and c.lease_id is null and c.retry_count<8 and c.expires_at>now();
notify pgrst, 'reload schema';
