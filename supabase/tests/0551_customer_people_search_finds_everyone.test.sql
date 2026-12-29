-- 0551: the people search finds every customer, and a number however it is written or pasted (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; a uuid; m uuid;
begin
  insert into tenants(name, slug) values ('0551 test', 'customer-0551') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK551');
  insert into branches(tenant_id, name, code) values (t, '0551 Store', 'S0551') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0551') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss-0551@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0551 boss', 'E0551-boss', 'boss-0551@test.local', 'super_admin', 'active', 'active', true);
  -- A main client and a family member whose record has a data problem.
  a := customer.find_or_create_client(t, '9820055101', 'Qorva Mainclient', 'walkin', now() - interval '3 days');
  m := customer.find_or_create_client(t, '9820055102', 'Qorva Member', 'walkin', now() - interval '3 days');
  update customer.clients_all set household_id = (select household_id from customer.clients_all where id = a), data_problems = array['wrong_data'] where id = m;
  insert into fx values ('boss', v_auth), ('main', a), ('member', m);
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = 'boss'), 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', (select id from fx where label = 'boss')::text, true);
select public.customer_search_index_pass();
create function pg_temp.found(p_q text) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(public.customer_list(jsonb_build_object('q', p_q), 50, 0) -> 'rows') r
                  where r ->> 'client_code' = (select client_code from customer.clients_all where id = (select id from fx where label = 'member'))) $$;

select ok(pg_temp.found('9820055102'), 'the family member with a data problem is found by number');
select ok(pg_temp.found('+91 9820055102'), '... with +91');
select ok(pg_temp.found('919820055102'), '... with 91');
select ok(pg_temp.found('09820055102'), '... with a 0 in front');
select ok(pg_temp.found(E'+91 9820055102'), '... with a non-breaking space from copy and paste');
select ok(pg_temp.found('98200.55102'), '... with dots');
select ok(not pg_temp.found('Qorva Member'), '... but a name leaves data problems out (0661)');
select is((public.customer_list('{}', 50, 0) -> 'rows') @> jsonb_build_array(jsonb_build_object('client_code', (select client_code from customer.clients_all where id = (select id from fx where label = 'member')))), false,
          'browsing without a search still leaves data problems out');
select is((public.customer_table(jsonb_build_object('q', '+91 9820055102', 'columns', jsonb_build_array('name'))) ->> 'total')::int, 1, 'the table search finds the member too');

select * from finish();
rollback;
