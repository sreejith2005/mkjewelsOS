-- 0627: Everyone with Super Admin rights sees the whole salary setup (owner 2026-12-25).
--
--  * Super Admin rights come from the role or from Dashboard authority, as everywhere else (current_role_level); 0625 read
--    only the role, so a person given the rights by Dashboard authority saw no more than their own slips.
--  * They keep it when a salary master is chosen. A master is how someone else gets the same.
set search_path = public, extensions;

do $$
declare v_def text := replace(pg_get_functiondef('attendance.salary_level(uuid,uuid,boolean)'::regprocedure), E'\r', '');
  v_old constant text := 'if a.user_role = ''super_admin'' and not attendance.has_salary_master(a.tenant_id) then return 3; end if;';
begin
  if strpos(v_def, v_old) = 0 then raise exception '0627: attendance.salary_level has changed'; end if;
  execute replace(v_def, v_old, 'if coalesce((select x.dashboard_authority from public.user_access_profiles x where x.user_profile_id = a.id), a.user_role) = ''super_admin'' then return 3; end if;');
end $$;
