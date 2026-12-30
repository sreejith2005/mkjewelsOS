-- 0665: who has which tasks, first and last names, login names (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Two stores. 1 owner, 2 admin, 3 HR, 4 manager of the first store, 5 seller, 6 driver in the second store, 7 a person with nothing,
-- 8 a Process Coordinator who has Sales, 9 another company's owner, 10 someone who left.
insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('66500000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated', 'tas-' || n || '@example.invalid', now(), now() from generate_series(1, 11) n;
insert into tenants(id, name, slug) values ('66510000-0000-4000-8000-000000000001', 'Assignments', 'assignments-0665'), ('66510000-0000-4000-8000-000000000002', 'Other company', 'assignments-0665-b');
insert into branches(id, tenant_id, name, code) values ('66520000-0000-4000-8000-000000000001', '66510000-0000-4000-8000-000000000001', 'Zzq Main', 'TAS-1'),
  ('66520000-0000-4000-8000-000000000002', '66510000-0000-4000-8000-000000000001', 'Zzq Second', 'TAS-2'), ('66520000-0000-4000-8000-000000000003', '66510000-0000-4000-8000-000000000002', 'Zzq Elsewhere', 'TAS-3');
insert into departments(id, tenant_id, branch_id, name, code)
select ('66530000-0000-4000-8000-00000000000' || n)::uuid, ('66510000-0000-4000-8000-00000000000' || t)::uuid, null, name, 'TAS-D' || n
from (values (1, 1, 'Zzq Sales'), (2, 1, 'Zzq Office'), (3, 2, 'Zzq Other')) d(n, t, name);
insert into dropdown_masters(id, tenant_id, master_type, label, value, is_active) values
  ('66550000-0000-4000-8000-000000000001', '66510000-0000-4000-8000-000000000001', 'designation', 'Process Coordinator', 'process_coordinator', true);
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, designation_id, working_status, account_status, is_login_enabled, week_off, username)
select ('66540000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('66500000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('66510000-0000-4000-8000-00000000000' || f.t)::uuid,
  ('66520000-0000-4000-8000-00000000000' || f.b)::uuid, ('66530000-0000-4000-8000-00000000000' || f.d)::uuid, f.name, '00066500' || lpad(f.n::text, 2, '0'), 'tas-' || f.n || '@example.invalid', 'TAS-' || f.n,
  f.role::user_role, case when f.pc then '66550000-0000-4000-8000-000000000001'::uuid end, 'active', case when f.n = 10 then 'inactive' else 'active' end::user_account_status, f.n <> 10, '{}', 'zzqtas' || f.n
from (values (1, 'Zzq Owner', 'super_admin', 2, false, 1, 1), (2, 'Zzq Admin', 'admin', 2, false, 1, 1), (3, 'Zzq Hr', 'hr', 2, false, 1, 1), (4, 'Zzq Manager', 'manager', 2, false, 1, 1),
  (5, 'zzq  kumar   seller', 'staff', 1, false, 1, 1), (6, 'Zzq Driver', 'staff', 2, false, 1, 2), (7, 'Zzq', 'staff', 2, false, 1, 1), (8, 'Zzq Pc', 'staff', 2, true, 1, 1),
  (9, 'Zzq Elsewhere', 'super_admin', 3, false, 2, 3), (10, 'Zzq Left', 'staff', 1, false, 1, 1)) as f(n, name, role, d, pc, t, b);
create function pg_temp.act(n int) returns text language sql as $$ select set_config('request.jwt.claim.sub', '66500000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'), true) $$;
create function pg_temp.who(n int) returns uuid language sql immutable as $$ select ('66540000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create function pg_temp.name(n int) returns text language sql security definer as $$ select concat_ws('|', first_name, last_name, employee_name) from public.user_profiles where id = pg_temp.who(n) $$;
select set_config('request.jwt.claim.role', 'authenticated', true);

-- ------------------------------------------------------------------ names
select is(pg_temp.name(5), 'ZZQ|KUMAR SELLER|ZZQ SELLER', 'a whole name fills first and last name; the shown name is unchanged');
select is(pg_temp.name(7), 'ZZQ|ZZQ', 'one word is a first name');
update user_profiles set first_name = ' Zzqa ', last_name = 'de  souza' where id = pg_temp.who(7);
select is(pg_temp.name(7), 'ZZQA|DE SOUZA|ZZQA SOUZA', 'first and last name make the shown name');
update user_profiles set employee_name = 'ZZQA SOUZA' where id = pg_temp.who(7);
select is(pg_temp.name(7), 'ZZQA|DE SOUZA|ZZQA SOUZA', 'the shown name sent back unchanged keeps the middle name');
update user_profiles set employee_name = 'Zzqb Nothing' where id = pg_temp.who(7);
select is(pg_temp.name(7), 'ZZQB|NOTHING|ZZQB NOTHING', 'a changed shown name (the published version) changes both');
update user_profiles set last_name = null where id = pg_temp.who(7);
select is(pg_temp.name(7), 'ZZQB|ZZQB', 'a last name may be empty');
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, first_name, last_name, personal_mobile, email, employee_code, user_role)
values (pg_temp.who(11), '66500000-0000-4000-8000-000000000011', '66510000-0000-4000-8000-000000000001', '66520000-0000-4000-8000-000000000001', '66530000-0000-4000-8000-000000000001', 'Zzq New Person', 'Zzq', 'New Person', '0006650011', 'tas-11@example.invalid', 'TAS-11', 'staff');
select is(pg_temp.name(11), 'ZZQ|NEW PERSON|ZZQ PERSON', 'Add user keeps the two names it was given');
update user_profiles set removed_at = now(), employee_name = 'Removed employee', first_name = null, last_name = null where id = pg_temp.who(11);
select is(pg_temp.name(11), 'Removed employee', 'a removed person keeps no name');

set local role authenticated;
select pg_temp.act(1);
select lives_ok($$select update_user_profile_with_audit(pg_temp.who(5), '{"first_name": "Zzq", "last_name": "Kumar Seller", "username": "ZzqSeller1"}')$$, 'a Super Admin changes a login name');
select is((select username from user_profiles where id = pg_temp.who(5)), 'zzqseller1', 'in small letters');
select lives_ok($$select update_user_profile_with_audit(pg_temp.who(5), '{"first_name": "Zzqs"}')$$, 'a first name alone');
select is(pg_temp.name(5), 'ZZQS|KUMAR SELLER|ZZQS SELLER', 'and the shown name follows');
select throws_ok($$select update_user_profile_with_audit(pg_temp.who(5), '{"username": "zzqtas6"}')$$, '23505', 'This login name is already used. Choose another one', 'a login name is one person''s');
select throws_ok($$select update_user_profile_with_audit(pg_temp.who(5), '{"username": "zzq.seller"}')$$, '22023', null, 'only letters and numbers, as the sign-in accepts');
select throws_ok($$select update_user_profile_with_audit(pg_temp.who(5), '{"username": " "}')$$, '22023', null, 'it cannot be emptied');
select throws_ok($$select update_user_profile_with_audit(pg_temp.who(5), '{"first_name": "  "}')$$, '22023', 'First name is required', 'a first name is needed');
select throws_ok($$select update_user_profile_with_audit(pg_temp.who(9), '{"username": "zzqother"}')$$, '42501', null, 'nobody of another company');
select is((select new_value->>'username' from audit_logs where record_id = pg_temp.who(5) and action = 'user_updated' and old_value->>'username' = 'zzqtas5'), 'zzqseller1', 'the change is audited');
select pg_temp.act(2);
select throws_ok($$select update_user_profile_with_audit(pg_temp.who(5), '{"username": "zzqseller2"}')$$, '42501', 'Only a Super Admin can change a login name', 'an Admin does not change a login name');
select lives_ok($$select update_user_profile_with_audit(pg_temp.who(5), '{"username": "zzqseller1", "last_name": "Seller"}')$$, 'but edits the names, the login name sent back unchanged');
select is(pg_temp.name(5), 'ZZQS|SELLER|ZZQS SELLER', 'and they are saved');
select pg_temp.act(5);
select throws_ok($$select update_user_profile_with_audit(pg_temp.who(5), '{"first_name": "Mine"}')$$, '42501', null, 'staff edit nobody here');
reset role;

-- ------------------------------------------------------------------ what is assigned
insert into task_templates(id, tenant_id, branch_id, department_id, title, task_type, recurrence_rule, schedule_kind, starts_on, planned_time, due_time, is_active, default_assignee_type, default_assignee_user_id, assignment_status, trigger_label, created_by)
select ('66560000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, '66510000-0000-4000-8000-000000000001', null, ('66530000-0000-4000-8000-00000000000' || f.d)::uuid, f.title, 'checklist', f.rule, f.kind,
  pg_temp.today() - 30, '10:00', '11:00', f.is_on, 'specific_user', pg_temp.who(f.p), 'assigned', f.trig, pg_temp.who(1)
from (values (1, 5, 1, 'Zzq open the shop', 'daily', 'FREQ=DAILY', true, null), (2, 5, 1, 'Zzq weekly count', 'weekly', 'FREQ=WEEKLY;BYDAY=MO', true, null),
  (3, 5, 1, 'Zzq paused', 'daily', 'FREQ=DAILY', false, null), (4, 5, 1, 'Zzq over', 'daily', 'FREQ=DAILY;UNTIL=' || to_char(pg_temp.today() - 1, 'YYYYMMDD'), true, null),
  (5, 5, 1, 'Zzq show a ring', 'as_required', null, false, 'Per Customer'), (6, 5, 2, 'Zzq office duty', 'as_required', null, false, 'After Visit'),
  (7, 6, 2, 'Zzq wash the car', 'daily', 'FREQ=DAILY;UNTIL=' || to_char(pg_temp.today(), 'YYYYMMDD'), true, null), (8, 10, 1, 'Zzq of someone who left', 'daily', 'FREQ=DAILY', true, null)) f(n, p, d, title, kind, rule, is_on, trig);
insert into task_instances(id, tenant_id, branch_id, department_id, task_template_id, task_type, title, priority, status, planned_datetime, due_datetime, actual_datetime, source, created_by)
select ('66570000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, '66510000-0000-4000-8000-000000000001', '66520000-0000-4000-8000-000000000001', '66530000-0000-4000-8000-000000000001',
  case when f.tpl is not null then ('66560000-0000-4000-8000-0000000000' || lpad(f.tpl::text, 2, '0'))::uuid end, 'checklist', f.title, 'high', f.st::task_status, now() + interval '1 hour', now() + interval '1 hour',
  case when f.st = 'completed' then now() end, f.src, pg_temp.who(1)
from (values (1, 'Zzq call the plumber', 'pending', null, 'manual'), (2, 'Zzq finished one', 'completed', null, 'manual'), (3, 'Zzq open the shop', 'pending', 1, 'recurring'), (4, 'Zzq follow the client', 'pending', null, 'crm')) f(n, title, st, tpl, src);
insert into task_assignees(task_instance_id, user_profile_id, role_at_task, is_active)
select ('66570000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, pg_temp.who(5), 'doer', true from generate_series(1, 4) n;
insert into pc_responsibilities(tenant_id, coordinator_id, scope_kind, department_id, responsibility, starts_on, created_by)
values ('66510000-0000-4000-8000-000000000001', pg_temp.who(8), 'department', '66530000-0000-4000-8000-000000000001', 'primary', pg_temp.today(), pg_temp.who(1));

create function pg_temp.counts() returns text language sql as $$
  select string_agg(split_part(x->>'name', ' ', 2) || ' ' || (x->>'recurring') || '/' || (x->>'one_time') || '/' || (x->>'as_needed'), ', ' order by x->>'name') from jsonb_array_elements(public.get_task_assignments_v1()->'people') x $$;
create function pg_temp.titles(p int default null) returns text language sql as $$
  select string_agg((x->>'kind') || ':' || replace(x->>'title', 'Zzq ', ''), ', ' order by x->>'kind', x->>'title') from jsonb_array_elements(public.get_person_task_list_v1(case when p is not null then pg_temp.who(p) end)->'tasks') x $$;
grant execute on function pg_temp.act(int), pg_temp.who(int), pg_temp.today(), pg_temp.name(int), pg_temp.counts(), pg_temp.titles(int) to authenticated, anon;

set local role authenticated;
select pg_temp.act(1);
select is(pg_temp.counts(), 'ADMIN 0/0/0, DRIVER 1/0/0, HR 0/0/0, MANAGER 0/0/0, OWNER 0/0/0, PC 0/0/0,  0/0/0, SELLER 2/1/2', 'everyone in the roster, 0 included; finished, paused, over, CRM and occurrences are not counted');
select is(pg_temp.titles(5), 'as_needed:office duty, as_needed:show a ring, one_time:call the plumber, recurring:open the shop, recurring:weekly count', 'the list is what the counts count');
select is((select string_agg(x->>'title', ',') from jsonb_array_elements(get_person_task_list_v1(pg_temp.who(5))->'tasks') x where not (x->>'shown')::boolean), 'Zzq office duty', 'a duty of another department is marked: the person does not see it');
select is((select x->>'can_receive' from jsonb_array_elements(get_task_assignments_v1()->'people') x where x->>'name' = 'ZZQB'), 'true', 'someone with nothing can be given a task');
select pg_temp.act(2);
select is((select count(*)::int from jsonb_array_elements(get_task_assignments_v1()->'people')), 8, 'an Admin sees everyone');
select pg_temp.act(3);
select is((select count(*)::int from jsonb_array_elements(get_task_assignments_v1()->'people')), 8, 'HR too');
select pg_temp.act(4);
select ok(pg_temp.counts() not like '%DRIVER%' and pg_temp.counts() like '%SELLER 2/1/2%', 'a manager sees their own store');
select throws_ok($$select get_person_task_list_v1(pg_temp.who(6))$$, '42501', null, 'and no list of another one');
select ok(pg_temp.titles(5) like '%weekly count%', 'but those of their own people');
select pg_temp.act(5);
select throws_ok($$select get_task_assignments_v1()$$, '42501', null, 'staff do not see everyone');
select throws_ok($$select get_person_task_list_v1(pg_temp.who(6))$$, '42501', null, 'nor another person''s list');
select is(pg_temp.titles(), 'as_needed:show a ring, one_time:call the plumber, recurring:open the shop, recurring:weekly count', 'they see their own, as Tasks offers it');
select is(pg_temp.titles(5), pg_temp.titles(), 'also when they name themselves');
select pg_temp.act(8);
select ok(pg_temp.titles(5) like '%weekly count%', 'a Process Coordinator sees the people of their departments');
select throws_ok($$select get_person_task_list_v1(pg_temp.who(6))$$, '42501', null, 'and nobody else');
select throws_ok($$select get_task_assignments_v1()$$, '42501', null, 'nor Task Control');
select pg_temp.act(9);
select is(pg_temp.counts(), 'ELSEWHERE 0/0/0', 'another company sees its own people');
select throws_ok($$select get_person_task_list_v1(pg_temp.who(5))$$, '42501', null, 'and none of these');
select throws_ok($$select * from task_assignment_rows_v1('66510000-0000-4000-8000-000000000001')$$, '42501', null, 'the rows themselves are not callable');
set local role anon;
select throws_ok($$select get_task_assignments_v1()$$, '42501', null, 'not signed in: nothing');
select throws_ok($$select get_person_task_list_v1()$$, '42501', null, 'nor a list');
reset role;

-- ------------------------------------------------------------------ Tasks: one kind at a time
insert into task_instances(id, tenant_id, branch_id, department_id, task_template_id, task_type, title, priority, status, planned_datetime, due_datetime, source, on_demand, created_by)
values ('66570000-0000-4000-8000-000000000005', '66510000-0000-4000-8000-000000000001', '66520000-0000-4000-8000-000000000001', '66530000-0000-4000-8000-000000000001', '66560000-0000-4000-8000-000000000005', 'checklist', 'Zzq show a ring', 'low', 'pending',
  now() + interval '1 hour', now() + interval '1 hour', 'recurring', true, pg_temp.who(5));
insert into task_assignees(task_instance_id, user_profile_id, role_at_task, is_active) values ('66570000-0000-4000-8000-000000000005', pg_temp.who(5), 'doer', true);
create function pg_temp.page(p_kind text) returns text language sql as $$
  select string_agg(right(x, 1), ',' order by x) from jsonb_array_elements_text(public.task_workspace_page(jsonb_build_object('mode', 'board', 'scope', 'overall', 'subsection', 'any', 'status', 'pending', 'kind', p_kind))->'ids') x $$;
grant execute on function pg_temp.page(text) to authenticated;
set local role authenticated;
select pg_temp.act(5);
select is(pg_temp.page('all'), '1,3,4,5', 'everything open');
select is(pg_temp.page('repeating'), '3', 'what repeats on a calendar');
select is(pg_temp.page('as_needed'), '5', 'a duty that was started');
select is(pg_temp.page('recurring'), '3,5', 'the older filter keeps both');
select is(pg_temp.page('one_time'), '1', 'one-time tasks');
select throws_ok($$select pg_temp.page('other')$$, '22023', null, 'nothing else is accepted');
reset role;

-- ------------------------------------------------------------------ Supervising
insert into work_supervisions(tenant_id, task_instance_id, doer_id, coordinator_id, origin, department_id, branch_id)
select '66510000-0000-4000-8000-000000000001', ('66570000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, pg_temp.who(5), pg_temp.who(8), 'department', '66530000-0000-4000-8000-000000000001', '66520000-0000-4000-8000-000000000001'
from unnest(array[1, 3]) n on conflict do nothing;
update task_instances set due_datetime = now() - interval '1 hour', planned_datetime = now() - interval '2 hours' where id = '66570000-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.act(8);
select is((select (d->>'name') || ' ' || (d->>'overdue') || ' of ' || (d->>'open') from jsonb_array_elements(get_supervised_work_v1()->'doers') d where d->>'id' = pg_temp.who(5)::text), 'ZZQS SELLER 1 of ' || (get_supervised_work_v1()->'counts'->>'open'), 'each person with their late and open work');
select is((select r->>'schedule_kind' from jsonb_array_elements(get_supervised_work_v1()->'rows') r where r->>'title' = 'Zzq open the shop'), 'daily', 'a row says how often it repeats');
reset role;

-- ------------------------------------------------------------------ Developer Mode
select ok(exists (select 1 from feature_registry() where id = 'task_templates.assigned' and parent = 'task_templates'), 'the tab is a part of its own');
select * from finish();
rollback;
