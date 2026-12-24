-- 0616: a phone's call history only from office phones (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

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

-- With an office phone in Users: read.
select pg_temp.sign_in('office');
select is(public.calls_phone_history_status(), '{"status": "on", "office_number": "••••••1690"}'::jsonb,
          'a person with an office phone is read, and sees which number (last four digits only)');
insert into r select 'office', public.crm_v1_call_report(pg_temp.history('l-1690', '+919820000690'));
select is(pg_temp.row_of('office', 'l-1690') ->> 'action', 'done', 'their phone''s calls are taken');

-- No office phone: nothing connected, no error, a message instead.
select pg_temp.sign_in('nooffice');
select is(public.calls_phone_history_status() ->> 'status', 'no_office_number', 'without an office phone the app is told why');
select is(public.calls_phone_history_status() ->> 'office_number', null, '... with no number');
select lives_ok($$ select public.crm_v1_call_report(pg_temp.history('l-1691', '+919820000691')) $$, 'reporting is not an error');
insert into r select 'nooffice', public.crm_v1_call_report(pg_temp.history('l-1692', '+919820000692'));
select is(pg_temp.row_of('nooffice', 'l-1692') ->> 'reason', 'no_office_number', '... the call is dropped, saying why');
insert into r select 'nooffice_wa', public.crm_v1_call_report_whatsapp(jsonb_build_array(jsonb_build_object('entry_id', 'w-1691', 'direction', 'inbound',
  'phone', '+919820000693', 'started_at', now(), 'duration_seconds', 10, 'answered', true)));
select is(pg_temp.row_of('nooffice_wa', 'w-1691') ->> 'reason', 'no_office_number', '... and so is a WhatsApp call');
select is((select count(*)::int from customer.calls_all where staff_user_id = pg_temp.fid('profile_nooffice')), 0, 'nothing from a personal phone is kept');

-- An "office" number that is their personal number is not an office phone.
select pg_temp.sign_in('same');
select is(public.calls_phone_history_status() ->> 'status', 'same_as_personal', 'an office number equal to the personal one is not an office phone');
insert into r select 'same', public.crm_v1_call_report(pg_temp.history('l-1694', '+919820000694'));
select is(pg_temp.row_of('same', 'l-1694') ->> 'action', 'dropped', '... so nothing is taken');

-- Calls taken earlier from a phone without an office number are not shown; adding the office number shows them.
insert into customer.calls_all (tenant_id, phone, direction, staff_user_id, device_entry_id, status, book, from_phone, dialed_at)
values (pg_temp.fid('tenant'), '919820000695', 'inbound', pg_temp.fid('profile_nooffice'), 'l-1695', 'ended', 'main', true, now() - interval '1 hour');
select pg_temp.sign_in('boss');
select is((public.crm_v1_call_log(jsonb_build_object('staff', pg_temp.fid('profile_nooffice')), 0, 50) ->> 'total')::int, 0,
          'an earlier call from a phone without an office number is not shown');
update user_profiles set official_mobile = '9700061691' where id = pg_temp.fid('profile_nooffice');
select is((public.crm_v1_call_log(jsonb_build_object('staff', pg_temp.fid('profile_nooffice')), 0, 50) ->> 'total')::int, 1,
          '... and shows once Users has their office phone');
update user_profiles set official_mobile = null where id = pg_temp.fid('profile_nooffice');

-- Who has access: who has no office phone, for people who manage permissions only.
select is((select jsonb_agg(x ->> 'status' order by x ->> 'status') from jsonb_array_elements(public.calls_office_phone_missing()) x),
          '["none", "same_as_personal"]'::jsonb, 'Super Admin sees who has no office phone, and why');
select is(public.calls_office_phone_missing()::text like '%98200616%', false, '... without any number');
select pg_temp.sign_in('office');
select throws_ok($$ select public.calls_office_phone_missing() $$, '42501', NULL, 'nobody else does');
select is(public.calls_phone_history_status() ->> 'status', 'on', 'the status needs no other permission than the one it reports on');

select * from finish();
rollback;
