-- 0651 (owner 2026-12-26):
--
-- 1. A person can be given a system role, or taken out of one, from Permission management > Roles.
-- 2. Calls > Team > Phones lists every employee: whose app sends its calls, who has the app, who uses only a browser, and
--    who has not opened JewelOS. It listed only people with "Make calls", so the Sales team was missing.
-- 3. A finished call answers before the client's figures are worked out again (about half a second), so the after-call form
--    opens sooner. The figures follow within a minute.
-- 4. A new version of the web app is shown to Super Admins first (developer_mode.manage, theirs alone); everyone else gets it
--    when one of them publishes it.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------------------------
-- 1. System role from the Roles tab
-- ---------------------------------------------------------------------------------------------
-- Super Admins only. Every protection of Edit user applies (own role, last Super Admin, scope, Director grants), because
-- update_user_profile_with_audit makes the change. A custom role goes with it. Staff of a CRM department stay CRM.
create function public.set_user_system_role_with_audit(p_profile_id uuid, p_role user_role)
returns user_role language plpgsql security definer set search_path = public as $$
declare a user_profiles; t user_profiles; v_role user_role;
begin
  a := assert_reporting_actor();
  perform assert_module_enabled('users');
  if not has_permission('permissions.manage') then raise exception 'Only a Super Admin can change a role' using errcode = '42501'; end if;
  if p_role is null or p_role = 'crm' then raise exception 'Choose a role' using errcode = '22023'; end if;
  select * into t from user_profiles where id = p_profile_id and tenant_id = a.tenant_id and removed_at is null for update;
  if t.id is null then raise exception 'Profile not found or not accessible' using errcode = '42501'; end if;
  if t.id = a.id then raise exception 'You cannot change your own access; ask another Super Admin' using errcode = '42501'; end if;
  if exists (select 1 from user_custom_roles where user_profile_id = t.id) then perform set_user_custom_role_with_audit(t.id, null); end if;
  if (case when t.user_role = 'crm' then 'staff' else t.user_role end) <> p_role then
    perform update_user_profile_with_audit(t.id, jsonb_build_object('user_role', p_role));
  end if;
  select user_role into v_role from user_profiles where id = t.id;
  return v_role;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 2. Where each person uses JewelOS
-- ---------------------------------------------------------------------------------------------
alter table customer.call_phones drop constraint call_phones_kind_check;
alter table customer.call_phones add constraint call_phones_kind_check check (kind in ('android_app', 'android_browser', 'iphone', 'computer'));
comment on table customer.call_phones is 'The devices each signed-in person opened JewelOS on, and in the Android app what the phone allows (0633, everyone since 0651). Never a number.';

