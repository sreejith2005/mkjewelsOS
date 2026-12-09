begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);

create temp table fixture (name text primary key, profile_id uuid not null default gen_random_uuid(), auth_id uuid not null default gen_random_uuid());
insert into fixture (name) values ('Owner'), ('Staff'), ('Doer'), ('Outsider');

do $$
declare company uuid; outsider uuid; store uuid; outside_store uuid; dept uuid; outside_dept uuid;
begin
  insert into tenants (name, slug) values ('Cal 0524', 'cal-0524') returning id into company;
  insert into tenants (name, slug) values ('Other 0524', 'other-0524') returning id into outsider;
  insert into branches (tenant_id, name, code) values (company, 'Main', 'C24') returning id into store;
  insert into branches (tenant_id, name, code) values (outsider, 'Other', 'O24') returning id into outside_store;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'S24') returning id into dept;
  insert into departments (tenant_id, name, code) values (outsider, 'Sales', 'S24') returning id into outside_dept;
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fixture;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, case when name = 'Outsider' then outsider else company end, case when name = 'Outsider' then outside_store else store end,
    case when name = 'Outsider' then outside_dept else dept end, name, 'C24-' || name, auth_id::text || '@example.invalid',
    case name when 'Owner' then 'super_admin'::user_role when 'Outsider' then 'super_admin'::user_role else 'staff'::user_role end,
    'active', 'active', true
  from fixture;
end $$;

create function pg_temp.fid(p text) returns uuid language sql stable as $$ select profile_id from fixture where name = p $$;
create function pg_temp.login(p text) returns text language sql as $$ select set_config('request.jwt.claim.sub', auth_id::text, true) from fixture where name = p $$;
grant select on fixture to authenticated;
grant execute on function pg_temp.fid(text), pg_temp.login(text) to authenticated;

create function pg_temp.task(p_title text, p_doer text, p_creator text default 'Owner')
returns uuid language plpgsql as $$
declare v uuid; u user_profiles;
begin
  select * into u from user_profiles where id = pg_temp.fid(p_creator);
  insert into task_instances (tenant_id, branch_id, department_id, task_type, title, description, priority, planned_datetime, due_datetime, status, created_by)
  values (u.tenant_id, u.branch_id, u.department_id, 'delegation', p_title, 'Details', 'medium', now() + interval '1 day', now() + interval '1 day', 'pending', u.id)
  returning id into v;
  insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (v, pg_temp.fid(p_doer), 'doer', true, true);
  return v;
end $$;

-- Privileges
select ok(not has_function_privilege('authenticated', 'public.consume_google_calendar_link_v2(text)', 'EXECUTE'), 'People cannot consume sign-ins');
select ok(not has_function_privilege('authenticated', 'public.set_google_calendar_link_verifier(text,text)', 'EXECUTE'), 'or set PKCE verifiers');
select ok(not has_function_privilege('authenticated', 'public.mark_google_calendar_reconnect(uuid)', 'EXECUTE'), 'or mark connections');
select ok(not has_function_privilege('authenticated', 'public.google_calendar_stale_events(uuid,integer)', 'EXECUTE'), 'or list stale events');
select ok(not has_function_privilege('anon', 'public.get_google_calendar_overview()', 'EXECUTE'), 'Signed-out callers see no overview');
select ok(not has_table_privilege('authenticated', 'public.google_calendar_connections', 'SELECT'), 'No direct reads of connections');

-- A connection for Staff and Doer, as the function stores it.
select save_google_calendar_connection(pg_temp.fid('Staff'), 'staff@gmail.com', 'v1:sealed', pg_temp.fid('Staff'));
select save_google_calendar_connection(pg_temp.fid('Doer'), 'doer@gmail.com', 'v1:sealed', pg_temp.fid('Doer'));

set local role authenticated;
select pg_temp.login('Staff');
select is(get_google_calendar_status()->>'status', 'active', 'A new connection is active');
select is((get_google_calendar_status()->>'auto_sync')::boolean, true, 'and syncs automatically');
select ok(not (get_google_calendar_status() ? 'refresh_token_enc'), 'The status never carries the token');
select lives_ok($$ select set_google_calendar_auto_sync(false) $$, 'A person switches automatic sync off');
select is((get_google_calendar_status()->>'auto_sync')::boolean, false, 'and it reads back');
select is((select count(*)::int from google_calendar_sync_targets()), 0, 'Automatic sync then skips them');
select lives_ok($$ select set_google_calendar_auto_sync(true) $$, 'and on again');
select throws_ok($$ select set_google_calendar_auto_sync(null) $$, '22023', 'Choose on or off', 'A blank choice is refused');
select throws_ok($$ select get_google_calendar_overview() $$, '42501', 'Permission management denied', 'Staff see no overview');
select pg_temp.login('Owner');
select throws_ok($$ select set_google_calendar_auto_sync(true) $$, '22023', 'Connect Google Calendar first', 'Without a connection there is nothing to switch');
select is((get_google_calendar_overview()->>'connected')::int, 2, 'The overview counts connected people');
select is((get_google_calendar_overview()->>'not_connected')::int, 1, 'and people not connected, in this company only');

reset role;
-- Google refuses the sign-in: the connection asks for reconnect and leaves automatic sync.
select mark_google_calendar_reconnect(pg_temp.fid('Doer'));
select is((select status from google_calendar_connections where user_profile_id = pg_temp.fid('Doer')), 'needs_reconnect', 'A refused sign-in needs reconnecting');

-- Stale events: deleted tasks and tasks moved to someone else.
select pg_temp.task('Kept', 'Staff') as kept \gset
select pg_temp.task('Deleted', 'Staff') as gone \gset
select pg_temp.task('Moved', 'Staff') as moved \gset
select record_task_calendar_event(id, pg_temp.fid('Staff'), 'ev-' || title, 'fp') from task_instances where id in (:'kept', :'gone', :'moved');
update task_instances set deleted_at = now() where id = :'gone';
update task_assignees set is_active = false where task_instance_id = :'moved';
select set_eq($$ select google_event_id from google_calendar_stale_events(pg_temp.fid('Staff')) $$, array['ev-Deleted', 'ev-Moved'], 'Deleted and moved tasks are stale; the kept one is not');
select forget_task_calendar_event(:'gone', pg_temp.fid('Staff'));
select is((select count(*)::int from task_calendar_events where user_profile_id = pg_temp.fid('Staff')), 2, 'A removed event is forgotten');

-- PKCE: the verifier rides with the single-use state.
select set_config('request.jwt.claim.sub', (select auth_id::text from fixture where name = 'Staff'), true);
set local role authenticated;
select create_google_calendar_link() as st \gset
reset role;
select set_google_calendar_link_verifier(:'st', repeat('a', 64));
select is((select code_verifier from consume_google_calendar_link_v2(:'st')), repeat('a', 64), 'The sign-in returns its PKCE verifier once');

select * from finish();
rollback;
