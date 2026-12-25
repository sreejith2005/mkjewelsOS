begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(19);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select ('29300000-0000-4000-8000-00000000000'||n)::uuid,'authenticated','authenticated','od-'||n||'@example.invalid',
  crypt('local-test-only',gen_salt('bf')),now(),'{}','{}',now(),now() from generate_series(1,6) n;
insert into public.tenants(id,name,slug) values('29310000-0000-4000-8000-000000000001','On demand 293','on-demand-293');
insert into public.branches(id,tenant_id,name,code) values
 ('29320000-0000-4000-8000-000000000001','29310000-0000-4000-8000-000000000001','OD Branch 293','OD293'),
 ('29320000-0000-4000-8000-000000000002','29310000-0000-4000-8000-000000000001','OD Other 293','OD293B');
insert into public.departments(id,tenant_id,branch_id,name,code) values
 ('29330000-0000-4000-8000-000000000001','29310000-0000-4000-8000-000000000001','29320000-0000-4000-8000-000000000001','OD Department 293','ODD293'),
 ('29330000-0000-4000-8000-000000000002','29310000-0000-4000-8000-000000000001','29320000-0000-4000-8000-000000000002','OD Other Department 293','ODD293B');
-- 1 admin, 2 manager (same branch), 3 doer, 4 peer employee, 5 manager (other branch), 6 admin denied assign_others
insert into public.user_profiles(id,auth_user_id,tenant_id,branch_id,department_id,employee_name,personal_mobile,email,employee_code,user_role,working_status,account_status,is_login_enabled,reports_to_user_id)
values
 ('29340000-0000-4000-8000-000000000001','29300000-0000-4000-8000-000000000001','29310000-0000-4000-8000-000000000001','29320000-0000-4000-8000-000000000001','29330000-0000-4000-8000-000000000001','OD Admin 293','0000002931','od-1@example.invalid','OD293-1','admin','active','active',true,null),
 ('29340000-0000-4000-8000-000000000002','29300000-0000-4000-8000-000000000002','29310000-0000-4000-8000-000000000001','29320000-0000-4000-8000-000000000001','29330000-0000-4000-8000-000000000001','OD Manager 293','0000002932','od-2@example.invalid','OD293-2','manager','active','active',true,null),
 ('29340000-0000-4000-8000-000000000003','29300000-0000-4000-8000-000000000003','29310000-0000-4000-8000-000000000001','29320000-0000-4000-8000-000000000001','29330000-0000-4000-8000-000000000001','OD Doer 293','0000002933','od-3@example.invalid','OD293-3','doer','active','active',true,'29340000-0000-4000-8000-000000000002'),
 ('29340000-0000-4000-8000-000000000004','29300000-0000-4000-8000-000000000004','29310000-0000-4000-8000-000000000001','29320000-0000-4000-8000-000000000001','29330000-0000-4000-8000-000000000001','OD Peer 293','0000002934','od-4@example.invalid','OD293-4','doer','active','active',true,'29340000-0000-4000-8000-000000000002'),
 ('29340000-0000-4000-8000-000000000005','29300000-0000-4000-8000-000000000005','29310000-0000-4000-8000-000000000001','29320000-0000-4000-8000-000000000002','29330000-0000-4000-8000-000000000002','OD Far Manager 293','0000002935','od-5@example.invalid','OD293-5','manager','active','active',true,null),
 ('29340000-0000-4000-8000-000000000006','29300000-0000-4000-8000-000000000006','29310000-0000-4000-8000-000000000001','29320000-0000-4000-8000-000000000001','29330000-0000-4000-8000-000000000001','OD Denied Admin 293','0000002936','od-6@example.invalid','OD293-6','admin','active','active',true,null);
insert into public.user_permission_overrides(tenant_id,user_profile_id,permission_key,effect)
values('29310000-0000-4000-8000-000000000001','29340000-0000-4000-8000-000000000006','tasks.assign_others','deny');
insert into public.dropdown_masters(tenant_id,master_type,label,value,sort_order,created_by)
values('29310000-0000-4000-8000-000000000001','task_category','OD Category 293','od_category_293',1,'29340000-0000-4000-8000-000000000001');

