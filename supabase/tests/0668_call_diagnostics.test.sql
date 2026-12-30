-- 0668: Call Diagnostics: what is kept about a phone, a person's own phone, and every phone for the people who review calls (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; m uuid; d_crm uuid; d_hr uuid; d_b uuid; v_auth uuid; v_id uuid; v_n uuid; p record;
begin
  insert into tenants(name, slug) values ('0668 test', 'calls-0668') returning id into t;
  insert into tenants(name, slug) values ('0668 other', 'calls-0668-b') returning id into t2;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK668') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 668', 'S0668', m) returning id into b;
  insert into branches(tenant_id, name, code) values (t2, 'Zzq Other 668', 'S0668B') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Telecalling', 'D0668C') returning id into d_crm;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'People', 'D0668H') returning id into d_hr;
  insert into departments(tenant_id, branch_id, name, code) values (t2, b2, 'Other', 'D0668B') returning id into d_b;
  insert into department_permission_overrides(tenant_id, department_id, permission_key, effect) values
    (t, d_crm, 'calls.phone_history', 'grant'), (t, d_crm, 'calls.view', 'grant'), (t, d_crm, 'crm.make_calls', 'deny'), (t, d_hr, 'calls.view', 'grant'), (t, d_hr, 'calls.phone_history', 'deny'), (t, d_hr, 'crm.make_calls', 'deny');
  for p in select * from (values ('riya', 'staff', d_crm, 'ZZQRIYA CALLER', '9820066801', '9720066801', t, b), ('nina', 'staff', d_crm, 'ZZQNINA CALLER', '9820066802', null, t, b),
      ('hema', 'staff', d_hr, 'ZZQHEMA PEOPLE', '9820066803', '9720066803', t, b), ('boss', 'super_admin', d_hr, 'ZZQ BOSS', '9820066809', null, t, b),
      ('alien', 'super_admin', d_b, 'ZZQ ALIEN', '9820066808', null, t2, b2)) as x(name, role, dept, full_name, mobile, office, ten, br) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0668@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile, official_mobile, week_off)
    values (p.ten, v_auth, p.br, p.dept, p.full_name, 'E0668-' || p.name, p.name || '-0668@test.local', p.role::user_role, 'active', 'active', true, p.mobile, p.office, '{}') returning id into v_id;
    insert into fx values (p.name, v_auth), ('p_' || p.name, v_id);
  end loop;
  insert into official_numbers (tenant_id, phone, belongs_to, label) values (t, '9720066899', 'team', 'Front desk') returning id into v_n;
  insert into fx values ('tenant', t), ('desk', v_n);
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql security definer as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.sign_out() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true) $$;
create temp table device(who text primary key, id uuid, secret text);
create function pg_temp.register(p_who text, p_phone text, p_as text default null) returns void language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r jsonb;
begin
  perform pg_temp.sign_in(p_who); r := register_push_device_v1(p_phone);
  insert into device values (coalesce(p_as, p_who), (r ->> 'device_id')::uuid, r ->> 'secret'); perform pg_temp.sign_out();
end $$;
create function pg_temp.sync(p_who text, p_status jsonb, p_entries jsonb default '[]') returns jsonb language sql security definer as $$
  select public.calls_phone_sync_v1(d.id, d.secret, '{"app":7,"call_log":true,"logging":true,"battery":true,"waiting":0}'::jsonb || p_status, p_entries) from device d where d.who = p_who $$;
create function pg_temp.facts() returns jsonb language sql immutable as $$ select '{
  "android":"15","sdk":35,"maker":"samsung","model":"SM-A356E","app":"1.0.31","bridge":8,"answered_ms":42,
  "permissions":{"call":"granted","phone_state":"granted","phone_numbers":"not_asked","call_log":"granted","recordings":"blocked","contacts":"denied","notifications":"granted","camera":"granted"},
  "access":{"notifications":true,"overlay":false},"sim":"ready","sims":2,"dialer":"samsung","logging":true,"service":{"registered":true,"running":false},
  "background":{"unrestricted":false,"power_save":false,"restricted":true,"bucket":"rare"},
  "sync":{"on":true,"ok_at":1798620000000,"error":"no_network","error_at":1798623600000,"waiting":3},"recorder":{"state":"unknown","found_at":null},
  "error":{"code":"no_answer","kind":"calls.status","at":1798623600000}}'::jsonb $$;
create function pg_temp.device_id(p_who text) returns uuid language sql security definer as $$ select id from device where who = p_who $$;
create function pg_temp.kept(p_who text) returns jsonb language sql security definer as $$ select facts from customer.call_phones where user_profile_id = pg_temp.fid('p_' || p_who) and facts is not null $$;
create function pg_temp.row_of(p_who text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.calls_diagnostics_v1()) x where x ->> 'person_id' = pg_temp.fid('p_' || p_who)::text $$;
grant select on fx to authenticated;
select pg_temp.sign_out();

