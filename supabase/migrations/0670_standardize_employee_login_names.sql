-- Apply to existing employee logins. A conflicting short name stays with its
-- current owner and can be reviewed in Users by a Super Admin.
do $migration$
begin
  lock table public.user_profiles in share row exclusive mode;

  with proposed as (
    select p.id, p.username,
      regexp_replace(lower(public.standard_employee_name(p.employee_name)), '[^a-z0-9]', '', 'g') as candidate
    from public.user_profiles p
    where p.username is not null and public.employee_in_roster(p, true)
  ), ranked as (
    select *, count(*) over (partition by candidate) as matches from proposed
  ), saved as (
    update public.user_profiles p
    set username = r.candidate, updated_at = now()
    from ranked r
    where p.id = r.id and r.username <> r.candidate
      and r.candidate ~ '^[a-z0-9]{2,80}$' and r.matches = 1
      and not exists (
        select 1 from public.user_profiles owner
        where lower(owner.username) = r.candidate and owner.id <> r.id
      )
    returning p.tenant_id, p.id, r.username as old_username, p.username
  )
  insert into public.audit_logs(tenant_id, action, module, record_id, old_value, new_value)
  select tenant_id, 'employee_login_name_standardized', 'user_management', id,
    jsonb_build_object('username', old_username), jsonb_build_object('username', username)
  from saved;
end
$migration$;