-- a: assigned duty, b: daily schedule, c: unassigned duty, d: deleted duty
insert into public.task_templates(id,tenant_id,branch_id,department_id,title,task_type,recurrence_rule,planned_time,due_time,priority,
  default_assignee_type,default_assignee_user_id,checklist_items,is_active,schedule_kind,assignment_status,trigger_label,created_by,updated_by)
select ('2935000'||k||'-0000-4000-8000-000000000001')::uuid,'29310000-0000-4000-8000-000000000001','29320000-0000-4000-8000-000000000001',
  '29330000-0000-4000-8000-000000000001','OD duty '||k,'checklist','FREQ=DAILY','11:00','23:58','medium','specific_user',
  case when k=3 then null else '29340000-0000-4000-8000-000000000003'::uuid end,
  '[{"item_text":"Offer water","is_required":true,"sort_order":1}]'::jsonb,k=2,
  case when k=2 then 'daily' else 'as_required' end,case when k=3 then 'assigning_left' else 'assigned' end,
  case when k=1 then 'Per Customer' else null end,'29340000-0000-4000-8000-000000000001','29340000-0000-4000-8000-000000000001'
from generate_series(1,4) k;
update public.task_templates set deleted_at=now() where id='29350004-0000-4000-8000-000000000001';

create function pg_temp.act(p_n integer) returns void language sql as $$
  select set_config('request.jwt.claim.sub','29300000-0000-4000-8000-00000000000'||p_n,true),
         set_config('request.jwt.claim.role','authenticated',true);
  select null::void;
$$;
grant execute on function pg_temp.act(integer) to authenticated;


-- 0629: anytime duties in the everyday list. Counted only when done, never overdue, last in the list, closed after their day.
create temp table started(n text primary key, id uuid) on commit drop;
grant all on started to authenticated;
create function pg_temp.page(p_status text) returns jsonb language sql as $$
  select public.task_workspace_page(jsonb_build_object('mode','board','subsection','mine','status',p_status,'scope','today'),0,50) $$;
grant execute on function pg_temp.page(text) to authenticated;
create function pg_temp.rows_for(p_task uuid) returns table(bucket text, excluded_reason text) language sql as $$
  select r.bucket, r.excluded_reason from public.performance_work_rows_v2('29310000-0000-4000-8000-000000000001',
    date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata',
    (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '1 day') at time zone 'Asia/Kolkata',
    null,null,'29340000-0000-4000-8000-000000000003',null,'all',false,null,'today',null,null) r where r.task_id = p_task $$;

-- An ordinary task of today for the doer, due earlier than the anytime one.
insert into public.task_instances(id,tenant_id,branch_id,department_id,task_template_id,task_type,title,priority,status,planned_datetime,due_datetime,scheduled_date,source,created_by)
values ('29360000-0000-4000-8000-000000000001','29310000-0000-4000-8000-000000000001','29320000-0000-4000-8000-000000000001','29330000-0000-4000-8000-000000000001',
  '29350002-0000-4000-8000-000000000001','checklist','OD daily 628','low','pending',now(),now()+interval '2 hours',(now() at time zone 'Asia/Kolkata')::date,'checklist','29340000-0000-4000-8000-000000000001');
insert into public.task_assignees(task_instance_id,user_profile_id,role_at_task,is_original,is_active)
values ('29360000-0000-4000-8000-000000000001','29340000-0000-4000-8000-000000000003','doer',true,true);
insert into started values ('daily','29360000-0000-4000-8000-000000000001');

set local role authenticated;
select pg_temp.act(3);
insert into started values ('chosen', public.start_on_demand_task_with_audit('29350001-0000-4000-8000-000000000001'));
insert into started values ('done', public.start_on_demand_task_with_audit('29350001-0000-4000-8000-000000000001'));
insert into started values ('lapsed', public.start_on_demand_task_with_audit('29350001-0000-4000-8000-000000000001'));
select pg_temp.act(2);
insert into started values ('enforced', public.start_on_demand_task_with_audit('29350001-0000-4000-8000-000000000001'));
reset role;

