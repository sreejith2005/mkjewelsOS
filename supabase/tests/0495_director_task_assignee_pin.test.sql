begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

create temp table fixture (
  name text primary key,
  profile_id uuid not null default gen_random_uuid(),
  auth_id uuid not null default gen_random_uuid()
);
insert into fixture (name)
values ('Director'), ('Other Director'), ('Owner'), ('Other Owner'), ('Assistant'), ('Former Assistant'), ('Other Store'), ('Other Tenant');

do $$
declare
  company uuid;
  outsider_company uuid;
  main_store uuid;
  other_store uuid;
  outsider_store uuid;
  department uuid;
  outsider_department uuid;
begin
  insert into tenants (name, slug) values ('Pin fixture', 'pin-fixture') returning id into company;
  insert into tenants (name, slug) values ('Outside pin fixture', 'outside-pin-fixture') returning id into outsider_company;
  insert into branches (tenant_id, name, code) values (company, 'Main store', 'PIN1') returning id into main_store;
  insert into branches (tenant_id, name, code) values (company, 'Other store', 'PIN2') returning id into other_store;
  insert into branches (tenant_id, name, code) values (outsider_company, 'Outside store', 'PIN3') returning id into outsider_store;
  insert into departments (tenant_id, name, code) values (company, 'Office', 'PIN') returning id into department;
  insert into departments (tenant_id, name, code) values (outsider_company, 'Office', 'PIN') returning id into outsider_department;

  insert into auth.users (id, aud, role, email)
  select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fixture;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, case when name = 'Other Tenant' then outsider_company else company end,
    case name when 'Other Tenant' then outsider_store when 'Other Store' then other_store else main_store end,
    case when name = 'Other Tenant' then outsider_department else department end,
    name, 'PIN-' || replace(name, ' ', '-'), auth_id::text || '@example.invalid',
    case when name like '%Director' then 'admin'::user_role
      when name like '%Owner' then 'super_admin'::user_role else 'staff'::user_role end,
    case when name = 'Former Assistant' then 'inactive'::working_status else 'active'::working_status end,
    'active', true
  from fixture;

  insert into org_scope_grants (tenant_id, user_profile_id, authority, scope_level, branch_id, reason)
  select company, profile_id, 'director', 'branch', main_store, 'Synthetic fixture'
  from fixture where name like '%Director';
end;
$$;

grant select on fixture to authenticated;
create function pg_temp.fixture_id(p_name text) returns uuid
language sql stable as $$ select profile_id from fixture where name = p_name $$;
create function pg_temp.login(p_name text) returns text
language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fixture where name = p_name $$;
grant execute on function pg_temp.fixture_id(text), pg_temp.login(text) to authenticated;

select ok(not has_function_privilege('anon', 'public.get_task_assignee_preferences()', 'EXECUTE'), 'Anon cannot read the preference');
select ok(not has_function_privilege('service_role', 'public.save_task_assignee_pin(uuid)', 'EXECUTE'), 'Service role cannot save pins through the RPC');

set local role authenticated;
select pg_temp.login('Director');
select ok((select is_director from get_task_assignee_preferences()), 'Recognizes the director grant');
select lives_ok($$ select save_task_assignee_pin(pg_temp.fixture_id('Assistant')) $$, 'Director can pin an assistant');
select is((select pinned_user_id from get_task_assignee_preferences()), pg_temp.fixture_id('Assistant'), 'Returns the saved pin');
select throws_ok($$ select save_task_assignee_pin(pg_temp.fixture_id('Former Assistant')) $$, '42501', 'Task participant is inactive or outside your company', 'Rejects an inactive recipient');
select throws_ok($$ select save_task_assignee_pin(pg_temp.fixture_id('Other Tenant')) $$, '42501', 'Task participant is inactive or outside your company', 'Rejects a cross-tenant recipient');
select lives_ok($$ select save_task_assignee_pin(pg_temp.fixture_id('Other Store')) $$, 'Allows eligible cross-store recipients');
select is((select pinned_user_id from get_task_assignee_preferences()), pg_temp.fixture_id('Other Store'), 'The new pin replaces the previous one');

select pg_temp.login('Other Director');
select is((select pinned_user_id from get_task_assignee_preferences()), null::uuid, 'Another director has their own preference');
select pg_temp.login('Assistant');
select ok(not (select is_director from get_task_assignee_preferences()), 'Ordinary users receive the regular picker');
select throws_ok($$ select save_task_assignee_pin(pg_temp.fixture_id('Assistant')) $$, '42501', 'Active director is required to pin an assignee', 'Ordinary users cannot write a pin');

reset role;
update user_profiles set working_status = 'inactive' where id = pg_temp.fixture_id('Other Store');
set local role authenticated;
select pg_temp.login('Director');
select is((select pinned_user_id from get_task_assignee_preferences()), null::uuid, 'Hides a recipient who becomes inactive');
select lives_ok($$ select save_task_assignee_pin() $$, 'Can clear a stale pin');
reset role;
select is((select count(*)::int from audit_logs where actor_user_id = pg_temp.fixture_id('Director') and action = 'task_assignee_pin_saved'), 3, 'Audits pin, replacement and removal');

set local role authenticated;
select pg_temp.login('Owner');
select ok(not (select is_director from get_task_assignee_preferences()), 'Super Admin accounts use the regular picker by default');
reset role;
insert into user_preferences (tenant_id, user_profile_id, task_director_picker_enabled)
select tenant_id, id, true from user_profiles where id = pg_temp.fixture_id('Owner');
set local role authenticated;
select ok((select is_director from get_task_assignee_preferences()), 'Enables the Director picker for the configured Super Admin');
select lives_ok($$ select save_task_assignee_pin(pg_temp.fixture_id('Assistant')) $$, 'Configured Super Admin can save a pin');
select is((select pinned_user_id from get_task_assignee_preferences()), pg_temp.fixture_id('Assistant'), 'The approved pin can be read by that Super Admin');
select pg_temp.login('Other Owner');
select throws_ok($$ select save_task_assignee_pin(pg_temp.fixture_id('Assistant')) $$, '42501', 'Active director is required to pin an assignee', 'Another Super Admin cannot pin by default');

select * from finish();
rollback;
