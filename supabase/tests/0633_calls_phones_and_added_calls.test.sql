-- 0633: whose phone hands over its calls, and calls added by hand (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(41);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0633 test', 'calls-0633') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK633') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 633', 'S0633', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Zzq CRM 633', 'D0633C') returning id into d;
  -- office: an office phone; nooffice: none; same: the office number is their personal number.
  for p in select * from (values
      ('office', 'crm', 'Zzq Office Caller', '9820063390', '+91 97000 63390'),
      ('nooffice', 'crm', 'Zzq Personal Only', '9820063391', null),
      ('same', 'crm', 'Zzq Same Number', '9820063392', '09820063392'),
      ('iphone', 'crm', 'Zzq Iphone Caller', '9820061693', '9700061693'),
      ('quiet', 'crm', 'Zzq Quiet Caller', '9820061694', '9700061694'),
      ('boss', 'super_admin', 'Zzq Sanket Boss', '9820063399', '9700063399')) as x(name, role, full_name, mobile, office) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0633@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile, official_mobile)
    values (t, v_auth, b, d, p.full_name, 'E0633-' || p.name, p.name || '-0633@test.local', p.role::user_role, 'active', 'active', true, p.mobile, p.office) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  insert into fx values ('tenant', t), ('mumbai', m);
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
select set_config('customer.book', 'main', true);
create temp table r(label text primary key, value jsonb);
create function pg_temp.row_of(p_label text, p_entry text) returns jsonb language sql as $$
  select x from r, jsonb_array_elements(value -> 'results') x where label = p_label and x ->> 'entry_id' = p_entry $$;
create function pg_temp.history(p_entry text, p_phone text) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('entry_id', p_entry, 'direction', 'inbound', 'phone', p_phone,
    'started_at', now() - interval '5 minutes', 'duration_seconds', 30, 'answered', true)) $$;


create function pg_temp.phone(p_who text) returns jsonb language sql as $$
  select x from r, jsonb_array_elements(value) x where label = 'team' and x ->> 'id' = pg_temp.fid('profile_' || p_who)::text $$;
create function pg_temp.team() returns void language plpgsql as $$ begin
  perform pg_temp.sign_in('boss'); delete from r where label = 'team'; insert into r select 'team', public.calls_team_phones(); end $$;

-- The table and the functions.
select ok(not has_table_privilege('authenticated', 'customer.call_phones', 'select') and not has_table_privilege('service_role', 'customer.call_phones', 'select'), 'nobody reads the table directly');
select ok((select relrowsecurity from pg_class where oid = 'customer.call_phones'::regclass), 'row level security is on');
select ok(not has_function_privilege('anon', 'public.calls_team_phones()', 'execute') and not has_function_privilege('anon', 'public.calls_phone_seen(uuid,text,integer,jsonb)', 'execute')
      and not has_function_privilege('anon', 'public.crm_v1_call_add(jsonb)', 'execute'), 'signed-out callers have none of them');
select ok(not has_function_privilege('authenticated', 'public.crm_call_add__v2(jsonb)', 'execute') and not has_function_privilege('authenticated', 'public.crm_call_report__v2(jsonb)', 'execute'), 'the bodies are not callable');

-- Who sees the team's phones.
select pg_temp.sign_in('office');
select throws_ok($$ select public.calls_team_phones() $$, '42501', null, 'without Review calls the team''s phones are refused');
select pg_temp.team();
select is(pg_temp.phone('office') ->> 'status', 'not_seen', 'a phone that never reported is not seen yet');
select is(pg_temp.phone('nooffice') ->> 'status', 'no_office_number', 'no office phone number in Users');
select is(pg_temp.phone('same') ->> 'status', 'same_as_personal', 'the office number is their personal number');

