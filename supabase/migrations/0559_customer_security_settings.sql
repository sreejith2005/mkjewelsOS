-- 0559 CRM data protection, step D (docs/security/crm-data-protection.md):
-- Settings > Customer data security, for people who manage the organization
-- (settings.manage_organization; Super Admin by default):
--   * the limits of 0558 (searches a minute, customer pages an hour, number
--     reveals a day);
--   * the security log: refusals, limits reached, exports and numbers shown;
--   * pause a person's customer access at once (a deny override on CRM,
--     effective on their next request), with a reason, and restore it. A
--     Super Admin and yourself cannot be paused. Restoring puts back the
--     override the person had before.
-- Every change is written to audit_logs.

set search_path = '';

create table customer.security_pauses (
  user_profile_id uuid primary key references public.user_profiles(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id),
  reason text not null check (length(reason) between 5 and 300),
  previous_effect text check (previous_effect in ('grant', 'deny')),
  paused_by uuid not null references public.user_profiles(id),
  paused_at timestamptz not null default now()
);
alter table customer.security_pauses enable row level security;
revoke all on customer.security_pauses from public, anon, authenticated, service_role;

create function customer.assert_security_admin() returns public.user_profiles
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile();
begin
  perform public.assert_module_enabled('settings');
  if v_me.id is null or not public.current_profile_is_active() or not public.has_permission('settings.manage_organization') then
    raise exception 'Only people who manage the organization can change customer data security' using errcode = '42501';
  end if;
  return v_me;
end $$;
revoke all on function customer.assert_security_admin() from public, anon, authenticated, service_role;

create function public.settings_customer_security_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.assert_security_admin(); l customer.security_limits := customer.limits();
  v_day timestamptz := (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
begin
  return jsonb_build_object(
    'limits', jsonb_build_object('searches_per_minute', l.searches_per_minute, 'profiles_per_hour', l.profiles_per_hour,
                                 'reveals_per_day', l.reveals_per_day, 'updated_at', l.updated_at),
    'today', jsonb_build_object(
      'refused', (select count(*) from customer.security_events e where e.tenant_id = v_me.tenant_id and e.kind = 'refused' and e.created_at >= v_day),
      'rate_limited', (select count(*) from customer.security_events e where e.tenant_id = v_me.tenant_id and e.kind = 'rate_limited' and e.created_at >= v_day),
      'exports', (select count(*) from customer.security_events e where e.tenant_id = v_me.tenant_id and e.kind = 'export_started' and e.created_at >= v_day),
      'revealed', (select count(*) from customer.phone_reveals r where r.tenant_id = v_me.tenant_id and r.created_at >= v_day)),
    'paused', coalesce((select jsonb_agg(jsonb_build_object('user_profile_id', p.user_profile_id, 'name', u.employee_name, 'reason', p.reason,
                                                           'paused_at', p.paused_at, 'paused_by', b.employee_name) order by p.paused_at desc)
                          from customer.security_pauses p join public.user_profiles u on u.id = p.user_profile_id
                          left join public.user_profiles b on b.id = p.paused_by
                         where p.tenant_id = v_me.tenant_id), '[]'::jsonb));
end $$;

create function public.settings_customer_security_log(p_kind text default null, p_limit integer default 50, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.assert_security_admin();
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if p_kind is not null and p_kind not in ('refused', 'rate_limited', 'export_started', 'revealed') then
    raise exception 'Unknown kind' using errcode = '22023';
  end if;
  return (
    with x as (
      select e.created_at, e.kind, e.user_profile_id, e.function_name as what, e.message,
             nullif(e.detail ->> 'reason', '') as reason, null::text as client_code
        from customer.security_events e
       where e.tenant_id = v_me.tenant_id and (p_kind is null or e.kind = p_kind)
      union all
      select r.created_at, 'revealed', r.user_profile_id, r.reason, null, null,
             (select c.client_code from customer.clients_all c where c.id = r.client_id)
        from customer.phone_reveals r
       where r.tenant_id = v_me.tenant_id and (p_kind is null or p_kind = 'revealed')
    ), page as (
      select x.*, u.employee_name, (pz.user_profile_id is not null) as paused, (u.user_role = 'super_admin') as protected
        from x left join public.user_profiles u on u.id = x.user_profile_id
        left join customer.security_pauses pz on pz.user_profile_id = x.user_profile_id
       order by x.created_at desc limit v_limit + 1 offset v_offset)
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(jsonb_build_object('at', p.created_at, 'kind', p.kind, 'user_profile_id', p.user_profile_id,
                       'name', p.employee_name, 'what', p.what, 'message', p.message, 'reason', p.reason, 'client_code', p.client_code,
                       'paused', p.paused, 'protected', coalesce(p.protected, false)) order by p.created_at desc)
                         from (select * from page order by created_at desc limit v_limit) p), '[]'::jsonb),
      'more', (select count(*) from page) > v_limit));
