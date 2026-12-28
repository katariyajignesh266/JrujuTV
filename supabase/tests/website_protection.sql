-- Exercise the public RPC contract in isolation. All data is rolled back.
begin;
create function pg_temp.verify_web(ok boolean,msg text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Failed: %',msg; end if; end $$;

do $$
declare
  parent uuid:=gen_random_uuid(); child uuid:=gen_random_uuid(); session_id uuid:=gen_random_uuid();
  guardian jsonb:=jsonb_build_object('sub',parent);
  kid jsonb:=jsonb_build_object('sub',child,'session_id',session_id,
    'app_metadata',jsonb_build_object('role','child','parent_id',parent));
  phone uuid; old_phone uuid; secret text; old_secret text; invitation jsonb; enrollment jsonb;
  install jsonb; snap jsonb; initial jsonb; blocked jsonb; receipt jsonb; report jsonb; before_report jsonb;
  details jsonb:='{"management_mode":"standard","app_version":"1.3.0",
    "capabilities":{"notifications":true,"web":false,"filtered_browser":false}}';
  invalid jsonb; first_report timestamptz; stale timestamptz:=now()-interval '4 hours';
begin
  insert into auth.users(id) values(parent),(child);
  insert into auth.sessions(id,user_id) values(session_id,child);
  insert into public.profiles(id,full_name,email) values(parent,'Parent','web@example.invalid');
  insert into public.children(id,parent_id,username,display_name) values(child,parent,child::text,'Child');
  insert into public.push_subscriptions(parent_id,endpoint,p256dh,auth)
    values(parent,'https://example.invalid/web','test','test');
  perform pg_temp.verify_web(not has_function_privilege('authenticated','device_control.device_030(text,uuid,text,jsonb)','execute')
    and not has_function_privilege('anon','public.dc_device(text,uuid,text,jsonb)','execute'),'private handler grants');
  set local role authenticated;
  for i in 1..2 loop
    perform set_config('request.jwt.claims',guardian::text,true);
    invitation:=public.dc_parent('pair',child,null,'{"mode":"standard"}');
    perform set_config('request.jwt.claims',kid::text,true);
    install:=jsonb_build_object('installation_id',gen_random_uuid(),'name','Test phone');
    enrollment:=public.dc_device('redeem',null,null,install||jsonb_build_object('code',invitation->>'code'));
    phone:=(enrollment->>'device_id')::uuid;
    secret:=enrollment->>'secret';
    perform pg_temp.verify_web(enrollment @> '{"website_supported":true}' and
      public.dc_device('resume',null,secret,install) @> '{"website_supported":true}','protocol negotiation');
    if i=1 then
      old_phone:=phone; old_secret:=secret;
      perform public.dc_device('sync',phone,secret,'{"sync_sequence":1,"management_mode":"standard",
        "app_version":"1.2.0","capabilities":{"filtered_browser":true,"notifications":true}}');
    end if;
  end loop;
  begin
    perform public.dc_device('sync',phone,old_secret,details||'{"sync_sequence":1,"website_state":"active","website_version":0}');
    raise exception 'Another installation claimed protection';
  exception when insufficient_privilege then null; end;
  for invalid in select value from jsonb_array_elements('[
    {"website_state":"active"},{"website_version":0},{"website_version":"0","website_state":"active"},
    {"website_version":-1,"website_state":"active"},{"website_version":1,"website_state":"active"},
    {"website_version":0,"website_state":"unrecognized"},{"website_version":0,"website_state":null},
    {"website_version":0,"website_state":"active","website_observed_at":"2025-01-01"},
    {"website_version":0,"website_state":"active","website_url":"https://example.invalid"}
  ]') loop
    begin
      perform public.dc_device('sync',phone,secret,details||'{"sync_sequence":1}'||invalid);
      raise exception 'Accepted malformed report';
    exception when invalid_text_representation then null;
      when raise_exception then if sqlerrm not in ('Invalid website protection report.',
        'Unknown website policy revision.','Unknown device parameter.') then raise; end if; end;
  end loop;
  first_report:=clock_timestamp();
  snap:=public.dc_device('sync',phone,secret,details||'{"sync_sequence":1,"website_state":"permission_required","website_version":0}');
  perform pg_temp.verify_web(snap @> '{"website_supported":true,"checkin_supported":true,"version":0}','first report');
  initial:=snap->'policy';
  blocked:=initial||'{"web":{"mode":"blocklist","domains":["youtube.com","chatgpt.com","xn--bcher-kva.de"]}}';
  perform set_config('request.jwt.claims',guardian::text,true);
  begin
    perform public.dc_device('sync',phone,secret,details||'{"sync_sequence":2,"website_state":"active","website_version":0}');
    raise exception 'Guardian claimed website protection on behalf of phone';
  exception when insufficient_privilege then null; end;
  for invalid in select value from jsonb_array_elements('[
    ["youtube.com","youtube.com"],["m.YouTube.com"],["*.youtube.com"],["https://youtu.be/v"],["a..com"],["-a.org"],["127.0.0.1"]
  ]') loop
    begin
      perform public.dc_parent('policy',child,phone,jsonb_build_object('expected_version',0,
        'policy',jsonb_set(blocked,'{web,domains}',invalid)));
      raise exception 'Invalid rule accepted';
    exception when raise_exception then if sqlerrm<>'Invalid domain policy.' then raise; end if; end;
  end loop;
  perform public.dc_parent('policy',child,phone,jsonb_build_object('expected_version',0,'policy',blocked));
  report:=public.dc_parent('dashboard',child,phone);
  perform pg_temp.verify_web(report->'device' @> '{"website_state":"permission_required","website_version":0,"version":1}'
    and report#>>'{commands,0,status}'='pending'
    and (report#>>'{device,website_observed_at}')::timestamptz between first_report and clock_timestamp()
    and report#>>'{device,capabilities,filtered_browser}'='false','queued without claiming support from WebView');
  perform pg_temp.verify_web(public.dc_parent('dashboard',child,old_phone)->'policy'=initial and
    public.dc_parent('dashboard',child,old_phone)#>>'{device,website_state}' is null,'separate legacy device');
  perform set_config('request.jwt.claims',kid::text,true);
  snap:=public.dc_device('sync',phone,secret,details||'{"sync_sequence":2,"website_state":"starting","website_version":0}');
  perform pg_temp.verify_web(snap->'policy'=blocked and snap->>'command_id' is not null,'delivered normalized rules');
  receipt:=jsonb_build_object('command_id',snap->>'command_id','version',1,'status','applied',
    'website_state','active','website_version',1);
  begin
    perform public.dc_device('ack',phone,secret,receipt||'{"status":"applying"}');
    raise exception 'An applying receipt supplied a website observation';
  exception when raise_exception then if sqlerrm<>'Invalid website protection report.' then raise; end if; end;
  perform public.dc_device('ack',phone,secret,jsonb_build_object('command_id',snap->>'command_id','version',1,'status','applying'));
  perform public.dc_device('ack',phone,secret,receipt);
  perform set_config('request.jwt.claims',guardian::text,true);
  report:=public.dc_parent('devices',child);
  perform pg_temp.verify_web(exists(select from jsonb_array_elements(report->'devices') d
    where d->>'id'=phone::text and d @> '{"website_state":"active","website_version":1,"needs_sign_in":false}'),
    'list exposes actual observation');
  perform set_config('request.jwt.claims',kid::text,true);
  perform public.dc_device('sync',phone,secret,details||'{"sync_sequence":3,"website_state":"interrupted","website_version":1}');
  reset role;
  update device_control.devices set website_observed_at=stale where id=phone;
  set local role authenticated;
  perform set_config('request.jwt.claims',guardian::text,true);
  before_report:=public.dc_parent('dashboard',child,phone);
  perform pg_temp.verify_web(before_report#>>'{device,website_state}'='interrupted'
    and before_report#>>'{commands,0,status}'='applied' and exists(select from jsonb_array_elements(before_report->'events') e
      where e->>'kind'='permission_lost' and e->>'detail'='Website protection interrupted'),'revocation after successful ack');
  perform set_config('request.jwt.claims',kid::text,true);
  perform public.dc_device('ack',phone,secret,receipt);
  perform public.dc_device('sync',phone,secret,details||'{"sync_sequence":2,"website_state":"active","website_version":1}');
  perform public.dc_device('sync',phone,secret,details||'{"sync_sequence":3,"website_state":"active","website_version":1}');
  perform public.dc_device('checkin',phone,secret);
  perform set_config('request.jwt.claims',guardian::text,true);
  perform pg_temp.verify_web(public.dc_parent('dashboard',child,phone)->'device'=before_report->'device',
    'duplicate reports and version probes cannot renew or overwrite observations');
  perform public.dc_parent('policy',child,phone,jsonb_build_object('expected_version',1,'policy',
    jsonb_set(blocked,'{web}','{"mode":"allowlist","domains":["example.org"]}')));
  perform set_config('request.jwt.claims',kid::text,true);
  snap:=public.dc_device('sync',phone,secret,details||'{"sync_sequence":4,"website_state":"active","website_version":1}');
  perform pg_temp.verify_web(snap#>>'{policy,web,mode}'='allowlist','allowlist preserved');
  perform set_config('request.jwt.claims',guardian::text,true);
  report:=public.dc_parent('dashboard',child,phone);
  perform pg_temp.verify_web(report->'device' @> '{"website_version":1,"version":2}'
    and (report#>>'{device,website_observed_at}')::timestamptz between first_report and clock_timestamp(),
    'fresh sync renews the observation while cached policies retain their version');
  perform set_config('request.jwt.claims',kid::text,true);
  perform public.dc_device('ack',phone,secret,jsonb_build_object('command_id',snap->>'command_id','version',2,
    'status','applied','website_state','private_dns','website_version',2));
  perform public.dc_device('sync',phone,secret,'{"sync_sequence":5,"website_state":"active","website_version":2,
    "management_mode":"notification_permission_required","capabilities":{"notifications":false}}');
  perform set_config('request.jwt.claims',guardian::text,true);
  perform pg_temp.verify_web(public.dc_parent('dashboard',child,phone)#>>'{device,website_state}'='permission_required',
    'disabled notification suppresses active status');
  perform public.dc_parent('policy',child,phone,jsonb_build_object('expected_version',2,'policy',initial));
  perform set_config('request.jwt.claims',kid::text,true);
  snap:=public.dc_device('sync',phone,secret,details||'{"sync_sequence":6,"website_state":"vpn_conflict","website_version":2}');
  perform pg_temp.verify_web(snap->'policy'=initial,'removal delivered on reconnect');
  perform public.dc_device('ack',phone,secret,jsonb_build_object('command_id',snap->>'command_id','version',3,
    'status','applied','website_state','inactive','website_version',3));
  perform set_config('request.jwt.claims',guardian::text,true);
  perform pg_temp.verify_web(public.dc_parent('dashboard',child,phone)->'device' @>
    '{"website_state":"inactive","website_version":3,"version":3}','unblocked revision confirmed');
  perform set_config('request.jwt.claims',kid::text,true);
  perform public.dc_device('sync',phone,secret,details||'{"sync_sequence":7,"website_state":"active","website_version":3}');
  perform public.dc_device('sync',phone,secret,'{"sync_sequence":8,"app_version":"1.2.0"}');
  perform set_config('request.jwt.claims',guardian::text,true);
  perform pg_temp.verify_web(public.dc_parent('dashboard',child,phone)#>>'{device,website_state}' is null,
    'legacy sync removes stale DNS evidence');
  perform set_config('request.jwt.claims',kid::text,true);
  perform public.dc_device('sync',phone,secret,details||'{"sync_sequence":9,"website_state":"active","website_version":3}');
  perform public.dc_device('recovered',phone,secret,'{"cleanup_verified":true}');
  perform set_config('request.jwt.claims',guardian::text,true);
  perform pg_temp.verify_web(public.dc_parent('dashboard',child,phone)#>>'{device,website_observed_at}' is null,
    'revoked phone loses evidence');

  -- Upgrade an existing installation. Verify simultaneous but independent
  -- Enhanced app enforcement and local VPN loss, then consent restoration.
  perform set_config('request.jwt.claims',kid::text,true);
  details:='{"management_mode":"enhanced","app_version":"1.3.0","capabilities":{
    "notifications":true,"usage":true,"overlay":true,"gate":true,"filtered_browser":true}}';
  perform public.dc_device('sync',old_phone,old_secret,details||'{"sync_sequence":2,"website_state":"inactive",
    "website_version":0,"apps":[{"package_name":"org.example.game","label":"Game","blockable":true,
      "system":false,"suspended":false,"usage_seconds":0}]}');
  perform set_config('request.jwt.claims',guardian::text,true);
  blocked:=blocked||'{"blocked":["org.example.game"]}';
  perform public.dc_parent('policy',child,old_phone,jsonb_build_object('expected_version',0,'policy',blocked));
  perform set_config('request.jwt.claims',kid::text,true);
  snap:=public.dc_device('sync',old_phone,old_secret,details||'{"sync_sequence":3,"website_state":"inactive","website_version":0}');
  perform public.dc_device('ack',old_phone,old_secret,jsonb_build_object('command_id',snap->>'command_id',
    'version',1,'status','applied','gate_version',1,'gated',blocked->'blocked','website_state','vpn_conflict','website_version',1));
  perform set_config('request.jwt.claims',guardian::text,true);
  report:=public.dc_parent('dashboard',child,old_phone);
  perform pg_temp.verify_web(report#>>'{apps,0,gated}'='true' and report#>>'{device,website_state}'='vpn_conflict',
    'VPN loss cannot erase app enforcement or imply DNS filtering');
  perform set_config('request.jwt.claims',kid::text,true);
  snap:=public.dc_device('sync',old_phone,old_secret,details||'{"sync_sequence":4,"gate_version":1,
    "gated":["org.example.game"],"website_state":"active","website_version":1}');
  perform set_config('request.jwt.claims',guardian::text,true);
  report:=public.dc_parent('dashboard',child,old_phone);
  perform pg_temp.verify_web(snap->>'command_id' is null and report#>>'{apps,0,gated}'='true'
    and report->'device' @> '{"website_state":"active","website_version":1,"gate_version":1}',
    'recovery without parent edits or a new command');
  reset role;
  perform pg_temp.verify_web(exists(select from device_control.events e join device_control.notification_deliveries n
    on n.event_id=e.id where e.device_id=phone and e.kind='permission_lost' and e.detail='Website protection interrupted'),
    'interruption reaches the parent notification outbox');
end $$;
rollback;