-- The app reports what the phone allows.
select pg_temp.sign_in('office');
select throws_ok($$ select public.calls_phone_seen(gen_random_uuid(), 'android_app', null, '{}') $$, '22023', null, 'the app must say its version');
select throws_ok($$ select public.calls_phone_seen(gen_random_uuid(), 'windows', null, '{}') $$, '22023', null, 'an unknown phone is refused');
select lives_ok($$ select public.calls_phone_seen('00000000-0000-4000-8000-000000000633', 'android_app', 5, '{"calls": true, "recordings": false, "whatsapp": true, "popup": true, "recorder": true, "secret": "x"}') $$, 'the app reports the phone');
select is((select setup from customer.call_phones where user_profile_id = pg_temp.fid('profile_office')), '{"calls": true, "recordings": false, "whatsapp": true, "popup": true, "recorder": true}'::jsonb, 'only the known steps are kept');
select pg_temp.team();
select is(pg_temp.phone('office') ->> 'status', 'partly', 'calls come, one step is missing');
select is(pg_temp.phone('office') -> 'missing', '["recordings"]'::jsonb, '... and which one');
select pg_temp.sign_in('office');
select public.calls_phone_seen('00000000-0000-4000-8000-000000000633', 'android_app', 5, '{"calls": true, "recordings": true, "whatsapp": true, "popup": true, "recorder": true}');
select pg_temp.team();
select is(pg_temp.phone('office') ->> 'status', 'ready', 'everything allowed is ready');
select is((select count(*)::int from customer.call_phones where user_profile_id = pg_temp.fid('profile_office')), 1, 'the same phone is one row');
select pg_temp.sign_in('office');
select public.calls_phone_seen('00000000-0000-4000-8000-000000000633', 'android_app', 5, '{"calls": false}');
select pg_temp.team();
select is(pg_temp.phone('office') ->> 'status', 'not_allowed', 'without call history permission nothing comes');
update customer.call_phones set app_version = 2;
select pg_temp.team();
select is(pg_temp.phone('office') ->> 'status', 'old_app', 'an old app has to be updated');
update customer.call_phones set app_version = 5, setup = '{"calls": true, "recordings": true, "whatsapp": true, "popup": true, "recorder": true}', last_seen_at = now() - interval '5 days';
select pg_temp.team();
select is(pg_temp.phone('office') ->> 'status', 'not_opened', 'a phone silent for days');
select pg_temp.sign_in('iphone');
select public.calls_phone_seen(gen_random_uuid(), 'iphone');
select pg_temp.team();
select is(pg_temp.phone('iphone') ->> 'status', 'iphone', 'an iPhone cannot hand over calls');
insert into customer.calls_all (tenant_id, phone, direction, staff_user_id, device_entry_id, status, book, from_phone, dialed_at)
values (pg_temp.fid('tenant'), '919820000697', 'inbound', pg_temp.fid('profile_quiet'), 'l-1697', 'ended', 'main', true, now() - interval '1 hour');
select pg_temp.team();
select is(pg_temp.phone('quiet') ->> 'status', 'ready', 'a phone whose calls came this week works, even before it reports');
select ok((select value::text from r where label = 'team') !~ '97000|98200', 'no phone number is returned');
insert into user_permission_overrides (tenant_id, user_profile_id, permission_key, effect) select pg_temp.fid('tenant'), pg_temp.fid('profile_quiet'), 'calls.phone_history', 'deny';
select pg_temp.team();
select is(pg_temp.phone('quiet') ->> 'status', 'not_chosen', 'not chosen for call history');
select is(pg_temp.phone('quiet') ->> 'last_call_at', null, '... and nothing about their calls is said');

-- Adding calls by hand, from any phone.
select pg_temp.sign_in('iphone');
insert into r select 'add', public.crm_v1_call_add(jsonb_build_array(
  jsonb_build_object('phone', '98200 00701', 'name', 'Zzq Added Client', 'kind', 'outgoing', 'channel', 'whatsapp', 'started_at', now() - interval '3 hours', 'duration_seconds', 240),
  jsonb_build_object('phone', '9820000702', 'kind', 'missed', 'started_at', now() - interval '2 hours', 'duration_seconds', 50)));
select is((select value from r where label = 'add'), '{"added": 2, "known": 0, "new_clients": 1}'::jsonb, 'two calls are added, one with a new client');
select is((select jsonb_build_object('c', channel, 'd', direction, 's', duration_seconds, 'a', answered, 'f', from_phone, 'i', interaction_id is not null, 'cl', client_id is not null) from customer.calls_all where phone = '919820000701'),
  '{"c": "whatsapp", "d": "outbound", "s": 240, "a": true, "f": false, "i": true, "cl": true}'::jsonb, 'the WhatsApp call has its length and is on the Timeline');
select is((select jsonb_build_object('d', direction, 's', duration_seconds, 'a', answered, 'cl', client_id) from customer.calls_all where phone = '919820000702'),
  '{"d": "inbound", "s": 0, "a": false, "cl": null}'::jsonb, 'a missed call has no talk time; a number alone is not made a client');
