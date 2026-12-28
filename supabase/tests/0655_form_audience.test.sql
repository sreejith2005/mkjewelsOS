-- 0655: who can see each form: everyone, chosen departments, chosen people (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('65300000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated', 'fau-' || n || '@example.invalid', now(), now()
from generate_series(1, 8) n;
insert into tenants(id, name, slug) values ('65310000-0000-4000-8000-000000000001', 'Form audience', 'form-audience-0655'),
  ('65310000-0000-4000-8000-000000000002', 'Other company', 'form-audience-0655-b');
insert into branches(id, tenant_id, name, code) values
  ('65320000-0000-4000-8000-000000000001', '65310000-0000-4000-8000-000000000001', 'Head office', 'FAU-HO'),
  ('65320000-0000-4000-8000-000000000002', '65310000-0000-4000-8000-000000000002', 'Elsewhere', 'FAU-EL');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('65330000-0000-4000-8000-000000000001', '65310000-0000-4000-8000-000000000001', null, 'Zzq CRM', 'FAU-CRM'),
  ('65330000-0000-4000-8000-000000000002', '65310000-0000-4000-8000-000000000001', null, 'Zzq Sales', 'FAU-SAL'),
  ('65330000-0000-4000-8000-000000000003', '65310000-0000-4000-8000-000000000001', null, 'Zzq Office', 'FAU-OFF'),
  ('65330000-0000-4000-8000-000000000004', '65310000-0000-4000-8000-000000000002', null, 'Elsewhere', 'FAU-OTH');
-- 1 the owner, 2 and 3 in CRM, 4 and 5 in Sales, 6 another company's owner, 7 in the Office, 8 an inactive person of Sales.
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, working_status, account_status, is_login_enabled)
select ('65340000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('65300000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid,
  ('65310000-0000-4000-8000-00000000000' || f.t)::uuid, ('65320000-0000-4000-8000-00000000000' || f.t)::uuid,
  ('65330000-0000-4000-8000-00000000000' || f.dep)::uuid,
  f.name, '00065500' || lpad(f.n::text, 2, '0'), 'fau-' || f.n || '@example.invalid', 'FAU-' || f.n, f.role::user_role, f.st::working_status, 'active', true
from (values (1, 'ZZQ OWNER', 'super_admin', 3, 1, 'active'), (2, 'ZZQASHA CRM', 'staff', 1, 1, 'active'), (3, 'ZZQBINA CRM', 'staff', 1, 1, 'active'), (4, 'ZZQCHIRAG SALES', 'staff', 2, 1, 'active'),
  (5, 'ZZQDEV SALES', 'staff', 2, 1, 'active'), (6, 'ZZQ ELSEWHERE', 'super_admin', 4, 2, 'active'), (7, 'ZZQFARAH OFFICE', 'staff', 3, 1, 'active'), (8, 'ZZQ LEFT', 'staff', 2, 1, 'inactive')) as f(n, name, role, dep, t, st);

-- 1 an ordinary library form, 2 a workflow's step form (listed under FMS), 3 the form opened after a call, 4 another company's.
insert into form_templates(id, tenant_id, name, family_id, lifecycle, library_visible)
select ('65350000-0000-4000-8000-00000000000' || n)::uuid, ('65310000-0000-4000-8000-00000000000' || t)::uuid, 'Zzq Form ' || n, ('65360000-0000-4000-8000-00000000000' || n)::uuid, 'published', true
from (values (1, 1), (2, 1), (3, 1), (4, 2)) f(n, t);
insert into form_fields(form_template_id, field_name, field_type, field_key, sort_order)
select ('65350000-0000-4000-8000-00000000000' || n)::uuid, 'Remark', 'text', 'remark', 1 from generate_series(1, 4) n;
insert into form_family_placements(tenant_id, family_id, placement) values ('65310000-0000-4000-8000-000000000001', '65360000-0000-4000-8000-000000000002', 'fms');
insert into customer.call_settings(tenant_id, interaction_form_id) values ('65310000-0000-4000-8000-000000000001', '65350000-0000-4000-8000-000000000003')
on conflict (tenant_id) do update set interaction_form_id = excluded.interaction_form_id;

create function pg_temp.act(n int) returns text language sql as $$ select set_config('request.jwt.claim.sub', '65300000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'), true) $$;
create function pg_temp.form(n int) returns uuid language sql as $$ select ('65350000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.fam(n int) returns uuid language sql as $$ select ('65360000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.person(n int) returns uuid language sql as $$ select ('65340000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.dep(n int) returns uuid language sql as $$ select ('65330000-0000-4000-8000-00000000000' || n)::uuid $$;
-- Who of 1-5 and 7 can open form n from the library.
create function pg_temp.openers(p_form int) returns text language plpgsql as $$
declare v text := ''; n int; v_was text := current_setting('request.jwt.claim.sub', true);
begin
  foreach n in array array[1, 2, 3, 4, 5, 7] loop perform pg_temp.act(n); if can_open_form_from_library(pg_temp.form(p_form)) then v := v || n; end if; end loop;
  perform set_config('request.jwt.claim.sub', v_was, true);
  return v;
end $$;
grant execute on function pg_temp.act(int), pg_temp.form(int), pg_temp.fam(int), pg_temp.person(int), pg_temp.dep(int), pg_temp.openers(int) to authenticated, anon;

select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select pg_temp.act(1);
select is(pg_temp.openers(1), '123457', 'before any rule everybody can open the form');
select pg_temp.act(2);
select is(form_hidden_families(), '{}'::uuid[], '... and nothing is hidden');

-- ------------------------------------------------------------------ who may set it
select throws_ok($$select form_audience_v1(pg_temp.fam(1))$$, '42501', null, 'staff cannot read a form''s rules');
select throws_ok($$select form_audience_save_v1(pg_temp.fam(1), false, '[]', '[]')$$, '42501', null, 'staff cannot set them');
select throws_ok($$select form_access_of_person_v1(pg_temp.person(3))$$, '42501', null, 'staff cannot read a person''s form access');
select throws_ok($$select form_access_save_v1(pg_temp.person(2), jsonb_build_array(jsonb_build_object('id', pg_temp.fam(1), 'visible', true)))$$, '42501', null, 'staff cannot give themselves a form');
select throws_ok($$select * from form_audience_rules$$, '42501', null, 'the tables are closed to the app');
select throws_ok($$insert into form_audiences(tenant_id, family_id, everyone) values ('65310000-0000-4000-8000-000000000001', pg_temp.fam(1), true)$$, '42501', null, '... for writing too');
select throws_ok($$select form_seen_by('65310000-0000-4000-8000-000000000001', pg_temp.fam(1), pg_temp.person(2), null)$$, '42501', null, 'the rule itself is not callable');
select pg_temp.act(6);
select throws_ok($$select form_audience_save_v1(pg_temp.fam(1), false, '[]', '[]')$$, '42501', null, 'another company''s owner cannot set it');
select throws_ok($$select form_access_of_person_v1(pg_temp.person(2))$$, '42501', null, '... nor read our people');

-- ------------------------------------------------------------------ from the form
select pg_temp.act(1);
select is((select string_agg(d ->> 'name' || ':' || jsonb_array_length(d -> 'people'), ', ' order by d ->> 'name') from jsonb_array_elements(form_audience_v1(pg_temp.fam(1)) -> 'staff') d),
  'Zzq CRM:2, Zzq Office:2, Zzq Sales:2', 'the form lists each department with its active people');
select lives_ok($$select form_audience_save_v1(pg_temp.fam(1), false, jsonb_build_array(jsonb_build_object('id', pg_temp.dep(1), 'visible', true)), '[]')$$, 'only CRM sees form 1');
select is(pg_temp.openers(1), '123', 'CRM and the owner open it; Sales and the Office do not');
select lives_ok($$select form_audience_save_v1(pg_temp.fam(1), false, jsonb_build_array(jsonb_build_object('id', pg_temp.dep(1), 'visible', true)),
  jsonb_build_array(jsonb_build_object('id', pg_temp.person(3), 'visible', false), jsonb_build_object('id', pg_temp.person(4), 'visible', true)))$$, 'one CRM person out, one Sales person in');
select is(pg_temp.openers(1), '124', 'the person''s own rule wins over the department''s');
select is(form_audience_v1(pg_temp.fam(1)) #>> '{people,0,name}', 'ZZQBINA CRM', 'what was saved is read back');
select lives_ok($$select form_audience_save_v1(pg_temp.fam(2), true, jsonb_build_array(jsonb_build_object('id', pg_temp.dep(2), 'visible', false)), '[]')$$, 'everyone but Sales sees the workflow form');
select is(pg_temp.openers(2), '1237', 'a department can be left out of a form for everyone');

select pg_temp.act(4);
select is(form_hidden_families(), array[pg_temp.fam(2)], 'Sales is told which forms to leave out of its list');
select ok(not pg_temp.form(2) = any (form_library_fillable_ids()) and pg_temp.form(1) = any (form_library_fillable_ids()), '... and can fill only the others');
select is((select count(*)::int from form_templates where id = pg_temp.form(2)), 0, 'a hidden form cannot be read from the API either');
select is((select count(*)::int from form_fields where form_template_id = pg_temp.form(2)), 0, '... nor its questions');
select throws_ok($$select submit_form_with_audit(pg_temp.form(2), '{"remark":"x"}'::jsonb)$$, '42501', null, 'a hidden form cannot be sent');
select pg_temp.act(3);
select is((select count(*)::int from form_templates where id = pg_temp.form(1)), 0, 'a CRM person who was left out cannot read it');

-- ------------------------------------------------------------------ work still opens
reset role;
insert into task_instances(id, tenant_id, branch_id, task_type, title, status, planned_datetime, source, created_by, form_template_id, requires_form, scheduled_date)
values ('65370000-0000-4000-8000-000000000001', '65310000-0000-4000-8000-000000000001', '65320000-0000-4000-8000-000000000001', 'delegation', 'Zzq form task', 'pending', now() + interval '1 day', 'manual',
  pg_temp.person(1), pg_temp.form(1), true, current_date);
insert into task_assignees(task_instance_id, user_profile_id, role_at_task, is_original, is_active) values ('65370000-0000-4000-8000-000000000001', pg_temp.person(3), 'doer', true, true);
set local role authenticated;
select is((select count(*)::int from form_templates where id = pg_temp.form(1)), 1, 'a form on a task given to the person opens for that task');
select ok(not can_open_form_from_library(pg_temp.form(1)), '... but not from the library');
select pg_temp.act(1);
select lives_ok($$select form_audience_save_v1(pg_temp.fam(3), false, '[]', '[]')$$, 'nobody is chosen for the form of a call');
reset role;
insert into user_permission_overrides(tenant_id, user_profile_id, permission_key, effect) values ('65310000-0000-4000-8000-000000000001', pg_temp.person(2), 'crm.make_calls', 'grant'),
  ('65310000-0000-4000-8000-000000000001', pg_temp.person(5), 'crm.make_calls', 'deny');
set local role authenticated;
select pg_temp.act(2);
select ok(can_open_form_from_library(pg_temp.form(3)), 'it still opens after a call for a person who makes calls');
select pg_temp.act(5);
select ok(not can_open_form_from_library(pg_temp.form(3)), '... and for nobody else');

-- ------------------------------------------------------------------ from the person
select pg_temp.act(1);
select is((select string_agg(f ->> 'name' || ':' || (f ->> 'visible') || ':' || (f ->> 'usual') || ':' || coalesce(f ->> 'own', '-') || case when (f ->> 'fms')::boolean then ':fms' else '' end, ', ' order by f ->> 'name')
    from jsonb_array_elements(form_access_of_person_v1(pg_temp.person(4)) -> 'forms') f),
  'Zzq Form 1:true:false:true, Zzq Form 2:false:false:-:fms, Zzq Form 3:false:false:-', 'a Sales person''s forms, with their own setting marked');
select is(form_access_save_v1(pg_temp.person(4), jsonb_build_array(jsonb_build_object('id', pg_temp.fam(2), 'visible', true), jsonb_build_object('id', pg_temp.fam(1), 'visible', null))), 2,
  'the workflow form is given to them, form 1 goes back to its own setting');
select is(pg_temp.openers(1) || ' ' || pg_temp.openers(2), '12 12347', '... and both take effect');
select is(form_access_save_v1(pg_temp.person(4), jsonb_build_array(jsonb_build_object('id', pg_temp.fam(2), 'visible', true))), 0, 'saving the same again changes nothing');
select is(form_audience_v1(pg_temp.fam(2)) -> 'people' -> 0 ->> 'name', 'ZZQCHIRAG SALES', 'the form shows the same rule');
select is(form_access_save_v1(pg_temp.person(7), jsonb_build_array(jsonb_build_object('id', pg_temp.fam(1), 'visible', true))), 1, 'one person of a department without a rule can be let in');
select is(pg_temp.openers(1), '127', '... to a form that is not for everyone');
select ok((form_access_of_person_v1(pg_temp.person(1)) ->> 'manages')::boolean, 'a person who manages forms is marked: they see every form');

-- ------------------------------------------------------------------ refused lists
select throws_ok($$select form_audience_save_v1(pg_temp.fam(1), true, jsonb_build_array(jsonb_build_object('id', pg_temp.dep(4), 'visible', true)), '[]')$$, '42501', null, 'another company''s department is refused');
select throws_ok($$select form_audience_save_v1(pg_temp.fam(1), true, '[]', jsonb_build_array(jsonb_build_object('id', pg_temp.person(6), 'visible', true)))$$, '42501', null, '... and its people');
select throws_ok($$select form_audience_save_v1(pg_temp.fam(1), true, jsonb_build_array(jsonb_build_object('id', pg_temp.dep(1), 'visible', true), jsonb_build_object('id', pg_temp.dep(1), 'visible', false)), '[]')$$,
  '22023', null, 'the same department twice is refused');
select throws_ok($$select form_audience_save_v1(pg_temp.fam(1), true, '[{"id":"x","visible":true}]', '[]')$$, '22023', null, 'an unreadable list is refused');
select throws_ok($$select form_audience_save_v1(pg_temp.fam(1), true, '[]', jsonb_build_array(jsonb_build_object('id', pg_temp.person(2))))$$, '22023', null, 'a rule must say in or out');
select throws_ok($$select form_audience_save_v1(pg_temp.fam(4), true, '[]', '[]')$$, '42501', null, 'another company''s form is refused');
select throws_ok($$select form_access_save_v1(pg_temp.person(4), jsonb_build_array(jsonb_build_object('id', pg_temp.fam(4), 'visible', true)))$$, '42501', null, '... from the person''s side too');
select is(pg_temp.openers(1), '127', 'a refused save changes nothing');

-- ------------------------------------------------------------------ the record, and Developer Mode
reset role;
select is((select string_agg(action || ':' || n, ', ' order by action) from (select action, count(*) n from audit_logs where tenant_id = '65310000-0000-4000-8000-000000000001' and action like 'form_a%' group by 1) x),
  'form_access_saved:2, form_audience_saved:4', 'each change is in the audit log once');
select is((select new_value #>> '{changes,0,form}' from audit_logs where action = 'form_access_saved' and tenant_id = '65310000-0000-4000-8000-000000000001' order by created_at, id limit 1) like 'Zzq Form%', true, '... naming the form');
insert into user_permission_overrides(tenant_id, user_profile_id, permission_key, effect) values ('65310000-0000-4000-8000-000000000001', pg_temp.person(2), 'forms.manage', 'grant');
insert into tenant_section_controls(tenant_id, feature_availability) values ('65310000-0000-4000-8000-000000000001', '{"users.forms": false}')
on conflict (tenant_id) do update set feature_availability = excluded.feature_availability;
set local role authenticated;
select pg_temp.act(2);
select is(form_hidden_families(), '{}'::uuid[], 'a person given Manage forms sees every form');
select throws_ok($$select form_access_of_person_v1(pg_temp.person(4))$$, '42501', null, 'with the part off in Developer Mode, Users > Form access is closed');
select lives_ok($$select form_audience_v1(pg_temp.fam(1))$$, '... and the form''s own setting is not');
set local role anon;
select throws_ok($$select form_hidden_families()$$, '42501', null, 'nobody signed out can call it');
reset role;
-- A person or a department that is deleted takes its rules along.
delete from user_profiles where id = pg_temp.person(7);
select is((select count(*)::int from form_audience_rules where family_id = pg_temp.fam(1) and user_profile_id is not null), 1, 'a deleted person''s rule goes with them');
select * from finish();
rollback;