create or replace function public.calls_phone_seen(p_device_id uuid, p_kind text, p_app_version integer default null, p_setup jsonb default '{}'::jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles; v_setup jsonb;
begin
  v_me := public.current_profile();
  if v_me.id is null or not public.current_profile_is_active() then raise exception 'Sign in again' using errcode = '42501'; end if;
  if p_device_id is null or coalesce(p_kind, '') not in ('android_app', 'android_browser', 'iphone', 'computer')
     or (p_kind = 'android_app') <> (p_app_version is not null) or p_app_version not between 1 and 1000
     or jsonb_typeof(coalesce(p_setup, '{}'::jsonb)) <> 'object' then
    raise exception 'The phone sent an unreadable status' using errcode = '22023';
  end if;
  select coalesce(jsonb_object_agg(k, (p_setup -> k) = 'true'::jsonb), '{}'::jsonb) into v_setup
    from unnest(array['calls', 'recordings', 'whatsapp', 'popup', 'recorder']) k where p_kind = 'android_app' and p_setup ? k;
  insert into customer.call_phones as p (tenant_id, user_profile_id, device_id, kind, app_version, setup)
  values (v_me.tenant_id, v_me.id, p_device_id, p_kind, p_app_version, v_setup)
  on conflict (user_profile_id, device_id) do update set kind = excluded.kind, app_version = excluded.app_version, setup = excluded.setup, last_seen_at = now();
  delete from customer.call_phones p where p.user_profile_id = v_me.id and p.device_id in
    (select x.device_id from customer.call_phones x where x.user_profile_id = v_me.id order by x.last_seen_at desc, x.device_id offset 10);
end $$;

-- Every employee the reader may see. `place`: app, phone_browser, computer, unknown (signed in before this was kept) or none.
create or replace function public.calls_team_phones() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles;
begin
  perform set_config('customer.book', 'main', true);
  v_me := customer.call_actor('crm.review_calls');
  perform public.assert_feature_enabled('calls.team');
  return (with people as (
      select u.id, u.auth_user_id, u.employee_name as name, d.name as department,
             public.permission_effective_for(u.id, 'crm.make_calls') and public.permission_effective_for(u.id, 'calls.view') as calls,
             public.permission_effective_for(u.id, 'calls.phone_history') as chosen, customer.office_phone_status(u.id) as office,
             (select max(coalesce(c.started_at, c.dialed_at)) from customer.calls_all c
               where c.staff_user_id = u.id and c.book = 'main' and c.from_phone) as last_call_at
        from public.user_profiles u left join public.departments d on d.id = u.department_id
       where u.tenant_id = v_me.tenant_id and u.account_status::text = 'active' and u.is_login_enabled and u.removed_at is null
         and u.working_status::text not in ('inactive', 'resigned') and customer.call_visible(u.id, null, v_me)),
    -- Sign-ins say where someone was before their page first reported; our own login service signs in without a browser name.
    logins as (select p.id, max(greatest(s.updated_at, s.created_at)) as at,
        max(greatest(s.updated_at, s.created_at)) filter (where s.user_agent like '%JewelOSApp%') as app_at,
        max(greatest(s.updated_at, s.created_at)) filter (where s.user_agent not like '%JewelOSApp%' and s.user_agent ~ 'iPhone|iPad|Android') as phone_at,
        max(greatest(s.updated_at, s.created_at)) filter (where s.user_agent like 'Mozilla%' and s.user_agent !~ 'JewelOSApp|iPhone|iPad|Android') as computer_at
      from people p join auth.sessions s on s.user_id = p.auth_user_id group by p.id),
    phones as (select p.*, a.app_version, a.setup, a.last_seen_at as app_seen_at, o.kind as other_kind, o.last_seen_at as other_seen_at, l.at as login_at, l.app_at, l.phone_at, l.computer_at
        from people p left join logins l on l.id = p.id
        left join lateral (select x.* from customer.call_phones x where x.user_profile_id = p.id and x.kind = 'android_app' order by x.last_seen_at desc limit 1) a on true
        left join lateral (select x.* from customer.call_phones x where x.user_profile_id = p.id and x.kind <> 'android_app' order by (x.kind = 'computer'), x.last_seen_at desc limit 1) o on true),
    placed as (select p.*, case when p.app_seen_at is not null or p.app_at is not null or p.last_call_at > now() - interval '30 days' then 'app'
        when p.other_kind in ('iphone', 'android_browser') or p.phone_at is not null then 'phone_browser'
        when p.other_kind = 'computer' or p.computer_at is not null then 'computer'
        when p.login_at is not null then 'unknown' else 'none' end as place from phones p)
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'department', p.department, 'place', p.place,
        'alerts', exists (select from public.web_push_subscriptions w where w.user_profile_id = p.id and w.revoked_at is null)
               or exists (select from public.push_devices w where w.user_profile_id = p.id and w.revoked_at is null),
        'status', case
          when not p.calls then 'no_right'
          when not p.chosen then 'not_chosen'
          when p.office = 'same_as_personal' then 'same_as_personal'
          when p.office = 'shared' then 'shared_number'
          when p.office <> 'ok' then 'no_office_number'
          when p.app_seen_at is null and p.last_call_at > now() - interval '7 days' then 'ready'
          when p.app_seen_at is null then case when p.place = 'app' then 'not_reported' else case p.other_kind when 'iphone' then 'iphone' when 'android_browser' then 'browser_only' else 'not_seen' end end
          when p.app_version < 3 then 'old_app'
          when coalesce((p.setup ->> 'calls')::boolean, false) is not true then 'not_allowed'
          when p.app_seen_at < now() - interval '3 days' and coalesce(p.last_call_at, '-infinity') < now() - interval '3 days' then 'not_opened'
          when exists (select from jsonb_each(p.setup) s where s.value = 'false'::jsonb) then 'partly'
          else 'ready' end,
        'missing', case when p.app_seen_at is null then '[]'::jsonb else (select coalesce(jsonb_agg(k order by n), '[]'::jsonb)
          from unnest(array['calls', 'recordings', 'whatsapp', 'popup', 'recorder']) with ordinality s(k, n) where coalesce((p.setup ->> k)::boolean, false) is not true) end,
        'seen_at', greatest(p.app_seen_at, p.other_seen_at, p.login_at), 'last_call_at', case when p.chosen and p.office = 'ok' then p.last_call_at end)
      order by p.name, p.id), '[]'::jsonb) from placed p);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. A finished call answers first
