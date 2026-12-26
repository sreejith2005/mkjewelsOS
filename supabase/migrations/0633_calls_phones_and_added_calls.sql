-- Calls (owner 2026-12-26, docs/CALLING.md "Phones"):
--
-- 1. Phones: the app tells the server what each caller's phone allows (`calls_phone_seen`), and Team lists whose
--    phone hands over its calls, whose does not and why (`calls_team_phones`, "Review calls").
-- 2. Added calls: a person whose phone cannot hand over its calls (an iPhone, a browser) adds several at once with
--    their time and length (`crm_*_call_add`). They are the person's own entries, never read from the phone.
-- 3. A call handed over answers with its record, so the after-call form opens without asking again.
set search_path = public, extensions;

create table customer.call_phones (
  tenant_id uuid not null references public.tenants(id),
  user_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  device_id uuid not null,
  kind text not null check (kind in ('android_app', 'android_browser', 'iphone')),
  app_version integer check (app_version between 1 and 1000),
  -- What is allowed on the phone, by setup step (calls, recordings, whatsapp, popup, recorder). Never a number.
  setup jsonb not null default '{}'::jsonb check (jsonb_typeof(setup) = 'object'),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (user_profile_id, device_id)
);
create index call_phones_tenant on customer.call_phones (tenant_id, last_seen_at desc);
alter table customer.call_phones enable row level security;
revoke all on customer.call_phones from public, anon, authenticated, service_role;

create function public.calls_phone_seen(p_device_id uuid, p_kind text, p_app_version integer default null, p_setup jsonb default '{}'::jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles; v_setup jsonb;
begin
  perform set_config('customer.book', 'main', true);
  v_me := customer.call_actor('crm.make_calls');
  if p_device_id is null or coalesce(p_kind, '') not in ('android_app', 'android_browser', 'iphone')
     or (p_kind = 'android_app') <> (p_app_version is not null) or p_app_version not between 1 and 1000
     or jsonb_typeof(coalesce(p_setup, '{}'::jsonb)) <> 'object' then
    raise exception 'The phone sent an unreadable status' using errcode = '22023';
  end if;
  select coalesce(jsonb_object_agg(k, (p_setup -> k) = 'true'::jsonb), '{}'::jsonb) into v_setup
    from unnest(array['calls', 'recordings', 'whatsapp', 'popup', 'recorder']) k where p_kind = 'android_app' and p_setup ? k;
  insert into customer.call_phones as p (tenant_id, user_profile_id, device_id, kind, app_version, setup)
  values (v_me.tenant_id, v_me.id, p_device_id, p_kind, p_app_version, v_setup)
  on conflict (user_profile_id, device_id) do update set kind = excluded.kind, app_version = excluded.app_version, setup = excluded.setup, last_seen_at = now();
  -- A cleared browser makes a new device each time: the ten newest are enough.
  delete from customer.call_phones p where p.user_profile_id = v_me.id and p.device_id in
    (select x.device_id from customer.call_phones x where x.user_profile_id = v_me.id order by x.last_seen_at desc, x.device_id offset 10);
end $$;

-- Everyone who can make calls, with why their phone's calls come or do not. No phone number is returned.
create function public.calls_team_phones() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles;
begin
  perform set_config('customer.book', 'main', true);
  v_me := customer.call_actor('crm.review_calls');
  perform public.assert_feature_enabled('calls.team');
  return (with people as (
      select u.id, u.employee_name as name, d.name as department,
             public.permission_effective_for(u.id, 'calls.phone_history') as chosen, customer.office_phone_status(u.id) as office,
             (select max(coalesce(c.started_at, c.dialed_at)) from customer.calls_all c
               where c.staff_user_id = u.id and c.book = 'main' and c.from_phone) as last_call_at
        from public.user_profiles u left join public.departments d on d.id = u.department_id
       where u.tenant_id = v_me.tenant_id and u.account_status::text = 'active' and u.is_login_enabled
         and u.working_status::text not in ('inactive', 'resigned') and customer.call_visible(u.id, null, v_me)
         and public.permission_effective_for(u.id, 'crm.make_calls') and public.permission_effective_for(u.id, 'calls.view')),
    phones as (select p.*, a.app_version, a.setup, a.last_seen_at as app_seen_at, o.kind as other_kind, o.last_seen_at as other_seen_at
        from people p
        left join lateral (select x.* from customer.call_phones x where x.user_profile_id = p.id and x.kind = 'android_app' order by x.last_seen_at desc limit 1) a on true
        left join lateral (select x.* from customer.call_phones x where x.user_profile_id = p.id and x.kind <> 'android_app' order by x.last_seen_at desc limit 1) o on true)
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'department', p.department,
        'status', case
          when not p.chosen then 'not_chosen'
          when p.office = 'same_as_personal' then 'same_as_personal'
          when p.office = 'shared' then 'shared_number'
          when p.office <> 'ok' then 'no_office_number'
          when p.app_seen_at is null and p.last_call_at > now() - interval '7 days' then 'ready'
          when p.app_seen_at is null then case p.other_kind when 'iphone' then 'iphone' when 'android_browser' then 'browser_only' else 'not_seen' end
          when p.app_version < 3 then 'old_app'
          when coalesce((p.setup ->> 'calls')::boolean, false) is not true then 'not_allowed'
          when p.app_seen_at < now() - interval '3 days' and coalesce(p.last_call_at, '-infinity') < now() - interval '3 days' then 'not_opened'
          when exists (select from jsonb_each(p.setup) s where s.value = 'false'::jsonb) then 'partly'
          else 'ready' end,
        'missing', case when p.app_seen_at is null then '[]'::jsonb else (select coalesce(jsonb_agg(k order by n), '[]'::jsonb)
          from unnest(array['calls', 'recordings', 'whatsapp', 'popup', 'recorder']) with ordinality s(k, n) where coalesce((p.setup ->> k)::boolean, false) is not true) end,
        'seen_at', coalesce(p.app_seen_at, p.other_seen_at), 'last_call_at', case when p.chosen and p.office = 'ok' then p.last_call_at end)
      order by p.name, p.id), '[]'::jsonb) from phones p);
