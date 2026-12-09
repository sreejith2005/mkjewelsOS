-- 0524: Google Calendar as a one-click, per-person connection (owner, 2026-12-09).
--
-- Each person connects their own Google account from Settings; nobody connects
-- for someone else from the app any more (the Edge Function only starts a
-- sign-in for the caller). This migration adds what the simpler flow needs:
--   - status: 'active', or 'needs_reconnect' once Google refuses the stored
--     sign-in (revoked or expired); the card then offers Reconnect.
--   - auto_sync: the person's "Automatically add my tasks" switch.
--   - code_verifier on link states, for PKCE on the Google sign-in.
--   - stale events: events of tasks that were deleted, rejected or are no
--     longer the person's, so the function removes them from Google.
--   - an overview for permission managers (counts only, no per-person links).
-- Tokens stay encrypted by the function; no client role can read these tables.
set search_path = public, extensions;

alter table public.google_calendar_connections
  add column status text not null default 'active' check (status in ('active', 'needs_reconnect')),
  add column auto_sync boolean not null default true;
alter table public.google_calendar_link_states
  add column code_verifier text check (code_verifier is null or code_verifier ~ '^[A-Za-z0-9._~-]{43,128}$');

-- The caller's own connection, with the new fields.
create or replace function public.get_google_calendar_status()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  target user_profiles := google_calendar_target(null);
  c google_calendar_connections;
begin
  select * into c from google_calendar_connections where user_profile_id = target.id;
  return jsonb_build_object(
    'profile_id', target.id,
    'connected', c.user_profile_id is not null,
    'status', c.status,
    'auto_sync', coalesce(c.auto_sync, true),
    'google_email', c.google_email,
    'connected_at', c.connected_at,
    'last_synced_at', c.last_synced_at,
    'last_error', c.last_error,
    'connected_by_name', (select employee_name from user_profiles where id = c.connected_by));
end;
$$;

