-- Run in an isolated migrated database with psql -v ON_ERROR_STOP=1.
-- All identities, enrollment and policy changes are local to this rolled-back transaction.
begin;
-- Supabase grants these reads to authenticated. A plain PostgreSQL test harness may omit its default grants.
grant select on public.children to authenticated;
create function pg_temp.actor(u uuid,parent uuid default null) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated',
    'amr',jsonb_build_array(jsonb_build_object('method','otp','timestamp',floor(extract(epoch from now())))),
    'app_metadata',case when parent is null then '{}'::jsonb else jsonb_build_object('role','child','parent_id',parent) end)::text,true);
end $$;
create function pg_temp.check_test(ok boolean,msg text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Failed: %',msg; end if; end $$;

do $$
declare p uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
 b uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); stray uuid:=gen_random_uuid();
 child_ids uuid[]; device_ids uuid[]:='{}'; secrets text[]:='{}'; i int; cid uuid; did uuid;
 body jsonb; paired jsonb; result jsonb; snap jsonb; desired jsonb; fetched jsonb; prior_id uuid; code text;
 req uuid; roll uuid; apt jsonb; claim jsonb; test_policy jsonb; apps jsonb:='[
 {"package_name":"com.google.android.youtube","label":"YouTube","system":false,"blockable":true,"suspended":false,"usage_seconds":100},
 {"package_name":"com.android.chrome","label":"Chrome","system":false,"blockable":true,"suspended":false},
 {"package_name":"com.android.dialer","label":"Phone","system":true,"blockable":false,"suspended":false}]';