select is((select string_agg(n || '=' || t.anytime, ',' order by n) from started s join public.task_instances t on t.id = s.id where n <> 'daily'),
          'chosen=true,done=true,enforced=false,lapsed=true', 'a duty the employee chose is anytime; one a manager assigns is ordinary work');

-- Not done: not counted, never overdue, even past its time.
update public.task_instances set due_datetime = now() - interval '1 minute' where id = (select id from started where n = 'chosen');
select is((select bucket || ':' || excluded_reason from pg_temp.rows_for((select id from started where n = 'chosen'))), 'excluded:anytime_not_done', 'an anytime task not done is left out of every count');
select is((select bucket from pg_temp.rows_for((select id from started where n = 'enforced'))), 'pending', 'a duty a manager assigned counts as usual');

-- Done: counted.
update public.task_instances set status = 'completed', actual_datetime = now() where id = (select id from started where n = 'done');
select is((select bucket from pg_temp.rows_for((select id from started where n = 'done'))), 'on_time', 'an anytime task done today counts as done');

-- The list: anytime last, not in Overdue, an earlier day's not listed.
update public.task_instances set scheduled_date = (now() at time zone 'Asia/Kolkata')::date - 1, due_datetime = now() - interval '1 day'
 where id = (select id from started where n = 'lapsed');
set local role authenticated;
select pg_temp.act(3);
create temp table listed on commit drop as select pg_temp.page('pending') as page;
select ok((select (select ord from jsonb_array_elements_text(page -> 'ids') with ordinality x(id, ord) where id = (select id::text from started where n = 'daily'))
           < (select ord from jsonb_array_elements_text(page -> 'ids') with ordinality x(id, ord) where id = (select id::text from started where n = 'chosen')) from listed),
          'dated work comes before the anytime task, though the anytime one is due earlier');
select is((select (page -> 'ids') ->> (jsonb_array_length(page -> 'ids') - 1) from listed), (select id::text from started where n = 'chosen'), 'the anytime task comes last');
select ok(not ((select page -> 'ids' from listed) ? (select id::text from started where n = 'lapsed')), 'an anytime task left from an earlier day is not listed');
select ok(not ((pg_temp.page('overdue') -> 'ids') ? (select id::text from started where n = 'chosen')), 'an anytime task is never in Overdue');
select is((select page #>> '{counts,overdue}' from listed)::int, 0, '... nor in its count');
select isnt(public.get_my_on_demand_duties() #>> '{duties,0,open_task_id}', (select id::text from started where n = 'lapsed'), 'Continue never opens an earlier day''s anytime task');
select is((select jsonb_agg(x order by x) from jsonb_array_elements_text(public.get_my_on_demand_duties() #> '{duties,0,anytime_task_ids}') x), (select jsonb_agg(id::text order by id::text) from started where n in ('chosen', 'done')),
          'the list knows today''s anytime tasks (not the manager''s, not an earlier day''s)');
reset role;

-- Closed quietly after its day.
select is(public.close_lapsed_anytime_tasks(), 1, 'the nightly close takes only an earlier day''s unfinished anytime task');
select isnt((select deleted_at from public.task_instances where id = (select id from started where n = 'lapsed')), null, '... and closes it');
select is((select deleted_at from public.task_instances where id = (select id from started where n = 'chosen')), null, 'today''s stays');
select is((select deleted_at from public.task_instances where id = (select id from started where n = 'enforced')), null, 'assigned work is never closed this way');
select is((select (new_value ->> 'tasks')::int from public.audit_logs where action = 'task_anytime_lapsed' and tenant_id = '29310000-0000-4000-8000-000000000001'), 1, '... audited');
select is(public.close_lapsed_anytime_tasks(), 0, 'running it again changes nothing');
select ok(not has_function_privilege('authenticated', 'public.close_lapsed_anytime_tasks()', 'execute'), 'only the nightly job runs it');
select is((select (length(prosrc) - length(replace(prosrc, 'not t.anytime', ''))) / length('not t.anytime') from pg_proc where oid = 'public.detect_task_reminders(timestamp with time zone,integer)'::regprocedure), 4, 'no reminders for anytime tasks');

select * from finish();
rollback;
