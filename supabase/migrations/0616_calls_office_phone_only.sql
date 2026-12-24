-- 0616: a phone's call history only from office phones (owner 2026-12-24, docs/CALLING.md "Whose phone is read").
--
-- The owner: office numbers are on separate office phones, recorded in Users as each person's Official mobile.
-- Personal phone call logs must never be used. So a person chosen for "Take calls from the phone's history" (0615)
-- is read only if Users has an office phone number for them; without one nothing is connected, no error is raised,
-- and JewelOS shows a message saying they have no office phone number.
--
--   * customer.office_phone_status(profile): 'ok' (a valid Official mobile that is not also their Personal mobile),
--     'none' (no valid Official mobile) or 'same_as_personal'. The number comes only from Users (user_profiles).
--   * crm_call_report / crm_call_report_whatsapp drop every call the phone found by itself unless the person has the
--     permission and an office phone ('dropped', reason 'phone_history_off' or 'no_office_number').
--   * Calls taken earlier from the phone of someone without an office phone are not shown (0615's rule, widened).
--   * calls_phone_history_status(): the person's own state for the app ('on', 'off', 'no_office_number',
--     'same_as_personal') and their office number masked; calls_office_phone_missing(): who has no office phone,
--     for Permission management's Who has access (people who manage permissions only).
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0616: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. Whether Users has an office phone for a person ------------------------------------------------------------------
create function customer.office_phone_status(p_profile uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when customer.normalize_phone(u.official_mobile) is null then 'none'
    when customer.normalize_phone(u.official_mobile) = customer.normalize_phone(u.personal_mobile) then 'same_as_personal'
    else 'ok' end
    from public.user_profiles u where u.id = p_profile;
$$;
revoke all on function customer.office_phone_status(uuid) from public, anon, authenticated;

-- 0615's rule, now with the office phone: read only people chosen AND with an office phone.
create or replace function customer.phone_history_allowed(p_staff uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.permission_effective_for(p_staff, 'calls.phone_history') and customer.office_phone_status(p_staff) = 'ok';
$$;

create or replace function customer.phone_history_blocked(p_tenant uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(u.id), '{}'::uuid[]) from public.user_profiles u
   where u.tenant_id = p_tenant
     and not (public.permission_effective_for(u.id, 'calls.phone_history') and customer.office_phone_status(u.id) = 'ok');
$$;

-- 2. Reports: nothing from a phone without an office number ---------------------------------------------------------
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$o$  v_phone_ok boolean := public.has_permission('calls.phone_history');$o$,
$n$  v_off text := case when not public.has_permission('calls.phone_history') then 'phone_history_off'
                      when customer.office_phone_status(v_me.id) <> 'ok' then 'no_office_number' end;
  v_phone_ok boolean := v_off is null;$n$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)', $o$'reason', 'phone_history_off'$o$, $n$'reason', v_off$n$);

select pg_temp.swap('public.crm_call_report_whatsapp__v2(jsonb)',
$o$  v_phone_ok boolean := public.has_permission('calls.phone_history');$o$,
$n$  v_off text := case when not public.has_permission('calls.phone_history') then 'phone_history_off'
                      when customer.office_phone_status(v_me.id) <> 'ok' then 'no_office_number' end;
  v_phone_ok boolean := v_off is null;$n$);
select pg_temp.swap('public.crm_call_report_whatsapp__v2(jsonb)', $o$'reason', 'phone_history_off'$o$, $n$'reason', v_off$n$);

-- 3. The person's own state, for the app's message ---------------------------------------------------------------
create function public.calls_phone_history_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile(); v_office text;
begin
  if v_me.id is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not public.has_permission('calls.phone_history') then return jsonb_build_object('status', 'off'); end if;
  v_office := customer.office_phone_status(v_me.id);
  return jsonb_build_object(
    'status', case v_office when 'ok' then 'on' when 'same_as_personal' then 'same_as_personal' else 'no_office_number' end,
    -- Only the last four digits: enough for the person to know which phone is meant.
    'office_number', case when v_office = 'ok' then '••••••' || right(customer.normalize_phone(v_me.official_mobile), 4) end);
end $$;
revoke all on function public.calls_phone_history_status() from public, anon;
grant execute on function public.calls_phone_history_status() to authenticated;

-- People with no office phone, for Who has access (no numbers, only who and why).
create function public.calls_office_phone_missing() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile();
begin
  if v_me.id is null or not public.has_permission('permissions.manage') then
    raise exception 'You cannot manage permissions' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'status', s.status) order by u.employee_name, u.id), '[]'::jsonb)
            from public.user_profiles u cross join lateral (select customer.office_phone_status(u.id) as status) s
           where u.tenant_id = v_me.tenant_id and u.account_status::text = 'active' and s.status <> 'ok');
end $$;
revoke all on function public.calls_office_phone_missing() from public, anon;
grant execute on function public.calls_office_phone_missing() to authenticated;
