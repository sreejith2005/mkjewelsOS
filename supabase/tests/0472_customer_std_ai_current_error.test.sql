-- 0472: a failure shows only while the most recent batch failed.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(2);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid;
begin
  insert into tenants(name, slug) values ('0472 test', 'customer-0472') returning id into t;
  insert into branches(tenant_id, name, code) values (t, '0472 Store', 'S0472') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0472') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss-0472@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0472 boss', 'E0472', 'boss-0472@test.local', 'super_admin', 'active', 'active', true);
  insert into fx values ('boss', v_auth);
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx), 'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub', (select id from fx)::text, true);

insert into customer.std_ai_runs (field_key, mode, status, error, created_at) values ('city', 'auto', 'failed', 'complete 57014', now() - interval '5 minutes');
insert into customer.std_ai_runs (field_key, mode, status, created_at) values ('city', 'auto', 'done', now() - interval '1 minute');
select is(public.customer_std_ai_progress() ->> 'last_error', null, 'an old failure is not shown once a later batch succeeded');
insert into customer.std_ai_runs (field_key, mode, status, error, created_at) values ('city', 'auto', 'failed', 'complete 57014', now());
select is(public.customer_std_ai_progress() ->> 'last_error', 'complete 57014', 'a failure of the latest batch is shown');

select * from finish();
rollback;
