-- 0615: the phone's call history only for the people chosen (owner 2026-12-24, docs/CALLING.md "Whose phone is read").
--
-- Since 0592/0594 the Android app reads every call in the phone's own history (made, received, missed, rejected, and
-- WhatsApp calls seen in its notifications) for anyone who can make calls. The owner: only the CRM and the Sales
-- departments' phones are read; other people's call history is neither taken nor shown, and who is read is a choice.
--
--   * New permission calls.phone_history "Take calls from the phone's history" (Calls). On by default for the CRM
--     department (role crm) and, below, for every CRM and Sales department, so managers working in them are included.
--     Super Admin always has it (as every permission). Who has it is changed in Permission management (Who has
--     access, "Only these"), like any other permission.
--   * Without it the server keeps nothing the phone found by itself: crm_call_report and crm_call_report_whatsapp
--     answer "dropped" for every call that was not started from JewelOS. A call placed from JewelOS (the Call button,
--     a calling list) is still logged with its outcome: it is the person's work, not their phone's history.
--   * A call that came from the phone's history is marked (calls.from_phone). Calls > Home, Call log, Team, Insights,
--     the performance report and an opened call no longer show such calls of a person who does not have the
--     permission now (for example someone outside CRM and Sales whose phone was read before today). Nothing is
--     deleted: giving the permission back shows them again. A client's Timeline keeps its entries.
--   * The web app (no new APK) stops asking these people to "Allow call logging", stops naming a ringing caller, and
--     drops what the phone holds without sending it.
set search_path = public, extensions;

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('calls.phone_history', 'action', null, '{super_admin,crm}', 1695);
-- permission-catalog:end

-- The CRM and Sales departments (the same rule the CRM uses for its staff, 0395), every manager in them included.
with chosen as (
  insert into public.department_permission_overrides (tenant_id, department_id, permission_key, effect)
  select d.tenant_id, d.id, 'calls.phone_history', 'grant'
    from public.departments d
   where d.is_active and (d.is_crm or public.crm_department_choice(d.name, d.code) in ('crm', 'sales'))
  on conflict (tenant_id, department_id, permission_key) do nothing
  returning tenant_id, department_id
)
insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
select c.tenant_id, null, 'calls_phone_history_departments', 'permissions', null, null,
       jsonb_build_object('permission', 'calls.phone_history', 'effect', 'grant',
                          'departments', jsonb_agg(jsonb_build_object('department_id', d.id, 'department_name', d.name) order by d.name))
  from chosen c join public.departments d on d.id = c.department_id
 group by c.tenant_id;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0615: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. Which calls came from the phone's history --------------------------------------------------------------------------
alter table customer.calls_all add column from_phone boolean not null default false;
create or replace view customer.calls as select * from customer.calls_all where book = (select customer.current_book()) with local check option;

-- Calls the phone reported by itself: a device entry, and never started from JewelOS (crm_call_started / crm_call_logged
-- name every call made from JewelOS or logged by hand). A JewelOS call the history completed keeps from_phone false.
update customer.calls_all c set from_phone = true
 where c.device_entry_id is not null
   and not exists (select 1 from public.audit_logs a
                    where a.tenant_id = c.tenant_id and a.action in ('crm_call_started', 'crm_call_logged')
                      and a.new_value ->> 'call_code' = c.call_code);

-- Whether a person's phone history is taken, decided like every permission (their own setting, designation,
-- department, role).
create function customer.phone_history_allowed(p_staff uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.permission_effective_for(p_staff, 'calls.phone_history');
$$;
revoke all on function customer.phone_history_allowed(uuid) from public, anon, authenticated;

-- People of a tenant whose phone history is not taken now (a handful of resolver calls, once per read).
create function customer.phone_history_blocked(p_tenant uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(u.id), '{}'::uuid[]) from public.user_profiles u
   where u.tenant_id = p_tenant and not public.permission_effective_for(u.id, 'calls.phone_history');
$$;
revoke all on function customer.phone_history_blocked(uuid) from public, anon, authenticated;

-- 2. Nothing from the phone's history without the permission --------------------------------------------------------
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$o$  v_me public.user_profiles := customer.call_actor('crm.make_calls');$o$,
$n$  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  v_phone_ok boolean := public.has_permission('calls.phone_history');$n$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$o$    else
      v_phone := customer.normalize_phone(e ->> 'phone');$o$,
$n$    elsif not v_phone_ok then
      -- 0615: this person's phone history is not taken (Permission management, "Take calls from the phone's history").
      v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'dropped', 'reason', 'phone_history_off');
      continue;
    else
      v_phone := customer.normalize_phone(e ->> 'phone');$n$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $o$answered, duration_seconds)$o$, $n$answered, duration_seconds, from_phone)$n$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $o$v_answered, v_duration)$o$, $n$v_answered, v_duration, true)$n$);

-- WhatsApp calls the app saw in WhatsApp's notifications are the phone's history too.
select pg_temp.swap('public.crm_call_report_whatsapp__v2(jsonb)',
$o$  v_me public.user_profiles := customer.call_actor('crm.make_calls');$o$,
$n$  v_me public.user_profiles := customer.call_actor('crm.make_calls');
  v_phone_ok boolean := public.has_permission('calls.phone_history');$n$);
select pg_temp.swap('public.crm_call_report_whatsapp__v2(jsonb)',
$o$    c := null;
    select * into c from customer.calls where tenant_id = v_me.tenant_id and staff_user_id = v_me.id and device_entry_id = v_entry;$o$,
$n$    if not v_phone_ok then
      v_results := v_results || jsonb_build_object('entry_id', v_entry, 'action', 'dropped', 'reason', 'phone_history_off');
      continue;
    end if;
    c := null;
    select * into c from customer.calls where tenant_id = v_me.tenant_id and staff_user_id = v_me.id and device_entry_id = v_entry;$n$);
select pg_temp.swap('public.crm_call_report_whatsapp__v2(jsonb)', $o$duration_seconds, channel)$o$, $n$duration_seconds, channel, from_phone)$n$);
select pg_temp.swap('public.crm_call_report_whatsapp__v2(jsonb)', $o$v_duration, 'whatsapp')$o$, $n$v_duration, 'whatsapp', true)$n$);

-- 3. Not shown either: the shared scope of Home, Call log, Team, Insights and the reports, and an opened call -------------
select pg_temp.swap('customer.call_scope(public.user_profiles,jsonb)',
$o$  v_review boolean := public.has_permission('crm.review_calls');$o$,
$n$  v_review boolean := public.has_permission('crm.review_calls'); v_blocked uuid[] := customer.phone_history_blocked(p_me.tenant_id);$n$);
select pg_temp.swap('customer.call_scope(public.user_profiles,jsonb)',
$o$       and customer.call_visible(c.staff_user_id, c.client_id, p_me)$o$,
$n$       and customer.call_visible(c.staff_user_id, c.client_id, p_me)
       and (not c.from_phone or c.staff_user_id <> all (v_blocked))$n$);

select pg_temp.swap('public.crm_call_get__v2(uuid)',
$o$  if c.id is null or not customer.call_visible(c.staff_user_id, c.client_id, v_me) then$o$,
$n$  if c.id is null or not customer.call_visible(c.staff_user_id, c.client_id, v_me)
     or (c.from_phone and not customer.phone_history_allowed(c.staff_user_id)) then$n$);
