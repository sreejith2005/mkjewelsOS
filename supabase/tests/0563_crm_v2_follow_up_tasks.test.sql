-- 0563: a CRM V2 follow-up is also a task, closed in either place (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(43);
select set_config('customer.book', 'v2', true);

create temp table fx(label text primary key, id uuid);
grant select on fx to authenticated;
do $$
declare t uuid; m uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0563 test', 'crm-v2-0563') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK563') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 563', 'S0563', m) returning id into b;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Andheri 563', 'A0563', m) returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0563') returning id into d;
  insert into departments(tenant_id, branch_id, name, code) values (t, b2, 'Sales', 'E0563') returning id into d2;
  insert into fx values ('tenant', t), ('mumbai', m), ('bandra', b), ('andheri', b2);
  for p in select * from (values ('crm', 'crm', 1), ('crm2', 'crm', 2), ('other', 'crm', 1)) as x(name, role, store) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0563@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, case p.store when 1 then b else b2 end, case p.store when 1 then d else d2 end, '0563 ' || p.name, 'E0563-' || p.name, p.name || '-0563@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
insert into fx select 'asha', customer.find_or_create_client(pg_temp.fid('tenant'), '9820056301', 'Zzq Asha Mehta', 'crm_walkin', now() - interval '5 days');
create function pg_temp.code() returns text language sql as $$ select client_code from customer.clients_all where id = pg_temp.fid('asha') $$;
create temp table made(label text primary key, code text);
create function pg_temp.make(p_label text, p_days integer, p_to text, p_kind text default 'hot', p_reason text default 'Show the new set') returns void language sql as $$
  insert into made select p_label, public.crm_v2_create_follow_up(pg_temp.code(), p_kind,
    ((customer.india_today() + p_days)::timestamp + time '23:30') at time zone 'Asia/Kolkata', p_reason, pg_temp.fid(p_to || '_profile')) ->> 'code' $$;
create function pg_temp.fu(p_label text) returns customer.follow_ups_all language sql as $$
  select f.* from customer.follow_ups_all f join made m on m.code = f.follow_up_code where m.label = p_label $$;
create function pg_temp.task(p_label text) returns public.task_instances language sql as $$
  select t.* from public.task_instances t join customer.follow_up_tasks l on l.task_instance_id = t.id where l.follow_up_id = (pg_temp.fu(p_label)).id $$;
create function pg_temp.sees(p_label text, p_scope text, p_kind text default 'all') returns boolean language sql as $$
  select (public.task_workspace_page(jsonb_build_object('scope', p_scope, 'kind', p_kind)) -> 'ids') ? (pg_temp.task(p_label)).id::text $$;

-- Created: for tomorrow, and for today.
select pg_temp.sign_in('crm');
select pg_temp.make('tomorrow', 1, 'crm');
select is((pg_temp.task('tomorrow')).title, 'Hot follow-up: ' || (select primary_name from customer.clients_all where id = pg_temp.fid('asha')) || ' (' || pg_temp.code() || ')', 'the task names the kind, the client and the Client ID');
select is((pg_temp.task('tomorrow')).description, 'Show the new set', '... with what it is for');
select ok((pg_temp.task('tomorrow'))::text !~ '9820056301', '... and never the client''s number');
select is((pg_temp.task('tomorrow')).due_datetime, (pg_temp.fu('tomorrow')).due_at, 'it is due when the follow-up is due');
select is((pg_temp.task('tomorrow')).priority::text, 'high', 'a hot follow-up is high priority');
select is((pg_temp.task('tomorrow')).branch_id, pg_temp.fid('bandra'), 'it belongs to the person''s store');
select ok(pg_temp.sees('tomorrow', 'overall'), 'a follow-up for tomorrow is in Overall at once');
select ok(not pg_temp.sees('tomorrow', 'today'), '... and not yet in Today');
select ok(public.task_calendar_scope_matches('today', (pg_temp.task('tomorrow')).due_datetime, 'pending', now() + interval '1 day'), '... but it is in Today on its day');
select ok(pg_temp.sees('tomorrow', 'overall', 'crm'), 'Tasks lists it under CRM');
select pg_temp.make('today', 0, 'crm', 'cold');
select ok(pg_temp.sees('today', 'today'), 'a follow-up for today is in Today');
select is((pg_temp.task('today')).priority::text, 'medium', 'a cold one is medium priority');
select is((select count(*)::int from notifications where source_record_id = (pg_temp.task('today')).id and user_profile_id = pg_temp.fid('crm_profile')), 1, 'the person gets the usual task alert');
select is((select count(*)::int from audit_logs where action = 'crm_follow_up_task_created' and record_id = (pg_temp.task('today')).id), 1, 'the link is in the audit log');

