-- Permit an active Super Admin to demote another Super Admin using the same
-- transaction that applies Director scope and records the role and scope audit.
do $migration$
declare
  v_body text := pg_get_functiondef('public.save_director_with_audit(uuid,uuid[],uuid[],uuid,text)'::regprocedure);
  v_guard text := $old$  if v_old.user_role = 'super_admin' or v_authority = 'super_admin' or permission_effective_for(v_old.id, 'permissions.manage') then
    raise exception 'A Super Admin account cannot be a Director' using errcode = '42501';
  end if;$old$;
  v_new_guard text := $new$  if v_old.user_role = 'super_admin' then
    -- Holding the actor's row prevents concurrent demotions from removing both
    -- Super Admins. Reauthorize after acquiring the lock.
    perform 1 from user_profiles where id = a.id for no key update;
    a := org_assert_director_writer(a.id);
    if a.user_role <> 'super_admin' or current_role_level() <> 'super_admin'
       or not permission_effective_for(a.id, 'permissions.manage') then
      raise exception 'Only Super Admin can demote another Super Admin to Director' using errcode = '42501';
    end if;
  end if;
  if v_authority = 'super_admin'
     or (v_old.user_role <> 'super_admin' and permission_effective_for(v_old.id, 'permissions.manage')) then
    raise exception 'Clear this account''s Super Admin access overrides before making it a Director' using errcode = '42501';
  end if;$new$;
  v_update_end text := 'where id = v_old.id returning * into v_new;';
begin
  if strpos(v_body, v_guard) = 0 or strpos(v_body, v_update_end) = 0 then
    raise exception 'Unexpected save_director_with_audit definition';
  end if;

  v_body := replace(v_body, v_guard, v_new_guard);
  v_body := replace(v_body, v_update_end, v_update_end || $check$
  if v_old.user_role = 'super_admin' and permission_effective_for(v_new.id, 'permissions.manage') then
    raise exception 'Clear this account''s Super Admin access overrides before making it a Director' using errcode = '42501';
  end if;$check$);
  execute v_body;
end;
$migration$;
