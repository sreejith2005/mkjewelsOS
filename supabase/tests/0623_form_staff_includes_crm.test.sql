-- 0623: a form for "Staff" includes the CRM department; the workflow choice, preview and save agree (synthetic data).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

create temporary table fx(name text primary key, id uuid);
grant all on fx to authenticated;
do $$
declare t uuid; t2 uuid; b uuid; d_crm uuid; d_sales uuid; a uuid; u uuid; f uuid; flow uuid; s uuid; fin uuid; p record;
begin
  insert into tenants(name, slug) values ('0623 forms', 'forms-0623') returning id into t;
  insert into branches(tenant_id, name, code) values (t, 'Bandra', 'F623') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'CRM', 'F623C') returning id into d_crm;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'F623S') returning id into d_sales;
  -- asha and ravi are Staff of the CRM department (stored role crm since 0572); sam is Staff in Sales.
  for p in select * from (values ('asha', d_crm, 'staff'), ('ravi', d_crm, 'staff'), ('sam', d_sales, 'staff'), ('mona', d_sales, 'manager'), ('gone', d_crm, 'staff')) x(name, dept, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0623@test.local', 'x', now(), now()) returning id into a;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, is_login_enabled)
    values (t, a, b, p.dept, p.name, 'F623-' || p.name, p.name || '-0623@test.local', p.role::user_role, 'active', true) returning id into u;
    insert into fx values (p.name, u), (p.name || '_auth', a);
  end loop;
  update user_profiles set working_status = 'inactive', is_login_enabled = false where id = (select id from fx where name = 'gone');
  insert into fx values ('tenant', t);

  -- Forms: for Staff (like INSTAGRAM ASSIGNEE FORM), CRM department only, managers only, and a hidden one.
  for p in select * from (values ('staff_form', '{"roles":["staff"]}', true), ('crm_form', '{"roles":["crm"]}', true),
                                 ('manager_form', '{"roles":["manager"]}', true), ('hidden_form', '{"roles":["staff"]}', false)) x(name, perms, visible) loop
    insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions, created_by, updated_by)
      values (t, 'Zzq ' || p.name, 1, 'draft', true, p.perms::jsonb, u, u) returning id into f;
    insert into form_fields(form_template_id, field_key, field_name, field_type, sort_order) values (f, 'note', 'Note', 'text', 0);
    update form_templates set lifecycle = 'published', published_at = now(), library_visible = p.visible where id = f;
    insert into fx values (p.name, f);
  end loop;

  -- A workflow started by each of the staff form and the manager form.
  for p in select * from (values ('staff_flow', 'staff_form'), ('manager_flow', 'manager_form')) x(name, form) loop
    insert into fms_flows(tenant_id, family_id, version, name, scope_type, status, is_active, created_by, updated_by)
      values (t, gen_random_uuid(), 1, 'Zzq ' || p.name, 'tenant', 'draft', true, u, u) returning id into flow;
    insert into fms_stages(fms_flow_id, stage_key, name, step_type, sort_order, is_required, planned_time_rule, form_template_id)
      values (flow, 'start', 'Form', 'form', 0, true, '{"deadlineEnabled":false}', (select id from fx where name = p.form)) returning id into s;
    insert into fms_stages(fms_flow_id, stage_key, name, step_type, sort_order, is_required, planned_time_rule)
      values (flow, 'finish', 'Finish', 'task', 1, true, '{"deadlineEnabled":false}') returning id into fin;
    update fms_stages set default_next_stage_id = fin where id = s;
    update fms_flows set status = 'published' where id = flow;
    insert into fx values (p.name, flow);
  end loop;

  insert into tenants(name, slug) values ('0623 other', 'forms-0623-other') returning id into t2;
  insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions) values (t2, 'Zzq other tenant', 1, 'draft', true, '{"roles":["staff"]}') returning id into f;
  insert into form_fields(form_template_id, field_key, field_name, field_type, sort_order) values (f, 'note', 'Note', 'text', 0);
  update form_templates set lifecycle = 'published', published_at = now() where id = f;
  insert into fx values ('other_form', f);