end $$;

create function public.settings_customer_security_save_limits(p_limits jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.assert_security_admin(); v_old customer.security_limits := customer.limits();
  v_s integer; v_p integer; v_r integer;
begin
  begin
    v_s := (p_limits ->> 'searches_per_minute')::integer;
    v_p := (p_limits ->> 'profiles_per_hour')::integer;
    v_r := (p_limits ->> 'reveals_per_day')::integer;
  exception when others then
    raise exception 'Limits must be whole numbers' using errcode = '22023';
  end;
  if v_s is null or v_s not between 5 and 600 then raise exception 'Searches a minute: 5 to 600' using errcode = '22023'; end if;
  if v_p is null or v_p not between 10 and 5000 then raise exception 'Customer pages an hour: 10 to 5000' using errcode = '22023'; end if;
  if v_r is null or v_r not between 0 and 1000 then raise exception 'Numbers shown a day: 0 to 1000' using errcode = '22023'; end if;
  insert into customer.security_limits as l (tenant_id, searches_per_minute, profiles_per_hour, reveals_per_day, updated_by, updated_at)
  values (v_me.tenant_id, v_s, v_p, v_r, v_me.id, now())
  on conflict (tenant_id) do update set searches_per_minute = excluded.searches_per_minute, profiles_per_hour = excluded.profiles_per_hour,
    reveals_per_day = excluded.reveals_per_day, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, old_value, new_value)
  values (v_me.tenant_id, v_me.id, 'customer_security_limits_saved', 'settings',
          jsonb_build_object('searches_per_minute', v_old.searches_per_minute, 'profiles_per_hour', v_old.profiles_per_hour, 'reveals_per_day', v_old.reveals_per_day),
          jsonb_build_object('searches_per_minute', v_s, 'profiles_per_hour', v_p, 'reveals_per_day', v_r));
  return public.settings_customer_security_overview();
end $$;

create function public.settings_customer_security_pause(p_user_profile_id uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.assert_security_admin(); u public.user_profiles;
  v_reason text := btrim(coalesce(p_reason, '')); v_prev text;
begin
  select * into u from public.user_profiles where id = p_user_profile_id and tenant_id = v_me.tenant_id;
  if u.id is null then raise exception 'Person not found' using errcode = 'P0002'; end if;
  if u.id = v_me.id then raise exception 'You cannot pause your own access' using errcode = '22023'; end if;
  if u.user_role = 'super_admin' then raise exception 'A Super Admin cannot be paused' using errcode = '22023'; end if;
  if length(v_reason) < 5 or length(v_reason) > 300 then raise exception 'Say why (5 to 300 characters)' using errcode = '22023'; end if;
  if exists (select 1 from customer.security_pauses where user_profile_id = u.id) then
    raise exception 'Customer access is already paused for this person' using errcode = '22023';
  end if;
  select effect into v_prev from public.user_permission_overrides where user_profile_id = u.id and permission_key = 'crm.view';
  insert into customer.security_pauses (user_profile_id, tenant_id, reason, previous_effect, paused_by)
  values (u.id, u.tenant_id, v_reason, v_prev, v_me.id);
  insert into public.user_permission_overrides (user_profile_id, tenant_id, permission_key, effect, updated_by, updated_at)
  values (u.id, u.tenant_id, 'crm.view', 'deny', v_me.id, now())
  on conflict (user_profile_id, permission_key) do update set effect = 'deny', updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'customer_access_paused', 'settings', u.id, jsonb_build_object('reason', v_reason, 'previous_override', v_prev));
  return public.settings_customer_security_overview();
end $$;

create function public.settings_customer_security_restore(p_user_profile_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.assert_security_admin(); p customer.security_pauses;
begin
  select * into p from customer.security_pauses where user_profile_id = p_user_profile_id and tenant_id = v_me.tenant_id;
  if p.user_profile_id is null then raise exception 'Customer access is not paused for this person' using errcode = 'P0002'; end if;
  if p.previous_effect is null then
    delete from public.user_permission_overrides where user_profile_id = p.user_profile_id and permission_key = 'crm.view';
  else
    update public.user_permission_overrides set effect = p.previous_effect, updated_by = v_me.id, updated_at = now()
     where user_profile_id = p.user_profile_id and permission_key = 'crm.view';
  end if;
  delete from customer.security_pauses where user_profile_id = p.user_profile_id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'customer_access_restored', 'settings', p.user_profile_id, jsonb_build_object('paused_reason', p.reason));
  return public.settings_customer_security_overview();
end $$;

do $$ declare f text; begin
  foreach f in array array['public.settings_customer_security_overview()', 'public.settings_customer_security_log(text,integer,integer)',
    'public.settings_customer_security_save_limits(jsonb)', 'public.settings_customer_security_pause(uuid,text)', 'public.settings_customer_security_restore(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