select is((public.crm_v1_call_log('{}', 0, 50) ->> 'total')::int, 2, 'both are in the person''s Call log, though the phone hands nothing over');
select is(public.crm_v1_call_add(jsonb_build_array(jsonb_build_object('phone', '9820000702', 'kind', 'missed', 'started_at', now() - interval '2 hours'))) ->> 'known', '1', 'the same call again is not added twice');
select is((select count(*)::int from audit_logs where action = 'crm_call_logged' and actor_user_id = pg_temp.fid('profile_iphone')), 2, 'each added call is audited');
select throws_ok($$ select public.crm_v1_call_add('[]') $$, '22023', null, 'nothing to add is refused');
select throws_ok($$ select public.crm_v1_call_add(jsonb_build_array(jsonb_build_object('phone', '12', 'kind', 'missed', 'started_at', now()))) $$, '22023', 'Call 1: type a valid mobile number', 'a bad number is named');
select throws_ok($$ select public.crm_v1_call_add(jsonb_build_array(jsonb_build_object('phone', '9820000703', 'kind', 'incoming', 'started_at', now() + interval '1 day'))) $$, '22023', null, 'a future call is refused');
select throws_ok($$ select public.crm_v1_call_add(jsonb_build_array(jsonb_build_object('phone', '9820000703', 'kind', 'incoming', 'started_at', now() - interval '40 days'))) $$, '22023', null, 'an old call is refused');
select throws_ok($$ select public.crm_v1_call_add(jsonb_build_array(jsonb_build_object('phone', '9820000703', 'kind', 'incoming', 'started_at', 'soon'))) $$, '22023', 'Call 1: choose the date and time', 'an unreadable time is refused');

-- A call just made answers with its record, so the form opens at once; an old one does not.
select pg_temp.sign_in('office');
select public.crm_v1_call_add(jsonb_build_array(jsonb_build_object('phone', '9820000704', 'name', 'Zzq Form Client', 'kind', 'missed', 'started_at', now() - interval '5 hours')));
insert into r select 'fast', public.crm_v1_call_report(jsonb_build_array(
  jsonb_build_object('entry_id', 'l-1701', 'direction', 'inbound', 'phone', '+919820000704', 'started_at', now() - interval '1 minute', 'duration_seconds', 30, 'answered', true),
  jsonb_build_object('entry_id', 'l-1702', 'direction', 'inbound', 'phone', '+919820000704', 'started_at', now() - interval '2 hours', 'duration_seconds', 30, 'answered', true)));
select is(pg_temp.row_of('fast', 'l-1701') -> 'call', (select public.crm_v1_call_get((pg_temp.row_of('fast', 'l-1701') ->> 'call_id')::uuid)), 'the answer carries the call as it would be loaded');
select is(jsonb_typeof(coalesce(pg_temp.row_of('fast', 'l-1702') -> 'call', 'null')), 'null', 'an older call does not');

-- Switched off for the person: the page still says where they use JewelOS (0650), their calls are not taken.
insert into user_permission_overrides (tenant_id, user_profile_id, permission_key, effect) select pg_temp.fid('tenant'), pg_temp.fid('profile_same'), 'crm.make_calls', 'deny';
select pg_temp.sign_in('same');
select lives_ok($$ select public.calls_phone_seen(gen_random_uuid(), 'iphone') $$, 'someone who may not make calls still says where they use JewelOS');
select throws_ok($$ select public.crm_v1_call_add(jsonb_build_array(jsonb_build_object('phone', '9820000705', 'kind', 'missed', 'started_at', now()))) $$, '42501', null, '... and adds nothing');
-- Switched off in Developer Mode, for someone given Review calls.
insert into user_permission_overrides (tenant_id, user_profile_id, permission_key, effect) select pg_temp.fid('tenant'), pg_temp.fid('profile_office'), 'crm.review_calls', 'grant';
select pg_temp.sign_in('office');
select lives_ok($$ select public.calls_team_phones() $$, 'given Review calls, the team''s phones are shown');
insert into tenant_section_controls (tenant_id, feature_availability) values (pg_temp.fid('tenant'), '{"calls.team": false}')
on conflict (tenant_id) do update set feature_availability = excluded.feature_availability;
select throws_ok($$ select public.calls_team_phones() $$, '42501', 'This part of the app is currently unavailable', 'with Team switched off it is refused');

select * from finish();
rollback;
