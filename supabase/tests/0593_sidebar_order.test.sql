begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

create temp table fixture (name text primary key, profile_id uuid not null default gen_random_uuid(), auth_id uuid not null default gen_random_uuid());
insert into fixture (name) values ('Owner'), ('Staff'), ('Inactive'), ('Outsider');

do $$
declare company uuid; outsider uuid; store uuid; outside_store uuid; dept uuid; outside_dept uuid;
begin
  insert into tenants (name, slug) values ('Home 0593', 'home-0593') returning id into company;
  insert into tenants (name, slug) values ('Other 0593', 'other-0593') returning id into outsider;
  insert into branches (tenant_id, name, code) values (company, 'Main', 'S93') returning id into store;
  insert into branches (tenant_id, name, code) values (outsider, 'Other', 'O93') returning id into outside_store;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'S21') returning id into dept;
  insert into departments (tenant_id, name, code) values (outsider, 'Sales', 'S21') returning id into outside_dept;
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fixture;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, case when name = 'Outsider' then outsider else company end, case when name = 'Outsider' then outside_store else store end,
    case when name = 'Outsider' then outside_dept else dept end, name, 'S93-' || name, auth_id::text || '@example.invalid',
    case name when 'Owner' then 'super_admin'::user_role when 'Outsider' then 'super_admin'::user_role else 'staff'::user_role end,
    'active', 'active', name <> 'Inactive'
  from fixture;
end $$;

create function pg_temp.fid(p text) returns uuid language sql stable as $$ select profile_id from fixture where name = p $$;
create function pg_temp.login(p text) returns text language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fixture where name = p $$;
grant select on fixture to authenticated;
grant execute on function pg_temp.fid(text), pg_temp.login(text) to authenticated;


select ok(not has_function_privilege('anon', 'save_sidebar_order(text[])', 'EXECUTE'), 'Anonymous callers cannot save an order');
select ok(not has_function_privilege('service_role', 'save_sidebar_order(text[])', 'EXECUTE'), 'Only a signed-in employee may call the RPC');

set local role authenticated;
select pg_temp.login('Staff');
select lives_ok($$ select save_sidebar_order(array['crm_v2', 'crm', 'home']) $$, 'Staff can save their own order');
select is((select sidebar_order from user_preferences), array['crm_v2', 'crm', 'home'], 'Staff can read their saved order');
select lives_ok($$ select save_sidebar_order(array['crm_v2', 'crm', 'home']) $$, 'Retry is safe');
select throws_ok($$ select save_sidebar_order(array['crm', 'crm']) $$, '22023', 'Invalid sidebar order', 'Duplicate keys are refused');
select throws_ok($$ select save_sidebar_order(array['salary']) $$, '22023', 'Invalid sidebar order', 'Unknown keys are refused');
select throws_ok($$ select save_sidebar_order(array['crm', null]) $$, '22023', 'Invalid sidebar order', 'Null keys are refused');
select throws_ok($$ select save_sidebar_order(array[['crm', 'home']]) $$, '22023', 'Invalid sidebar order', 'Multidimensional arrays are refused');
select pg_temp.login('Owner');
select is((select count(*)::int from user_preferences where user_profile_id = pg_temp.fid('Staff')), 0, 'A company owner can only read their own sidebar order');
select pg_temp.login('Outsider');
select is((select count(*)::int from user_preferences where user_profile_id = pg_temp.fid('Staff')), 0, 'Another company cannot read the saved order');
select pg_temp.login('Inactive');
select throws_ok($$ select save_sidebar_order(array['home']) $$, '42501', 'Active account required', 'Disabled employees cannot write');
select pg_temp.login('Staff');
select lives_ok($$ select save_sidebar_order('{}') $$, 'Empty order resets to default');
select is((select sidebar_order from user_preferences), '{}'::text[], 'Default persists after reset');

reset role;
select is((select count(*)::int from audit_logs where action = 'sidebar_order_saved' and actor_user_id = pg_temp.fid('Staff')), 2, 'Only changes generate an audit entry');
select * from finish();
rollback;
