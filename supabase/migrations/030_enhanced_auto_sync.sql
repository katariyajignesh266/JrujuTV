-- Apply once, in a transaction after 029. Setup intent belongs to the parent.
-- It is separate from the capabilities Android actually reports.
alter table device_control.pairings add column setup_mode text
  check (setup_mode in ('standard','enhanced','managed'));
alter table device_control.devices add column setup_mode text
  check (setup_mode in ('standard','enhanced','managed'));
update device_control.devices set setup_mode='enhanced'
  where state='active' and management_mode='enhanced' and capabilities @> '{"gate":true}';

-- Keep all 029 validation and locking in the same transaction. Only the new
-- public entry points can call the old implementation on behalf of clients.
alter function public.dc_parent(text,uuid,uuid,jsonb) set schema device_control;
alter function device_control.dc_parent(text,uuid,uuid,jsonb) rename to parent_029;
alter function public.dc_device(text,uuid,text,jsonb) set schema device_control;
alter function device_control.dc_device(text,uuid,text,jsonb) rename to device_029;
revoke all on function device_control.parent_029(text,uuid,uuid,jsonb),
  device_control.device_029(text,uuid,text,jsonb) from public,anon,authenticated,service_role;

create function public.dc_parent(p_action text,p_child uuid,p_device uuid default null,p_body jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; setup text;
begin
  result:=device_control.parent_029(p_action,p_child,p_device,p_body);
  if p_action='pair' and result ? 'session_id' then
    setup:=nullif(p_body->>'mode','pair');
    update device_control.pairings set setup_mode=setup
      where child_id=p_child and parent_id=auth.uid() and session_id=(result->>'session_id')::uuid;
    result:=result||jsonb_build_object('setup_mode',setup);
  end if;
  return result;
end $$;

create function public.dc_device(p_action text,p_device uuid default null,p_secret text default null,p_body jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; bound uuid; setup text; current_version bigint;
begin
  if p_action='checkin' then
    -- Read-only version probe. Never claim a pending command, touch Realtime,
    -- upload usage or imply that a restriction has been applied.
    if p_body is distinct from '{}'::jsonb or auth.jwt()#>>'{app_metadata,role}' is distinct from 'child'
      then raise insufficient_privilege using message='Invalid device check-in.'; end if;
    select d.version into current_version from device_control.devices d
      join public.children c on c.id=d.child_id and c.parent_id=d.parent_id
      where d.id=p_device and d.child_id=auth.uid() and d.parent_id::text=auth.jwt()#>>'{app_metadata,parent_id}'
        and d.state<>'revoked' and d.secret_hash=sha256(convert_to(p_secret,'UTF8'));
    if not found then raise insufficient_privilege using message='Device authorization failed.'; end if;
    return jsonb_build_object('version',current_version);
  end if;
  result:=device_control.device_029(p_action,p_device,p_secret,p_body);
  if result ? 'error' then return result; end if;
  if p_action in ('redeem','resume','sync') then
    bound:=case when p_action='sync' then p_device else (result->>'device_id')::uuid end;
    if p_action='redeem' then
      -- Redemption still holds the invitation lock. Ignore the handset's
      -- ordinary mode hint and bind the actual guardian choice to this link.
      update device_control.devices d set setup_mode=p.setup_mode
        from device_control.pairings p where d.id=bound and p.bound_device=d.id
          and d.child_id=p.child_id and d.parent_id=p.parent_id;
    end if;
    select setup_mode into setup from device_control.devices where id=bound;
    result:=result||jsonb_build_object('setup_mode',setup,'checkin_supported',true);
  end if;
  return result;
end $$;
revoke all on function public.dc_parent(text,uuid,uuid,jsonb),public.dc_device(text,uuid,text,jsonb)
  from public,anon;
grant execute on function public.dc_parent(text,uuid,uuid,jsonb),public.dc_device(text,uuid,text,jsonb)
  to authenticated;
notify pgrst, 'reload schema';
