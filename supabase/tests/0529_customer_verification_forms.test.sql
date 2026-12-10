-- 0529: staff checks and trusted sheets verify customers number by number; staff decisions win; nothing else changes (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0529 test', 'customer-0529') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK528') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0529 Store', 'S0529') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0529') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('crm', 'crm'), ('crm2', 'crm'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0529@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0529 ' || p.name, 'E0529-' || p.name, p.name || '-0529@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.c(p_label text) returns customer.clients language sql as $$
  select * from customer.clients where id = (select id from fx where label = p_label) $$;

do $$
declare t uuid := (select id from fx where label = 'tenant'); a uuid; f uuid;
begin
  a := customer.find_or_create_client(t, '9820052901', 'Zzq Asha Mehta', 'walkin', now() - interval '3 days');
  insert into form_templates (tenant_id, name) values (t, 'Zzq calling form') returning id into f;
  insert into fx values ('a', a), ('form', f);
end $$;

select pg_temp.sign_in('crm');
select is(jsonb_array_length(public.customer_verify_lookup('98200 52901')), 1, 'the box finds the customer who holds the number');
select is(public.customer_verify_lookup('98200 52901') -> 0 ->> 'name', 'Zzq Asha Mehta', '... by name, so the person sees who they verify');
select is(public.customer_verify_lookup('9820052999'), '[]'::jsonb, 'an unknown number finds nobody');
select is((public.customer_verify((select id from fx where label = 'a'), '9820052901', 'confirmed', '{}', null, (select id from fx where label = 'form')) ->> 'status'), 'verified',
  'a check from a form verifies the customer');
select is((select method from customer.verifications where client_id = (select id from fx where label = 'a')), 'form', '... recorded as a form check');
select is((select e ->> 'source_label' from jsonb_array_elements(public.customer_verify((select id from fx where label = 'a'), '9820052901', 'confirmed', '{}', null, null) -> 'evidence') e where e ->> 'method' = 'form'), 'Zzq calling form',
  'the customer page names the form');
select throws_ok($$ select public.customer_verify((select id from fx where label = 'a'), '9820052901', 'confirmed', '{}', null, gen_random_uuid()) $$, 'P0002', null,
  'a form of another company is refused');
select is(public.customer_verify_statuses(array[(pg_temp.c('a')).client_code, 'MKC-0']) ->> (pg_temp.c('a')).client_code, 'verified', 'other CRM screens read the status by code');
select pg_temp.sign_in('staff');
select throws_ok($$ select public.customer_verify_lookup('9820052901') $$, '42501', null, 'the box is not offered without the permission');
select throws_ok($$ select public.customer_verify_statuses(array['MKC-1']) $$, '42501', null, 'statuses need CRM access');
select pg_temp.sign_in('crm');
select throws_ok($$ select public.customer_verify_statuses(array(select 'MKC-' || g from generate_series(1, 201) g)) $$, '22023', null, 'at most 200 codes a call');

select * from finish();
rollback;
