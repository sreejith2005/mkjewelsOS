-- 0595: the linked interaction form, and recordings found after the call was logged (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0595 test', 'calls-0595') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK595') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 595', 'S0595', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0595') returning id into d;
  for p in select * from (values ('caller', 'crm', 'Zzq Asha Caller', '9820059590'), ('mate', 'crm', 'Zzq Mate Caller', '9820059591'), ('boss', 'super_admin', 'Zzq Sanket Boss', '9820059599')) as x(name, role, full_name, mobile) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0595@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile)
    values (t, v_auth, b, d, p.full_name, 'E0595-' || p.name, p.name || '-0595@test.local', p.role::user_role, 'active', 'active', true, p.mobile) returning id into v_id;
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
insert into fx select 'ravi', customer.find_or_create_client(pg_temp.fid('tenant'), '9820059501', 'Zzq Ravi Main', 'walkin', now() - interval '50 days');
select set_config('customer.current_franchise', '', true);
create temp table r(label text primary key, value jsonb);
create function pg_temp.row_of(p_label text, p_entry text) returns jsonb language sql as $$
  select x from r, jsonb_array_elements(value -> 'results') x where label = p_label and x ->> 'entry_id' = p_entry $$;

insert into public.form_templates (tenant_id, name, lifecycle) select pg_temp.fid('tenant'), 'Zzq Call form', 'published' returning id;
insert into fx select 'form', id from public.form_templates where name = 'Zzq Call form';

-- 1. Linking the form: Super Admin by default, anyone given calls.link_form.
select pg_temp.sign_in('caller');
select throws_ok(format($$ select public.crm_v1_call_link_form(%L) $$, pg_temp.fid('form')), '42501', NULL, 'a caller cannot link the interaction form');
select is((public.crm_v1_call_options() ->> 'can_link_form')::boolean, false, '... and is not offered it');
select pg_temp.sign_in('boss');
select is(public.crm_v1_call_link_form(pg_temp.fid('form')) #>> '{interaction_form,name}', 'Zzq Call form', 'Super Admin links a published form');
select is((select count(*)::int from public.audit_logs where action = 'crm_call_form_linked' and tenant_id = pg_temp.fid('tenant')), 1, '... audited');
select throws_ok(format($$ select public.crm_v1_call_link_form(%L) $$, gen_random_uuid()), '22023', NULL, 'only a published form of the tenant');
insert into public.user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
values (pg_temp.fid('profile_mate'), pg_temp.fid('tenant'), 'calls.link_form', 'grant');
select pg_temp.sign_in('mate');
select is((public.crm_v1_call_options() ->> 'can_link_form')::boolean, true, 'a person given "Link the interaction form" may link it');

-- 2. Every client's call opens the form in its sheet.
select pg_temp.sign_in('caller');
insert into r select 'start', public.crm_v1_call_start((select client_code from customer.clients_all where id = pg_temp.fid('ravi')));
select is(public.crm_v1_call_get((select (value #>> '{call,id}')::uuid from r where label = 'start')) #>> '{interaction_form,name}', 'Zzq Call form', 'a client''s call opens the linked form');
select is(public.crm_v1_call_options() #>> '{interaction_form,id}', pg_temp.fid('form')::text, 'the options name it too');

-- 3. A recording found after the call was logged.
insert into r select 'first', public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'l-501', 'direction', 'inbound',
  'phone', '+919820059501', 'started_at', now() - interval '1 minute', 'duration_seconds', 40, 'answered', true, 'recording_wait', true)));
select is((select value #>> '{results,0,needs_outcome}' from r where label = 'first'), 'true', 'the call is logged at once and asks for its sheet');
select is((select recording_status from customer.calls_all where device_entry_id = 'l-501'), 'none', '... while the phone still looks for the recording');
insert into r select 'later', public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'l-501', 'direction', 'inbound',
  'phone', '+919820059501', 'started_at', now() - interval '1 minute', 'duration_seconds', 40, 'answered', true,
  'recording', jsonb_build_object('mime', 'audio/mp4', 'bytes', 3000))));
select is((select value #>> '{results,0,action}' from r where label = 'later'), 'upload', 'the recording found later is uploaded to the same call');
insert into r select 'colleague', public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'l-502', 'direction', 'outbound',
  'phone', '+919820059591', 'started_at', now(), 'duration_seconds', 20, 'answered', true)));
select is((select value #>> '{results,0,colleague}' from r where label = 'colleague'), 'true', 'a colleague''s number is said to be one');

select * from finish();
rollback;
