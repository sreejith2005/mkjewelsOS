begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

create temp table fixture (name text primary key, profile_id uuid not null default gen_random_uuid(), auth_id uuid not null default gen_random_uuid());
insert into fixture (name) values ('Owner'), ('Staff'), ('Doer'), ('Outsider');

do $$
declare company uuid; outsider uuid; store uuid; outside_store uuid; dept uuid; outside_dept uuid;
begin
  insert into tenants (name, slug) values ('Home 0521', 'home-0521') returning id into company;
  insert into tenants (name, slug) values ('Other 0521', 'other-0521') returning id into outsider;
  insert into branches (tenant_id, name, code) values (company, 'Main', 'H21') returning id into store;
  insert into branches (tenant_id, name, code) values (outsider, 'Other', 'O21') returning id into outside_store;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'S21') returning id into dept;
  insert into departments (tenant_id, name, code) values (outsider, 'Sales', 'S21') returning id into outside_dept;
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fixture;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, case when name = 'Outsider' then outsider else company end, case when name = 'Outsider' then outside_store else store end,
    case when name = 'Outsider' then outside_dept else dept end, name, 'H21-' || name, auth_id::text || '@example.invalid',
    case name when 'Owner' then 'super_admin'::user_role when 'Outsider' then 'super_admin'::user_role else 'staff'::user_role end,
    'active', 'active', true
  from fixture;
end $$;

create function pg_temp.fid(p text) returns uuid language sql stable as $$ select profile_id from fixture where name = p $$;
create function pg_temp.login(p text) returns text language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fixture where name = p $$;
grant select on fixture to authenticated;
grant execute on function pg_temp.fid(text), pg_temp.login(text) to authenticated;

select ok(not has_function_privilege('anon', 'public.get_home_layout_v2(uuid)', 'EXECUTE'), 'Signed-out callers cannot read layouts');
select ok(not has_function_privilege('anon', 'public.save_home_layout_v2(uuid, text[], text[])', 'EXECUTE'), 'or save them');

set local role authenticated;
select pg_temp.login('Staff');
select is(get_home_layout_v2(), '{"hidden": [], "order": []}'::jsonb, 'Nothing hidden or ordered at first');
select lives_ok($$ select save_home_layout_v2(null, array['reports'], array['work', 'my_tasks', 'attention']) $$, 'A person hides a section and orders three');
select is(get_home_layout_v2(), '{"hidden": ["reports"], "order": ["work", "my_tasks", "attention"]}'::jsonb, 'and reads both back');
select is(get_home_layout(), array['reports'], 'The 0519 reader still returns the hidden sections');
select lives_ok($$ select save_home_layout_v2(null, array['reports'], array['work', 'my_tasks', 'attention']) $$, 'An unchanged save is accepted');
select throws_ok($$ select save_home_layout_v2(null, '{}', array['salary']) $$, '22023', 'Unknown or repeated Home section', 'Unknown sections in the order are refused');
select throws_ok($$ select save_home_layout_v2(null, '{}', array['work', 'work']) $$, '22023', 'Unknown or repeated Home section', 'Repeats in the order are refused');
select throws_ok($$ select save_home_layout_v2(null, '{}', array['work', null]) $$, '22023', 'Unknown or repeated Home section', 'Blank entries are refused');
select throws_ok($$ select save_home_layout_v2(pg_temp.fid('Doer'), '{}', array['work']) $$, '42501', 'Only a permission manager can set Home for someone else', 'Staff cannot order someone else''s Home');
select throws_ok($$ select get_home_layout_v2(pg_temp.fid('Doer')) $$, '42501', 'Only a permission manager can set Home for someone else', 'or read it');

select pg_temp.login('Owner');
select lives_ok($$ select save_home_layout_v2(pg_temp.fid('Doer'), array['delegated'], array['reports', 'work']) $$, 'A Super Admin orders Home for a person');
select is(get_home_layout_v2(pg_temp.fid('Doer')), '{"hidden": ["delegated"], "order": ["reports", "work"]}'::jsonb, 'and reads it');
select throws_ok($$ select save_home_layout_v2(pg_temp.fid('Outsider'), '{}', array['work']) $$, '42501', 'Profile not found or not accessible', 'Another company is out of reach');

reset role;
select is((select count(*)::int from audit_logs where action = 'home_layout_saved' and new_value ? 'section_order'
  and tenant_id = (select tenant_id from user_profiles where id = pg_temp.fid('Owner'))), 2, 'Each change is audited once with the order');

select * from finish();
rollback;
