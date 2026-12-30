-- 0665: calls only from official numbers, checked by the SIM; the pop-up once a day (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; m uuid; d_crm uuid; d_hr uuid; d_b uuid; v_auth uuid; v_id uuid; v_n uuid; p record;
begin
  insert into tenants(name, slug) values ('0665 test', 'calls-0665') returning id into t;
  insert into tenants(name, slug) values ('0665 other', 'calls-0665-b') returning id into t2;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK665') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 665', 'S0665', m) returning id into b;
  insert into branches(tenant_id, name, code) values (t2, 'Zzq Other 665', 'S0665B') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Telecalling', 'D0665C') returning id into d_crm;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'People', 'D0665H') returning id into d_hr;
  insert into departments(tenant_id, branch_id, name, code) values (t2, b2, 'Other', 'D0665B') returning id into d_b;
  insert into department_permission_overrides(tenant_id, department_id, permission_key, effect) values
    (t, d_crm, 'calls.phone_history', 'grant'), (t, d_crm, 'calls.view', 'grant'), (t, d_crm, 'crm.make_calls', 'deny'), (t, d_hr, 'calls.view', 'grant'), (t, d_hr, 'calls.phone_history', 'deny'), (t, d_hr, 'crm.make_calls', 'deny');
  for p in select * from (values ('riya', 'staff', d_crm, 'ZZQRIYA CALLER', '9820066501', '9720066501', t, b), ('nina', 'staff', d_crm, 'ZZQNINA CALLER', '9820066502', null, t, b),
      ('hema', 'staff', d_hr, 'ZZQHEMA PEOPLE', '9820066503', '9720066503', t, b), ('boss', 'super_admin', d_hr, 'ZZQ BOSS', '9820066509', null, t, b),
      ('alien', 'super_admin', d_b, 'ZZQ ALIEN', '9820066508', null, t2, b2)) as x(name, role, dept, full_name, mobile, office, ten, br) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0665@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile, official_mobile, week_off)
    values (p.ten, v_auth, p.br, p.dept, p.full_name, 'E0665-' || p.name, p.name || '-0665@test.local', p.role::user_role, 'active', 'active', true, p.mobile, p.office, '{}') returning id into v_id;
    insert into fx values (p.name, v_auth), ('p_' || p.name, v_id);
  end loop;
  insert into official_numbers (tenant_id, phone, belongs_to, label) values (t, '9720066599', 'team', 'Front desk') returning id into v_n;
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
create function pg_temp.call(p_entry text, p_phone text, p_sim text default null) returns jsonb language sql as $$
  select jsonb_build_object('entry_id', p_entry, 'direction', 'outbound', 'phone', p_phone, 'started_at', now() - interval '20 minutes', 'ended_at', now() - interval '19 minutes', 'duration_seconds', 60, 'answered', true) || case when p_sim is null then '{}'::jsonb else jsonb_build_object('sim', p_sim) end $$;
create function pg_temp.sim(p_n integer) returns text language sql immutable as $$ select lpad(p_n::text, 24, 'a') $$;
create function pg_temp.sims(variadic p text[]) returns jsonb language sql as $$ -- 'n' or 'n:number'
  select jsonb_build_object('sims', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('key', pg_temp.sim(split_part(x, ':', 1)::int), 'label', 'SIM ' || split_part(x, ':', 1), 'number', nullif(split_part(x, ':', 2), '')))) from unnest(p) x)) $$;
create function pg_temp.kept(p_who text) returns text language sql security definer as $$ select coalesce(string_agg(phone, ',' order by phone), '') from customer.calls_all where staff_user_id = pg_temp.fid('p_' || p_who) $$;
create function pg_temp.issue(p_who text) returns text language sql security definer as $$ select max(kind) from customer.call_phone_issues where user_profile_id = pg_temp.fid('p_' || p_who) and closed_at is null $$;
grant execute on function pg_temp.sim(integer), pg_temp.sims(text[]) to authenticated;
select pg_temp.sign_out();

