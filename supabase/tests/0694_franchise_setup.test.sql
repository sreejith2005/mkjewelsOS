-- 0694: each franchise's own setup - walk-in form, attendance rules, salary slip details, holidays, forms and workflows (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('customer.book', 'v2', true);

create temp table fx(label text primary key, id uuid);
create temp table res(label text primary key, v jsonb);
do $$
declare t uuid; t2 uuid; m uuid; a uuid; x uuid; bb uuid; ba uuid; be uuid; bo uuid; d uuid; d2 uuid; d3 uuid; d4 uuid; v_auth uuid; v_id uuid; p record; f uuid;
begin
  insert into tenants(name, slug) values ('FS test', 'fs-0694') returning id into t;
  insert into tenants(name, slug) values ('FS other', 'fs-0694-o') returning id into t2;
  insert into franchise_groups(tenant_id, name, code) values (t, 'Mumbai', 'FSM') returning id into m;
  insert into franchise_groups(tenant_id, name, code) values (t, 'Ahmedabad', 'FSA') returning id into a;
  insert into franchise_groups(tenant_id, name, code) values (t2, 'Elsewhere', 'FSX') returning id into x;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'FS Bandra', 'FSB', m) returning id into bb;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'FS CG Road', 'FSC', a) returning id into ba;
  insert into branches(tenant_id, name, code) values (t, 'FS Exhibition', 'FSE') returning id into be;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t2, 'FS Other', 'FSO', x) returning id into bo;
  insert into departments(tenant_id, branch_id, name, code) values (t, bb, 'Sales', 'FSD1') returning id into d;
  insert into departments(tenant_id, branch_id, name, code) values (t, ba, 'Sales', 'FSD2') returning id into d2;
  insert into departments(tenant_id, branch_id, name, code) values (t, be, 'Sales', 'FSD3') returning id into d3;
  insert into departments(tenant_id, branch_id, name, code) values (t2, bo, 'Sales', 'FSD4') returning id into d4;
  insert into fx values ('tenant', t), ('mumbai', m), ('ahmedabad', a), ('elsewhere', x), ('bandra', bb), ('cg', ba);
  for p in select * from (values ('super', 'super_admin', t, bb, d), ('mum', 'staff', t, bb, d), ('ahd', 'staff', t, ba, d2), ('expo', 'staff', t, be, d3),
      ('crm_mum', 'crm', t, bb, d), ('crm_ahd', 'crm', t, ba, d2), ('hr_ahd', 'hr', t, ba, d2), ('stranger', 'super_admin', t2, bo, d4)) as v(name, role, tenant, branch, dep) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0694@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (p.tenant, v_auth, p.branch, p.dep, 'FS ' || p.name, 'FS-' || p.name, p.name || '-0694@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_p', v_id);
  end loop;
  insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions, library_visible, created_by, updated_by)
  values (t, 'FS walk-in', 1, 'draft', true, '{"roles":["crm","staff","manager","super_admin","admin"]}', true, (select id from fx where label = 'super_p'), (select id from fx where label = 'super_p')) returning id into f;
  insert into form_fields(form_template_id, field_key, field_name, field_type, sort_order, is_required, options) values
    (f, 'client_name', 'Client name', 'text', 0, true, null), (f, 'mobile', 'Mobile', 'text', 1, true, null),
    (f, 'visit_status', 'Bought?', 'select', 2, true, '[{"value":"yes","label":"YES"},{"value":"no","label":"NO"}]'), (f, 'city', 'City', 'text', 3, false, null);
  update form_templates set lifecycle = 'published', published_at = now() where id = f;
  insert into fx values ('form', f), ('family', (select family_id from form_templates where id = f));
