-- 0647: the FMS list shows the same steps as can_read_fms_work_context allows, for each kind of person (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('64200000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', 'fls-' || n || '@example.invalid', now(), now() from generate_series(1, 6) n;
insert into tenants(id, name, slug) values ('64210000-0000-4000-8000-000000000001', 'FMS list', 'fms-list-0647');
insert into branches(id, tenant_id, name, code) select ('64220000-0000-4000-8000-00000000000' || n)::uuid, '64210000-0000-4000-8000-000000000001', 'Store ' || n, 'FLS-' || n from generate_series(1, 2) n;
insert into departments(id, tenant_id, branch_id, name, code) values ('64230000-0000-4000-8000-000000000001', '64210000-0000-4000-8000-000000000001', null, 'Office', 'FLS-OFF');
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, working_status, account_status, is_login_enabled, week_off)
select ('64240000-0000-4000-8000-00000000000' || f.n)::uuid, ('64200000-0000-4000-8000-00000000000' || f.n)::uuid, '64210000-0000-4000-8000-000000000001',
  ('64220000-0000-4000-8000-00000000000' || f.b)::uuid, '64230000-0000-4000-8000-000000000001', 'Zzq ' || f.role || f.n, '000647000' || f.n, 'fls-' || f.n || '@example.invalid',
  'FLS-' || f.n, f.role::user_role, 'active', 'active', f.login, '{}'
from (values (1, 'super_admin', 1, true), (2, 'admin', 1, true), (3, 'manager', 1, true), (4, 'manager', 2, true), (5, 'staff', 1, true), (6, 'staff', 1, false)) f(n, role, b, login);
insert into fms_flows(id, tenant_id, name, status, family_id, version, is_active, created_by)
values ('64260000-0000-4000-8000-000000000001', '64210000-0000-4000-8000-000000000001', 'Zzq Flow', 'draft', '64260000-0000-4000-8000-000000000001', 1, true, '64240000-0000-4000-8000-000000000001');
insert into fms_stages(id, fms_flow_id, name, step_type, sort_order, stage_key) values
  ('64270000-0000-4000-8000-000000000001', '64260000-0000-4000-8000-000000000001', 'Do it', 'task', 1, 'do_it'),
  ('64270000-0000-4000-8000-000000000002', '64260000-0000-4000-8000-000000000001', 'Approve', 'approval', 2, 'approve');
update fms_flows set status = 'published' where id = '64260000-0000-4000-8000-000000000001';
-- 60 runs over two stores: for the staff member, a manager of the other store, in review for approval, and moved past.
insert into fms_instances(id, tenant_id, branch_id, fms_flow_id, flow_family_id, reference_number, title, started_by)
select ('64280000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '64210000-0000-4000-8000-000000000001', ('64220000-0000-4000-8000-00000000000' || (1 + n % 2))::uuid,
  '64260000-0000-4000-8000-000000000001', '64260000-0000-4000-8000-000000000001', 'ZZL-' || n, 'ZZ' || n, '64240000-0000-4000-8000-000000000001' from generate_series(1, 60) n;
insert into fms_instance_stages(id, fms_instance_id, fms_stage_id, status, outcome, assigned_to, planned_datetime)
select ('64290000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, ('64280000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  ('64270000-0000-4000-8000-00000000000' || case when n % 5 = 0 then 2 else 1 end)::uuid, (case when n % 5 = 0 then 'in_review' when n % 7 = 0 then 'blocked' else 'in_progress' end)::task_status,
  case when n % 7 = 0 and n % 5 <> 0 then 'workflow_closed' end, array[('64240000-0000-4000-8000-00000000000' || case when n % 3 = 0 then 4 else 5 end)::uuid], now() + (n - 30) * interval '1 hour'
from generate_series(1, 60) n;

-- Every step the person may read, open and not moved past, by the shared rule.
create function pg_temp.allowed(p_all boolean) returns bigint language sql security definer set search_path = public as $$
  select count(*) from fms_instance_stages w where w.id::text like '64290000%' and coalesce(w.outcome, '') <> 'workflow_closed' and can_read_fms_work_context(w.id)
    and (p_all or (select id from current_profile()) = any (w.assigned_to)) $$;
grant execute on function pg_temp.allowed(boolean) to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
create function pg_temp.act(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub', '64200000-0000-4000-8000-00000000000' || n, true) $$;
create function pg_temp.listed(p_scope text) returns bigint language sql as $$
  select (c->>'pending')::bigint + (c->>'overdue')::bigint + (c->>'waiting')::bigint + (c->>'completed')::bigint
  from (select get_fms_task_workspace(jsonb_build_object('scope', p_scope))->'counts' c) x $$;
select pg_temp.act(1);
select is(pg_temp.listed('all'), pg_temp.allowed(true), 'team list equals the access rule, person 1');
select is(pg_temp.listed('mine'), pg_temp.allowed(false), 'own list equals the access rule, person 1');
select pg_temp.act(2);
select is(pg_temp.listed('all'), pg_temp.allowed(true), 'team list equals the access rule, person 2');
select is(pg_temp.listed('mine'), pg_temp.allowed(false), 'own list equals the access rule, person 2');
select pg_temp.act(3);
select is(pg_temp.listed('all'), pg_temp.allowed(true), 'team list equals the access rule, person 3');
select is(pg_temp.listed('mine'), pg_temp.allowed(false), 'own list equals the access rule, person 3');
select pg_temp.act(4);
select is(pg_temp.listed('all'), pg_temp.allowed(true), 'team list equals the access rule, person 4');
select is(pg_temp.listed('mine'), pg_temp.allowed(false), 'own list equals the access rule, person 4');
select pg_temp.act(5);
select is(pg_temp.listed('all'), pg_temp.allowed(true), 'team list equals the access rule, person 5');
select is(pg_temp.listed('mine'), pg_temp.allowed(false), 'own list equals the access rule, person 5');
select pg_temp.act(1); select ok(pg_temp.listed('all') > 40, 'a Super Admin sees the runs of both stores');
select pg_temp.act(3); select ok(pg_temp.listed('all') between 1 and 35, 'a manager sees their own store only');
select pg_temp.act(5); select ok(pg_temp.listed('all') = pg_temp.listed('mine'), 'staff asking for all get their own');
select pg_temp.act(6); select throws_ok($$select pg_temp.listed('all')$$, '42501', null, 'a switched-off account gets nothing');
select * from finish();
rollback;