-- Nobody else sees it.
select pg_temp.sign_in('other');
select ok(not pg_temp.sees('today', 'overall'), 'a colleague does not see it');
select throws_ok(format('select public.update_task_with_audit(%L, %L)', (pg_temp.task('today')).id, 'complete'), '42501', null, '... nor complete it');

-- Done in Tasks: the follow-up is done.
select pg_temp.sign_in('crm');
select lives_ok(format('select public.update_task_with_audit(%L, %L)', (pg_temp.task('today')).id, 'complete'), 'the person completes it in Tasks, with no picture or form asked');
select is((pg_temp.fu('today')).status, 'done', '... and the follow-up is done');
select ok((pg_temp.fu('today')).closed_at is not null, '... with when');
select is((select count(*)::int from audit_logs where action = 'crm_v2_follow_up_closed' and new_value ->> 'task_id' = (pg_temp.task('today')).id::text and actor_user_id = pg_temp.fid('crm_profile')), 1, '... and who, in the audit log');
select throws_ok(format('select public.crm_v2_close_follow_up(%L, %L)', (pg_temp.fu('today')).follow_up_code, 'done'), '22023', null, 'it cannot be closed a second time');

-- Done in CRM V2: the task is complete.
select lives_ok(format('select public.crm_v2_close_follow_up(%L, %L)', (pg_temp.fu('tomorrow')).follow_up_code, 'done'), 'Mark done on the client''s page');
select is((pg_temp.task('tomorrow')).status::text, 'completed', '... completes the task');
select is((pg_temp.task('tomorrow')).completed_by, pg_temp.fid('crm_profile'), '... by that person');
select is((pg_temp.task('tomorrow')).on_time_status, 'on_time', '... on time');

-- Cancelled: the task goes, and its alert closes.
select pg_temp.make('dropped', 2, 'crm');
select lives_ok(format('select public.crm_v2_close_follow_up(%L, %L)', (pg_temp.fu('dropped')).follow_up_code, 'cancelled'), 'Cancel follow-up');
select ok((pg_temp.task('dropped')).deleted_at is not null and not pg_temp.sees('dropped', 'overall'), '... takes the task off the lists');
select is((select count(*)::int from notifications where source_record_id = (pg_temp.task('dropped')).id and not is_read), 0, '... and closes its alert');

-- For a colleague at another store.
select pg_temp.make('given', 1, 'crm2', 'not_bought');
select is((pg_temp.task('given')).branch_id, pg_temp.fid('andheri'), 'a follow-up given to a colleague is a task at their store');
select is((pg_temp.task('given')).created_by, pg_temp.fid('crm_profile'), '... from the person who gave it');
select pg_temp.sign_in('crm2');
select ok(pg_temp.sees('given', 'overall'), '... and they see it');
-- A new date and person on the follow-up.
update customer.follow_ups_all set due_at = due_at + interval '3 days', assigned_to_user_id = pg_temp.fid('other_profile') where id = (pg_temp.fu('given')).id;
select is((pg_temp.task('given')).due_datetime, (pg_temp.fu('given')).due_at, 'a new date moves the task');
select ok(not pg_temp.sees('given', 'overall'), 'the person it was taken from no longer has it');
select pg_temp.sign_in('other');
select ok(pg_temp.sees('given', 'overall'), '... the new person does');
select is((select count(*)::int from customer.follow_up_tasks where follow_up_id = (pg_temp.fu('given')).id), 1, 'still one task');

