-- 0490: the one-page table carries the "rule fixes apply by themselves" switch.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(2);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid;
begin
  insert into tenants(name, slug) values ('0490 test', 'customer-0490') returning id into t;
  insert into branches(tenant_id, name, code) values (t, '0490 Store', 'S0490') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Accounts', 'D0490') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss-0490@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0490 boss', 'E0490-boss', 'boss-0490@test.local', 'super_admin', 'active', 'active', true);
  insert into fx values ('boss', v_auth);
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx), 'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub', (select id from fx)::text, true), set_config('request.jwt.claim.role', 'authenticated', true);

update customer.std_ai_settings set rules_auto = true;
select is((public.customer_std_board() ->> 'rules_auto')::boolean, true, 'the table says rule fixes apply by themselves');
update customer.std_ai_settings set rules_auto = false;
select is((public.customer_std_board() ->> 'rules_auto')::boolean, false, '... or that they wait');

select * from finish();
rollback;