-- ------------------------------------------------------------------ who may change the rule
set local role anon;
select throws_ok($$select calls_log_rule_v1()$$, '42501', null, 'nobody signed in: the rule is closed');
select throws_ok($$select calls_log_rule_save_v1('official_number')$$, '42501', null, '... and cannot be changed');
select throws_ok($$select calls_sims_v1('[]')$$, '42501', null, '... nor a SIM chosen');
select throws_ok($$select calls_phone_daily_alert_v1()$$, '42501', null, '... nor the pop-up read');
reset role;
select pg_temp.sign_in('riya'); set local role authenticated;
select throws_ok($$select calls_log_rule_v1()$$, '42501', null, 'staff do not see the rule');
select throws_ok($$select calls_log_rule_save_v1('official_number')$$, '42501', null, '... or change it');
select throws_ok($$select calls_log_number_save_v1('9720066501', false)$$, '42501', null, '... or a number''s switch');
select throws_ok($$select calls_phone_daily_alert_v1()$$, '42501', null, '... or get the pop-up');
select throws_ok($$select * from customer.call_sims$$, '42501', null, 'the tables are closed');
select throws_ok($$select customer.call_sims_seen(gen_random_uuid(), '[]')$$, '42501', null, '... and the functions behind them');
reset role; select pg_temp.sign_out();

