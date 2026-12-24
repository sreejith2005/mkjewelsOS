-- 0617: Training Videos: who may open it, its Developer Mode switch and its place in the saved menu order (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);
set search_path = public, extensions;

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0617 test', 'training-0617') returning id into t;
  insert into branches(tenant_id, name, code) values (t, 'Store', 'TR617') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'TRD617') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('owner', 'super_admin'), ('staff', 'staff'), ('cleaner', 'housekeeping'), ('blocked', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0617@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0617 ' || p.name, 'E0617-' || p.name, p.name || '-0617@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  insert into user_permission_overrides(user_profile_id, tenant_id, permission_key, effect) select id, t, 'training.view', 'deny' from fx where label = 'profile_blocked';
end $$;
grant select on fx to authenticated;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id::text from fx where label = p_who), true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
grant execute on all functions in schema pg_temp to authenticated;

select is((select kind || '|' || page_id || '|' || cardinality(default_roles) from permission_catalog where key = 'training.view'), 'module|training|8', 'Open Training Videos is a section permission every role has');
select is((default_section_availability() ->> 'training')::boolean, true, 'the section is on by default');
select lives_ok($$ select validated_section_availability('{"training": false}') $$, 'Developer Mode may switch it');
select throws_ok($$ select validated_section_availability('{"trainings": false}') $$, null, null, 'an unknown section is still refused');
select ok(not has_function_privilege('authenticated', 'public.save_sidebar_order(text[])', 'EXECUTE')
          and has_function_privilege('authenticated', 'public.save_company_sidebar_order(text[],text[])', 'EXECUTE')
          and not has_function_privilege('anon', 'public.save_company_sidebar_order(text[],text[])', 'EXECUTE'), 'the menu order functions keep their grants');

set local role authenticated;
select pg_temp.sign_in('staff');
select is(has_permission('training.view'), true, 'staff may open it');
select is(module_accessible('training', true), true, '... and the section is accessible');
select throws_ok($$ select save_company_sidebar_order(array['training'], '{}') $$, '42501', null, '... but staff cannot order the company menu');
select pg_temp.sign_in('cleaner');
select is(has_permission('training.view'), true, 'housekeeping may open it');
select pg_temp.sign_in('blocked');
select is(has_permission('training.view'), false, 'a person it was taken from may not');
select is(module_accessible('training', true), false, '... and the section is closed to them');

select pg_temp.sign_in('owner');
select is(save_company_sidebar_order(array['home', 'training'], '{}'), array['home', 'training'], 'the Super Admin may place it in the company menu');
select lives_ok($$ select save_section_controls_with_audit(false, get_section_availability() -> 'section_availability' || '{"training": false}', get_section_availability() -> 'feature_availability', (get_section_availability() ->> 'settings_version')::integer, gen_random_uuid()) $$, 'the Super Admin switches the section off');
select pg_temp.sign_in('staff');
select is(module_accessible('training', false), false, '... and it is closed for staff');

select * from finish();
rollback;
