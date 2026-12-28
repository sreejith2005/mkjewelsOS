-- 0657: the phone hands its calls over by itself, nothing is skipped, and problems are told (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; m uuid; b uuid; d_sales uuid; d_office uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0657 test', 'calls-0657') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK655') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 655', 'S0657', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0657S') returning id into d_sales;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Accounts', 'D0657A') returning id into d_office;
  -- As on the live site: Sales is chosen for call history and sees Calls, but may not call from JewelOS.
  insert into department_permission_overrides(tenant_id, department_id, permission_key, effect) values (t, d_sales, 'calls.phone_history', 'grant'), (t, d_sales, 'calls.view', 'grant'), (t, d_sales, 'crm.make_calls', 'deny');
  for p in select * from (values ('asha', 'staff', d_sales, 'ZZQASHA SELLER', '9820065701', '9720065701'), ('bina', 'staff', d_sales, 'ZZQBINA SELLER', '9820065702', null),
      ('clerk', 'manager', d_office, 'ZZQ CLERK', '9820065703', '9720065703'), ('boss', 'super_admin', d_office, 'ZZQ BOSS', '9820065709', '9720065709')) as x(name, role, dept, full_name, mobile, office) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0657@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile, official_mobile, week_off)
    values (t, v_auth, b, p.dept, p.full_name, 'E0657-' || p.name, p.name || '-0657@test.local', p.role::user_role, 'active', 'active', true, p.mobile, p.office, '{}') returning id into v_id;
    insert into fx values (p.name, v_auth), ('p_' || p.name, v_id);
  end loop;
  insert into fx values ('tenant', t), ('mumbai', m), ('branch', b);
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql security definer as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.sign_out() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true) $$;
select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true), set_config('customer.book', 'main', true);
insert into fx select 'client', customer.find_or_create_client(pg_temp.fid('tenant'), '9820065711', 'Zzq Client', 'walkin', now() - interval '50 days');
select set_config('customer.current_franchise', '', true), set_config('customer.book', '', true);

-- Each phone registers as the app does; only the secret's hash is on the server.
create temp table device(who text primary key, id uuid, secret text);
create function pg_temp.register(p_who text, p_phone text default '11111111-1111-4111-8111-111111111111') returns void language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r jsonb;
begin
  perform pg_temp.sign_in(p_who); r := register_push_device_v1(p_phone);
  insert into device values (p_who, (r ->> 'device_id')::uuid, r ->> 'secret') on conflict (who) do update set id = excluded.id, secret = excluded.secret;
  perform pg_temp.sign_out();
end $$;
create function pg_temp.sync(p_who text, p_entries jsonb default '[]', p_check jsonb default null, p_status jsonb default '{}') returns jsonb language sql security definer as $$
  select public.calls_phone_sync_v1(d.id, d.secret, '{"app":6,"call_log":true,"logging":true,"battery":true,"waiting":0}'::jsonb || p_status, p_entries, p_check) from device d where d.who = p_who $$;