-- ------------------------------------------------------------------ closed to everyone else
set local role anon;
select throws_ok($$select calls_diagnostics_v1()$$, '42501', null, 'nobody signed in: the phones are closed');
select throws_ok($$select calls_my_phone_v1()$$, '42501', null, '... the own phone too');
select throws_ok($$select calls_phone_facts_v1(gen_random_uuid(), '{}')$$, '42501', null, '... and nothing can be told');
reset role;
select pg_temp.sign_in('riya'); set local role authenticated;
select throws_ok($$select calls_diagnostics_v1()$$, '42501', null, 'a caller does not see the phones of others');
select throws_ok($$select * from customer.call_phones$$, '42501', null, 'the table is closed');
select throws_ok($$select customer.phone_facts('{}')$$, '42501', null, '... and the functions behind it');
reset role; select pg_temp.sign_out();

-- ------------------------------------------------------------------ what a phone may tell
select pg_temp.register('riya', '11111111-1111-4111-8111-111111111168');
select pg_temp.register('hema', '22222222-2222-4222-8222-222222222268');
select pg_temp.sign_in('riya'); set local role authenticated;
select is(calls_phone_facts_v1('aaaaaaaa-1111-4111-8111-111111111168', pg_temp.facts()), false, 'a phone the page has not named yet is not made up');
select calls_phone_seen('aaaaaaaa-1111-4111-8111-111111111168', 'android_app', 8, '{"calls":true}');
select is(calls_phone_facts_v1('aaaaaaaa-1111-4111-8111-111111111168', pg_temp.facts(), pg_temp.device_id('riya')), true, 'the named phone is told about');
select throws_ok($$select calls_phone_facts_v1('aaaaaaaa-1111-4111-8111-111111111168', '[]')$$, '22023', null, 'only an object');
select throws_ok($$select calls_phone_facts_v1('aaaaaaaa-1111-4111-8111-111111111168', jsonb_build_object('model', repeat('x', 9000)))$$, '22023', null, '... and a short one');
reset role;
select is(pg_temp.kept('riya') #>> '{model}', 'SM-A356E', 'the model is kept');
select is(pg_temp.kept('riya') #>> '{permissions,recordings}', 'blocked', 'refused for good is told from refused');
select is(pg_temp.kept('riya') #>> '{permissions,camera}', null, 'a permission that is not on the list is not kept');
select is(pg_temp.kept('riya') #>> '{background,bucket}', 'rare', 'how far the phone put JewelOS to sleep');
select is((pg_temp.kept('riya') #>> '{sync,ok_at}')::timestamptz, to_timestamp(1798620000), 'times are times');
select is((select push_device_id from customer.call_phones where user_profile_id = pg_temp.fid('p_riya')), pg_temp.device_id('riya'), 'joined to the app''s registration');

-- Numbers, names, addresses and secrets have no place to go.
set local role authenticated;
select calls_phone_facts_v1('aaaaaaaa-1111-4111-8111-111111111168', pg_temp.facts() || '{"model":"9820066801","maker":"+919820066801","app":"https://x.test/?token=abc","number":"9820066801","secret":"s","recording":"/storage/Call/9820066801.m4a",
  "sim":"9820066801","error":{"code":"Failed for +919820066801","kind":"calls.dial"},"sync":{"on":true,"error":"key (phone)=(919820066801)","waiting":"9820066801"}}');
reset role;
select unalike(pg_temp.kept('riya')::text, '%66801%', 'no number gets into what is kept');
select is(pg_temp.kept('riya') ?| array['number', 'secret', 'recording', 'error', 'model', 'maker', 'app'], false, '... and nothing unlisted or unreadable');
select is((select push_device_id from customer.call_phones where user_profile_id = pg_temp.fid('p_riya')), null, 'without its registration the phone is not joined to one');
set local role authenticated;
select calls_phone_facts_v1('aaaaaaaa-1111-4111-8111-111111111168', pg_temp.facts(), pg_temp.device_id('hema'));
reset role;
select is((select push_device_id from customer.call_phones where user_profile_id = pg_temp.fid('p_riya')), null, 'another person''s registration is not taken');
set local role authenticated;
select calls_phone_facts_v1('aaaaaaaa-1111-4111-8111-111111111168', pg_temp.facts(), pg_temp.device_id('riya'));

-- ------------------------------------------------------------------ the own phone
select is(calls_my_phone_v1() ->> 'synced_at', null, 'allowed on the phone, but nothing has arrived: it says so');
select is(calls_my_phone_v1() -> 'can_call', 'false'::jsonb, 'whose calls are taken and who may call are two things');
select is(calls_my_phone_v1() ->> 'history', 'ok', '... her phone''s calls are taken');
select is(calls_my_phone_v1() -> 'registered', 'true'::jsonb, '... and the phone is registered');
reset role; select pg_temp.sign_out();
select is(pg_temp.sync('riya', '{"waiting":2,"battery":false}') -> 'take', 'true'::jsonb, 'the phone hands over');
select pg_temp.sign_in('riya'); set local role authenticated;
select isnt(calls_my_phone_v1() ->> 'synced_at', null, 'now it has arrived');
select is(calls_my_phone_v1() -> 'waiting', '2'::jsonb, '... and what still waits');
select is(calls_my_phone_v1() ->> 'problem', null, '... without a problem');
reset role; select pg_temp.sign_out();
select pg_temp.sync('riya', '{"call_log":false}');
select pg_temp.sign_in('riya'); set local role authenticated;
select is(calls_my_phone_v1() ->> 'problem', 'not_allowed', 'call history taken away in Android''s settings is a problem at once');
reset role; select pg_temp.sign_out();

-- ------------------------------------------------------------------ every phone, for the people who review calls
select pg_temp.sign_in('boss'); set local role authenticated;
select is(jsonb_array_length(calls_diagnostics_v1()), 2, 'everyone with the app, once for each phone');
select is(calls_diagnostics_v1() -> 0 ->> 'name', 'ZZQRIYA CALLER', 'the phone with a problem comes first');
select is(pg_temp.row_of('riya') ->> 'problem', 'not_allowed', '... with what is wrong');
select is(pg_temp.row_of('riya') #>> '{facts,model}', 'SM-A356E', '... which phone it is');
select is(pg_temp.row_of('riya') #>> '{sync,call_log}', 'false', '... and its newest word');
select is(pg_temp.row_of('riya') -> 'can_open' || (pg_temp.row_of('riya') -> 'can_call') || (pg_temp.row_of('riya') -> 'registered'), '[true, false, true]'::jsonb, 'what JewelOS allows the person');
select is(pg_temp.row_of('hema') -> 'facts', 'null'::jsonb, 'a phone that has told nothing yet is listed all the same');
select is(pg_temp.row_of('hema') ->> 'history', 'off', '... with whose calls are not taken');
select is(pg_temp.row_of('nina'), null, 'somebody without the app is not');
select unalike(calls_diagnostics_v1()::text, '%2006680%', 'no number in the answer');
select unalike(calls_diagnostics_v1()::text, '%7200668%', '... the office number neither');
reset role; select pg_temp.sign_out();
update customer.call_phone_sync set failed_calls = 2, failing_since = now(), last_error = 'duplicate key (phone)=(919820099999)' where user_profile_id = pg_temp.fid('p_riya');
select pg_temp.sign_in('boss'); set local role authenticated;
select is(pg_temp.row_of('riya') #>> '{sync,refused}', '2', 'how many calls were refused');
select unalike(calls_diagnostics_v1()::text, '%99999%', '... never the text of the error, which can name a number');
reset role; select pg_temp.sign_out();
select pg_temp.sign_in('alien'); set local role authenticated;
select is(calls_diagnostics_v1(), '[]'::jsonb, 'another company sees none of them');
reset role; select pg_temp.sign_out();

-- Signed out on the phone: still listed, and it says so.
update public.push_devices set revoked_at = now() where id = pg_temp.device_id('riya');
select pg_temp.sign_in('boss'); set local role authenticated;
select is(pg_temp.row_of('riya') -> 'registered', 'false'::jsonb, 'a phone that was signed out is listed as not registered');
reset role; select pg_temp.sign_out();

-- ------------------------------------------------------------------ Developer Mode
select is((select parent from feature_registry() where id = 'calls.diagnostics'), 'calls', 'a switch of its own');
select pg_temp.sign_in('hema'); set local role authenticated;
select throws_ok($$select calls_diagnostics_v1()$$, '42501', null, 'without the permission to review calls it stays closed');
reset role; select pg_temp.sign_out();
insert into department_permission_overrides(tenant_id, department_id, permission_key, effect) select tenant_id, department_id, 'crm.review_calls', 'grant' from user_profiles where id = pg_temp.fid('p_hema');
select pg_temp.sign_in('hema'); set local role authenticated;
select ok(jsonb_array_length(calls_diagnostics_v1()) >= 1, 'given it, a manager sees the phones');
reset role; select pg_temp.sign_out();
insert into public.tenant_section_controls (tenant_id, feature_availability) values (pg_temp.fid('tenant'), '{"calls.diagnostics": false}') on conflict (tenant_id) do update set feature_availability = excluded.feature_availability;
select pg_temp.sign_in('hema'); set local role authenticated;
select throws_ok($$select calls_diagnostics_v1()$$, '42501', 'This part of the app is currently unavailable', 'switched off, it is closed on the server too');
select lives_ok($$select calls_my_phone_v1()$$, '... the own phone''s check is not part of it');
reset role; select pg_temp.sign_out();

select * from finish();
rollback;
