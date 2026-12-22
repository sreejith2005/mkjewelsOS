-- 0600: Phone notifications on Android without Firebase (owner decision 2026-12-22: Supabase only, no FCM).
--
-- The Android app polls JewelOS for the signed-in person's new notifications and shows them in the phone's
-- notification shade, also when the app is closed (a small foreground service checks every minute, an alarm every
-- 15 minutes and after a restart). The app never holds the person's session: when the page (signed in) registers
-- the phone, the server gives that phone one random device secret, shown once; only its SHA-256 is stored. With it
-- the app can read nothing but the unread notifications of that one person, newest first, a few at a time.
--
--   register_push_device_v1(installation)   signed-in person: (re)registers this phone, returns device id + secret.
--                                           One phone = one person: a new sign-in on the phone replaces the old one.
--   unregister_push_device_v1(installation)  signed-in person: sign-out; the phone stops receiving.
--   pull_push_notifications_v1(device, secret)  the app: unread notifications since the last pull (at most 20),
--                                           refused for a wrong secret, a revoked device or an inactive account.
--                                           One pull per 20 seconds is answered; quicker pulls get nothing.
set search_path = public, extensions;

create table push_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_profile_id uuid not null references user_profiles(id) on delete cascade,
  installation_id text not null check (installation_id ~ '^[0-9a-f-]{36}$'),
  platform text not null default 'android' check (platform in ('android')),
  secret_hash bytea not null,
  created_at timestamptz not null default now(),
  last_pulled_at timestamptz,
  delivered_until timestamptz,
  revoked_at timestamptz
);
create unique index push_devices_one_active on push_devices(installation_id) where revoked_at is null;
create index push_devices_profile on push_devices(user_profile_id) where revoked_at is null;
alter table push_devices enable row level security;
-- No direct access: only the functions below read or write it.
revoke all on table push_devices from public,anon,authenticated;

create function register_push_device_v1(p_installation_id text,p_platform text default 'android')
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare a user_profiles; v_secret text; v_id uuid;
begin
  a:=current_profile();
  if a.id is null or not current_profile_is_active() then raise exception 'Sign in to turn on phone alerts' using errcode='42501'; end if;
  if p_installation_id is null or p_installation_id !~ '^[0-9a-f-]{36}$' or coalesce(p_platform,'')<>'android' then
    raise exception 'Phone is not recognised' using errcode='22023'; end if;
  update push_devices set revoked_at=now() where installation_id=p_installation_id and revoked_at is null;
  v_secret:=encode(gen_random_bytes(32),'hex');
  insert into push_devices(tenant_id,user_profile_id,installation_id,platform,secret_hash,delivered_until)
  values(a.tenant_id,a.id,p_installation_id,p_platform,digest(v_secret,'sha256'),now()) returning id into v_id;
  insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
  values(a.tenant_id,a.id,'push_device_registered','notifications',v_id,jsonb_build_object('platform',p_platform));
  return jsonb_build_object('device_id',v_id,'secret',v_secret);
end $$;

create function unregister_push_device_v1(p_installation_id text)
returns integer language plpgsql security definer set search_path=public as $$
declare a user_profiles; v_count integer;
begin
  a:=current_profile();
  if a.id is null then raise exception 'Sign in first' using errcode='42501'; end if;
  update push_devices set revoked_at=now() where installation_id=p_installation_id and user_profile_id=a.id and revoked_at is null;
  get diagnostics v_count=row_count;
  if v_count>0 then
    insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value)
    values(a.tenant_id,a.id,'push_device_unregistered','notifications',a.id,jsonb_build_object('devices',v_count));
  end if;
  return v_count;
end $$;

create function pull_push_notifications_v1(p_device_id uuid,p_secret text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare d push_devices; v_rows jsonb; v_until timestamptz;
begin
  if p_device_id is null or p_secret is null or p_secret !~ '^[0-9a-f]{64}$' then
    raise exception 'Phone is not recognised' using errcode='28000'; end if;
  select * into d from push_devices where id=p_device_id and revoked_at is null for update;
  if d.id is null or d.secret_hash<>digest(p_secret,'sha256') or not exists(select 1 from user_profiles u where u.id=d.user_profile_id
      and u.tenant_id=d.tenant_id and u.removed_at is null and u.account_status='active' and u.is_login_enabled and u.working_status='active') then
    raise exception 'Phone is not recognised' using errcode='28000'; end if;
  if d.last_pulled_at>now()-interval '20 seconds' then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'title',n.title,'message',n.message,'link',n.link_url,'created_at',n.created_at) order by n.created_at),'[]'::jsonb),
    max(n.created_at)
  into v_rows,v_until
  from (select * from notifications n where n.user_profile_id=d.user_profile_id and n.tenant_id=d.tenant_id and not n.is_read
          and n.created_at>coalesce(d.delivered_until,d.created_at) order by n.created_at limit 20) n;
  update push_devices set last_pulled_at=now(),delivered_until=coalesce(v_until,delivered_until) where id=d.id;
  return v_rows;
end $$;

revoke all on function register_push_device_v1(text,text),unregister_push_device_v1(text),pull_push_notifications_v1(uuid,text) from public,anon,authenticated,service_role;
grant execute on function register_push_device_v1(text,text),unregister_push_device_v1(text) to authenticated;
-- The phone has no session: it calls with the public key and proves itself with the device secret.
grant execute on function pull_push_notifications_v1(uuid,text) to anon,authenticated;

notify pgrst, 'reload schema';