-- ------------------------------------------------------------------ as before, until somebody changes it
select pg_temp.register('riya', '11111111-1111-4111-8111-111111111165');
select is(pg_temp.sync('riya', '{"app":6}', jsonb_build_array(pg_temp.call('l-1', '9820066600'))) - 'need', '{"take":true,"reason":null,"results":[{"entry_id":"l-1","ok":true,"action":"done","reason":null}]}'::jsonb, 'by designation, app 6: a chosen person''s call is taken as before');
select is(pg_temp.sync('riya', pg_temp.sims('1:9820066501'), jsonb_build_array(pg_temp.call('l-2', '9820066601', pg_temp.sim(1)))) #>> '{results,0,action}', 'done', '... and app 7''s, whatever its SIM');
select pg_temp.sign_in('nina');
select is(calls_phone_history_status() ->> 'status', 'no_office_number', 'chosen without a number: told so, as before');
select pg_temp.sign_in('hema');
select is(calls_phone_history_status() ->> 'status', 'off', 'not chosen: off');
select is(calls_sims_v1('[]'), '{"sims":{},"numbers":[]}'::jsonb, 'nobody is asked about SIMs');
select pg_temp.sign_out();
select customer.watch_call_phone(pg_temp.fid('p_riya'));

-- ------------------------------------------------------------------ switched to official numbers
select pg_temp.sign_in('boss'); set local role authenticated;
select throws_ok($$select calls_log_rule_save_v1('everybody')$$, '22023', null, 'an unknown rule is refused');
select lives_ok($$select calls_log_rule_save_v1('official_number')$$, 'the Super Admin chooses official numbers');
reset role;
select is((select action || '|' || (new_value ->> 'rule') from audit_logs where tenant_id = pg_temp.fid('tenant') and action = 'calls_log_rule_changed'), 'calls_log_rule_changed|official_number', 'the change is in the audit log');
select pg_temp.sign_in('alien');
select is(calls_log_rule_v1() ->> 'rule', 'designation', 'another company keeps its own rule');
select is(calls_log_rule_v1() -> 'numbers', '[]'::jsonb, '... and does not see these numbers');
select throws_ok($$select calls_log_number_save_v1('9720066501', false)$$, '22023', null, '... or switch them');
select pg_temp.sign_out();

select is(pg_temp.sync('riya', '{"app":6}', jsonb_build_array(pg_temp.call('l-3', '9820066602'))) ->> 'reason', 'old_app', 'an app that cannot name the SIM hands nothing over');
select is(pg_temp.issue('riya'), 'old_app', '... and the Super Admin is told');
select is(pg_temp.sync('riya', pg_temp.sims('1:+91 97200 66501', '2:9820066501'), jsonb_build_array(pg_temp.call('l-3', '9820066602', pg_temp.sim(1)), pg_temp.call('l-4', '9820066603', pg_temp.sim(2)), pg_temp.call('l-5', '9820066604'), pg_temp.call('l-6', '9820066605', pg_temp.sim(9)))) - 'need',
  jsonb_build_object('take', true, 'reason', null, 'rule', 'official_number', 'sims', jsonb_build_object(pg_temp.sim(1), true, pg_temp.sim(2), false), 'results', jsonb_build_array(
    '{"entry_id":"l-3","ok":true,"action":"done","reason":null}'::jsonb, '{"entry_id":"l-4","ok":true,"action":"dropped","reason":"not_office_sim"}'::jsonb,
    '{"entry_id":"l-5","ok":true,"action":"dropped","reason":"not_office_sim"}'::jsonb, '{"entry_id":"l-6","ok":true,"action":"dropped","reason":"not_office_sim"}'::jsonb)),
  'two SIMs: only the call on the official SIM is taken; the personal SIM, no SIM and an unknown SIM are refused');
select is(pg_temp.kept('riya'), '919820066600,919820066601,919820066602', '... and only that one is kept');
select is(pg_temp.issue('riya'), null, '... with nothing to tell');
select is((select string_agg(phone, ',' order by sim_key) from customer.call_sims where user_profile_id = pg_temp.fid('p_riya')), '919720066501,other', 'a personal SIM''s number is not kept');
select pg_temp.sign_in('riya');
select is(crm_v1_call_report(jsonb_build_array(pg_temp.call('l-7', '9820066606', pg_temp.sim(2)), pg_temp.call('l-8', '9820066607', pg_temp.sim(1)))) -> 'results' #>> '{0,reason}', 'not_office_sim', 'the page is held to the same rule');
select is(crm_v1_call_report_whatsapp(jsonb_build_array(pg_temp.call('w-1', '9820066608', pg_temp.sim(2)))) #>> '{results,0,reason}', 'not_office_sim', '... for WhatsApp too');
select is(pg_temp.kept('riya'), '919820066600,919820066601,919820066602,919820066607', '... and keeps the official SIM''s call');
select pg_temp.sign_out();

-- ------------------------------------------------------------------ a SIM that does not tell its number
select pg_temp.register('hema', '22222222-2222-4222-8222-222222222265');
select is(pg_temp.sync('hema', pg_temp.sims('3', '4'), jsonb_build_array(pg_temp.call('l-1', '9820066610', pg_temp.sim(3)))) - 'need' - 'results', jsonb_build_object('take', false, 'reason', 'no_office_sim', 'rule', 'official_number', 'sims', jsonb_build_object(pg_temp.sim(3), null, pg_temp.sim(4), null)),
  'any department counts under official numbers, but nothing is taken before the SIM is known');
select is(pg_temp.kept('hema'), '', '... and nothing kept');
select is(pg_temp.issue('hema'), 'sim_not_chosen', '... which is told');
select pg_temp.sign_in('hema'); set local role authenticated;
select is(calls_phone_history_status(), '{"rule":"official_number","status":"on","office_number":"••••••6503"}'::jsonb, 'her page knows the rule and the last digits of her number');
select is(calls_sims_v1(pg_temp.sims('3', '4') -> 'sims') -> 'numbers', jsonb_build_array(jsonb_build_object('id', md5('919720066503'), 'number', '••••••6503')), 'she is asked which SIM has it');
select throws_ok(format($$select calls_sims_v1(%L, %L)$$, pg_temp.sims('3', '4') -> 'sims', jsonb_build_object(pg_temp.sim(3), md5('919720066501'))), '22023', null, 'she cannot claim a colleague''s number');
select throws_ok(format($$select calls_sims_v1(%L, %L)$$, pg_temp.sims('3') -> 'sims', jsonb_build_object(pg_temp.sim(4), md5('919720066503'))), '22023', null, '... or choose a SIM that is not in the phone');
select throws_ok($$select calls_sims_v1('[{"key":"x"}]')$$, '22023', null, 'an unreadable list is refused');
select is(calls_sims_v1(pg_temp.sims('3', '4') -> 'sims', jsonb_build_object(pg_temp.sim(3), md5('919720066503'), pg_temp.sim(4), null)) -> 'sims', jsonb_build_object(pg_temp.sim(3), true, pg_temp.sim(4), false), 'she chooses once');
reset role; select pg_temp.sign_out();
select is(pg_temp.sync('hema', pg_temp.sims('3', '4'), jsonb_build_array(pg_temp.call('l-1', '9820066610', pg_temp.sim(3)), pg_temp.call('l-2', '9820066611', pg_temp.sim(4)))) ->> 'take', 'true', 'then her phone''s calls are taken');
select is(pg_temp.kept('hema'), '919820066610', '... the official SIM''s only');
select is(pg_temp.issue('hema'), null, '... and the problem is over');

-- The same person checks in from her own phone: no calls from it, and no complaint about it.
select pg_temp.register('hema', '33333333-3333-4333-8333-333333333365', 'hema2');
select is(pg_temp.sync('hema2', pg_temp.sims('5:9820066503') || '{"call_log":false}', jsonb_build_array(pg_temp.call('l-9', '9820066612', pg_temp.sim(5)))) ->> 'reason', 'no_office_sim', 'a personal phone hands nothing over');
select is(pg_temp.kept('hema') || coalesce(pg_temp.issue('hema'), ''), '919820066610', '... keeps nothing and is no problem');

-- A SIM that tells its number is not up for choosing.
select pg_temp.sign_in('riya');
select is(calls_sims_v1(pg_temp.sims('2:9820066501') -> 'sims', jsonb_build_object(pg_temp.sim(2), md5('919720066501'))) -> 'sims' -> pg_temp.sim(2), 'false'::jsonb, 'a personal SIM cannot be called official');

-- ------------------------------------------------------------------ each number's switch
select pg_temp.sign_in('boss');
select is((select n -> 'users' from jsonb_array_elements(calls_log_rule_v1() -> 'numbers') n where n ->> 'phone' = '919720066503'), '[{"name": "ZZQHEMA PEOPLE", "state": "chosen"}]'::jsonb, 'Settings says the SIM was chosen by hand');
select is((select n ->> 'owner' || (n ->> 'on') || (n ->> 'users') from jsonb_array_elements(calls_log_rule_v1() -> 'numbers') n where n ->> 'phone' = '919720066599'), 'Front desktrue[]', '... and that nobody uses the front desk''s number yet');
select throws_ok($$select calls_log_number_save_v1('9820066501', true)$$, '22023', null, 'a personal number has no switch');
select calls_log_number_save_v1('97200 66503', false);
select pg_temp.sign_out();
select is(pg_temp.sync('hema', pg_temp.sims('3', '4'), jsonb_build_array(pg_temp.call('l-3', '9820066613', pg_temp.sim(3)))) ->> 'reason', 'phone_history_off', 'a number switched off: its calls are not taken');
select pg_temp.sign_in('boss');
select calls_log_number_save_v1('9720066503', true);
select calls_log_number_save_v1('9720066503', null, true);
select pg_temp.sign_out();
select is(pg_temp.sync('hema', pg_temp.sims('3', '4')) #>> array['sims', pg_temp.sim(3)], null, '"Ask again": the SIM is open once more');
select is(pg_temp.issue('hema'), 'sim_not_chosen', '... and she is waited for');
update official_numbers set belongs_to = 'team' where id = pg_temp.fid('desk');
insert into official_number_users (tenant_id, number_id, user_profile_id) values (pg_temp.fid('tenant'), pg_temp.fid('desk'), pg_temp.fid('p_nina'));
select is(customer.phone_history_state(pg_temp.fid('p_nina')), 'ok', 'somebody named for a shared number counts');
select is(customer.phone_history_state(pg_temp.fid('p_boss')), 'off', 'somebody without a number does not, whatever they may do');
select pg_temp.sign_in('boss');
select is((select string_agg(x ->> 'name' || '=' || (x ->> 'status'), ', ' order by x ->> 'name') from jsonb_array_elements(calls_team_phones()) x), 'ZZQ BOSS=not_chosen, ZZQHEMA PEOPLE=sim_not_chosen, ZZQNINA CALLER=not_seen, ZZQRIYA CALLER=ready', 'Team > Phones says the same');

-- ------------------------------------------------------------------ the pop-up: once a day
select is(jsonb_array_length(calls_phone_daily_alert_v1()), 1, 'the first opening of the day shows who has a problem');
select is(calls_phone_daily_alert_v1(), '[]'::jsonb, 'the next one, on any device, shows nothing');
select is(jsonb_array_length(calls_phone_problems_v1()), 1, '... though the problem is still there');
update customer.call_phone_alert_days set shown_on = shown_on - 1 where user_profile_id = pg_temp.fid('p_boss');
select is(jsonb_array_length(calls_phone_daily_alert_v1()), 1, 'tomorrow it is shown once more');

-- ------------------------------------------------------------------ and back
select calls_log_rule_save_v1('designation');
select is(customer.phone_history_state(pg_temp.fid('p_hema')) || customer.phone_history_state(pg_temp.fid('p_riya')), 'offok', 'back to designation: the permission decides again');
select * from finish();
rollback;