end $$;

revoke all on function public.calls_phone_seen(uuid, text, integer, jsonb), public.calls_team_phones() from public, anon, service_role;
grant execute on function public.calls_phone_seen(uuid, text, integer, jsonb), public.calls_team_phones() to authenticated;

-- Calls a person adds themselves, up to 20 at a time. A client's call goes on the Timeline and waits for its form; a
-- number that is not a client becomes one only with a name, and otherwise stays a call with a number, as from a phone.
create function public.crm_call_add__v2(p_calls jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := customer.call_actor('crm.make_calls'); e jsonb; n integer := 0; v_phone text; v_name text; v_kind text; v_channel text;
  v_at timestamptz; v_seconds integer; k customer.clients; c customer.calls_all; v_franchise uuid; v_added integer := 0; v_known integer := 0; v_clients integer := 0;
begin
  if jsonb_typeof(p_calls) is distinct from 'array' or jsonb_array_length(p_calls) not between 1 and 20 then
    raise exception 'Add 1 to 20 calls at a time' using errcode = '22023';
  end if;
  select b.franchise_group_id into v_franchise from public.branches b where b.id = v_me.branch_id;
  for e in select value from jsonb_array_elements(p_calls) loop
    n := n + 1;
    v_phone := customer.normalize_phone(e ->> 'phone'); v_name := nullif(btrim(coalesce(e ->> 'name', '')), '');
    v_kind := e ->> 'kind'; v_channel := coalesce(nullif(e ->> 'channel', ''), 'phone');
    if v_phone is null then raise exception 'Call %: type a valid mobile number', n using errcode = '22023'; end if;
    if length(v_name) > 120 then raise exception 'Call %: keep the name under 120 characters', n using errcode = '22023'; end if;
    if coalesce(v_kind, '') not in ('outgoing', 'incoming', 'missed', 'no_answer') then raise exception 'Call %: choose who called', n using errcode = '22023'; end if;
    if v_channel not in ('phone', 'whatsapp') then raise exception 'Call %: choose phone or WhatsApp', n using errcode = '22023'; end if;
    begin
      v_at := (e ->> 'started_at')::timestamptz; v_seconds := coalesce(nullif(e ->> 'duration_seconds', '')::integer, 0);
    exception when others then raise exception 'Call %: choose the date and time', n using errcode = '22023'; end;
    if v_at is null or v_at > now() + interval '5 minutes' or v_at < now() - interval '30 days' then
      raise exception 'Call %: choose a time in the last 30 days', n using errcode = '22023';
    end if;
    if v_seconds not between 0 and 86400 then raise exception 'Call %: check how long it was', n using errcode = '22023'; end if;
    if v_kind in ('missed', 'no_answer') then v_seconds := 0; end if;
    -- Already in the log, from the phone or typed twice.
    if exists (select from customer.calls x where x.tenant_id = v_me.tenant_id and x.staff_user_id = v_me.id and x.phone = v_phone and x.channel = v_channel
                 and x.direction = case when v_kind in ('outgoing', 'no_answer') then 'outbound' else 'inbound' end
                 and coalesce(x.started_at, x.dialed_at) between v_at - interval '2 minutes' and v_at + interval '2 minutes') then
      v_known := v_known + 1; continue;
    end if;
    k := customer.call_client_by_phone(v_me.tenant_id, v_phone);
    if k.id is null and v_name is not null then
      perform set_config('customer.current_franchise', coalesce(v_franchise::text, ''), true);
      perform customer.find_or_create_client(v_me.tenant_id, v_phone, v_name, 'app_call', v_at, '{}', null, v_me.id);
      perform set_config('customer.current_franchise', '', true);
      k := customer.call_client_by_phone(v_me.tenant_id, v_phone);
      if k.id is not null then
        v_clients := v_clients + 1;
        insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
        values (v_me.tenant_id, v_me.id, 'crm_call_client_created', 'crm', k.id, jsonb_build_object('client_code', k.client_code, 'store', customer.current_book()));
      end if;
    end if;
    insert into customer.calls (tenant_id, client_id, phone, direction, staff_user_id, branch_id, status, channel, dialed_at, started_at, ended_at, answered, duration_seconds)
    values (v_me.tenant_id, k.id, v_phone, case when v_kind in ('outgoing', 'no_answer') then 'outbound' else 'inbound' end, v_me.id, v_me.branch_id, 'ended', v_channel,
            v_at, v_at, v_at + make_interval(secs => v_seconds), v_kind in ('outgoing', 'incoming'), v_seconds)
    returning * into c;
    perform customer.call_record_contact(c);
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (v_me.tenant_id, v_me.id, 'crm_call_logged', 'crm', coalesce(k.id, c.id), jsonb_build_object('call_code', c.call_code, 'channel', v_channel, 'added', true, 'store', customer.current_book()));
    v_added := v_added + 1;
  end loop;
  return jsonb_build_object('added', v_added, 'known', v_known, 'new_clients', v_clients);
end $$;

-- A call that just ended answers with its record, exactly as crm_*_call_get gives it.
do $$
declare v_def text := replace(pg_get_functiondef('public.crm_call_report__v2(jsonb)'::regprocedure), E'\r', ''); v_new text;
begin
  v_new := replace(v_def, $a$'needs_outcome', c.status <> 'saved' and c.client_id is not null,$a$,
$b$'needs_outcome', c.status <> 'saved' and c.client_id is not null,
                                                 'call', case when c.status <> 'saved' and c.client_id is not null
                                                   and coalesce(c.ended_at, c.started_at, c.dialed_at) > now() - interval '15 minutes' then customer.call_json(c) end,$b$);
  if v_new = v_def then raise exception '0633: the call report has changed'; end if;
  execute v_new;
end $$;

do $$
declare v_store text; v_name text; v_switch text; v_back text;
begin
  foreach v_store in array array['v2', 'v1'] loop
    v_name := 'crm_' || v_store || '_call_add';
    v_switch := case when v_store = 'v2' then E'  perform set_config(''customer.book'', ''v2'', true);\n'
                     else E'  perform set_config(''customer.crm'', ''v1'', true); perform set_config(''customer.book'', ''main'', true);\n' end;
    v_back := 'perform set_config(''customer.book'', coalesce(v_book, ''''), true);'
           || case when v_store = 'v1' then ' perform set_config(''customer.crm'', '''', true);' else '' end;
    execute format('create function public.%I(p_calls jsonb) returns jsonb language plpgsql volatile security definer set search_path = '''' as %L', v_name,
      'declare v_book text := current_setting(''customer.book'', true); v_result jsonb;' || E'\nbegin\n' || v_switch || E'  begin\n'
      || format(E'    perform customer.count_access(%L);\n', v_name) || E'    v_result := public.crm_call_add__v2($1);\n'
      || E'  exception when insufficient_privilege or sqlstate ''53400'' then\n    ' || v_back || E'\n'
      || format(E'    return customer.refuse(%L, sqlstate, sqlerrm);\n', v_name) || E'  end;\n  ' || v_back || E'\n'
      || E'  return customer.mask_out(v_result, customer.typed_phones(array[]::text[]));\nend');
    execute format('revoke all on function public.%I(jsonb) from public, anon', v_name);
    execute format('grant execute on function public.%I(jsonb) to authenticated', v_name);
  end loop;
end $$;
revoke all on function public.crm_call_add__v2(jsonb), public.crm_call_report__v2(jsonb) from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