-- ---------------------------------------------------------------------------------------------
create table customer.client_stats_queue (
  client_id uuid primary key references customer.clients_all(id) on delete cascade,
  queued_at timestamptz not null default now()
);
alter table customer.client_stats_queue enable row level security;
revoke all on customer.client_stats_queue from public, anon, authenticated, service_role;

do $$
declare d text;
begin
  -- The timeline entry is written as before; only the client's worked-out figures wait, and only for calls.
  d := replace(pg_get_functiondef('customer.record_interaction(uuid,jsonb)'::regprocedure), E'\r', '');
  if (length(d) - length(replace(d, '  perform customer.refresh_client_stats(v_client.id);', ''))) <> length('  perform customer.refresh_client_stats(v_client.id);') then
    raise exception '0651: record_interaction has changed'; end if;
  execute replace(d, '  perform customer.refresh_client_stats(v_client.id);', $n$  if current_setting('customer.stats_later', true) = 'on' then
    insert into customer.client_stats_queue (client_id) values (v_client.id) on conflict (client_id) do nothing;
  else
    perform customer.refresh_client_stats(v_client.id);
  end if;$n$);

  d := replace(pg_get_functiondef('customer.call_record_contact(customer.calls_all)'::regprocedure), E'\r', '');
  if position('  v_id := customer.record_interaction(' in d) = 0 or position('  update customer.calls_all set interaction_id = v_id' in d) = 0 then
    raise exception '0651: call_record_contact has changed'; end if;
  d := replace(d, '  v_id := customer.record_interaction(', E'  perform set_config(''customer.stats_later'', ''on'', true);\n  v_id := customer.record_interaction(');
  d := replace(d, '  update customer.calls_all set interaction_id = v_id', E'  perform set_config(''customer.stats_later'', '''', true);\n  update customer.calls_all set interaction_id = v_id');
  execute d;

  -- A call the log already has with its timeline entry is not written there again.
  d := replace(pg_get_functiondef('public.crm_call_report__v2(jsonb)'::regprocedure), E'\r', '');
  if position(E'          -- Already logged: the recording, if any, came with the first report.\n          v_later := true;' in d) = 0
     or (length(d) - length(replace(d, '    perform customer.call_record_contact(c);', ''))) <> length('    perform customer.call_record_contact(c);')
     or position('    v_later := false;' in d) = 0 or position('v_later boolean;' in d) = 0 then raise exception '0651: crm_call_report__v2 has changed'; end if;
  d := replace(d, 'v_later boolean;', 'v_later boolean; v_known boolean;');
  d := replace(d, '    v_later := false;', '    v_later := false; v_known := false;');
  d := replace(d, E'came with the first report.\n          v_later := true;', E'came with the first report.\n          v_later := true; v_known := not coalesce((e ->> ''rejected'')::boolean, false) and c.interaction_id is not null;');
  if (length(d) - length(replace(d, 'and device_entry_id = v_entry;', ''))) <> length('and device_entry_id = v_entry;') then raise exception '0651: crm_call_report__v2 has changed'; end if;
  d := replace(d, 'and device_entry_id = v_entry;', E'and device_entry_id = v_entry;\n      v_known := c.id is not null and c.interaction_id is not null and not coalesce((e ->> ''rejected'')::boolean, false);');
  d := replace(d, '    perform customer.call_record_contact(c);', '    if not v_known then perform customer.call_record_contact(c); end if;');
  execute d;
end $$;

create function customer.client_stats_job() returns integer language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0; v_end timestamptz := clock_timestamp() + interval '40 seconds';
begin
  if not pg_try_advisory_xact_lock(hashtextextended('customer:client-stats', 0)) then return 0; end if;
  for r in select x.client_id from customer.client_stats_queue x order by x.queued_at limit 200 loop
    exit when clock_timestamp() > v_end;
    delete from customer.client_stats_queue where client_id = r.client_id;
    perform customer.refresh_client_stats(r.client_id);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function customer.client_stats_job() from public, anon, authenticated, service_role;
select cron.schedule('customer-client-stats', '* * * * *', 'select customer.client_stats_job()');

-- ---------------------------------------------------------------------------------------------
-- 4. The version everyone gets
-- ---------------------------------------------------------------------------------------------
-- One row for the site (one site serves every company). No row: every version goes to everyone, as before.
create table public.web_release (
  singleton boolean primary key default true check (singleton),
  build_id text not null check (build_id ~ '^[0-9a-f]{7,40}$'),
  published_at timestamptz not null default now(),
  published_by uuid references public.user_profiles(id) on delete set null
);
alter table public.web_release enable row level security;
revoke all on public.web_release from public, anon, authenticated, service_role;

-- Read by the site's build and by every open page, signed in or not: only a version's id.
create function public.web_release_published() returns text language sql stable security definer set search_path = public as $$
  select build_id from web_release $$;

create function public.web_release_status() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not current_profile_is_active() or not has_permission('developer_mode.manage') then raise exception 'Only a Super Admin can see updates' using errcode = '42501'; end if;
  return coalesce((select jsonb_build_object('build_id', r.build_id, 'published_at', r.published_at, 'published_by', u.employee_name)
    from web_release r left join user_profiles u on u.id = r.published_by), '{}'::jsonb);
end $$;

create function public.publish_web_release_with_audit(p_build text, p_expected text default null) returns void
language plpgsql security definer set search_path = public as $$
declare a user_profiles; v_old text;
begin
  a := assert_reporting_actor();
  if not has_permission('developer_mode.manage') then raise exception 'Only a Super Admin can publish an update' using errcode = '42501'; end if;
  if p_build is null or p_build !~ '^[0-9a-f]{7,40}$' then raise exception 'This version cannot be published' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('web_release', 0));
  select build_id into v_old from web_release;
  if v_old = p_build then return; end if;
  if v_old is distinct from p_expected then raise exception 'Someone published another version meanwhile. Open this again.' using errcode = 'PT409'; end if;
  insert into web_release (build_id, published_by) values (p_build, a.id)
  on conflict (singleton) do update set build_id = excluded.build_id, published_by = excluded.published_by, published_at = now();
  insert into audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (a.tenant_id, a.id, 'web_release_published', 'settings', a.tenant_id, jsonb_build_object('build', v_old), jsonb_build_object('build', p_build));
  perform emit_tenant_realtime_event(a.tenant_id, 'settings');
end $$;

revoke all on function public.set_user_system_role_with_audit(uuid, user_role), public.web_release_published(), public.web_release_status(),
  public.publish_web_release_with_audit(text, text) from public, anon, authenticated, service_role;
grant execute on function public.web_release_published() to anon, authenticated;
grant execute on function public.set_user_system_role_with_audit(uuid, user_role), public.web_release_status(), public.publish_web_release_with_audit(text, text) to authenticated;

notify pgrst, 'reload schema';