end $$;
create function pg_temp.fid(p_name text) returns uuid language sql as $$ select id from fx where name = p_name $$;
create function pg_temp.sign_in(p_name text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.fid(p_name || '_auth')::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
grant execute on function pg_temp.fid(text) to authenticated;

select is((select user_role::text from user_profiles where id = pg_temp.fid('asha')), 'crm', 'a Staff member of the CRM department has the role crm (0572)');

-- The incident: a CRM employee fills a form for Staff that starts a workflow.
select pg_temp.sign_in('asha');
set local role authenticated;
select is(can_open_form_from_library(pg_temp.fid('staff_form')), true, 'a form for Staff is for the CRM department too');
select is(pg_temp.fid('staff_form') = any (form_library_fillable_ids()), true, '... and the Forms page offers it');
select is(jsonb_array_length(list_fms_form_starters(pg_temp.fid('staff_form'))), 1, '... with its one workflow');
create temporary table started on commit drop as
  select submit_form_and_start_fms_idempotent(pg_temp.fid('staff_form'), '{"note":"Zzq lead"}', 'aaaaaaaa-0623-4000-8000-000000000001', pg_temp.fid('staff_flow')) as result;
select isnt((select result ->> 'instance_id' from started), null, 'submitting starts the workflow');
select is(submit_form_and_start_fms_idempotent(pg_temp.fid('staff_form'), '{"note":"Zzq lead"}', 'aaaaaaaa-0623-4000-8000-000000000001', pg_temp.fid('staff_flow')),
          (select result from started), 'a retry or double tap returns the same result');
reset role;
select is((select count(*)::int from form_submissions where form_template_id = pg_temp.fid('staff_form')), 1, 'one form submission');
select is((select count(*)::int from fms_instances where fms_flow_id = pg_temp.fid('staff_flow')), 1, 'one workflow run');
select is((select submitted_by from form_submissions where form_template_id = pg_temp.fid('staff_form')), pg_temp.fid('asha'), 'submitted as the CRM employee herself');
select ok(exists (select 1 from audit_logs where record_id = (select (result ->> 'submission_id')::uuid from started)), 'the submission is audited');

-- CRM department only.
select pg_temp.sign_in('ravi');
set local role authenticated;
select is(can_open_form_from_library(pg_temp.fid('crm_form')), true, 'a form for the CRM department is open to the CRM department');
reset role;
select pg_temp.sign_in('sam');
set local role authenticated;
select is(can_open_form_from_library(pg_temp.fid('staff_form')), true, 'Staff outside CRM keep their forms for Staff');
select is(can_open_form_from_library(pg_temp.fid('crm_form')), false, '... but not a form for the CRM department only');
select throws_ok($$ select submit_form_with_audit(pg_temp.fid('crm_form'), '{"note":"x"}') $$, '42501', NULL, '... and cannot submit it directly');
reset role;

-- Still refused: a form for managers, a hidden form, another tenant's form, an inactive person.
select pg_temp.sign_in('ravi');
set local role authenticated;
select is(can_open_form_from_library(pg_temp.fid('manager_form')), false, 'a CRM employee cannot fill a form for managers');
select is(jsonb_array_length(list_fms_form_starters(pg_temp.fid('manager_form'))), 0, '... and is not offered its workflow, so the save can never refuse an offered choice');
select throws_ok($$ select submit_form_and_start_fms_idempotent(pg_temp.fid('manager_form'), '{"note":"x"}', gen_random_uuid(), pg_temp.fid('manager_flow')) $$,
                 '42501', NULL, '... and a direct save is refused');
select is(pg_temp.fid('manager_form') = any (form_library_fillable_ids()), false, '... and it is not shown as fillable');
select is(can_open_form_from_library(pg_temp.fid('hidden_form')), false, 'a form hidden from the Library is not fillable from it');
select is(pg_temp.fid('hidden_form') = any (form_library_fillable_ids()), false, '... nor listed');
select is(pg_temp.fid('other_form') = any (form_library_fillable_ids()), false, 'another company''s form is never listed');
select throws_ok($$ select submit_form_with_audit(pg_temp.fid('other_form'), '{"note":"x"}') $$, '42501', NULL, '... nor accepted');
reset role;
select is((select count(*)::int from fms_instances where fms_flow_id = pg_temp.fid('manager_flow')), 0, 'no workflow was started by a refused save');
select pg_temp.sign_in('gone');
set local role authenticated;
select is(form_library_fillable_ids(), '{}'::uuid[], 'an inactive person has nothing to fill');
reset role;

select * from finish();
rollback;