create function public.set_google_calendar_auto_sync(p_enabled boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  actor user_profiles := google_calendar_target(null);
begin
  if p_enabled is null then raise exception 'Choose on or off' using errcode = '22023'; end if;
  update google_calendar_connections set auto_sync = p_enabled where user_profile_id = actor.id;
  if not found then raise exception 'Connect Google Calendar first' using errcode = '22023'; end if;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (actor.tenant_id, actor.id, 'google_calendar_auto_sync_set', 'settings', actor.id, jsonb_build_object('auto_sync', p_enabled));
end;
$$;

-- Automatic sync skips people who switched it off and connections that need reconnecting.
create or replace function public.google_calendar_sync_targets()
returns table(user_profile_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
begin
  if actor.id is null or not current_profile_is_active() then
    raise exception 'Active user is required' using errcode = '42501';
  end if;
  return query
  select c.user_profile_id from google_calendar_connections c
  where c.user_profile_id = actor.id and c.auto_sync and c.status = 'active'
  union
  select distinct c.user_profile_id
  from task_instances t
  join task_assignees a on a.task_instance_id = t.id and a.is_active
  join google_calendar_connections c on c.user_profile_id = a.user_profile_id and c.auto_sync and c.status = 'active'
  where t.tenant_id = actor.tenant_id and t.created_by = actor.id and t.deleted_at is null
    and t.created_at > now() - interval '15 minutes';
end;
$$;

-- Service only: the handshake now carries the PKCE verifier.
create function public.consume_google_calendar_link_v2(p_state text)
returns table(target_profile_id uuid, tenant_id uuid, created_by uuid, code_verifier text)
language plpgsql security definer set search_path = public as $$
begin
  return query
  update google_calendar_link_states s set used_at = now()
  where s.state = p_state and s.used_at is null and s.expires_at > now()
  returning s.target_profile_id, s.tenant_id, s.created_by, s.code_verifier;
end;
$$;

create function public.set_google_calendar_link_verifier(p_state text, p_verifier text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update google_calendar_link_states set code_verifier = p_verifier
  where state = p_state and used_at is null and code_verifier is null and expires_at > now();
  if not found then raise exception 'Unknown sign-in' using errcode = '22023'; end if;
end;
$$;

-- A new connection is active again.
create or replace function public.save_google_calendar_connection(p_profile uuid, p_email text, p_token_enc text, p_connected_by uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  target user_profiles;
begin
  select * into target from user_profiles where id = p_profile;
  if target.id is null then raise exception 'Profile not found' using errcode = '22023'; end if;
  insert into google_calendar_connections (user_profile_id, tenant_id, google_email, refresh_token_enc, connected_by, connected_at, last_synced_at, last_error, status)
  values (target.id, target.tenant_id, p_email, p_token_enc, p_connected_by, now(), null, null, 'active')
  on conflict (user_profile_id) do update set google_email = excluded.google_email, refresh_token_enc = excluded.refresh_token_enc,
    connected_by = excluded.connected_by, connected_at = excluded.connected_at, last_error = null, status = 'active';
  -- Events written to a previously linked account are not reused.
  delete from task_calendar_events where user_profile_id = target.id;
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (target.tenant_id, p_connected_by, 'google_calendar_connected', 'settings', target.id,
    jsonb_build_object('employee_name', target.employee_name, 'google_email', p_email));
end;
$$;

-- Service only: Google refused the stored sign-in.
create function public.mark_google_calendar_reconnect(p_profile uuid)
returns void
language sql security definer set search_path = public as $$
  update google_calendar_connections
  set status = 'needs_reconnect', last_error = 'Your Google Calendar connection has expired. Please reconnect your account.'
  where user_profile_id = p_profile;
$$;

-- Service only: events whose task was deleted, rejected, or is no longer this person's.
create function public.google_calendar_stale_events(p_profile uuid, p_limit integer default 50)
returns table(task_instance_id uuid, google_event_id text)
language sql stable security definer set search_path = public as $$
  select e.task_instance_id, e.google_event_id
  from task_calendar_events e
  join task_instances t on t.id = e.task_instance_id
  where e.user_profile_id = p_profile
    and (t.deleted_at is not null or t.status::text = 'rejected'
      or (t.created_by is distinct from p_profile
        and not exists (select 1 from task_assignees a where a.task_instance_id = t.id and a.is_active and a.user_profile_id = p_profile)))
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

create function public.forget_task_calendar_event(p_task uuid, p_profile uuid)
returns void
language sql security definer set search_path = public as $$
  delete from task_calendar_events where task_instance_id = p_task and user_profile_id = p_profile;
$$;

-- Permission managers: how the integration is doing, without per-person links.
create function public.get_google_calendar_overview()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  actor user_profiles := current_profile();
begin
  if actor.id is null or not current_profile_is_active() or not has_permission('permissions.manage') then
    raise exception 'Permission management denied' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'active_people', count(*),
      'connected', count(c.user_profile_id),
      'not_connected', count(*) - count(c.user_profile_id),
      'needs_reconnect', count(*) filter (where c.status = 'needs_reconnect'),
      'failing', count(*) filter (where c.status = 'active' and c.last_error is not null),
      'last_synced_at', max(c.last_synced_at))
    from user_profiles u
    left join google_calendar_connections c on c.user_profile_id = u.id
    where u.tenant_id = actor.tenant_id and u.account_status = 'active' and u.working_status = 'active');
end;
$$;

revoke all on function public.set_google_calendar_auto_sync(boolean), public.consume_google_calendar_link_v2(text),
  public.set_google_calendar_link_verifier(text, text), public.mark_google_calendar_reconnect(uuid),
  public.google_calendar_stale_events(uuid, integer), public.forget_task_calendar_event(uuid, uuid),
  public.get_google_calendar_overview()
  from public, anon, authenticated, service_role;
grant execute on function public.set_google_calendar_auto_sync(boolean), public.get_google_calendar_overview() to authenticated;
grant execute on function public.consume_google_calendar_link_v2(text), public.set_google_calendar_link_verifier(text, text),
  public.mark_google_calendar_reconnect(uuid), public.google_calendar_stale_events(uuid, integer),
  public.forget_task_calendar_event(uuid, uuid)
  to service_role;
