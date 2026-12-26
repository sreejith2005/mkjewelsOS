-- 0649: system role from Roles, every employee in Team > Phones, calls answer first, updates published by a Super Admin (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
create temp table fx(label text primary key, id uuid); grant all on fx to authenticated, anon;
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record; r uuid;
begin
  insert into tenants(name, slug) values ('0649 test', 'roles-0649') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK649') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Store 649', 'S0649', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Zzq Sales 649', 'D0649S') returning id into d;
  for p in select * from (values ('boss', 'super_admin', true, '9700064901'), ('boss2', 'super_admin', true, '9700064902'), ('admin', 'admin', true, '9700064903'),
      ('sales', 'staff', true, '9700064904'), ('web', 'staff', true, null), ('never', 'staff', true, null), ('off', 'staff', false, null), ('caller', 'admin', true, '9700064908')) as x(name, role, login, office) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0649@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile, official_mobile)
    values (t, v_auth, b, d, 'Zzq ' || p.name, 'E0649-' || p.name, p.name || '-0649@test.local', p.role::user_role, 'active', 'active', p.login, null, p.office) returning id into v_id;
    insert into fx values (p.name, v_auth), ('p_' || p.name, v_id);
  end loop;
  insert into custom_roles(tenant_id, name, base_role, created_by, updated_by) values (t, 'Zzq MIS', 'admin', (select id from fx where label = 'p_boss'), (select id from fx where label = 'p_boss')) returning id into r;
  insert into fx values ('tenant', t), ('mis', r);
end $$;
create function pg_temp.fid(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.act(p text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p), 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', pg_temp.fid(p)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.role_of(p text) returns text language sql security definer as $$ select user_role::text from public.user_profiles where id = pg_temp.fid('p_' || p) $$;
create function pg_temp.custom_of(p text) returns bigint language sql security definer as $$ select count(*) from public.user_custom_roles where user_profile_id = pg_temp.fid('p_' || p) $$;

-- ------------------------------------------------------------------ 1. roles
set local role authenticated;
select pg_temp.act('sales'); select throws_ok($$select set_user_system_role_with_audit(pg_temp.fid('p_never'), 'manager')$$, '42501', null, 'staff cannot change a role');
select pg_temp.act('admin'); select throws_ok($$select set_user_system_role_with_audit(pg_temp.fid('p_sales'), 'manager')$$, '42501', null, 'nor an Admin');
select pg_temp.act('boss');
select throws_ok($$select set_user_system_role_with_audit(pg_temp.fid('p_boss'), 'staff')$$, '42501', null, 'nor a Super Admin their own');
select throws_ok($$select set_user_system_role_with_audit(pg_temp.fid('p_sales'), 'crm')$$, '22023', null, 'the CRM role comes from the department');
select throws_ok($$select set_user_system_role_with_audit(gen_random_uuid(), 'staff')$$, '42501', null, 'an unknown person is refused');
select is(set_user_system_role_with_audit(pg_temp.fid('p_sales'), 'manager')::text, 'manager', 'a Super Admin makes someone a Manager');
select lives_ok($$select set_user_custom_role_with_audit(pg_temp.fid('p_admin'), pg_temp.fid('mis'))$$, 'an Admin has the company''s role MIS');
select is(set_user_system_role_with_audit(pg_temp.fid('p_admin'), 'admin')::text || pg_temp.custom_of('admin'), 'admin0', 'given Admin again, the company''s role goes');
select is(set_user_system_role_with_audit(pg_temp.fid('p_sales'), 'staff')::text || pg_temp.role_of('sales'), 'staffstaff', 'taken out, they are Staff');
reset role;
select ok((select count(*) from audit_logs where tenant_id = pg_temp.fid('tenant') and record_id = pg_temp.fid('p_sales') and action = 'user_updated') = 2, 'each change is recorded');

-- ------------------------------------------------------------------ 2. everyone in Phones
insert into auth.sessions(id, user_id, created_at, updated_at, user_agent) values
  (gen_random_uuid(), pg_temp.fid('sales'), now() - interval '2 days', now() - interval '1 day', 'Mozilla/5.0 (Linux; Android 15; wv) Mobile Safari/537.36 JewelOSApp/1'),
  (gen_random_uuid(), pg_temp.fid('admin'), now() - interval '2 days', now() - interval '1 day', 'Deno/2.1');
set local role authenticated;
select pg_temp.act('web'); select lives_ok($$select calls_phone_seen(gen_random_uuid(), 'computer', null, '{}')$$, 'anyone signed in says where they use JewelOS');
select throws_ok($$select calls_team_phones()$$, '42501', null, 'the list still needs Review calls');
select pg_temp.act('off'); select throws_ok($$select calls_phone_seen(gen_random_uuid(), 'computer', null, '{}')$$, '42501', null, 'a switched-off account says nothing');
select pg_temp.act('boss');
create temp table team as select lower(x ->> 'name') as name, x ->> 'place' as place, x ->> 'status' as status from jsonb_array_elements(calls_team_phones()) x;
select is((select count(*)::int from team), 7, 'every employee who can sign in is listed, with or without calling rights');
select is((select place || '/' || status from team where name = 'zzq sales'), 'app/no_right', 'a salesperson with the app and no right to call says so');
select is((select place from team where name = 'zzq web'), 'computer', 'only on a computer');
select is((select place from team where name = 'zzq admin'), 'unknown', 'signed in, from where is not known yet');
select is((select place from team where name = 'zzq never'), 'none', 'never signed in');
select pg_temp.act('sales'); select lives_ok($$select calls_phone_seen(gen_random_uuid(), 'android_app', 5, '{"calls": true}')$$, 'the app reports for a salesperson too');
reset role; set local role anon;
select throws_ok($$select calls_phone_seen(gen_random_uuid(), 'computer', null, '{}')$$, '42501', null, 'nobody signed out');
reset role;

-- ------------------------------------------------------------------ 3. a call answers first
select set_config('customer.book', 'main', true);
select customer.find_or_create_client(pg_temp.fid('tenant'), '9820064955', 'Zzq Kavya', 'app_call', now(), '{}', null, pg_temp.fid('p_boss'));
insert into user_permission_overrides(tenant_id, user_profile_id, permission_key, effect, updated_by) values (pg_temp.fid('tenant'), pg_temp.fid('p_caller'), 'calls.phone_history', 'grant', pg_temp.fid('p_boss'));
delete from customer.client_stats_queue;
select pg_temp.act('caller');
create temp table rep as select crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'zz-1', 'direction', 'inbound', 'phone', '9820064955',
  'started_at', now() - interval '3 minutes', 'ended_at', now() - interval '1 minute', 'duration_seconds', 90, 'answered', true))) -> 'results' -> 0 as v;