end $$;
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.r(p text) returns jsonb language sql as $$ select v from res where label = p $$;
create function pg_temp.save(p text, p_v jsonb) returns jsonb language sql as $$ insert into res values (p, p_v) on conflict (label) do update set v = excluded.v returning v $$;
create function pg_temp.sign_in(p text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fx(p), 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', pg_temp.fx(p)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.day(p_who text, p_day date) returns text language sql as $$
  select status || case when late then ' late' else '' end from attendance.day_rows(pg_temp.fx('tenant'), array[pg_temp.fx(p_who || '_p')], p_day, p_day) $$;
create function pg_temp.slip(p_who text) returns jsonb language sql as $$ select attendance.slip(pg_temp.fx('tenant'), pg_temp.fx(p_who || '_p'), '2026-08-01') $$;
create function pg_temp.map() returns jsonb language sql as $$ select '{"primary_name":"client_name","primary_phone":"mobile","visit_status":"visit_status"}'::jsonb $$;
create function pg_temp.reg(p_branch text, p_name text, p_phone text) returns jsonb language sql as $$
  select crm_walkin_register(jsonb_build_object('branch_id', pg_temp.fx(p_branch), 'client_name', p_name, 'phone', p_phone, 'idempotency_key', gen_random_uuid())) $$;

update user_profiles set created_at = '2026-01-01', week_off = '{}' where tenant_id = pg_temp.fx('tenant');
insert into attendance.settings(tenant_id, shift_start, shift_end, grace_minutes, started_on, auto_absent, absent_after) values (pg_temp.fx('tenant'), '10:00', '19:00', 15, '2026-08-01', false, '12:00');
insert into attendance.people(user_profile_id, tenant_id, check_mode, must_check_in, since) select pg_temp.fx(w || '_p'), pg_temp.fx('tenant'), 'anywhere', true, '2026-08-01' from unnest(array['mum', 'ahd', 'expo']) w;
insert into attendance.punches(tenant_id, user_profile_id, work_date, kind, at, source, place)
select pg_temp.fx('tenant'), pg_temp.fx(w || '_p'), d::date, k.kind, (d::date + k.at) at time zone 'Asia/Kolkata', 'device', 'field'
  from unnest(array['mum', 'ahd', 'expo']) w, generate_series('2026-08-01'::date, '2026-08-31', '1 day') d, (values ('in', time '10:30'), ('out', time '18:30')) k(kind, at);
insert into attendance.pay(user_profile_id, tenant_id, monthly_gross, unit) select pg_temp.fx(w || '_p'), pg_temp.fx('tenant'), 31000, 'days' from unnest(array['mum', 'ahd', 'expo']) w;
insert into attendance.pay_settings(tenant_id, letterhead) values (pg_temp.fx('tenant'), '{"company":"MK Mumbai"}');

-- Who may ----------------------------------------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute'), p.proname || ' is for signed-in people')
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('franchise_setup', 'franchise_section_save', 'franchise_section_copy', 'franchise_definitions', 'franchise_definition_save',
    'franchise_definition_copy', 'attendance_franchise_rules', 'attendance_franchise_rules_save', 'salary_franchise_settings', 'salary_franchise_settings_save', 'salary_letterheads',
    'crm_franchise_form', 'crm_v1_franchise_form', 'crm_franchise_form_save', 'crm_v1_franchise_form_save');
select ok(not has_function_privilege('authenticated', p.oid, 'execute'), p.proname || ' is inside the database') from pg_proc p
 where p.proname in ('franchise_mine', 'franchise_separate', 'assert_franchise_mine', 'franchise_section_copy_rows', 'settings_of', 'pay_settings_of', 'lock_of', 'rule_sets', 'walkin_form_of')
    or (p.proname in ('crm_form_binding__v2', 'crm_form_binding_save__v2'));
select ok(not has_table_privilege('authenticated', t, 'select'), t || ' is not readable from the app')
  from unnest(array['public.franchise_sections', 'public.franchise_definition_links', 'attendance.franchise_rules', 'attendance.franchise_pay_settings', 'customer.crm_franchise_forms']) t;
select pg_temp.sign_in('mum');
select throws_ok($$ select franchise_section_save('attendance.rules', true) $$, '42501', null, 'staff do not switch a section');
select throws_ok($$ select franchise_definitions() $$, '42501', null, 'or see the list of forms');
select is(franchise_setup() ->> 'can_switch', 'false', 'and are not offered the switch');
select pg_temp.sign_in('hr_ahd');
select throws_ok($$ select franchise_section_save('attendance.rules', true) $$, '42501', null, 'nor does HR');
select pg_temp.sign_in('super');
select throws_ok($$ select franchise_section_save('nothing', true) $$, '23514', null, 'an unknown section is refused');
select throws_ok($$ select attendance_franchise_rules(pg_temp.fx('ahmedabad')) $$, 'PT409', null, 'while it is the same for everyone there is nothing of one franchise');
select is(jsonb_array_length(franchise_setup() -> 'franchises'), 2, 'Super Admin sets up both franchises');

-- Attendance rules ---------------------------------------------------------------------------------------------------------
select is(pg_temp.day('mum', '2026-08-03') || '/' || pg_temp.day('ahd', '2026-08-03'), 'present late/present late', 'the common rules to begin with');
select lives_ok($$ select franchise_section_save('attendance.rules', true) $$, 'Super Admin switches attendance rules to different');
select is(pg_temp.day('mum', '2026-08-03') || '/' || pg_temp.day('ahd', '2026-08-03'), 'present late/present late', 'each franchise starts with a copy, so nothing changed');
select is(attendance_franchise_rules(pg_temp.fx('ahmedabad')) #>> '{settings,shift_start}', '10:00', 'the copy has the common times');
select lives_ok($$ select attendance_franchise_rules_save(pg_temp.fx('ahmedabad'), (attendance_franchise_rules(pg_temp.fx('ahmedabad')) -> 'settings') || '{"shift_start":"11:00","month_days":"fixed_30"}') $$, 'Ahmedabad starts at 11');
select is(pg_temp.day('mum', '2026-08-03') || '/' || pg_temp.day('ahd', '2026-08-03') || '/' || pg_temp.day('expo', '2026-08-03'), 'present late/present/present late', 'only Ahmedabad follows it; a store without a franchise keeps the common rules');
select is((select count(*)::int from attendance.day_rows(pg_temp.fx('tenant'), array[pg_temp.fx('mum_p'), pg_temp.fx('ahd_p')], '2026-08-01', '2026-08-31') where late), 31, 'also when both are read together');
select throws_ok($$ select attendance_franchise_rules_save(pg_temp.fx('ahmedabad'), (attendance_franchise_rules(pg_temp.fx('ahmedabad')) -> 'settings') || '{"version":1}') $$, 'PT409', null, 'a stale save is refused');
select throws_ok($$ select attendance_franchise_rules_save(pg_temp.fx('ahmedabad'), (attendance_franchise_rules(pg_temp.fx('ahmedabad')) -> 'settings') || '{"grace_minutes":999}') $$, '23514', null, 'the same limits as the common rules');
select throws_ok($$ select attendance_franchise_rules_save(pg_temp.fx('elsewhere'), '{"face_mode":"off"}') $$, '42501', null, 'not a franchise of another company');
select is((pg_temp.slip('mum') ->> 'divisor') || '/' || (pg_temp.slip('ahd') ->> 'divisor'), '31.00/30.00', 'the rate per day follows the franchise');
-- Face check, start date, check in first
select lives_ok($$ select attendance_franchise_rules_save(pg_temp.fx('ahmedabad'), '{"face_mode":"record"}') $$, 'the face check of one franchise');
select is(attendance.face_mode_of(pg_temp.fx('ahd_p')) || '/' || attendance.face_mode_of(pg_temp.fx('mum_p')), 'record/off', 'only that franchise has it');
select lives_ok($$ select attendance_franchise_rules_save(pg_temp.fx('ahmedabad'), '{"started_on":"2026-08-10"}') $$, 'its own start date');
select is((attendance.settings_of(pg_temp.fx('ahd_p'))).started_on || '/' || (attendance.settings_of(pg_temp.fx('mum_p'))).started_on, '2026-08-10/2026-08-01', 'only Ahmedabad started later');
select lives_ok($$ select attendance_franchise_rules_save(pg_temp.fx('ahmedabad'), '{"check_in_first":true}') $$, 'check in first of one franchise');
select ok(attendance.check_in_first(pg_temp.fx('ahd_p')) and not attendance.check_in_first(pg_temp.fx('mum_p')), 'only Ahmedabad has to check in first');
select is((attendance_franchise_rules(pg_temp.fx('ahmedabad')) #>> '{settings,shift_start}'), '11:00', 'the other rules stay as they were');
-- Automatic absence
select lives_ok($$ select attendance_franchise_rules_save(pg_temp.fx('ahmedabad'), '{"auto_absent":true}') $$, 'automatic absence in Ahmedabad only');
select set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true);
select is(attendance.mark_no_shows((attendance.today() + time '23:45') at time zone 'Asia/Kolkata'), 1, 'one person is marked absent');
select ok(exists (select 1 from user_availability where user_profile_id = pg_temp.fx('ahd_p') and date = attendance.today() and status = 'absent')
  and not exists (select 1 from user_availability where user_profile_id in (pg_temp.fx('mum_p'), pg_temp.fx('expo_p')) and date = attendance.today()), 'the one in Ahmedabad');
-- HR of a franchise
insert into user_permission_overrides(tenant_id, user_profile_id, permission_key, effect) values (pg_temp.fx('tenant'), pg_temp.fx('hr_ahd_p'), 'attendance.rules', 'grant');
select pg_temp.sign_in('hr_ahd');
select is(franchise_setup() -> 'franchises', jsonb_build_array(jsonb_build_object('id', pg_temp.fx('ahmedabad'), 'name', 'Ahmedabad')), 'HR of Ahmedabad sets up Ahmedabad');
select lives_ok($$ select attendance_franchise_rules_save(pg_temp.fx('ahmedabad'), '{"auto_absent":false}') $$, 'with the rules right, their own franchise');
select throws_ok($$ select attendance_franchise_rules_save(pg_temp.fx('mumbai'), '{"auto_absent":true}') $$, '42501', null, 'never the other one');
select throws_ok($$ select attendance_franchise_rules(pg_temp.fx('mumbai')) $$, '42501', null, 'nor read it');
-- Copy, and back to the same
select pg_temp.sign_in('super');
select lives_ok($$ select franchise_section_copy('attendance.rules', pg_temp.fx('ahmedabad'), pg_temp.fx('mumbai')) $$, 'Ahmedabad''s rules are copied to Mumbai');
select is(attendance_franchise_rules(pg_temp.fx('mumbai')) #>> '{settings,shift_start}', '11:00', 'Mumbai has them');
select lives_ok($$ select franchise_section_save('attendance.rules', false) $$, 'the same for everyone again');
select is(pg_temp.day('ahd', '2026-08-03') || '/' || attendance.face_mode_of(pg_temp.fx('ahd_p')), 'present late/off', 'everyone follows the common rules');
select lives_ok($$ select franchise_section_save('attendance.rules', true) $$, 'and different once more');
select is(attendance_franchise_rules(pg_temp.fx('ahmedabad')) #>> '{settings,shift_start}', '11:00', 'with what the franchise had');
select ok((select count(*) >= 4 from audit_logs where tenant_id = pg_temp.fx('tenant') and action in ('franchise_section_changed', 'franchise_section_copied', 'attendance_franchise_rules_saved')), 'all of it is in the change history');

-- Salary slip details ------------------------------------------------------------------------------------------------------
select lives_ok($$ select franchise_section_save('attendance.salary', true) $$, 'slip details differ by franchise');
select lives_ok($$ select salary_franchise_settings_save(pg_temp.fx('ahmedabad'), '{"basic_percent":40,"hra_percent":50,"leave_credit":0,"late_count":0,"late_days":0.5,"letterhead":{"company":"MK Ahmedabad"}}') $$, 'Ahmedabad has its own');
select is((pg_temp.slip('mum') ->> 'basic_percent') || '/' || (pg_temp.slip('ahd') ->> 'basic_percent'), '50.00/40.00', 'each slip uses its franchise''s');
select is(salary_letterheads() -> (pg_temp.slip('ahd') ->> 'franchise_id') ->> 'company', 'MK Ahmedabad', 'on its own letterhead');
select ok(pg_temp.slip('expo') -> 'franchise_id' = 'null'::jsonb and salary_letterheads() #>> '{common,company}' = 'MK Mumbai', 'the common one for a store without a franchise');
select throws_ok($$ select salary_franchise_settings_save(pg_temp.fx('ahmedabad'), '{"basic_percent":40,"hra_percent":50,"leave_credit":0,"late_count":0,"late_days":0.5,"letterhead":{"logo":"javascript:x"}}') $$, '22023', null, 'a logo is a picture');
select pg_temp.sign_in('hr_ahd');
select throws_ok($$ select salary_franchise_settings(pg_temp.fx('ahmedabad')) $$, '42501', null, 'salary still needs the salary list');

-- Holidays -------------------------------------------------------------------------------------------------------------------
select pg_temp.sign_in('super');
select lives_ok($$ select attendance_holiday_set(jsonb_build_object('day', '2026-08-20', 'name', 'Kite day', 'franchise_id', pg_temp.fx('ahmedabad'))) $$, 'a holiday of one franchise');
select is(coalesce(attendance.holiday_name(pg_temp.fx('ahd_p'), '2026-08-20'), '-') || '/' || coalesce(attendance.holiday_name(pg_temp.fx('mum_p'), '2026-08-20'), '-'), 'Kite day/-', 'only Ahmedabad has it');
select lives_ok($$ select attendance_holiday_set(jsonb_build_object('id', (select id from attendance.holidays where name = 'Kite day'), 'day', '2026-08-20', 'name', 'Kite festival', 'branch_id', null, 'some', false)) $$, 'the earlier web version renames it');
select is((select franchise_group_id from attendance.holidays where name = 'Kite festival'), pg_temp.fx('ahmedabad'), 'and it stays Ahmedabad''s');
select throws_ok($$ select attendance_holiday_set(jsonb_build_object('day', '2026-08-21', 'name', 'Other', 'franchise_id', pg_temp.fx('elsewhere'))) $$, '22023', null, 'not a franchise of another company');

-- Walk-in form ---------------------------------------------------------------------------------------------------------------
select is(crm_form_binding_save(pg_temp.fx('family'), pg_temp.map()) ->> 'published_template_id', pg_temp.fx('form')::text, 'the common walk-in form is linked as before');
select lives_ok($$ select crm_v1_form_binding_save(pg_temp.fx('family'), pg_temp.map()) $$, 'in CRM V1 too');
select lives_ok($$ select franchise_section_save('crm.v2.walkin_form', true) $$, 'CRM V2''s walk-in form differs by franchise');
select is(crm_franchise_form(pg_temp.fx('ahmedabad')) ->> 'form_family_id', pg_temp.fx('family')::text, 'Ahmedabad starts with today''s form');
select throws_ok($$ select crm_v1_franchise_form_save(pg_temp.fx('family'), pg_temp.map(), pg_temp.fx('ahmedabad')) $$, 'PT409', null, 'CRM V1 is switched apart');
select throws_ok($$ select franchise_definition_save('form', jsonb_build_object(pg_temp.fx('mumbai')::text, pg_temp.fx('family'))) $$, '22023', 'CRM V1 uses this form for every franchise. First choose "Different by franchise" in its Form Setup.', 'a form CRM V1 uses for everyone cannot become Mumbai''s');
select pg_temp.save('copy', franchise_definition_copy('form', pg_temp.fx('family'), null, pg_temp.fx('ahmedabad')));
select ok(form_for_franchise(pg_temp.fx('tenant'), pg_temp.fx('family'), null), 'the original stays for everyone');
select is(pg_temp.r('copy') ->> 'name', 'FS walk-in Ahmedabad', 'Duplicate makes Ahmedabad''s own form');
select is((select lifecycle::text || ' ' || (select count(*) from form_fields where form_template_id = t.id) from form_templates t where id = (pg_temp.r('copy') ->> 'template_id')::uuid), 'published 4', 'with every question, ready to use');
select throws_ok($$ select crm_franchise_form_save((pg_temp.r('copy') ->> 'id')::uuid, pg_temp.map(), pg_temp.fx('mumbai')) $$, '22023', 'This form is for another franchise', 'Ahmedabad''s form cannot be linked for Mumbai');
select throws_ok($$ select crm_v1_form_binding_save((pg_temp.r('copy') ->> 'id')::uuid, pg_temp.map()) $$, '22023', 'This form is for one franchise only', 'nor for everyone');
select lives_ok($$ select crm_franchise_form_save((pg_temp.r('copy') ->> 'id')::uuid, pg_temp.map(), pg_temp.fx('ahmedabad')) $$, 'its own can');
select is(crm_franchise_form(pg_temp.fx('mumbai')) ->> 'form_family_id', pg_temp.fx('family')::text, 'Mumbai keeps its form');
select is(crm_form_binding() ->> 'form_family_id', pg_temp.fx('family')::text, 'so does the common setup');
select pg_temp.sign_in('crm_ahd');
select pg_temp.save('qa', pg_temp.reg('cg', 'Asha Patel', '9820069401') -> 'entry');
select is(crm_walkin_entry((pg_temp.r('qa') ->> 'id')::uuid) #>> '{binding,published_template_id}', pg_temp.r('copy') ->> 'template_id', 'a walk-in in Ahmedabad opens Ahmedabad''s form');
select throws_ok($$ select crm_franchise_form_save(pg_temp.fx('family'), pg_temp.map(), pg_temp.fx('mumbai')) $$, '42501', null, 'the CRM does not link forms');
select throws_ok($$ select crm_walkin_submit((pg_temp.r('qa') ->> 'id')::uuid, pg_temp.fx('form'), '{"client_name":"Asha Patel","mobile":"9820069401","visit_status":"no"}', gen_random_uuid()) $$, 'PT409', null, 'Mumbai''s form is refused there');
select is(crm_walkin_submit((pg_temp.r('qa') ->> 'id')::uuid, (pg_temp.r('copy') ->> 'template_id')::uuid, '{"client_name":"Asha Patel","mobile":"9820069401","visit_status":"no"}', gen_random_uuid()) ->> 'result', 'completed', 'the visit is saved on its own form');
select is((select result from customer.v1_copy_log where tenant_id = pg_temp.fx('tenant') order by id desc limit 1), 'copied', 'and reaches CRM V1');
select pg_temp.sign_in('crm_mum');
select pg_temp.save('qm', pg_temp.reg('bandra', 'Meera Shah', '9820069402') -> 'entry');
select is(crm_walkin_entry((pg_temp.r('qm') ->> 'id')::uuid) #>> '{binding,published_template_id}', pg_temp.fx('form')::text, 'a walk-in in Mumbai opens Mumbai''s');
select is(crm_walkin_submit((pg_temp.r('qm') ->> 'id')::uuid, pg_temp.fx('form'), '{"client_name":"Meera Shah","mobile":"9820069402","visit_status":"yes"}', gen_random_uuid()) ->> 'result', 'completed', 'and is saved');

-- Forms and workflows --------------------------------------------------------------------------------------------------------
select pg_temp.sign_in('super');
select lives_ok($$ select franchise_section_save('crm.v1.walkin_form', true) $$, 'CRM V1 differs too');
select throws_ok($$ select franchise_definition_save('form', jsonb_build_object(pg_temp.fx('mumbai')::text, pg_temp.fx('family'), pg_temp.fx('ahmedabad')::text, pg_temp.r('copy') -> 'id')) $$, '22023', 'CRM V1 in Ahmedabad uses this form. Choose another form there first.', 'a form another franchise still uses is kept open');
select lives_ok($$ select crm_v1_franchise_form_save((pg_temp.r('copy') ->> 'id')::uuid, pg_temp.map(), pg_temp.fx('ahmedabad')) $$, 'Ahmedabad''s form in CRM V1');
select lives_ok($$ select franchise_definition_save('form', jsonb_build_object(pg_temp.fx('mumbai')::text, pg_temp.fx('family'), pg_temp.fx('ahmedabad')::text, pg_temp.r('copy') -> 'id')) $$, 'now each franchise has its form');
select throws_ok($$ select franchise_definition_copy('form', pg_temp.fx('family'), pg_temp.fx('mumbai'), pg_temp.fx('ahmedabad')) $$, '23505', null, 'and no second copy');
select throws_ok($$ select franchise_section_save('crm.v1.walkin_form', false) $$, '22023', null, 'CRM V1 cannot go back to a form that is Mumbai''s');
select pg_temp.sign_in('mum');
select ok(can_open_form_from_library(pg_temp.fx('form')) and not can_open_form_from_library((pg_temp.r('copy') ->> 'template_id')::uuid), 'Mumbai''s staff see Mumbai''s form only, with isolation off');
select pg_temp.sign_in('ahd');
select ok(not can_open_form_from_library(pg_temp.fx('form')) and can_open_form_from_library((pg_temp.r('copy') ->> 'template_id')::uuid), 'Ahmedabad''s staff see theirs');
select pg_temp.sign_in('expo');
select ok(not can_open_form_from_library(pg_temp.fx('form')), 'a store without a franchise sees shared forms only');
select pg_temp.sign_in('super');
select ok(can_open_form_from_library(pg_temp.fx('form')) and can_open_form_from_library((pg_temp.r('copy') ->> 'template_id')::uuid), 'Super Admin sees both');
select is((select count(distinct x ->> 'link_id')::int from jsonb_array_elements(franchise_definitions()) x where x ->> 'id' in (pg_temp.fx('family')::text, pg_temp.r('copy') ->> 'id')), 1, 'the two are shown together');
select throws_ok($$ select franchise_definition_save('form', jsonb_build_object(pg_temp.fx('mumbai')::text, pg_temp.fx('family'), pg_temp.fx('ahmedabad')::text, pg_temp.fx('family'))) $$, '22023', null, 'one form is not two versions');
select lives_ok($$ select franchise_definition_save('form', jsonb_build_object('everyone', pg_temp.fx('family'))) $$, 'a form is for everyone again');
select lives_ok($$ select franchise_section_save('crm.v1.walkin_form', false) $$, 'then CRM V1 can go back');
select pg_temp.sign_in('ahd');
select ok(can_open_form_from_library(pg_temp.fx('form')), 'and Ahmedabad sees it');
select pg_temp.sign_in('stranger');
select ok(not exists (select 1 from jsonb_array_elements(franchise_definitions()) x where x ->> 'id' = pg_temp.fx('family')::text), 'another company sees nothing of it');
select throws_ok($$ select franchise_definition_save('form', jsonb_build_object('everyone', pg_temp.fx('family'))) $$, '42501', null, 'and changes nothing');
select throws_ok($$ select franchise_section_copy('attendance.rules', null, pg_temp.fx('mumbai')) $$, '42501', null, 'nor the rules');

-- A workflow
select pg_temp.sign_in('super');
do $$
declare f uuid; s uuid;
begin
  insert into fms_flows(tenant_id, name, status, trigger_type, is_active, version, scope_type, created_by, updated_by) values (pg_temp.fx('tenant'), 'FS order', 'draft', 'manual', true, 1, 'tenant', pg_temp.fx('super_p'), pg_temp.fx('super_p')) returning id into f;
  insert into fms_stages(fms_flow_id, stage_key, name, method, step_type, sort_order) values (f, 'one', 'First', 'none', 'task', 0) returning id into s;
  insert into fms_stage_assignees(fms_stage_id, assignee_type, user_profile_id, sort_order) values (s, 'user', pg_temp.fx('mum_p'), 0);
  update fms_flows set status = 'published' where id = f;
  insert into fx values ('flow', f), ('flow_family', (select family_id from fms_flows where id = f));
end $$;
select pg_temp.save('flow', franchise_definition_copy('fms', pg_temp.fx('flow_family'), pg_temp.fx('mumbai'), pg_temp.fx('ahmedabad')));
select is((select status::text || ' v' || version || ' ' || (select count(*) from fms_stages where fms_flow_id = f.id) from fms_flows f where family_id = (pg_temp.r('flow') ->> 'id')::uuid), 'draft v1 1', 'a workflow''s copy is a draft of its own');
select is((select count(*)::int from fms_flows where family_id = pg_temp.fx('flow_family')), 1, 'the original has no draft left behind');
select ok(org_definition_visible(null, pg_temp.fx('ahmedabad')), 'Super Admin sees it');
select pg_temp.sign_in('mum');
select ok(not org_definition_visible(null, pg_temp.fx('ahmedabad')) and org_definition_visible(null, pg_temp.fx('mumbai')) and org_definition_visible(null, null), 'Mumbai sees its own and the shared ones');

select * from finish();
rollback;
