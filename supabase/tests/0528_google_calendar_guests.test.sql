begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

create temp table fixture (name text primary key, profile_id uuid not null default gen_random_uuid(), auth_id uuid not null default gen_random_uuid());
insert into fixture (name) values ('Boss'), ('Doer'), ('Connected'), ('Synthetic'), ('Inactive'), ('LoginOnly');

do $$
declare company uuid; store uuid; dept uuid;
begin
  insert into tenants (name, slug) values ('Guests 0527', 'guests-0527') returning id into company;
  insert into branches (tenant_id, name, code) values (company, 'Main', 'G27') returning id into store;
  insert into departments (tenant_id, name, code) values (company, 'Sales', 'Q27') returning id into dept;
  insert into auth.users (id, aud, role, email) select auth_id, 'authenticated', 'authenticated', auth_id::text || '@example.invalid' from fixture;
  insert into user_profiles (id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, official_email, user_role, working_status, account_status, is_login_enabled)
  select profile_id, auth_id, company, store, dept, name, 'G27-' || name,
    case name when 'LoginOnly' then 'Login.Only@MKJewels.in' when 'Synthetic' then 'synthetic@mkjewels.invalid' else lower(name) || '-login@mkjewels.in' end,
    case name when 'Doer' then 'Doer.Work@MKJewels.in' when 'Connected' then 'connected@mkjewels.in' when 'Inactive' then 'inactive@mkjewels.in' else null end,
    'staff'::user_role, 'active', (case when name = 'Inactive' then 'inactive' else 'active' end)::user_account_status, true
  from fixture;
  insert into google_calendar_connections (user_profile_id, tenant_id, google_email, refresh_token_enc)
  select profile_id, company, 'connected@gmail.com', 'v1:x' from fixture where name = 'Connected';
end $$;

create function pg_temp.fid(p text) returns uuid language sql stable as $$ select profile_id from fixture where name = p $$;

create function pg_temp.task(p_title text, p_author text, p_doers text[])
returns uuid language plpgsql as $$
declare v uuid; u user_profiles; d text;
begin
  select * into u from user_profiles where id = pg_temp.fid(p_author);
  insert into task_instances (tenant_id, branch_id, department_id, task_type, title, priority, planned_datetime, due_datetime, status, created_by)
  values (u.tenant_id, u.branch_id, u.department_id, 'delegation', p_title, 'high', now() + interval '1 day', now() + interval '1 day', 'pending', u.id)
  returning id into v;
  foreach d in array p_doers loop
    insert into task_assignees (task_instance_id, user_profile_id, role_at_task, is_original, is_active) values (v, pg_temp.fid(d), 'doer', true, true);
  end loop;
  return v;
end $$;

select pg_temp.task('To Doer', 'Boss', array['Doer']);
select pg_temp.task('To Connected', 'Boss', array['Connected']);
select pg_temp.task('To Synthetic and Inactive', 'Boss', array['Synthetic', 'Inactive']);
select pg_temp.task('To LoginOnly and Doer', 'Boss', array['LoginOnly', 'Doer']);
select pg_temp.task('To Boss and Doer', 'Boss', array['Boss', 'Doer']);
select pg_temp.task('Given to Boss', 'Doer', array['Boss']);

create temp view boss_work as select * from google_calendar_sync_work_v2(pg_temp.fid('Boss'));
create function pg_temp.guests(p_title text) returns text[] language sql stable as $$ select guest_emails from boss_work where title = p_title $$;

select ok(not has_function_privilege('authenticated', 'public.google_calendar_sync_work_v2(uuid,integer)', 'EXECUTE'), 'Users cannot read sync work directly');
select ok(not has_function_privilege('authenticated', 'public.record_task_calendar_event_v2(uuid,uuid,text,text,text[])', 'EXECUTE'), 'Users cannot record events');
select ok(not has_function_privilege('service_role', 'public.google_calendar_guest_email(uuid)', 'EXECUTE'), 'The address helper is internal');

select is(pg_temp.guests('To Doer'), array['doer.work@mkjewels.in'], 'The doer is invited by their work email (Official email), in lower case');
select is(pg_temp.guests('To Connected'), '{}'::text[], 'A doer who connected their own calendar is not invited (no duplicate)');
select is(pg_temp.guests('To Synthetic and Inactive'), '{}'::text[], 'Synthetic addresses and inactive accounts are never invited');
select is(pg_temp.guests('To LoginOnly and Doer'), array['doer.work@mkjewels.in', 'login.only@mkjewels.in'], 'Without an Official email the sign-in email is used; several doers are all invited');
select is(pg_temp.guests('To Boss and Doer'), array['doer.work@mkjewels.in'], 'The organizer never invites themselves');
select is(pg_temp.guests('Given to Boss'), '{}'::text[], 'Work given to you carries no guests on your calendar');

select is((select count(*)::int from google_calendar_sync_work_v2(pg_temp.fid('Doer')) where title = 'To Doer' and cardinality(guest_emails) = 0), 1, 'The doer''s own event, if they connect later, has no guests');

select lives_ok($$ select record_task_calendar_event_v2(w.task_instance_id, pg_temp.fid('Boss'), 'evt-' || left(w.task_instance_id::text, 8), w.fingerprint, w.guest_emails) from google_calendar_sync_work_v2(pg_temp.fid('Boss')) w $$, 'Events are recorded with their guests');
select is((select count(*)::int from google_calendar_sync_work_v2(pg_temp.fid('Boss'))), 0, 'Recorded events are not sent again');

-- The doer connects their own calendar: the creator's event drops them as a guest.
insert into google_calendar_connections (user_profile_id, tenant_id, google_email, refresh_token_enc)
select pg_temp.fid('Doer'), tenant_id, 'doer@gmail.com', 'v1:y' from user_profiles where id = pg_temp.fid('Doer');
select is((select guest_emails from google_calendar_sync_work_v2(pg_temp.fid('Boss')) where title = 'To Doer'), '{}'::text[], 'A doer who connects later is taken off the guest list');
select is((select previous_guest_emails from google_calendar_sync_work_v2(pg_temp.fid('Boss')) where title = 'To Doer'), array['doer.work@mkjewels.in'], 'and the previous guests are reported so the change is sent');

select * from finish();
rollback;
