-- 0594: the phone's whole call history, once each, seen by people who review calls (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0594 test', 'calls-0594') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK594') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 594', 'S0594', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0594') returning id into d;
  for p in select * from (values ('caller', 'crm', 'Zzq Asha Caller', '9820059490'), ('mate', 'crm', 'Zzq Mate Caller', '9820059491'), ('boss', 'super_admin', 'Zzq Sanket Boss', '9820059499')) as x(name, role, full_name, mobile) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0594@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile)
    values (t, v_auth, b, d, p.full_name, 'E0594-' || p.name, p.name || '-0594@test.local', p.role::user_role, 'active', 'active', true, p.mobile) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  insert into fx values ('tenant', t), ('mumbai', m);
end $$;
-- Since 0616 a phone's calls are taken only from an office phone: every test user has an Official mobile in Users.
update user_profiles set official_mobile = '97' || lpad((abs(hashtext(id::text)) % 100000000)::text, 8, '0')
 where tenant_id = (select id from fx where label = 'tenant');
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select set_config('customer.book', 'main', true);
insert into fx select 'ravi', customer.find_or_create_client(pg_temp.fid('tenant'), '9820059401', 'Zzq Ravi Main', 'walkin', now() - interval '50 days');
select set_config('customer.current_franchise', '', true);
create temp table r(label text primary key, value jsonb);
create function pg_temp.row_of(p_label text, p_entry text) returns jsonb language sql as $$
  select x from r, jsonb_array_elements(value -> 'results') x where label = p_label and x ->> 'entry_id' = p_entry $$;

select pg_temp.sign_in('caller');
-- A missed call from a number that is not a client, reported by an earlier app, then again from the phone's call history.
insert into r select 'old', public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'i-old', 'direction', 'inbound',
  'phone', '+919820000094', 'started_at', now() - interval '20 minutes', 'duration_seconds', 0, 'answered', false)));
insert into r select 'log', public.crm_v1_call_report(jsonb_build_array(
  jsonb_build_object('entry_id', 'l-101', 'direction', 'inbound', 'phone', '09820000094', 'started_at', now() - interval '20 minutes' + interval '40 seconds',
                     'duration_seconds', 0, 'answered', false, 'rejected', true),
  jsonb_build_object('entry_id', 'l-102', 'direction', 'outbound', 'phone', '+919820000095', 'started_at', now() - interval '10 minutes',
                     'duration_seconds', 45, 'answered', true, 'recording', jsonb_build_object('mime', 'audio/mp4', 'bytes', 2000))));
select is(pg_temp.row_of('log', 'l-101') ->> 'call_id', pg_temp.row_of('old', 'i-old') ->> 'call_id', 'the same call from the phone''s history is not logged twice');
select is((select count(*)::int from customer.calls_all where phone = '919820000094'), 1, '... one call');
select is((select rejected from customer.calls_all where phone = '919820000094'), true, '... now marked rejected');
select is(pg_temp.row_of('log', 'l-102') ->> 'action', 'upload', 'an answered call with another number keeps its recording');

-- A call placed from JewelOS, then the phone's history of it, then the app's own report: one call.
insert into r select 'start', public.crm_v1_call_start((select client_code from customer.clients_all where id = pg_temp.fid('ravi')));
insert into r select 'hist', public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'l-103', 'direction', 'outbound',
  'phone', '+919820059401', 'started_at', now(), 'duration_seconds', 30, 'answered', true, 'recording', jsonb_build_object('mime', 'audio/mp4', 'bytes', 2000))));
select is(pg_temp.row_of('hist', 'l-103') ->> 'call_id', (select value #>> '{call,id}' from r where label = 'start'), 'the history joins the call placed from JewelOS');
select is((select status || '|' || duration_seconds || '|' || recording_status from customer.calls_all where id = (select (value #>> '{call,id}')::uuid from r where label = 'start')),
          'ended|30|none', '... and completes it, leaving the recording to the app''s own report');
insert into r select 'own', public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'o-1', 'call_id', (select value #>> '{call,id}' from r where label = 'start'),
  'direction', 'outbound', 'phone', '+919820059401', 'started_at', now(), 'duration_seconds', 30, 'answered', true, 'recording', jsonb_build_object('mime', 'audio/mp4', 'bytes', 2000))));
select is(pg_temp.row_of('own', 'o-1') ->> 'action', 'upload', '... whose report brings the recording');
select is((select count(*)::int from customer.calls_all where client_id = pg_temp.fid('ravi')), 1, '... still one call');

-- AI reads only clients' calls.
insert into customer.call_ai_settings (tenant_id, enabled) values (pg_temp.fid('tenant'), true);
update customer.calls_all set recording_status = 'uploaded' where staff_user_id = pg_temp.fid('profile_caller') and recording_status = 'pending';
select is((select count(*)::int from customer.call_ai_all a join customer.calls_all c on c.id = a.call_id where c.client_id is null), 0, 'a recording with another number is never read by AI');
select is((select count(*)::int from customer.call_ai_all a join customer.calls_all c on c.id = a.call_id where c.client_id = pg_temp.fid('ravi')), 1, '... a client''s is');

select pg_temp.sign_in('mate');
select throws_ok(format($$ select public.crm_v1_call_get(%L) $$, (select id from customer.calls_all where device_entry_id = 'l-102')), 'P0002', NULL,
                 'a colleague who does not review calls cannot open the call');
select pg_temp.sign_in('boss');
select is((public.crm_v1_call_log(jsonb_build_object('staff', pg_temp.fid('profile_caller')), 0, 50) ->> 'total')::int, 3, 'someone who reviews calls sees all of them');
select is(public.call_recording_object_readable((select recording_path from customer.calls_all where device_entry_id = 'l-102')), true, '... and can play the recording');

select * from finish();
rollback;