select ok((select v -> 'call' is not null and (v ->> 'needs_outcome')::boolean from rep), 'the answer carries the call for its form');
select is((select count(*)::int from customer.interactions_all i join customer.calls_all c on c.interaction_id = i.id where c.device_entry_id = 'zz-1'), 1, 'its timeline entry is written');
select is((select count(*)::int from customer.client_stats_queue), 1, 'the client''s figures wait');
select is((select customer.client_stats_job()), 1, 'the job works them out');
select is((select k.interaction_count from customer.clients_all k join customer.calls_all c on c.client_id = k.id where c.device_entry_id = 'zz-1'), 1, 'and they are right');
select lives_ok($$select crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'zz-1', 'direction', 'inbound', 'phone', '9820064955', 'started_at', now() - interval '3 minutes', 'duration_seconds', 90, 'answered', true)))$$, 'the phone sends it again');
select is((select count(*)::int from customer.client_stats_queue), 0, 'and nothing is worked out twice');
select is(coalesce(current_setting('customer.stats_later', true), ''), '', 'other writers are not affected');

-- ------------------------------------------------------------------ 4. updates
set local role anon;
select is(web_release_published(), null, 'no version published: every version is for everyone');
select throws_ok($$select web_release_status()$$, '42501', null, 'signed out: no details');
reset role; set local role authenticated;
select pg_temp.act('admin');
select throws_ok($$select publish_web_release_with_audit('aaaaaaa1')$$, '42501', null, 'an Admin cannot publish');
select throws_ok($$select web_release_status()$$, '42501', null, 'nor see who did');
select pg_temp.act('boss');
select throws_ok($$select publish_web_release_with_audit('../../x')$$, '22023', null, 'only a version id');
select lives_ok($$select publish_web_release_with_audit('aaaaaaa1')$$, 'a Super Admin publishes');
select throws_ok($$select publish_web_release_with_audit('bbbbbbb2', 'ccccccc3')$$, 'PT409', null, 'not over a version they had not seen');
select lives_ok($$select publish_web_release_with_audit('bbbbbbb2', 'aaaaaaa1')$$, 'the next one');
select is(web_release_published(), 'bbbbbbb2', 'everyone can read which');
select is(lower(web_release_status() ->> 'published_by'), 'zzq boss', 'and Super Admins who');
select throws_ok($$select * from web_release$$, '42501', null, 'the table itself is closed');
reset role;
select is((select count(*)::int from audit_logs where tenant_id = pg_temp.fid('tenant') and action = 'web_release_published'), 2, 'each is recorded');
select * from finish();
rollback;
