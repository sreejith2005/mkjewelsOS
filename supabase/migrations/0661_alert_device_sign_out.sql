-- Alert registrations outlive a browser's access token. Revoke them explicitly
-- after Auth signs out the other sessions, and reject re-registration by a
-- signed JWT whose session no longer exists.
create function public.lock_alert_registration_session(p_required boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_session uuid := (auth.jwt()->>'session_id')::uuid;
begin
  if v_session is null and not p_required then
    return;
  end if;

  perform 1 from auth.sessions
  where id = v_session and user_id = auth.uid()
  for key share;

  if not found then
    raise exception 'Sign in to manage your alerts' using errcode = '42501';
  end if;
end
$$;

revoke all on function public.lock_alert_registration_session(boolean) from public, anon, authenticated, service_role;

create function public.revoke_other_alert_registrations_v1(
  p_keep_device_id uuid default null, p_keep_endpoint text default null
)
returns void language plpgsql security definer set search_path = public as $$
declare
  a user_profiles := current_profile();
  v_phone_count integer;
  v_browser_count integer;
begin
  if a.id is null or not current_profile_is_active() then
    raise exception 'Sign in to manage your alerts' using errcode = '42501';
  end if;
  perform lock_alert_registration_session(true);

  update push_devices set revoked_at = now()
  where tenant_id = a.tenant_id and user_profile_id = a.id and revoked_at is null
    and id is distinct from p_keep_device_id;
  get diagnostics v_phone_count = row_count;

  update web_push_subscriptions set revoked_at = now()
  where tenant_id = a.tenant_id and user_profile_id = a.id and revoked_at is null
    and endpoint is distinct from p_keep_endpoint;
  get diagnostics v_browser_count = row_count;

  insert into audit_logs(tenant_id, actor_user_id, action, module, record_id, new_value)
  values(a.tenant_id, a.id, 'other_alert_registrations_revoked', 'notifications', a.id,
    jsonb_build_object('android', v_phone_count, 'web', v_browser_count));
end
$$;
revoke all on function public.revoke_other_alert_registrations_v1(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.revoke_other_alert_registrations_v1(uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION public.register_push_device_v1(p_installation_id text, p_platform text DEFAULT 'android'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare a user_profiles; v_secret text; v_id uuid;
begin
  a:=current_profile();
  if a.id is null or not current_profile_is_active() then raise exception 'Sign in to turn on phone alerts' using errcode='42501'; end if;
  if p_installation_id is null or p_installation_id !~ '^[0-9a-f-]{36}$' or coalesce(p_platform,'')<>'android' then
    raise exception 'Phone is not recognised' using errcode='22023'; end if;
  perform lock_alert_registration_session(false);
  update push_devices set revoked_at=now() where installation_id=p_installation_id and revoked_at is null;
  v_secret:=encode(gen_random_bytes(32),'hex');
  insert into push_devices(tenant_id,user_profile_id,installation_id,platform,secret_hash,delivered_until)
  values(a.tenant_id,a.id,p_installation_id,p_platform,digest(v_secret,'sha256'),now()) returning id into v_id;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(a.tenant_id,a.id,'push_device_registered','notifications',v_id,jsonb_build_object('platform',p_platform));
  return jsonb_build_object('device_id',v_id,'secret',v_secret);
end $function$;

CREATE OR REPLACE FUNCTION public.register_web_push_v1(p_endpoint text, p_p256dh text, p_auth text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a user_profiles; v_id uuid;
begin
  a:=current_profile();
  if a.id is null or not current_profile_is_active() then raise exception 'Sign in to turn on phone alerts' using errcode='42501'; end if;
  perform lock_alert_registration_session(false);
  -- Same browser, same person: keep it (and what was already delivered).
  update web_push_subscriptions set p256dh=p_p256dh,auth=p_auth where endpoint=p_endpoint and user_profile_id=a.id and revoked_at is null returning id into v_id;
  if v_id is not null then return; end if;
  -- One browser = one person.
  update web_push_subscriptions set revoked_at=now() where endpoint=p_endpoint and revoked_at is null;
  begin
    insert into web_push_subscriptions(tenant_id,user_profile_id,endpoint,p256dh,auth) values(a.tenant_id,a.id,p_endpoint,p_p256dh,p_auth) returning id into v_id;
  exception when check_violation or not_null_violation then raise exception 'This browser is not supported' using errcode='22023';
  end;
  -- At most ten browsers per person; the oldest stop.
  update web_push_subscriptions set revoked_at=now() where id in (
    select id from web_push_subscriptions where user_profile_id=a.id and revoked_at is null order by created_at desc,id offset 10);
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(a.tenant_id,a.id,'push_device_registered','notifications',v_id,jsonb_build_object('platform','web'));
end $function$;

notify pgrst, 'reload schema';