-- A visit answers open follow-ups, so their tasks are complete too.
select customer.record_interaction(pg_temp.fid('asha'), jsonb_build_object('occurred_at', now(), 'channel', 'walk_in', 'direction', 'in_person',
  'purpose', 'visit', 'source', 'crm_walkin', 'external_ref', gen_random_uuid()::text, 'outcome', 'NO', 'result', 'neutral', 'successful', true, 'branch_id', pg_temp.fid('andheri')));
select customer.close_follow_ups(pg_temp.fid('asha'), (select id from customer.interactions where client_id = pg_temp.fid('asha') order by created_at desc limit 1));
select is((pg_temp.fu('given')).status || ' ' || (pg_temp.task('given')).status::text, 'done completed', 'a walk-in closes the follow-up and its task together');

-- What must not happen.
select is(customer.create_follow_up(pg_temp.fid('asha'), 'retry', now() + interval '1 day') is not null
          and not exists (select 1 from customer.follow_up_tasks l join customer.follow_ups_all f on f.id = l.follow_up_id where f.kind = 'retry'), true, 'a follow-up with nobody on it has no task');
insert into customer.follow_ups_all (tenant_id, client_id, kind, due_at, assigned_to_user_id, book)
  select pg_temp.fid('tenant'), pg_temp.fid('asha'), 'no_show', now(), pg_temp.fid('crm_profile'), 'v2';
delete from customer.follow_ups_all where kind = 'no_show' and client_id = pg_temp.fid('asha');
select is((select count(*)::int from task_instances where tenant_id = pg_temp.fid('tenant') and title like 'Missed appointment%' and deleted_at is null), 0, 'a deleted follow-up leaves no open task');
-- A task that cannot be made does not lose the follow-up.
alter table public.task_instances add constraint zz_no_callback check (title not like 'Call back%');
select pg_temp.sign_in('crm');
select lives_ok($$ select pg_temp.make('kept', 1, 'crm', 'call_later') $$, 'when the task fails the follow-up is still saved');
select ok((pg_temp.fu('kept')).status = 'pending' and (pg_temp.task('kept')).id is null, '... without a task');
select is((select count(*)::int from audit_logs where action = 'crm_follow_up_task_failed' and record_id = (pg_temp.fu('kept')).id), 1, '... and the failure is in the audit log');
select ok(not has_table_privilege('authenticated', 'customer.follow_up_tasks', 'SELECT') and not has_function_privilege('authenticated', 'customer.create_follow_up_task(customer.follow_ups_all,uuid)', 'EXECUTE'),
          'staff cannot read or call the link directly');

-- Purchase Shifted names the soonest open follow-up (the unassigned one is closed first).
update customer.follow_ups_all set status = 'cancelled' where client_id = pg_temp.fid('asha') and kind = 'retry';
insert into customer.client_field_values (tenant_id, client_id, field_key, value, source, observed_at, interaction_id)
  select pg_temp.fid('tenant'), pg_temp.fid('asha'), 'other_store_wanted', 'Zzq Andheri 563', 'crm_walkin', now(), i.id
    from customer.interactions i where i.client_id = pg_temp.fid('asha') order by created_at desc limit 1;
update customer.interactions_all set branch_id = pg_temp.fid('bandra') where client_id = pg_temp.fid('asha');
select is(public.crm_purchase_shifted(jsonb_build_object('destination', pg_temp.fid('andheri'))) #>> '{rows,0,follow_up,assigned_to}', '0563 crm', 'Purchase Shifted shows who already has the follow-up');

select * from finish();
rollback;
