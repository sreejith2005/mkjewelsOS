-- 0477: employees of MK Jewels are set aside unless they bought.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0477 test', 'customer-0477') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK977') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0477 Store', 'S0477') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0477') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m);
  for p in select * from (values ('boss', 'super_admin', null, null), ('ravi', 'staff', '+91 98200 77001', '9820077002'),
                                 ('meena', 'staff', '98200-77003', null)) as x(name, role, personal, official) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0477@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status,
                              is_login_enabled, personal_mobile, official_mobile)
    values (t, v_auth, b, d, '0477 ' || p.name, 'E0477-' || p.name, p.name || '-0477@test.local', p.role::user_role, 'active', 'active', true, p.personal, p.official)
    returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.client(p_phone text, p_name text) returns uuid language sql as $$
  select customer.find_or_create_client((select id from fx where label = 'tenant'), p_phone, p_name, 'walkin', now()) $$;
create function pg_temp.problems(p_name text) returns text[] language sql as $$
  select data_problems from customer.clients where primary_name = p_name and tenant_id = (select id from fx where label = 'tenant') $$;
create function pg_temp.refresh(p_name text) returns void language sql as $$
  select customer.refresh_client_stats(id) from customer.clients where primary_name = p_name and tenant_id = (select id from fx where label = 'tenant') $$;
-- A buyer here is set by hand (no purchase rows), so only the data problems are re-checked, as refresh_client_stats does.
create function pg_temp.recheck(p_name text) returns void language sql as $$
  update customer.clients set data_problems = customer.client_data_problems(id) where primary_name = p_name and tenant_id = (select id from fx where label = 'tenant') $$;

select is((select count(*)::integer from customer.employee_phones where tenant_id = (select id from fx where label = 'tenant')), 3,
  'every personal and official mobile is listed, normalised');

-- Customers: Ravi's personal number, Ravi's official number (a buyer), Meena's number given as a billing number, and a stranger.
select pg_temp.client('9820077001', 'Zzq Ravi');
select pg_temp.client('9820077002', 'Zzq Ravi Office');
update customer.clients set segment = 'buyer', last_purchase_at = now() where primary_name = 'Zzq Ravi Office';
select pg_temp.client('9820077099', 'Zzq Meena Family');
insert into customer.client_phones (tenant_id, client_id, phone, kind)
select tenant_id, id, '919820077003', 'billing' from customer.clients where primary_name = 'Zzq Meena Family';
select pg_temp.client('9820077050', 'Zzq Stranger');
select pg_temp.refresh(x) from unnest(array['Zzq Ravi', 'Zzq Meena Family', 'Zzq Stranger']) x;
select pg_temp.recheck('Zzq Ravi Office');

select ok('employee' = any (pg_temp.problems('Zzq Ravi')), 'a lead with an employee''s personal number is an employee');
select ok(not ('employee' = any (pg_temp.problems('Zzq Ravi Office'))), 'a buyer with an employee''s number stays a customer');
select ok('employee' = any (customer.client_tags((select id from customer.clients where primary_name = 'Zzq Ravi Office'))),
  'the buyer still carries the Employee tag');
select ok('employee' = any (pg_temp.problems('Zzq Meena Family')), 'any of the customer''s numbers counts, a billing number too');
select is(pg_temp.problems('Zzq Stranger'), '{}'::text[], 'other customers are untouched');

-- Users changes reach the customers at once.
update user_profiles set personal_mobile = '9820077050' where id = (select id from fx where label = 'meena_profile');
select is(pg_temp.problems('Zzq Meena Family'), '{}'::text[], 'a changed employee number frees the old customer');
select ok('employee' = any (pg_temp.problems('Zzq Stranger')), 'and marks the customer with the new number');
update user_profiles set account_status = 'left' where id = (select id from fx where label = 'meena_profile');
select is(pg_temp.problems('Zzq Stranger'), '{}'::text[], 'an employee who left is no longer listed');
update user_profiles set account_status = 'active' where id = (select id from fx where label = 'meena_profile');
select ok('employee' = any (pg_temp.problems('Zzq Stranger')), 'and is listed again when active');
update user_profiles set personal_mobile = null where id = (select id from fx where label = 'meena_profile');
select is(pg_temp.problems('Zzq Stranger'), '{}'::text[], 'a removed number frees the customer');

-- A purchase makes an employee a customer.
update customer.clients set segment = 'buyer', last_purchase_at = now() where primary_name = 'Zzq Ravi';
select pg_temp.recheck('Zzq Ravi');
select ok(not ('employee' = any (pg_temp.problems('Zzq Ravi'))), 'once they buy, an employee is back in the main list');
update customer.clients set segment = 'lead', last_purchase_at = null where primary_name = 'Zzq Ravi';
select pg_temp.recheck('Zzq Ravi');

-- The list, the filters and the table.
select pg_temp.sign_in('boss');
select ok(not exists (select 1 from jsonb_array_elements(public.customer_list('{"franchise": "all"}', 50, 0) -> 'rows') x where x ->> 'primary_name' = 'Zzq Ravi'),
  'an employee is not in the main list');
select is((public.customer_list('{"franchise": "all", "data_problems": ["employee"]}', 50, 0) -> 'rows' -> 0 ->> 'primary_name'), 'Zzq Ravi',
  'Filters -> Data problems -> Employee lists them');
select is((public.customer_list_filters('all') -> 'data_problems' ->> 'employee')::integer, 1, 'the filter counts them');
select is((public.customer_table('{"franchise": "all", "include_data_problems": true, "columns": ["name", "employee"],
            "filter": {"match": "all", "items": [{"field": "employee", "op": "is_true"}]}, "sort": [{"field": "name"}]}') -> 'rows')
          @> '[{"values": {"name": "Zzq Ravi", "employee": true}}]'::jsonb, true,
  'the Customer table has the yes/no column and filters on it');

select * from finish();
rollback;