create function pg_temp.call(p_entry text, p_phone text, p_ago interval, p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('entry_id', p_entry, 'direction', 'outbound', 'phone', p_phone, 'started_at', now() - p_ago, 'ended_at', now() - p_ago + interval '30 seconds', 'duration_seconds', 30, 'answered', true, 'recording_wait', true) || p_more $$;
create function pg_temp.listed(p_id text, p_phone text, p_ago interval, p_direction text default 'outbound') returns jsonb language sql as $$ select jsonb_build_object('id', p_id, 'phone', p_phone, 'direction', p_direction, 'started_at', now() - p_ago) $$;
create function pg_temp.calls(p_who text) returns integer language sql security definer as $$ select count(*)::int from customer.calls_all where staff_user_id = pg_temp.fid('p_' || p_who) $$;
create function pg_temp.issue(p_who text) returns text language sql security definer as $$ select max(kind) from customer.call_phone_issues where user_profile_id = pg_temp.fid('p_' || p_who) and closed_at is null $$;
create function pg_temp.alerts() returns integer language sql security definer as $$ select count(*)::int from notification_events where tenant_id = pg_temp.fid('tenant') and idempotency_key like 'call_phones:%' $$;

select is((select kind || '|' || array_to_string(default_roles, ',') from permission_catalog where key = 'calls.phone_alerts'), 'action|super_admin', 'who is told about a phone''s problem is a permission, Super Admin by default');

-- ------------------------------------------------------------------ the phone proves itself
select pg_temp.register('asha');
set local role anon;
select throws_ok($$select calls_phone_sync_v1(gen_random_uuid(), repeat('a', 64), '{"app":6,"call_log":true,"logging":true,"battery":true}')$$, '28000', null, 'an unknown phone is refused');
select throws_ok($$select calls_phone_sync_v1(null, null, '{}')$$, '28000', null, '... and one without a secret');
select throws_ok($$select * from customer.call_phone_sync$$, '42501', null, 'the tables are closed');
select throws_ok($$select customer.watch_call_phones()$$, '42501', null, '... and so are the functions behind them');
select throws_ok($$select calls_phone_problems_v1()$$, '42501', null, '... and the list of problems');
reset role;
select throws_ok(format($$select calls_phone_sync_v1(%L, repeat('b', 64), '{"app":6,"call_log":true,"logging":true,"battery":true}')$$, (select id from device where who = 'asha')), '28000', null, 'a wrong secret is refused');
select throws_ok($$select pg_temp.sync('asha', '[]', null, '{"app":null}')$$, '22023', null, 'an unreadable status is refused');
select throws_ok($$select pg_temp.sync('asha', (select jsonb_agg(n) from generate_series(1, 26) n))$$, '22023', null, 'so are too many calls at once');

-- ------------------------------------------------------------------ calls arrive without a page
select is(pg_temp.sync('asha', jsonb_build_array(pg_temp.call('l-1', '+919820065711', '20 minutes'), pg_temp.call('l-2', '+919820065799', '19 minutes'))) - 'need',
  '{"take":true,"reason":null,"results":[{"entry_id":"l-1","ok":true,"action":"done","reason":null},{"entry_id":"l-2","ok":true,"action":"done","reason":null}]}'::jsonb, 'a seller''s phone hands over two calls with nobody signed in on a page');
select is((select string_agg(phone || ':' || (client_id is not null) || ':' || book || ':' || from_phone || ':' || recording_status, ', ' order by phone) from customer.calls_all where staff_user_id = pg_temp.fid('p_asha')),
  '919820065711:true:main:true:none, 919820065799:false:main:true:none', 'they are the seller''s calls, the client''s one with the client, their recordings still to come');
select is((select count(*)::int from customer.interactions_all where client_id = pg_temp.fid('client') and staff_user_id = pg_temp.fid('p_asha')), 1, '... and on the client''s Timeline');
select is(current_setting('request.jwt.claim.sub', true) || current_setting('customer.phone_sync', true), '', 'the phone is nobody again afterwards');
select pg_temp.sync('asha', jsonb_build_array(pg_temp.call('l-1', '+919820065711', '20 minutes')));
select is(pg_temp.calls('asha'), 2, 'the same call sent again is one call');
select pg_temp.sign_in('asha');
select is(public.crm_v1_call_report(jsonb_build_array(pg_temp.call('l-1', '+919820065711', '20 minutes', '{"recording":{"mime":"audio/mp4","bytes":1000}}'))) #>> '{results,0,action}', 'upload', 'the page still adds the recording later, also for a seller who cannot call from JewelOS');
select pg_temp.sign_out();
select is(pg_temp.sync('asha', jsonb_build_array('{"entry_id":"l-3","direction":"sideways"}'::jsonb, pg_temp.call('l-4', '+919820065798', '18 minutes'))) #>> '{results}',
  '[{"ok": false, "entry_id": "l-3"}, {"ok": true, "action": "done", "reason": null, "entry_id": "l-4"}]', 'an unreadable call does not hold the next one back');

-- ------------------------------------------------------------------ every row is its own call
select pg_temp.sync('asha', jsonb_build_array(pg_temp.call('l-10', '+919820065797', '10 minutes', '{"answered":false,"duration_seconds":0}'), pg_temp.call('l-11', '+919820065797', '9 minutes')));
select is((select count(*)::int from customer.calls_all where phone = '919820065797'), 2, 'busy and dialled again a minute later are two calls');
select pg_temp.sync('asha', jsonb_build_array(pg_temp.call('r-aaaa', '+919820065796', '8 minutes', '{"direction":"inbound"}'), pg_temp.call('l-12', '+919820065796', '8 minutes', '{"direction":"inbound"}'), pg_temp.call('l-13', '+919820065796', '7 minutes', '{"direction":"inbound"}')));
select is((select string_agg(device_entry_id || '=' || coalesce(phone_log_id, '-'), ', ' order by device_entry_id) from customer.calls_all where phone = '919820065796'), 'l-13=-, r-aaaa=l-12',
  'a call seen ringing and its row in the history are one; the next ring is another');
select pg_temp.sync('asha', jsonb_build_array(pg_temp.call('l-15', '+919820065795', '5 minutes', '{"direction":"inbound"}'), pg_temp.call('r-bbbb', '+919820065795', '6 minutes', '{"direction":"inbound","log_id":"l-14"}')));
select is((select string_agg(device_entry_id || '=' || coalesce(phone_log_id, '-'), ', ' order by device_entry_id) from customer.calls_all where phone = '919820065795'), 'l-15=-, r-bbbb=l-14', '... also when the phone joined them itself');
update customer.calls_all set dialed_at = now() - interval '60 days', started_at = now() - interval '60 days' where staff_user_id = pg_temp.fid('p_asha') and device_entry_id = 'l-4';
select pg_temp.sync('asha', jsonb_build_array(pg_temp.call('l-4', '+919820065794', '4 minutes')));
select is((select count(*)::int from customer.calls_all where phone in ('919820065794', '919820065798')), 2, 'a new phone counts from 1 again: the same row number later is a new call');
select pg_temp.sync('asha', jsonb_build_array(pg_temp.call('l-4', '+919820065794', '4 minutes')));
select is((select count(*)::int from customer.calls_all where phone = '919820065794'), 1, '... once');

-- ------------------------------------------------------------------ nothing is skipped
select is(pg_temp.sync('asha', '[]', jsonb_build_array(pg_temp.listed('l-1', '+919820065711', '20 minutes'), pg_temp.listed('l-4', '+919820065794', '4 minutes'), pg_temp.listed('l-12', '+919820065796', '8 minutes', 'inbound'),
  pg_temp.listed('l-13', '+919820065796', '7 minutes', 'inbound'), pg_temp.listed('l-20', '+919820065793', '3 minutes'), pg_temp.listed('l-21', '198', '3 minutes'), pg_temp.listed('l-22', '+919820065797', '10 minutes 30 seconds'))) -> 'need',
  '["l-22", "l-20"]'::jsonb, 'the phone''s own list is compared: only calls that are not here are asked for (a service number is not a call to log)');
select is((select missing_calls || ' of ' || calls_on_phone from customer.call_phone_sync where user_profile_id = pg_temp.fid('p_asha')), '2 of 7', '... and counted');
select is(pg_temp.issue('asha'), null, 'just now is no problem yet: the phone sends them again');
select pg_temp.sync('asha', jsonb_build_array(pg_temp.call('l-20', '+919820065793', '3 minutes'), pg_temp.call('l-22', '+919820065797', '10 minutes 30 seconds')), jsonb_build_array(pg_temp.listed('l-20', '+919820065793', '3 minutes'), pg_temp.listed('l-22', '+919820065797', '10 minutes 30 seconds')));
select is((select missing_calls || ':' || coalesce(missing_since::text, 'none') from customer.call_phone_sync where user_profile_id = pg_temp.fid('p_asha')), '0:none', 'sent again, nothing is missing');
delete from customer.calls_all where staff_user_id = pg_temp.fid('p_asha') and device_entry_id in ('l-20', 'r-aaaa');
select is(pg_temp.sync('asha', jsonb_build_array(pg_temp.call('l-20', '+919820065793', '3 minutes'), pg_temp.call('l-12', '+919820065796', '8 minutes', '{"direction":"inbound"}')),
  jsonb_build_array(pg_temp.listed('l-20', '+919820065793', '3 minutes'), pg_temp.listed('l-12', '+919820065796', '8 minutes', 'inbound'))) #>> '{need}', '[]', 'a call deleted on purpose is not asked for');
select is((select count(*)::int from customer.calls_all where device_entry_id = 'l-20' or (phone = '919820065796')), 1, '... and does not come back');

-- ------------------------------------------------------------------ whose calls are taken
select pg_temp.register('clerk', '22222222-2222-4222-8222-222222222222');
select is(pg_temp.sync('clerk', jsonb_build_array(pg_temp.call('l-1', '+919820065792', '5 minutes'))), '{"take":false,"reason":"phone_history_off","results":[],"need":[]}'::jsonb, 'a person not chosen for call history: nothing is taken');
select is(pg_temp.calls('clerk'), 0, '... and nothing kept');
select is(pg_temp.issue('clerk'), null, '... and that is no problem');
select pg_temp.sign_in('clerk');
select is(public.crm_v1_call_report(jsonb_build_array(pg_temp.call('l-1', '+919820065792', '5 minutes'))) #>> '{results,0,reason}', 'phone_history_off', 'their page is refused as before');
select pg_temp.sign_out();
select pg_temp.register('bina', '33333333-3333-4333-8333-333333333333');
select is(pg_temp.sync('bina', jsonb_build_array(pg_temp.call('l-1', '+919820065792', '5 minutes'))) ->> 'reason', 'no_office_number', 'chosen but without an office number: not taken');
select is(pg_temp.issue('bina'), 'no_office_number', '... and told at once');
select is(pg_temp.alerts(), 1, '... with one alert');
select is((select payload ->> 'alert_title' || '|' || (payload ->> 'alert_message') || '|' || (payload -> '_assigned_user_ids')::text from notification_events where tenant_id = pg_temp.fid('tenant') and idempotency_key like 'call_phones:%'),
  'Calls are not coming from ZZQBINA SELLER''s phone|ZZQBINA SELLER: no office phone number in Users|["' || pg_temp.fid('p_boss') || '"]', 'the alert names the person and the reason, to the Super Admin only');
-- 0658: production has no rule for system alerts, so the alert must not depend on one.
create function pg_temp.told() returns text language sql security definer as $$ select string_agg(u.employee_name || '|' || n.title || '|' || n.link_url || '|' || n.is_read, ', ' order by u.employee_name)
  from notifications n join user_profiles u on u.id = n.user_profile_id where n.tenant_id = pg_temp.fid('tenant') and n.link_url = '/calls?tab=team' $$;
select is(pg_temp.told(), (select employee_name from user_profiles where id = pg_temp.fid('p_boss')) || '|Calls are not coming from ZZQBINA SELLER''s phone|/calls?tab=team|false', 'the alert is in the Super Admin''s Notifications at once, and in nobody else''s');
select process_notification_events(200);
select is((select count(*)::int from notifications where tenant_id = pg_temp.fid('tenant') and link_url = '/calls?tab=team'), 1, '... and the minute job adds no second one');
select pg_temp.sync('bina'); select customer.watch_call_phones();
select is(pg_temp.alerts(), 1, 'the same problem is told once');
update user_profiles set official_mobile = '9720065702' where id = pg_temp.fid('p_bina');
select is(pg_temp.sync('bina', jsonb_build_array(pg_temp.call('l-1', '+919820065792', '5 minutes'))) ->> 'take', 'true', 'with an office number the waiting call is taken');
select is(coalesce(pg_temp.issue('bina'), 'none') || pg_temp.calls('bina'), 'none1', '... and the problem is over');

-- ------------------------------------------------------------------ problems
select pg_temp.sync('asha', '[]', null, '{"call_log":false}');
select is(pg_temp.issue('asha'), 'not_allowed', 'call history taken back on the phone is a problem at once');
select pg_temp.sync('asha');
select is(pg_temp.issue('asha'), null, '... until it is allowed again');
select pg_temp.sync('asha', jsonb_build_array('{"entry_id":"l-90","direction":"sideways"}'::jsonb), null, '{"waiting":1}');
update customer.call_phone_sync set failing_since = now() - interval '11 minutes' where user_profile_id = pg_temp.fid('p_asha');
select customer.watch_call_phones();
select is(pg_temp.issue('asha'), 'refused', 'a call that keeps being refused is a problem');
select pg_temp.sync('asha');
select is(pg_temp.issue('asha'), null, '... until nothing waits');
select pg_temp.sync('asha', '[]', jsonb_build_array(pg_temp.listed('l-91', '+919820065791', '3 minutes')));
update customer.call_phone_sync set missing_since = now() - interval '21 minutes' where user_profile_id = pg_temp.fid('p_asha');
select pg_temp.sync('asha');
select is(pg_temp.issue('asha'), 'missing', 'a call the phone has and JewelOS does not is a problem');
update customer.call_phone_sync set missing_calls = 0, missing_since = null where user_profile_id = pg_temp.fid('p_asha');
-- The hour does not depend on when the test runs: the rule is asked as if it were one in the afternoon.
create function pg_temp.at_work(p_hour int) returns text language plpgsql as $$
declare v_def text := pg_get_functiondef('customer.call_phone_problem(uuid)'::regprocedure); v text;
begin
  execute replace(replace(v_def, 'customer.call_phone_problem', 'pg_temp.problem_now'), 'now() at time zone ''Asia/Kolkata''', format('(date_trunc(''day'', now() at time zone ''Asia/Kolkata'') + interval ''%s hours'')', p_hour));
  execute 'select kind from pg_temp.problem_now($1)' into v using pg_temp.fid('p_asha');
  return coalesce(v, 'none');
end $$;
update customer.call_phone_sync set last_sync_at = now() - interval '61 minutes' where user_profile_id = pg_temp.fid('p_asha');
select is(pg_temp.at_work(13) || ' ' || pg_temp.at_work(22) || ' ' || pg_temp.at_work(9), 'silent none none', 'an hour without a word is a problem in working hours only');
insert into attendance.people(user_profile_id, tenant_id, shift_start, shift_end) values (pg_temp.fid('p_asha'), pg_temp.fid('tenant'), '14:00', '21:30');
select is(pg_temp.at_work(13) || ' ' || pg_temp.at_work(14) || ' ' || pg_temp.at_work(21), 'none none silent', '... the person''s own shift, from its second hour');
delete from attendance.people where user_profile_id = pg_temp.fid('p_asha');
insert into user_availability(tenant_id, user_profile_id, date, status) values (pg_temp.fid('tenant'), pg_temp.fid('p_asha'), (now() at time zone 'Asia/Kolkata')::date, 'absent');
select is(pg_temp.at_work(13), 'none', '... and not on a day off');
delete from user_availability where user_profile_id = pg_temp.fid('p_asha');
update push_devices set last_pulled_at = now() where id = (select id from device where who = 'asha');
select is(pg_temp.at_work(13), 'none', 'a phone that still asks for alerts is not silent');
-- Another person signs in on the phone: the first one's calls stop.
update push_devices set revoked_at = now() - interval '3 minutes' where id = (select id from device where who = 'asha');
select customer.watch_call_phones();
select is(pg_temp.issue('asha'), 'signed_out', 'signed out of the app is a problem');
select throws_ok($$select pg_temp.sync('asha')$$, '28000', null, '... and that phone can hand nothing over');
-- The same phone, now the clerk's: the seller's calls in its history are not the clerk's.
insert into user_permission_overrides(tenant_id, user_profile_id, permission_key, effect) values (pg_temp.fid('tenant'), pg_temp.fid('p_clerk'), 'calls.phone_history', 'grant');
select pg_temp.register('clerk');
update push_devices set created_at = now() - interval '1 hour', revoked_at = now() - interval '3 minutes' where id = (select id from device where who = 'asha');
update push_devices set created_at = now() - interval '3 minutes' where id = (select id from device where who = 'clerk');
select is(pg_temp.sync('clerk', jsonb_build_array(pg_temp.call('l-92', '+919820065790', '20 minutes'), pg_temp.call('l-93', '+919820065790', '1 minute')),
    jsonb_build_array(pg_temp.listed('l-92', '+919820065790', '20 minutes'), pg_temp.listed('l-93', '+919820065790', '1 minute'))) - 'take' - 'reason',
  '{"need":[],"results":[{"entry_id":"l-92","ok":true,"action":"dropped","reason":"other_person"},{"entry_id":"l-93","ok":true,"action":"done","reason":null}]}'::jsonb, 'calls from before the next person signed in on the phone are not theirs');
select pg_temp.register('asha');
select is(customer.phone_was_anothers('11111111-1111-4111-8111-111111111111', pg_temp.fid('p_asha'), now() - interval '20 minutes')::text || customer.phone_was_anothers('11111111-1111-4111-8111-111111111111', pg_temp.fid('p_asha'), now() - interval '1 minute'),
  'falsetrue', '... and signed in again, her own calls from before are still hers');
select customer.watch_call_phones();
select is(pg_temp.issue('asha'), null, 'an app that has not said anything yet is given a day');
update push_devices set last_pulled_at = now() where id = (select id from device where who = 'asha');
update customer.call_phone_sync set first_sync_at = now() - interval '25 hours' where tenant_id = pg_temp.fid('tenant');
select customer.watch_call_phones();
select is(pg_temp.issue('asha'), 'old_app', '... then an app that only asks for alerts needs its update');
select ok(pg_temp.alerts() >= 5, 'each new problem was told');

-- ------------------------------------------------------------------ who sees them
select pg_temp.sign_in('boss');
set local role authenticated;
select is((select string_agg((x ->> 'name') || ':' || (x ->> 'kind') || ':' || (x ->> 'department'), ', ') from jsonb_array_elements(calls_phone_problems_v1()) x), 'ZZQASHA SELLER:old_app:Sales', 'the Super Admin sees who and why');
select is((select (x ->> 'place') || '|' || coalesce(x ->> 'issue', '-') || '|' || coalesce(x ->> 'missing_calls', '-') || '|' || (x ->> 'battery') from jsonb_array_elements(calls_team_phones()) x where x ->> 'name' = 'ZZQBINA SELLER'), 'app|-|0|true', 'Team > Phones knows a phone that only ran in the background');
select isnt((select x ->> 'status' from jsonb_array_elements(calls_team_phones()) x where x ->> 'name' = 'ZZQASHA SELLER'), 'no_right', 'a seller chosen for call history is no longer without the right');
reset role;
select pg_temp.sign_in('asha');
set local role authenticated;
select throws_ok($$select calls_phone_problems_v1()$$, '42501', null, 'a seller cannot see the list');
reset role;

-- ------------------------------------------------------------------ switches
select pg_temp.sign_out();
insert into tenant_section_controls(tenant_id, section_availability) values (pg_temp.fid('tenant'), '{"calls": false}') on conflict (tenant_id) do update set section_availability = excluded.section_availability;
select is(pg_temp.sync('bina', jsonb_build_array(pg_temp.call('l-50', '+919820065792', '2 minutes'))) ->> 'reason', 'calls_off', 'with Calls switched off nothing is taken');
select is(pg_temp.calls('bina'), 1, '... the call waits on the phone');
select is(pg_temp.issue('bina'), null, '... and nobody is troubled');
update tenant_section_controls set section_availability = '{}' where tenant_id = pg_temp.fid('tenant');
-- "Check in first" closes the section to a person before their check-in, not to their phone.
insert into attendance.check_in_lock(tenant_id, is_on) values (pg_temp.fid('tenant'), true) on conflict (tenant_id) do update set is_on = true;
insert into attendance.people(user_profile_id, tenant_id, check_mode) values (pg_temp.fid('p_bina'), pg_temp.fid('tenant'), 'anywhere');
select pg_temp.sign_in('bina');
select is(public.module_accessible('calls', false), false, 'before the check-in the section is closed to the person');
select pg_temp.sign_out();
select is(pg_temp.sync('bina', jsonb_build_array(pg_temp.call('l-50', '+919820065792', '2 minutes'))) #>> '{results,0,ok}', 'true', 'calls before the check-in come in too');
update user_profiles set account_status = 'suspended' where id = pg_temp.fid('p_bina');
select throws_ok($$select pg_temp.sync('bina')$$, '28000', null, 'a suspended person''s phone is refused');
select * from finish();
rollback;
