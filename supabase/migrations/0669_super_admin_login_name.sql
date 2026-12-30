-- Keep the Users editor introduced in 0666. A dashboard override alone
-- cannot change a login name, and an archived profile cannot be renamed.
do $migration$
declare
  body text := pg_get_functiondef('public.update_user_profile_with_audit(uuid,jsonb)'::regprocedure);
  old_check constant text := $old$    if v_actor.user_role<>'super_admin' then raise exception 'Only a Super Admin can change a login name' using errcode='42501'; end if;$old$;
begin
  if (length(body) - length(replace(body, old_check, ''))) / length(old_check) <> 1 then
    raise exception 'User editor login-name contract changed';
  end if;
  execute replace(body, old_check, $check$    if v_actor.user_role <> 'super_admin' or v_old.removed_at is not null or not exists (
      select 1 from public.user_profiles
      where id = v_actor.id and user_role = 'super_admin'
        and account_status = 'active' and is_login_enabled
        and working_status not in ('inactive', 'resigned') and removed_at is null
    ) then
      raise exception 'Only an active Super Admin can change a login name' using errcode = '42501';
    end if;
    if jsonb_typeof(p_changes->'username') is distinct from 'string' then
      raise exception 'Use 2 to 80 letters or numbers for the login name' using errcode = '22023';
    end if;$check$);
end
$migration$;
