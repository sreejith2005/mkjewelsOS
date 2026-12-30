-- 0668: Call Diagnostics (owner 2026-12-30). For the people who review calls: every phone with the JewelOS app, what Android allows on it,
-- whether its SIM, office number and access are in order, whether it hands calls over, and what failed last.
--
-- 1. The page tells what the app says about the phone (app 8). Only what is listed in customer.phone_facts is kept: no number, name,
--    recording, address, device id or secret, and an error only as one of the app's short codes.
-- 2. calls_my_phone_v1: a person's own phone, so "5 of 5 allowed" is followed by whether calls really arrive.
-- 3. Additive: nothing that takes calls, or decides whose are taken, is changed here.
set search_path = public, extensions;

-- 1. What is kept about a phone ----------------------------------------------------------------------------------------------
alter table customer.call_phones
  add column push_device_id uuid references public.push_devices(id) on delete set null,
  add column facts jsonb check (facts is null or (jsonb_typeof(facts) = 'object' and pg_column_size(facts) < 8192)),
  add column facts_at timestamptz;
create index call_phones_push_device on customer.call_phones (push_device_id) where push_device_id is not null;

-- A make, a model, a version. Nine digits in a row could be a phone number and are refused.
create function customer.fact_word(p jsonb) returns text language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p) = 'string' and p #>> '{}' ~ '^[A-Za-z0-9][A-Za-z0-9 ._()+/-]{0,59}$' and p #>> '{}' !~ '[0-9]{9}' then p #>> '{}' end $$;
create function customer.fact_code(p jsonb) returns text language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p) = 'string' and p #>> '{}' ~ '^[a-z][a-z0-9_.]{0,39}$' and p #>> '{}' !~ '[0-9]{6}' then p #>> '{}' end $$;
create function customer.fact_flag(p jsonb) returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p) = 'boolean' then (p #>> '{}')::boolean end $$;
create function customer.fact_count(p jsonb) returns integer language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p) = 'number' and (p #>> '{}')::numeric between 0 and 999999 then (p #>> '{}')::numeric::integer end $$;
-- Milliseconds since 1970, as Android counts.
create function customer.fact_time(p jsonb) returns timestamptz language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p) = 'number' and (p #>> '{}')::numeric between 1600000000000 and 4000000000000 then to_timestamp((p #>> '{}')::double precision / 1000) end $$;

create function customer.phone_facts(p jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'android', customer.fact_word(p -> 'android'), 'maker', customer.fact_word(p -> 'maker'), 'model', customer.fact_word(p -> 'model'), 'app', customer.fact_word(p -> 'app'),
    'sdk', customer.fact_count(p -> 'sdk'), 'bridge', customer.fact_count(p -> 'bridge'), 'answered_ms', customer.fact_count(p -> 'answered_ms'),
    'permissions', (select jsonb_object_agg(k, customer.fact_code(p #> array['permissions', k])) from unnest(array['call', 'phone_state', 'phone_numbers', 'call_log', 'recordings', 'contacts', 'notifications']) k),
    'access', jsonb_build_object('notifications', customer.fact_flag(p #> '{access,notifications}'), 'overlay', customer.fact_flag(p #> '{access,overlay}')),
    'sim', customer.fact_code(p -> 'sim'), 'sims', customer.fact_count(p -> 'sims'), 'dialer', customer.fact_code(p -> 'dialer'), 'logging', customer.fact_flag(p -> 'logging'),
    'service', jsonb_build_object('registered', customer.fact_flag(p #> '{service,registered}'), 'running', customer.fact_flag(p #> '{service,running}')),
    'background', jsonb_build_object('unrestricted', customer.fact_flag(p #> '{background,unrestricted}'), 'power_save', customer.fact_flag(p #> '{background,power_save}'),
      'restricted', customer.fact_flag(p #> '{background,restricted}'), 'bucket', customer.fact_code(p #> '{background,bucket}')),
    'sync', jsonb_build_object('on', customer.fact_flag(p #> '{sync,on}'), 'ok_at', customer.fact_time(p #> '{sync,ok_at}'), 'error', customer.fact_code(p #> '{sync,error}'),
      'error_at', customer.fact_time(p #> '{sync,error_at}'), 'waiting', customer.fact_count(p #> '{sync,waiting}')),
    'recorder', jsonb_build_object('state', customer.fact_code(p #> '{recorder,state}'), 'found_at', customer.fact_time(p #> '{recorder,found_at}')),
    'error', case when customer.fact_code(p #> '{error,code}') is not null then jsonb_build_object('code', customer.fact_code(p #> '{error,code}'), 'kind', customer.fact_code(p #> '{error,kind}'), 'at', customer.fact_time(p #> '{error,at}')) end)) $$;

-- The page of a signed-in person, about the phone it runs on (calls_phone_seen has already named it).
create function public.calls_phone_facts_v1(p_device_id uuid, p_facts jsonb, p_push_device_id uuid default null) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile();
begin
  if v_me.id is null or not public.current_profile_is_active() then raise exception 'Sign in again' using errcode = '42501'; end if;
  if jsonb_typeof(p_facts) is distinct from 'object' or length(p_facts::text) > 8000 then raise exception 'The phone sent an unreadable status' using errcode = '22023'; end if;
  update customer.call_phones p set facts = customer.phone_facts(p_facts), facts_at = now(),
         push_device_id = (select d.id from public.push_devices d where d.id = p_push_device_id and d.user_profile_id = v_me.id)
   where p.user_profile_id = v_me.id and p.device_id = p_device_id and p.kind = 'android_app';
  return found;
end $$;

-- 2. The person's own phone ------------------------------------------------------------------------------------------------------
create function public.calls_my_phone_v1() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles; s customer.call_phone_sync; v_problem text;
begin
  perform set_config('customer.book', 'main', true);
  v_me := customer.call_actor(null);
  select x.* into s from customer.call_phone_sync x join public.push_devices d on d.id = x.device_id and d.revoked_at is null where x.user_profile_id = v_me.id order by x.last_sync_at desc limit 1;
  select x.kind into v_problem from customer.call_phone_problem(v_me.id) x;
  return jsonb_build_object('problem', v_problem, 'synced_at', s.last_sync_at, 'last_call_at', s.last_call_at, 'waiting', s.waiting, 'missing', s.missing_calls, 'refused', s.failed_calls,
    'registered', exists (select 1 from public.push_devices d where d.user_profile_id = v_me.id and d.revoked_at is null),
    'history', customer.phone_history_state(v_me.id), 'can_call', public.has_permission('crm.make_calls'));
end $$;

-- 3. Every phone, for the people who review calls ------------------------------------------------------------------------------
create function public.calls_diagnostics_v1() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles;
begin
  perform set_config('customer.book', 'main', true);
  v_me := customer.call_actor('crm.review_calls');
  perform public.assert_feature_enabled('calls.diagnostics');
  return (with people as materialized (
      select u.id, u.employee_name as name, d.name as department, public.permission_effective_for(u.id, 'calls.view') as can_open, public.permission_effective_for(u.id, 'crm.make_calls') as can_call,
             customer.phone_history_state(u.id) as history, i.kind as problem, i.opened_at as problem_since,
             (select max(coalesce(c.ended_at, c.dialed_at)) from customer.calls_all c where c.staff_user_id = u.id and c.tenant_id = u.tenant_id and c.book = 'main' and c.recording_path is not null and c.dialed_at > now() - interval '30 days') as recording_at
        from public.user_profiles u left join public.departments d on d.id = u.department_id left join customer.call_phone_issues i on i.user_profile_id = u.id and i.closed_at is null
       where u.tenant_id = v_me.tenant_id and u.account_status::text = 'active' and u.is_login_enabled and u.removed_at is null and u.working_status::text not in ('inactive', 'resigned')
         and customer.call_visible(u.id, null, v_me)
         and (exists (select 1 from public.push_devices x where x.user_profile_id = u.id and x.revoked_at is null) or exists (select 1 from customer.call_phones x where x.user_profile_id = u.id and x.kind = 'android_app' and x.last_seen_at > now() - interval '30 days'))),
    signed_in as (select p.*, w.id as push_id, w.last_pulled_at, true as registered from people p join public.push_devices w on w.user_profile_id = p.id and w.revoked_at is null
       where greatest(w.last_pulled_at, w.created_at) > now() - interval '30 days'),
    phones as (select * from signed_in union all
      select p.*, null::uuid, null::timestamptz, false from people p where not exists (select 1 from signed_in s where s.id = p.id)),
    told as (select f.*, c.app_version, c.facts, c.facts_at, c.last_seen_at from phones f
      -- The page's word about this very phone; an app before 8 does not say which of a person's phones it is.
      left join lateral (select x.* from customer.call_phones x where x.user_profile_id = f.id and x.kind = 'android_app' and (x.push_device_id = f.push_id or x.push_device_id is null)
        order by (x.push_device_id is null), x.last_seen_at desc limit 1) c on true)
    select coalesce(jsonb_agg(jsonb_build_object('id', coalesce(t.push_id, t.id), 'person_id', t.id, 'name', t.name, 'department', t.department, 'registered', t.registered,
        'can_open', t.can_open, 'can_call', t.can_call, 'history', t.history, 'problem', t.problem, 'problem_since', t.problem_since, 'recording_at', t.recording_at,
        'app_version', coalesce(s.app_version, t.app_version), 'facts', t.facts, 'facts_at', t.facts_at, 'seen_at', greatest(t.last_seen_at, t.last_pulled_at, s.last_sync_at),
        'sync', case when s.device_id is not null then jsonb_build_object('at', s.last_sync_at, 'last_call_at', s.last_call_at, 'waiting', s.waiting, 'on_phone', s.calls_on_phone, 'missing', s.missing_calls,
          -- How many, never the text: it can name a number.
          'refused', s.failed_calls, 'call_log', s.call_log, 'logging', s.logging, 'battery', s.battery) end)
      order by (t.problem is null), t.name, t.push_id), '[]'::jsonb)
      from told t left join customer.call_phone_sync s on s.device_id = t.push_id);
end $$;

revoke all on function customer.fact_word(jsonb), customer.fact_code(jsonb), customer.fact_flag(jsonb), customer.fact_count(jsonb), customer.fact_time(jsonb), customer.phone_facts(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.calls_phone_facts_v1(uuid, jsonb, uuid), public.calls_my_phone_v1(), public.calls_diagnostics_v1() from public, anon, authenticated, service_role;
grant execute on function public.calls_phone_facts_v1(uuid, jsonb, uuid), public.calls_my_phone_v1(), public.calls_diagnostics_v1() to authenticated;

-- 4. Developer Mode: a page of its own ---------------------------------------------------------------------------------------------
create or replace function public.feature_registry() returns TABLE(id text, parent text) language sql
 IMMUTABLE
 SET search_path TO '' as $$
  values
    ('home.check_in', 'home'),
    ('home.team_check_in', 'home'),
    ('home.your_work', 'home'),
    ('home.follow_ups', 'home'),
    ('home.shifted_clients', 'home'),
    ('crm.v1', 'crm'),
    ('crm.v1.walkin', 'crm.v1'),
    ('crm.v1.dashboard', 'crm.v1'),
    ('crm.v1.follow_ups', 'crm.v1'),
    ('crm.v1.purchase_shifted', 'crm.v1'),
    ('crm.v1.not_bought', 'crm.v1'),
    ('crm.v1.referrals', 'crm.v1'),
    ('crm.v1.clients', 'crm.v1'),
    ('crm.v1.gifts', 'crm.v1'),
    ('crm.v2', 'crm'),
    ('crm.v2.walkin', 'crm.v2'),
    ('crm.v2.dashboard', 'crm.v2'),
    ('crm.v2.follow_ups', 'crm.v2'),
    ('crm.v2.purchase_shifted', 'crm.v2'),
    ('crm.v2.not_bought', 'crm.v2'),
    ('crm.v2.referrals', 'crm.v2'),
    ('crm.v2.clients', 'crm.v2'),
    ('crm.v2.gifts', 'crm.v2'),
    ('checklist_tasks.mine', 'checklist_tasks'),
    ('checklist_tasks.delegated', 'checklist_tasks'),
    ('checklist_tasks.inLoop', 'checklist_tasks'),
    ('checklist_tasks.fms', 'checklist_tasks'),
    ('checklist_tasks.fms.handed_over', 'checklist_tasks.fms'),
    ('checklist_tasks.all', 'checklist_tasks'),
    ('checklist_tasks.supervising', 'checklist_tasks'),
    ('checklist_tasks.calendar', 'checklist_tasks'),
    ('task_templates.overview', 'task_templates'),
    ('task_templates.people', 'task_templates'),
    ('task_templates.assigned', 'task_templates'),
    ('task_templates.tasks', 'task_templates'),
    ('task_templates.review', 'task_templates'),
    ('task_templates.templates', 'task_templates'),
    ('fms_builder.runs', 'fms_builder'),
    ('fms_builder.ai_assistant', 'fms_builder'),
    ('notifications.inbox', 'notifications'),
    ('notifications.reminders', 'notifications'),
    ('notifications.templates', 'notifications'),
    ('notifications.rules', 'notifications'),
    ('notifications.logs', 'notifications'),
    ('reports.overview', 'reports'),
    ('reports.em', 'reports'),
    ('reports.insights', 'reports'),
    ('reports.supervision', 'reports'),
    ('reports.tasks', 'reports'),
    ('reports.attendance', 'reports'),
    ('reports.crm', 'reports'),
    ('reports.calls', 'reports'),
    ('reports.fms', 'reports'),
    ('reports.forms', 'reports'),
    ('reports.query_studio', 'reports'),
    ('attendance.today', 'attendance'),
    ('attendance.days', 'attendance'),
    ('attendance.requests', 'attendance'),
    ('attendance.leave', 'attendance'),
    ('attendance.team', 'attendance'),
    ('attendance.team.status', 'attendance.team'),
    ('attendance.salary', 'attendance'),
    ('attendance.setup', 'attendance'),
    ('attendance.audit', 'attendance'),
    ('calls.home', 'calls'),
    ('calls.log', 'calls'),
    ('calls.allocations', 'calls'),
    ('calls.follow_ups', 'calls'),
    ('calls.team', 'calls'),
    ('calls.diagnostics', 'calls'),
    ('calls.lists', 'calls'),
    ('calls.insights', 'calls'),
    ('calls.settings', 'calls'),
    ('marketing.campaigns', 'marketing'),
    ('marketing.todo', 'marketing'),
    ('marketing.calendar', 'marketing'),
    ('marketing.agencies', 'marketing'),
    ('marketing.results', 'marketing'),
    ('marketing.spend', 'marketing'),
    ('marketing.settings', 'marketing'),
    ('sales_recording.today', 'sales_recording'),
    ('sales_recording.conversations', 'sales_recording'),
    ('sales_recording.actions', 'sales_recording'),
    ('sales_recording.coaching', 'sales_recording'),
    ('sales_recording.insights', 'sales_recording'),
    ('sales_recording.devices', 'sales_recording'),
    ('sales_recording.settings', 'sales_recording'),
    ('users.roles', 'users'),
    ('users.coordinators', 'users'),
    ('users.numbers', 'users'),
    ('users.forms', 'users'),
    ('settings.calendar', 'settings'),
    ('settings.interface', 'settings'),
    ('settings.organization', 'settings'),
    ('settings.branch', 'settings'),
    ('settings.task-penalties', 'settings'),
    ('settings.daily-checklists', 'settings'),
    ('settings.customer-security', 'settings'),
    ('settings.crm-v2', 'settings'),
    ('settings.data-maintenance', 'settings'),
    ('settings.diagnostics', 'settings')
$$;

notify pgrst, 'reload schema';