begin
  insert into auth.users(id) values(p),(other),(a),(b),(x),(stray);
  insert into public.profiles(id,full_name,email) values(p,'Parent','p@example.invalid'),(other,'Other','q@example.invalid');
  insert into public.children(id,parent_id,username,display_name) values(a,p,a::text,'A'),(b,p,b::text,'B'),(x,other,x::text,'X');
  perform pg_temp.check_test(not has_function_privilege('anon','public.dc_parent(text,uuid,uuid,jsonb)','execute')
    and not has_function_privilege('anon','public.dc_device(text,uuid,text,jsonb)','execute')
    and not has_function_privilege('authenticated','public.dc_finish_push(uuid,uuid,text)','execute')
    and not has_schema_privilege('authenticated','device_control','usage')
    and not has_table_privilege('authenticated','public.device_control_updates','update'),'least privilege grants');
  child_ids:=array[a,b,a,x];
  for i in 1..4 loop
    cid:=child_ids[i]; roll:=case when cid=x then other else p end;
    perform pg_temp.actor(roll);
    paired:=public.dc_parent('pair',cid);
    body:=jsonb_build_object('installation_id',gen_random_uuid(),'code',paired->>'code','name','Phone',
      'model','fixture','manufacturer','test','android_version','15');
    if i=1 then
      perform pg_temp.actor(b,p);
      result:=public.dc_device('redeem',null,null,body);
      perform pg_temp.check_test(result ? 'error','cross-child pairing rejected');
    end if;
    perform pg_temp.actor(cid,roll);
    result:=public.dc_device('redeem',null,null,body);
    perform pg_temp.check_test(result->>'recovery_hash'=encode(sha256(convert_to(paired->>'recovery_code','UTF8')),'hex')
      and length(paired->>'recovery_code')=32 and not result ? 'recovery_code','separate parent-held offline recovery code');
    did:=(result->>'device_id')::uuid;
    perform pg_temp.check_test(did is not null and length(result->>'secret')=64,'paired');
    device_ids:=array_append(device_ids,did); secrets:=array_append(secrets,result->>'secret');
    perform pg_temp.check_test(public.dc_device('redeem',null,null,body) ? 'error','single-use');
    perform pg_temp.check_test((public.dc_device('resume',null,secrets[i],body)->>'device_id')::uuid=did,'recovery after lost pairing response');
    result:=public.dc_device('sync',did,secrets[i],jsonb_build_object('management_mode','device_owner','sync_sequence',2,
      'capabilities','{"suspend":true,"usage":true,"schedules":true,"web":true,"kiosk":false}'::jsonb,'apps',apps,'fcm_token','test-token-'||i));
    perform pg_temp.check_test(result->>'version'='0','empty initial policy');
    perform public.dc_device('sync',did,secrets[i],'{"sync_sequence":1,"apps":[]}');
    perform pg_temp.actor(roll);
    snap:=public.dc_parent('dashboard',cid,did);
    perform pg_temp.check_test(jsonb_array_length(snap->'apps')=3 and jsonb_array_length(snap->'usage')=1,'ignore stale inventory');
  end loop;
  -- Exercise the Realtime feed through ordinary API-role RLS, including same-child sibling devices.
  set local role authenticated;
  perform pg_temp.actor(p);
  perform pg_temp.check_test((select count(*) from public.device_control_updates)=3,'parent RLS feed');
  perform pg_temp.actor(other);
  perform pg_temp.check_test((select count(*) from public.device_control_updates)=1,'other family RLS feed');
  perform pg_temp.actor(a,p);
  perform pg_temp.check_test(not exists(select from public.device_control_updates),'child RLS feed');
  begin perform 1 from device_control.devices; raise exception 'Private device rows exposed'; exception when insufficient_privilege then null; end;
  begin perform public.dc_claim_push(); raise exception 'Child claimed jobs'; exception when insufficient_privilege then null; end;
  reset role;
  perform pg_temp.actor(other);
  begin perform public.dc_parent('devices',a); raise exception 'Cross-parent list allowed'; exception when insufficient_privilege then null; end;
  perform pg_temp.actor(a,p);
  begin perform public.dc_parent('devices',a); raise exception 'Child issued parent RPC'; exception when insufficient_privilege then null; end;
  begin perform public.dc_device('sync',device_ids[1],secrets[3]); raise exception 'Wrong device credential accepted'; exception when insufficient_privilege then null; end;
  perform pg_temp.actor(p);
  begin perform public.dc_parent('dashboard',b,device_ids[1]); raise exception 'Cross-child dashboard'; exception when insufficient_privilege then null; end;
  begin perform public.dc_parent('dashboard',a,device_ids[4]); raise exception 'Cross-family device'; exception when insufficient_privilege then null; end;
  for i in 1..2 loop
    snap:=public.dc_parent('dashboard',child_ids[i],device_ids[i]);
    desired:=jsonb_set(snap->'policy','{blocked}',jsonb_build_array(case when i=1 then 'com.google.android.youtube' else 'com.android.chrome' end));
    result:=public.dc_parent('policy',child_ids[i],device_ids[i],jsonb_build_object('expected_version',0,'policy',desired));
    perform pg_temp.check_test(result->>'version'='1','versioned change');
  end loop;
  snap:=public.dc_parent('dashboard',a,device_ids[1]);
  perform pg_temp.check_test(snap#>'{policy,blocked}'='["com.google.android.youtube"]' and snap#>>'{commands,0,status}'='pending','A isolated');
  perform pg_temp.check_test(public.dc_parent('dashboard',b,device_ids[2])#>'{policy,blocked}'='["com.android.chrome"]','B isolated');
  perform pg_temp.check_test(public.dc_parent('dashboard',a,device_ids[3])#>'{policy,blocked}'='[]','sibling device isolated');
  test_policy:=snap->'policy'||'{"blocked":["com.android.dialer"]}';
  begin perform public.dc_parent('policy',a,device_ids[1],jsonb_build_object('expected_version',1,'policy',test_policy));
    raise exception 'Protected app accepted'; exception when raise_exception then
    if sqlerrm not like 'App is missing or protected%' then raise; end if; end;
  test_policy:=snap->'policy'||'{"web":{"mode":"blocklist","domains":["https://example.invalid/path"]}}';
  begin perform public.dc_parent('policy',a,device_ids[1],jsonb_build_object('expected_version',1,'policy',test_policy));
    raise exception 'Invalid domain accepted'; exception when raise_exception then
    if sqlerrm not like 'Invalid domain policy%' then raise; end if; end;
  begin perform public.dc_parent('sync',a,device_ids[1],'{"expected_version":0}'); raise exception 'Stale edit';
    exception when serialization_failure then null; end;
  perform pg_temp.actor(a,p);
  fetched:=public.dc_device('sync',device_ids[1],secrets[1]);
  prior_id:=(fetched->>'command_id')::uuid;
  body:=jsonb_build_object('command_id',prior_id,'version',1,'status','applied','actual','{}'::jsonb);
  begin perform public.dc_device('ack',device_ids[3],secrets[3],body); raise exception 'Cross-device ack'; exception when insufficient_privilege then null; end;
  begin perform public.dc_device('ack',device_ids[1],secrets[1],body); raise exception 'Unverified applied accepted';
    exception when raise_exception then if sqlerrm not like 'Missing verified suspension%' then raise; end if; end;
  body:=body||'{"actual":{"com.google.android.youtube":true}}';
  perform public.dc_device('ack',device_ids[1],secrets[1],body);
  perform public.dc_device('ack',device_ids[1],secrets[1],body);
  perform public.dc_device('request',device_ids[1],secrets[1],'{"package_name":"com.google.android.youtube"}');
  perform public.dc_device('request',device_ids[1],secrets[1],'{"package_name":"com.google.android.youtube"}');
  perform pg_temp.actor(p);
  snap:=public.dc_parent('dashboard',a,device_ids[1]);
  perform pg_temp.check_test(snap#>>'{commands,0,status}'='applied' and jsonb_array_length(snap->'requests')=1,'verified result and request deduplication');
  req:=(snap#>>'{requests,0,id}')::uuid;
  perform public.dc_parent('resolve',a,device_ids[1],jsonb_build_object('expected_version',1,'request_id',req,'decision','temporary','minutes',5));
  perform pg_temp.check_test((public.dc_parent('dashboard',a,device_ids[1])#>>'{policy,overrides,com.google.android.youtube}')::timestamptz>now(),'bounded access');
  perform pg_temp.actor(a,p);
  begin perform public.dc_device('ack',device_ids[1],secrets[1],body); raise exception 'Stale result'; exception when insufficient_privilege then null; end;
  perform pg_temp.actor(p);
  result:=public.dc_parent('pair',a);
  update device_control.pairings set expires_at=now()-interval '1 second' where child_id=a;
  perform pg_temp.actor(a,p);
  perform pg_temp.check_test(public.dc_device('redeem',null,null,jsonb_build_object('code',result->>'code')) ? 'error','expired code');
  for i in 1..15 loop result:=public.dc_device('redeem',null,null,'{"code":"invalid"}'); end loop;
  perform pg_temp.check_test(result->>'error' like '%rate limit%','failed attempts survive transaction');
  perform pg_temp.actor(p);
  desired:=public.dc_parent('dashboard',a,device_ids[3])->'policy'||jsonb_build_object('timezone','Asia/Kolkata',
    'limits','{"com.android.chrome":30}'::jsonb,'web','{"mode":"allowlist","domains":["example.org"]}'::jsonb,
    'schedules',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'name','Bedtime','start','22:00','end','06:30',
      'enabled',true,'days','[1,2,3,4,5]'::jsonb,'packages','["com.google.android.youtube"]'::jsonb)));
  result:=public.dc_parent('policy',a,device_ids[3],jsonb_build_object('expected_version',0,'policy',desired));
  perform pg_temp.check_test(result->>'version'='1','advanced desired policy');
  perform pg_temp.actor(a,p);
  fetched:=public.dc_device('sync',device_ids[3],secrets[3]);
  perform pg_temp.check_test(fetched->'policy'=desired,'advanced snapshot reached correct device');
  perform public.dc_device('ack',device_ids[3],secrets[3],jsonb_build_object('command_id',fetched->>'command_id',
    'version',1,'status','permission_required','reason','Usage permission required'));
  update device_control.commands set expires_at=now()-interval '1 second' where device_id=device_ids[3];
  fetched:=public.dc_device('sync',device_ids[3],secrets[3]);
  perform pg_temp.check_test(fetched->>'version'='2' and (fetched->'policy')=desired,'expired command reissues current desired snapshot');
  perform pg_temp.actor(p);
  begin delete from public.children where id=a; raise exception 'Managed device orphaned'; exception when raise_exception then
    if sqlerrm not like 'Complete device recovery%' then raise; end if; end;
  perform public.dc_parent('unlink',a,device_ids[1],'{"expected_version":2}');
  claim:=public.dc_claim_push(20);
  perform pg_temp.check_test(jsonb_array_length(claim)>0,'leased FCM outbox');
  perform pg_temp.check_test(public.dc_claim_push(20)='[]','parallel dispatcher cannot reclaim lease');
  for apt in select * from jsonb_array_elements(claim) loop
    perform public.dc_finish_push((apt->>'id')::uuid,(apt->>'lease_id')::uuid,'sent');
  end loop;
  perform pg_temp.actor(a,p);
  fetched:=public.dc_device('sync',device_ids[1],secrets[1]);
  perform pg_temp.check_test((fetched->>'unlink')::boolean,'cleanup requested');
  perform public.dc_device('ack',device_ids[1],secrets[1],jsonb_build_object('command_id',fetched->>'command_id',
    'version',3,'status','applied','cleanup_verified',true,'actual','{"com.google.android.youtube":false,"com.android.dialer":true}'::jsonb,
    'external_suspensions','["com.android.dialer"]'::jsonb));
  perform pg_temp.check_test(public.dc_device('recovered',device_ids[1],secrets[1],'{"cleanup_verified":true}')='{"ok":true}',
    'lost cleanup response can be retried');
  begin perform public.dc_device('sync',device_ids[1],secrets[1]); raise exception 'Revoked device allowed'; exception when insufficient_privilege then null; end;
  perform pg_temp.actor(p);
  perform pg_temp.check_test(public.dc_parent('dashboard',a,device_ids[1])#>>'{device,state}'='revoked','verified unlink');
  perform public.dc_parent('erase',a,device_ids[1]);
  perform pg_temp.check_test(not exists(select from device_control.usage where device_id=device_ids[1]),'privacy deletion');
  perform pg_temp.actor(b,p);
  result:=public.dc_device('sync',device_ids[2],secrets[2]);
  perform public.dc_device('ack',device_ids[2],secrets[2],jsonb_build_object('command_id',result->>'command_id','version',1,
    'status','applied','actual','{"com.android.chrome":true}'::jsonb));
  perform pg_temp.actor(p);
  desired:=public.dc_parent('dashboard',b,device_ids[2])->'policy'||'{"blocked":[]}';
  perform public.dc_parent('policy',b,device_ids[2],jsonb_build_object('expected_version',1,'policy',desired));
  perform pg_temp.actor(b,p);
  fetched:=public.dc_device('sync',device_ids[2],secrets[2]);
  body:=jsonb_build_object('command_id',fetched->>'command_id','version',2,'status','applied','actual','{"com.android.chrome":true}'::jsonb);
  begin perform public.dc_device('ack',device_ids[2],secrets[2],body); raise exception 'Unconfirmed unblocking accepted';
    exception when raise_exception then if sqlerrm not like 'Missing verified application restoration%' then raise; end if; end;
  perform public.dc_device('ack',device_ids[2],secrets[2],body||'{"actual":{"com.android.chrome":false}}');
end $$;
rollback;
