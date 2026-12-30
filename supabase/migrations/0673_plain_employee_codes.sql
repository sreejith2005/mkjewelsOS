create function public.normalize_employee_code(p_code text)
returns text language plpgsql immutable strict set search_path = '' as $$
declare
  digits text := ltrim(regexp_replace(btrim(p_code), '^MK[- ]?', '', 'i'), '0');
begin
  if digits !~ '^[1-9][0-9]{0,17}$' then
    raise exception 'Enter a positive employee ID using numbers only' using errcode = '22023';
  end if;
  return digits;
end
$$;
revoke all on function public.normalize_employee_code(text) from public, anon, authenticated;

-- Keep existing plain numbers. Reserve a fresh number when a prefixed code
-- points at a number already held by someone else. The profile UUID, login
-- and all UUID-based relationships remain stable.
do $migration$
declare
  next_code bigint;
begin
  -- Invitations take the sequence before inserting the profile.
  alter sequence public.employee_code_sequence increment by 1;
  lock table public.user_profiles in share row exclusive mode;

  with parsed as (
    select id, tenant_id, employee_code,
      case when btrim(employee_code) ~* '^(MK[- ]?)?0*[1-9][0-9]{0,17}$' then
        nullif(ltrim(regexp_replace(btrim(employee_code), '^MK[- ]?', '', 'i'), '0'), '')
      end as digits
    from public.user_profiles
  ), ranked as (
    select *, row_number() over (partition by digits order by (employee_code = digits) desc, employee_code, id) as claimant
    from parsed
  ), conflicts as (
    select id, row_number() over (order by employee_code, id) as fresh_offset
    from ranked where digits is null or claimant > 1
  ), high_water as (
    select greatest((select last_value from public.employee_code_sequence), coalesce(max(digits::bigint), 0)) as value
    from ranked
  ), saved as (
    update public.user_profiles p
    set employee_code = coalesce((h.value + c.fresh_offset)::text, r.digits), updated_at = now()
    from ranked r cross join high_water h left join conflicts c on c.id = r.id
    where p.id = r.id and p.employee_code is distinct from coalesce((h.value + c.fresh_offset)::text, r.digits)
    returning p.id, p.tenant_id, r.employee_code as old_code, p.employee_code as new_code
  )
  insert into public.audit_logs(tenant_id, action, module, record_id, old_value, new_value)
  select tenant_id, 'employee_code_standardized', 'user_management', id,
    jsonb_build_object('employee_code', old_code), jsonb_build_object('employee_code', new_code)
  from saved;

  select greatest((select last_value from public.employee_code_sequence),
    coalesce(max(employee_code::bigint), 0)) + 1 into next_code from public.user_profiles;
  execute format('alter sequence public.employee_code_sequence restart with %s', next_code);
end
$migration$;

create or replace function public.next_employee_code()
returns text language plpgsql volatile security definer set search_path = '' as $$
declare code text;
begin
  loop
    code := nextval('public.employee_code_sequence'::regclass)::text;
    if not exists (select 1 from public.user_profiles where employee_code = code) then return code; end if;
  end loop;
end
$$;

do $migration$
declare
  editor text := pg_get_functiondef('public.update_user_profile_with_audit(uuid,jsonb)'::regprocedure);
  roster text := pg_get_functiondef('public.reconcile_employee_roster_with_audit(jsonb,jsonb)'::regprocedure);
  old_editor constant text := $anchor$employee_code=case when p_changes?'employee_code' then btrim(p_changes->>'employee_code') else employee_code end$anchor$;
  old_roster constant text := $anchor$  if exists (select 1 from (select x->>'profile_id' id from jsonb_array_elements(p_roster) x union all$anchor$;
begin
  if strpos(editor, old_editor) = 0 or strpos(roster, old_roster) = 0 then
    raise exception 'Employee code write contract changed';
  end if;

  execute replace(editor, old_editor, $editor$employee_code=case
      when p_changes?'employee_code' and btrim(p_changes->>'employee_code') is distinct from v_old.employee_code
      then public.normalize_employee_code(coalesce(p_changes->>'employee_code', ''))
      else employee_code end$editor$);

  execute replace(roster, old_roster, $roster$  select jsonb_agg(
    case when nullif(btrim(entry->>'employee_code'), '') is not null
      then jsonb_set(entry, '{employee_code}', to_jsonb(public.normalize_employee_code(entry->>'employee_code')))
      else entry end order by position)
  into p_roster
  from jsonb_array_elements(p_roster) with ordinality as rows(entry, position);
$roster$ || old_roster);
end
$migration$;
