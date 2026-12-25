-- 0628: every official number in Users counts as an office phone (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(19);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0616 test', 'calls-0616') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK616') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 616', 'S0616', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Zzq CRM 616', 'D0616C') returning id into d;
  -- office: an office phone; nooffice: none; same: the office number is their personal number.
  for p in select * from (values
      ('office', 'crm', 'Zzq Office Caller', '9820061690', '+91 97000 61690'),
      ('nooffice', 'crm', 'Zzq Personal Only', '9820061691', null),
      ('same', 'crm', 'Zzq Same Number', '9820061692', '09820061692'),
      ('boss', 'super_admin', 'Zzq Sanket Boss', '9820061699', '9700061699')) as x(name, role, full_name, mobile, office) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0616@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile, official_mobile)
    values (t, v_auth, b, d, p.full_name, 'E0616-' || p.name, p.name || '-0616@test.local', p.role::user_role, 'active', 'active', true, p.mobile, p.office) returning id into v_id;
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

create function pg_temp.st(p_who text) returns text language sql as $$ select customer.office_phone_status(pg_temp.fid('profile_' || p_who)) $$;
create function pg_temp.num(p_label text, p_phone text, p_kind text, p_user uuid, p_department uuid, p_designation uuid) returns void language plpgsql as $$
declare v uuid; begin
  insert into public.official_numbers (tenant_id, phone, belongs_to, user_profile_id, department_id, designation_id) values (pg_temp.fid('tenant'), p_phone, p_kind, p_user, p_department, p_designation) returning id into v;
  insert into fx values (p_label, v);
end $$;
with m as (insert into public.dropdown_masters (tenant_id, master_type, value, label) values (pg_temp.fid('tenant'), 'designation', 'zzq_ea', 'Zzq EA') returning id) insert into fx select 'ea', id from m;

select is(pg_temp.st('nooffice'), 'none', 'no official number at all');
select pg_temp.num('extra', '9700061701', 'person', pg_temp.fid('profile_nooffice'), null, null);
select is(pg_temp.st('nooffice'), 'ok', 'an extra official number of the person counts');
select pg_temp.sign_in('nooffice');
select is(public.calls_phone_history_status(), '{"status": "on", "office_number": "••••••1701"}'::jsonb, 'and the app names it by its last digits');
insert into r select 'extra', public.crm_v1_call_report(pg_temp.history('l-1701', '+919820000701'));
select is(pg_temp.row_of('extra', 'l-1701') ->> 'action', 'done', 'calls of that phone are taken');
select pg_temp.num('extra2', '9700061702', 'person', pg_temp.fid('profile_nooffice'), null, null);
select is(public.calls_phone_history_status() ->> 'office_number', '••••••1701 or ••••••1702', 'two official numbers are both named');
update official_numbers set removed_at = now() where id in (pg_temp.fid('extra'), pg_temp.fid('extra2'));
select is(pg_temp.st('nooffice'), 'none', 'a removed number does not count');

-- The phone of a designation.
update user_profiles set designation_id = pg_temp.fid('ea') where id = pg_temp.fid('profile_nooffice');
select pg_temp.num('ea1', '9700061703', 'designation', null, null, pg_temp.fid('ea'));
select is(pg_temp.st('nooffice'), 'ok', 'one phone and one person of the designation');
update user_profiles set designation_id = pg_temp.fid('ea') where id = pg_temp.fid('profile_same');
select is(pg_temp.st('nooffice'), 'shared', 'one phone and two people: nobody is guessed');
select pg_temp.sign_in('nooffice');
select is(public.calls_phone_history_status() ->> 'status', 'no_office_number', 'so nothing is read');
select pg_temp.sign_in('boss');
select is((select x ->> 'status' from jsonb_array_elements(public.calls_office_phone_missing()) x where x ->> 'id' = pg_temp.fid('profile_nooffice')::text), 'shared', 'Who has access says why');
insert into official_number_users (tenant_id, number_id, user_profile_id) values (pg_temp.fid('tenant'), pg_temp.fid('ea1'), pg_temp.fid('profile_nooffice'));
select is(pg_temp.st('nooffice'), 'ok', 'Used now by names the person');
select is(pg_temp.st('same'), 'same_as_personal', 'and nobody else of the designation');
select pg_temp.num('ea2', '9700061704', 'designation', null, null, pg_temp.fid('ea'));
select is(pg_temp.st('same'), 'ok', 'a second phone is for the other person');
update official_number_users set to_at = now() where number_id = pg_temp.fid('ea1');
select is(pg_temp.st('nooffice'), 'ok', 'two phones for two people need no names');

-- A shared phone of a team; a department.
update official_numbers set removed_at = now() where id in (pg_temp.fid('ea1'), pg_temp.fid('ea2'));
insert into public.official_numbers (tenant_id, phone, belongs_to, label) values (pg_temp.fid('tenant'), '9700061705', 'team', 'Zzq desk');
select is(pg_temp.st('nooffice'), 'none', 'a team phone belongs to nobody by itself');
insert into official_number_users (tenant_id, number_id, user_profile_id) select tenant_id, id, pg_temp.fid('profile_nooffice') from official_numbers where phone_key = '9700061705';
select is(pg_temp.st('nooffice'), 'ok', 'until somebody uses it');
update official_number_users set to_at = now();
select pg_temp.num('dept', '9700061706', 'department', null, (select department_id from user_profiles where id = pg_temp.fid('profile_nooffice')), null);
select is(pg_temp.st('nooffice'), 'shared', 'one department phone for four people is not guessed either');

-- Never a personal phone.
update official_numbers set removed_at = now() where id = pg_temp.fid('dept');
select pg_temp.num('own', '9820061691', 'person', pg_temp.fid('profile_nooffice'), null, null);
select is(pg_temp.st('nooffice'), 'same_as_personal', 'a personal number entered as official is not an office phone');
select ok(not has_function_privilege('authenticated', 'customer.office_phones(uuid)', 'EXECUTE'), 'the numbers are not readable by the app');
select * from finish();
rollback;
