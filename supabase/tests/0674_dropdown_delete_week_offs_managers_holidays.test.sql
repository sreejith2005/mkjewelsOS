-- 0674: deleting dropdown options, several week offs and managers, holidays for some people, Assigned without Templates (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(86);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('DW test', 'dw-test') returning id into t;
  insert into tenants(name, slug) values ('DW other', 'dw-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'DW01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'DW02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'DWD1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('hr', 'hr', 'active', true, 'DW01'),
      ('owner', 'super_admin', 'active', true, 'DW01'),
      ('admin', 'admin', 'active', true, 'DW01'),
      ('staff', 'staff', 'active', true, 'DW01'),
      ('staff2', 'staff', 'active', true, 'DW01'),
      ('office', 'staff', 'active', true, 'DW01'),
      ('visitor', 'staff', 'active', true, 'DW01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-dw@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'DWO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'DWD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'EDW-' || p.name, p.name || '-dw@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'DW02' then b2 else b end, d, 'CI ' || p.name, 'EDW-' || p.name, p.name || '-dw@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    end if;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  insert into fx values ('branch', b), ('branch2', b2);
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.sign_out() returns void language sql as $$
  select set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true) $$;
grant select on fx to authenticated;
create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
update public.user_profiles set created_at = '2026-01-01', week_off = '{}' where tenant_id = pg_temp.fid('tenant');
create function pg_temp.p(p_who text) returns uuid language sql as $$ select pg_temp.fid('profile_' || p_who) $$;
create function pg_temp.as_who(p_who text) returns void language plpgsql as $$ begin perform pg_temp.sign_in(p_who); end $$;
grant execute on function pg_temp.fid(text), pg_temp.today(), pg_temp.p(text) to authenticated;
insert into fx select 'dept', department_id from user_profiles where id = pg_temp.p('staff');
insert into fx select 'dept_other', department_id from user_profiles where id = pg_temp.p('owner_other');
with d as (insert into departments(tenant_id, branch_id, name, code) values (pg_temp.fid('tenant'), pg_temp.fid('branch'), 'Accounts', 'DWD9') returning id) insert into fx select 'dept2', id from d;
update user_profiles set department_id = pg_temp.fid('dept2') where id in (pg_temp.p('office'), pg_temp.p('visitor'));
with m as (insert into dropdown_masters (tenant_id, master_type, value, label) values
  (pg_temp.fid('tenant'), 'designation', 'seller', 'Seller'), (pg_temp.fid('tenant'), 'designation', 'cashier', 'Cashier'), (pg_temp.fid('tenant'), 'designation', 'spare', 'Spare'),
  (pg_temp.fid('tenant'), 'lead_test', 'walk_in', 'Walk-in'), (pg_temp.fid('tenant'), 'lead_test', 'insta', 'Instagram'), (pg_temp.fid('tenant'), 'loose_test', 'one', 'One'),
  (pg_temp.fid('tenant'), 'task_priority', 'zz', 'Zz') returning id, value) insert into fx select 'dm_' || value, id from m;
update user_profiles set designation_id = pg_temp.fid('dm_seller') where id in (pg_temp.p('staff'), pg_temp.p('staff2'));

-- 1. Dropdown Master ------------------------------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.dropdown_usage(text)', 'EXECUTE') and not has_function_privilege('anon', 'public.delete_dropdown_option_with_audit(uuid,uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.delete_dropdown_list_with_audit(text)', 'EXECUTE'), 'nobody signed out reads or deletes dropdowns');
select ok(not has_function_privilege('authenticated', 'public.dropdown_manager()', 'EXECUTE') and not has_function_privilege('authenticated', 'public.designation_settings(uuid)', 'EXECUTE'), 'the inner steps are not callable');
select pg_temp.as_who('staff'); set local role authenticated;
select throws_ok($$ select public.dropdown_usage('designation') $$, '42501', null, 'staff do not see who has which designation');
select throws_ok(format($$ select public.delete_dropdown_option_with_audit(%L) $$, pg_temp.fid('dm_spare')), '42501', null, 'nor delete an option');
select throws_ok(format($$ select public.change_dropdown_with_audit('update', %L, 'designation', 'Seller renamed') $$, pg_temp.fid('dm_seller')), '42501', null, 'nor rename an option');
select throws_ok($$ select public.delete_dropdown_list_with_audit('loose_test') $$, '42501', null, 'nor a list');
reset role; select pg_temp.as_who('owner_other'); set local role authenticated;
select throws_ok(format($$ select public.delete_dropdown_option_with_audit(%L) $$, pg_temp.fid('dm_spare')), 'P0002', null, 'another company cannot');
select throws_ok(format($$ select public.change_dropdown_with_audit('update', %L, 'designation', 'Seller renamed') $$, pg_temp.fid('dm_seller')), '42501', null, 'another company cannot rename it');
reset role; select pg_temp.as_who('owner'); set local role authenticated;
create temp table usage on commit drop as select x from jsonb_array_elements(public.dropdown_usage('designation') -> 'options') x;
select is((select x ->> 'codeEditable' from usage where x ->> 'id' = pg_temp.fid('dm_seller')::text), 'true', 'the editor can correct the code of an assigned designation');
select is((public.change_dropdown_with_audit('update', pg_temp.fid('dm_seller'), 'designation', 'Seller', 'sales_advisor')).value, 'sales_advisor', 'an assigned designation code can be corrected');
select is((select count(*)::int from user_profiles where designation_id = pg_temp.fid('dm_seller')), 2, 'the correction keeps both staff assigned to the same designation');
select throws_ok(format($$ select public.change_dropdown_with_audit('update', %L, 'designation', 'Seller', 'PROCESS_COORDINATOR') $$, pg_temp.fid('dm_seller')), '23514', null, 'renaming a code cannot give special coordinator access');
select is((select string_agg(n ->> 'name', ', ' order by n ->> 'name') from usage, jsonb_array_elements(x -> 'people') n where x ->> 'id' = pg_temp.fid('dm_seller')::text), 'CI STAFF, CI STAFF2', 'the people of a designation');
select is((select jsonb_array_length(x -> 'people') from usage where x ->> 'id' = pg_temp.fid('dm_spare')::text), 0, 'none where there are none');
select is(public.delete_dropdown_option_with_audit(pg_temp.fid('dm_spare')), 0, 'an unused one is deleted at once');
select throws_ok(format($$ select public.delete_dropdown_option_with_audit(%L) $$, pg_temp.fid('dm_seller')), '23503', null, 'one that people have needs another for them');
select throws_ok(format($$ select public.delete_dropdown_option_with_audit(%L, %L) $$, pg_temp.fid('dm_seller'), pg_temp.fid('dm_spare')), '22023', null, 'and not a deleted one');
select throws_ok(format($$ select public.delete_dropdown_option_with_audit(%L) $$, pg_temp.fid('dm_zz')), '23514', null, 'codes the app needs stay');
reset role;
insert into attendance.check_in_skips (tenant_id, designation_id, from_day) values (pg_temp.fid('tenant'), pg_temp.fid('dm_seller'), pg_temp.today());
set local role authenticated;
select throws_ok(format($$ select public.delete_dropdown_option_with_audit(%L, %L) $$, pg_temp.fid('dm_seller'), pg_temp.fid('dm_cashier')), '23503', 'Seller is still named in: Attendance > Setup > Rules > Does not check in. Take it out there first.', 'a setting that names it is said');
reset role; delete from attendance.check_in_skips where designation_id = pg_temp.fid('dm_seller'); set local role authenticated;
select is(public.delete_dropdown_option_with_audit(pg_temp.fid('dm_seller'), pg_temp.fid('dm_cashier')), 2, 'its two people move');
reset role;
select is((select count(*)::int from user_profiles where designation_id = pg_temp.fid('dm_cashier')), 2, 'to the other designation');
select ok((select removed_at is not null and not is_active from dropdown_masters where id = pg_temp.fid('dm_seller')), 'the row stays for history, hidden');
select is((select count(*)::int from user_organization_history where old_designation_id = pg_temp.fid('dm_seller')), 2, 'the change is in their history');
select ok(exists (select 1 from audit_logs where action = 'dropdown_deleted' and record_id = pg_temp.fid('dm_seller')), 'and in the log');
set local role authenticated;
select is((public.change_dropdown_with_audit('update', pg_temp.fid('dm_spare'), 'designation', 'Spare', 'spare', 0, true)).removed_at, null, 'switched on again it is back');
select is((public.change_dropdown_with_audit('delete', pg_temp.fid('dm_insta'))).id, pg_temp.fid('dm_insta'), 'legacy delete uses the same retire-and-restore contract');
select is((public.change_dropdown_with_audit('create', null, 'lead_test', 'Instagram ads', 'insta', 3, true)).id, pg_temp.fid('dm_insta'), 'adding it again brings the same one back');
select throws_ok($$ select public.change_dropdown_with_audit('create', null, 'lead_test', 'Walk-in', 'walk_in', 0, true) $$, '23505', null, 'one that is there is still refused');
select is(public.delete_dropdown_list_with_audit('loose_test'), 1, 'a list nobody uses goes');
select throws_ok($$ select public.delete_dropdown_list_with_audit('loose_test') $$, 'P0002', null, 'once');
select is(public.create_dropdown_list_with_audit('loose_test', '[{"value": "one", "label": "Uno"}, {"value": "two", "label": "Two"}]'), 'loose_test', 'and can be made again');
select is((select string_agg(label, ',' order by sort_order) from dropdown_masters where master_type = 'loose_test' and removed_at is null), 'Uno,Two', 'with the new names');
select throws_ok($$ select public.delete_dropdown_list_with_audit('week_off') $$, '23514', null, 'a list of the app stays');
reset role;
with t as (insert into form_templates (tenant_id, name, created_by, lifecycle) values (pg_temp.fid('tenant'), 'Visit form', pg_temp.p('owner'), 'draft') returning id) insert into fx select 'form', id from t;
insert into form_fields (form_template_id, field_name, field_key, field_type, option_source, dropdown_master_type) values (pg_temp.fid('form'), 'Lead', 'lead', 'multiselect', 'dropdown_master', 'lead_test');
insert into form_fields (form_template_id, field_name, field_key, field_type, option_source, dropdown_master_type, sort_order) values (pg_temp.fid('form'), 'Designation', 'designation', 'select', 'dropdown_master', 'designation', 1);
insert into form_submissions (tenant_id, form_template_id, submitted_by, data) select pg_temp.fid('tenant'), pg_temp.fid('form'), pg_temp.p('staff'), d::jsonb from unnest(array['{"lead": "walk_in"}', '{"lead": ["walk_in", "insta"]}']) d;
set local role authenticated;
select is((select x ->> 'codeEditable' from jsonb_array_elements(public.dropdown_usage('designation') -> 'options') x where x ->> 'id' = pg_temp.fid('dm_cashier')::text), 'false', 'a shared form locks the designation code in the editor');
select throws_ok(format($$ select public.change_dropdown_with_audit('update', %L, 'designation', 'Cashier', 'billing') $$, pg_temp.fid('dm_cashier')), '23514', null, 'a designation code used by a form is protected at the API');
select is((select x -> 'uses' -> 0 from jsonb_array_elements(public.dropdown_usage('lead_test') -> 'options') x where x ->> 'id' = pg_temp.fid('dm_walk_in')::text), '{"area": "Answers in Visit form", "count": 2}'::jsonb, 'how many answers in which form');
select throws_ok($$ select public.delete_dropdown_list_with_audit('lead_test') $$, '23503', 'These forms still use this list: Visit form', 'a list in a form stays');
select is((public.change_dropdown_with_audit('update', pg_temp.fid('dm_walk_in'), 'lead_test', 'Store visit')).value, 'walk_in', 'a label-only save keeps the saved form answer code');
select throws_ok(format($$ select public.change_dropdown_with_audit('update', %L, 'lead_test', 'Store visit', 'store_visit') $$, pg_temp.fid('dm_walk_in')), '23514', null, 'a code used for form answers stays protected');
select is(public.delete_dropdown_option_with_audit(pg_temp.fid('dm_walk_in')), 0, 'a shared choice with saved answers can be deleted');
reset role;
select is(form_field_option_values(null, 'lead_test', pg_temp.fid('tenant')), '["insta"]'::jsonb, 'a new response no longer offers the deleted choice');
select is((select count(*)::int from form_submissions where form_template_id = pg_temp.fid('form')), 2, 'retiring the choice keeps the responses');

-- 2. Week off -------------------------------------------------------------------------------------------------------------
select is((select string_agg(d::date::text, ' ' order by d) from generate_series('2026-08-01'::date, '2026-08-31', '1 day') d where public.week_off_on('{saturday:1\,3}', d::date)), '2026-08-01 2026-08-15', 'first and third Saturday');
select is((select count(*)::int from generate_series('2026-08-01'::date, '2026-08-31', '1 day') d where public.week_off_on('{saturday,Sunday}', d::date)), 10, 'every Saturday and Sunday');
select ok(not public.week_off_on('{}', '2026-08-01') and not coalesce(public.week_off_on(null, '2026-08-01'), false), 'none without a week off');
select is((select string_agg(d::date::text, ' ') from generate_series('2026-08-01'::date, '2026-08-31', '1 day') d where public.week_off_on('{monday:5}', d::date)), '2026-08-31', 'a fifth Monday only where there is one');
set local role authenticated;
create function pg_temp.edit(p_who text, p jsonb) returns user_profiles language sql as $$ select public.update_user_profile_with_audit(pg_temp.p(p_who), p) $$;
select is((pg_temp.edit('staff', '{"week_off": ["Sunday", "saturday:1,3"]}')).week_off, array['sunday', 'saturday:1,3'], 'several days are saved');
select throws_ok($$ select pg_temp.edit('staff', '{"week_off": ["saturday:6"]}') $$, '22023', null, 'there is no sixth week');
select throws_ok($$ select pg_temp.edit('staff', '{"week_off": ["saturday", "saturday:1"]}') $$, '22023', null, 'a day once');
reset role;
select ok(attendance.is_week_off(pg_temp.p('staff'), '2026-08-15') and attendance.is_week_off(pg_temp.p('staff'), '2026-08-16') and not attendance.is_week_off(pg_temp.p('staff'), '2026-08-08'), 'attendance follows it');
select ok(not public.is_user_available_for_task(pg_temp.p('staff'), '2026-08-15') and public.is_user_available_for_task(pg_temp.p('staff'), '2026-08-08'), 'and so do tasks');
select ok(public.is_user_week_off_on_date(pg_temp.p('staff'), '2026-08-15') and not public.is_user_week_off_on_date(pg_temp.p('staff2'), '2026-08-15'), 'for this person only');
select pg_temp.as_who('admin'); set local role authenticated;
select throws_ok($$ select pg_temp.edit('staff', '{"week_off": []}') $$, '42501', null, 'still the Super Admin''s to change');

-- 3. Reports to several ---------------------------------------------------------------------------------------------------
reset role; select pg_temp.as_who('owner'); set local role authenticated;
select is((pg_temp.edit('staff', jsonb_build_object('reports_to_user_id', pg_temp.p('hr'), 'more_manager_ids', jsonb_build_array(pg_temp.p('admin'), pg_temp.p('hr'), pg_temp.p('admin'))))).more_manager_ids, array[pg_temp.p('admin')], 'two managers, each once');
select ok(public.is_reporting_descendant(pg_temp.p('hr'), pg_temp.p('staff')) and public.is_reporting_descendant(pg_temp.p('admin'), pg_temp.p('staff')), 'both are managers of the person');
select ok(not public.is_reporting_descendant(pg_temp.p('office'), pg_temp.p('staff')), 'nobody else is');
select throws_ok(format($$ select pg_temp.edit('admin', %L) $$, jsonb_build_object('more_manager_ids', jsonb_build_array(pg_temp.p('staff')))), '23514', null, 'no circle through a second manager');
select throws_ok(format($$ select pg_temp.edit('admin', %L) $$, jsonb_build_object('reports_to_user_id', pg_temp.p('staff'))), '23514', null, 'nor through the first');
select throws_ok(format($$ select pg_temp.edit('staff', %L) $$, jsonb_build_object('more_manager_ids', jsonb_build_array(pg_temp.p('owner_other')))), '23503', null, 'nobody of another company');
select throws_ok(format($$ select pg_temp.edit('staff', %L) $$, jsonb_build_object('more_manager_ids', jsonb_build_array(pg_temp.p('staff')))), '23514', null, 'not themselves');
select is((pg_temp.edit('staff', '{"employee_code": "987654"}')).more_manager_ids, array[pg_temp.p('admin')], 'another change leaves them');
select is((select array[x.reports_to_user_id::text, x.more_manager_ids::text] from pg_temp.edit('staff', '{"reports_to_user_id": ""}') x), array[pg_temp.p('admin')::text, '{}'], 'without the main one the next is the main one');
select lives_ok(format($$ select pg_temp.edit('staff', %L) $$, jsonb_build_object('reports_to_user_id', pg_temp.p('hr'), 'more_manager_ids', jsonb_build_array(pg_temp.p('office')))), 'two again');
reset role;
update user_profiles set account_status = 'left', working_status = 'resigned' where id = pg_temp.p('office');
select is((select more_manager_ids from user_profiles where id = pg_temp.p('staff')), '{}'::uuid[], 'someone who left is nobody''s manager');
update user_profiles set account_status = 'active', working_status = 'active' where id = pg_temp.p('office');

-- 4. Holidays -------------------------------------------------------------------------------------------------------------
create function pg_temp.hol(p_who text, p_day date) returns text language sql as $$ select attendance.holiday_name(pg_temp.p(p_who), p_day) $$;
grant execute on function pg_temp.hol(text,date) to authenticated;
select ok(not has_function_privilege('anon', 'public.attendance_holiday_set(jsonb)', 'EXECUTE'), 'nobody signed out sets a holiday');
select pg_temp.as_who('staff'); set local role authenticated;
select throws_ok($$ select public.attendance_holiday_set('{"day": "2027-01-10", "name": "Mine"}') $$, '42501', null, 'staff set none');
reset role; select pg_temp.as_who('owner'); set local role authenticated;
select lives_ok($$ select public.attendance_holiday_set('{"day": "2027-01-26", "name": "Republic Day"}') $$, 'for everyone');
select lives_ok(format($$ select public.attendance_holiday_set(%L) $$, jsonb_build_object('day', '2027-02-01', 'name', 'Jain New Year', 'some', true, 'department_ids', jsonb_build_array(pg_temp.fid('dept2')), 'except_ids', jsonb_build_array(pg_temp.p('visitor')))), 'for a department without one person');
select lives_ok(format($$ select public.attendance_holiday_set(%L) $$, jsonb_build_object('day', '2027-02-01', 'name', 'Own day', 'some', true, 'person_ids', jsonb_build_array(pg_temp.p('staff')))), 'and for one person on the same day');
select throws_ok($$ select public.attendance_holiday_set('{"day": "2027-02-02", "name": "Nobody", "some": true}') $$, '22023', null, 'some people means somebody');
select throws_ok($$ select public.attendance_holiday_set('{"day": "2027-01-26", "name": "Again"}') $$, '23505', null, 'everyone has one holiday a day');
select throws_ok(format($$ select public.attendance_holiday_set(%L) $$, jsonb_build_object('day', '2027-02-03', 'name', 'Foreign', 'some', true, 'department_ids', jsonb_build_array(pg_temp.fid('dept_other')))), '42501', null, 'no department of another company');
select throws_ok(format($$ select public.attendance_holiday_set(%L) $$, jsonb_build_object('day', '2027-02-03', 'name', 'Foreign', 'some', true, 'person_ids', jsonb_build_array(pg_temp.p('owner_other')))), '42501', null, 'nor a person');
select is((select x -> 'department_ids' ->> 0 from jsonb_array_elements(public.attendance_setup() -> 'holidays') x where x ->> 'name' = 'Jain New Year'), pg_temp.fid('dept2')::text, 'Setup shows for whom');
reset role;
select is(array[pg_temp.hol('office', '2027-02-01'), pg_temp.hol('visitor', '2027-02-01'), pg_temp.hol('staff', '2027-02-01'), pg_temp.hol('staff2', '2027-02-01')], array['Jain New Year', null, 'Own day', null], 'each has their own');
select is(array[pg_temp.hol('office', '2027-01-26'), pg_temp.hol('visitor', '2027-01-26')], array['Republic Day', 'Republic Day'], 'and everyone the common one');
update user_profiles set department_id = pg_temp.fid('dept2') where id = pg_temp.p('staff2');
select is(pg_temp.hol('staff2', '2027-02-01'), 'Jain New Year', 'someone new in the department has it too');
set local role authenticated;
select lives_ok(format($$ select public.attendance_holiday_set(%L) $$, jsonb_build_object('id', (select x ->> 'id' from jsonb_array_elements(public.attendance_setup() -> 'holidays') x where x ->> 'name' = 'Own day'), 'day', '2027-02-05', 'name', 'Own day', 'some', true, 'person_ids', jsonb_build_array(pg_temp.p('visitor')))), 'a holiday is changed');
select lives_ok($$ select public.attendance_holiday_save('2027-08-15', 'Independence Day', null) $$, 'the older call still works');
reset role;
select is(array[pg_temp.hol('staff', '2027-02-01'), pg_temp.hol('visitor', '2027-02-05')], array[null, 'Own day'], 'for the new day and person');
select ok(exists (select 1 from audit_logs where action = 'attendance_holiday_changed'), 'and it is on record');

-- 5. Assigned -------------------------------------------------------------------------------------------------------------
insert into task_templates (tenant_id, branch_id, department_id, title, task_type, schedule_kind, recurrence_rule, starts_on, planned_time, due_time, priority, default_assignee_type, default_assignee_user_id, assignment_status, is_active, created_by)
select pg_temp.fid('tenant'), pg_temp.fid('branch'), pg_temp.fid('dept'), x.title, 'checklist', 'daily', 'FREQ=DAILY', '2026-08-01', '10:00', '11:00', 'medium', 'specific_user', pg_temp.p(x.who), 'assigned', x.on_, pg_temp.p('owner')
  from (values ('Open the shop', 'staff', true), ('Old round', 'staff', false), ('Count', 'visitor', true)) x(title, who, on_);
update user_profiles set account_status = 'inactive', is_login_enabled = false where id = pg_temp.p('visitor');
set local role authenticated;
select is((select array[(select string_agg(t ->> 'title', ',') from jsonb_array_elements(x -> 'tasks') t), (select string_agg(t ->> 'title', ',') from jsonb_array_elements(x -> 'off') t)] from public.get_person_task_list_v1(pg_temp.p('staff')) x), array['Open the shop', 'Old round'], 'the list has what is switched off apart');
select is((select string_agg(x ->> 'name', ',') from jsonb_array_elements(public.get_task_assignments_v1() -> 'former') x), 'CI VISITOR', 'someone switched off who still has tasks');
select ok(not exists (select 1 from jsonb_array_elements(public.get_task_assignments_v1() -> 'people') x where x ->> 'name' = 'CI VISITOR'), 'is not among the others');
reset role; select pg_temp.as_who('staff'); set local role authenticated;
select is(public.get_person_task_list_v1() -> 'off', '[]'::jsonb, 'a person does not see what is switched off');
reset role;
select ok(not exists (select 1 from public.feature_registry() where id = 'task_templates.templates'), 'Templates has no switch any more');
select * from finish();
rollback;
