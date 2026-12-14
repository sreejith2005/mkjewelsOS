-- 0558 CRM data protection, step C (docs/security/crm-data-protection.md).
--
-- * Limits per person, per tenant setting (defaults from the security brief):
--   30 customer searches a minute, 100 customer pages opened an hour, 50
--   number reveals a day. People who may export customers (Super Admin by
--   default) are not limited. Over the limit a request is refused.
-- * customer.security_events: every refusal of a customer request (no
--   permission, over a limit) and every export start, with who, when, which
--   function and why. Never a number, an address or what was searched.
--   A refusal is kept even though the request fails: for the web app
--   (supabase-js in a browser or the Android shell, x-client-info
--   supabase-js-web/...), the wrapper returns the refusal as a normal answer
--   marked "jewelos_refused", so the transaction commits, and the app's fetch
--   hook (packages/api-client databaseFetch) turns it back into the error.
--   Other callers (SQL, Edge Functions, jobs) still get the error raised;
--   their refusal is not kept.
-- * Exports need a reason (5-300 characters), kept on the export.
-- The masking wrappers of 0557 are rebuilt with the counting and the refusal
-- handling; change a function in its __v2 / __unmasked body as before.

set search_path = '';

-- ---------------------------------------------------------------------------
-- 1. Settings and logs.
-- ---------------------------------------------------------------------------
create table customer.security_limits (
  tenant_id uuid primary key references public.tenants(id),
  searches_per_minute integer not null default 30 check (searches_per_minute between 5 and 600),
  profiles_per_hour integer not null default 100 check (profiles_per_hour between 10 and 5000),
  reveals_per_day integer not null default 50 check (reveals_per_day between 0 and 1000),
  updated_by uuid references public.user_profiles(id),
  updated_at timestamptz not null default now()
);
alter table customer.security_limits enable row level security;
revoke all on customer.security_limits from public, anon, authenticated, service_role;

create table customer.access_counts (
  user_profile_id uuid not null references public.user_profiles(id),
  kind text not null check (kind in ('search', 'profile')),
  bucket timestamptz not null,
  n integer not null default 1,
  primary key (user_profile_id, kind, bucket)
);
alter table customer.access_counts enable row level security;
revoke all on customer.access_counts from public, anon, authenticated, service_role;

create table customer.security_events (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id),
  user_profile_id uuid references public.user_profiles(id),
  kind text not null check (kind in ('refused', 'rate_limited', 'export_started')),
  function_name text not null,
  code text,
  message text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index security_events_tenant_time_idx on customer.security_events (tenant_id, created_at desc);
create index security_events_user_time_idx on customer.security_events (user_profile_id, created_at desc);
alter table customer.security_events enable row level security;
revoke all on customer.security_events from public, anon, authenticated, service_role;

alter table customer.exports add column reason text;

-- ---------------------------------------------------------------------------
-- 2. Limits and counting.
-- ---------------------------------------------------------------------------
create function customer.limits() returns customer.security_limits
language sql stable security definer set search_path = '' as $$
  select coalesce((select l from customer.security_limits l where l.tenant_id = public.current_tenant_id()),
                  row(public.current_tenant_id(), 30, 100, 50, null, now())::customer.security_limits);
$$;

create or replace function customer.reveal_daily_limit() returns integer
language sql stable security definer set search_path = '' as $$ select (customer.limits()).reveals_per_day $$;

create function customer.access_kind(p_function text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_function in ('customer_list', 'customer_table', 'customer_table_values', 'customer_form_lookup', 'customer_verify_lookup',
                        'customer_search_data_counts', 'customer_search_data_suggest', 'customer_search_suggest', 'customer_search_why',
                        'customer_search_data_why', 'crm_v2_clients', 'crm_v2_customer_list', 'crm_v2_walkin_lookup', 'crm_v2_find_by_phone',
                        'crm_gift_lookup', 'customer_search') then 'search'
    when p_function in ('customer_get_client_page', 'customer_get_profile', 'customer_get_interaction_page', 'crm_v2_client_360') then 'profile'
  end;
$$;

create function customer.count_access(p_function text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_kind text := customer.access_kind(p_function);
  v_me uuid; v_bucket timestamptz; v_n integer; v_limit integer; v_new boolean;
begin
  if v_kind is null or public.has_permission('customers.export') then return; end if;
  v_me := (public.current_profile()).id;
  if v_me is null then return; end if;
  v_bucket := date_trunc(case v_kind when 'search' then 'minute' else 'hour' end, now());
  insert into customer.access_counts as a (user_profile_id, kind, bucket) values (v_me, v_kind, v_bucket)
  on conflict (user_profile_id, kind, bucket) do update set n = a.n + 1
  returning a.n, (a.xmax = 0) into v_n, v_new;
  if v_new then
    delete from customer.access_counts where user_profile_id = v_me and bucket < now() - interval '1 day';
  end if;
  v_limit := case v_kind when 'search' then (customer.limits()).searches_per_minute else (customer.limits()).profiles_per_hour end;
  if v_n > v_limit then
    raise exception '%', case v_kind
      when 'search' then format('Too many customer searches (%s a minute). Wait a minute and try again.', v_limit)
      else format('Too many customer pages opened (%s an hour). Try again later.', v_limit) end
      using errcode = '53400';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Security events and refusals.
-- ---------------------------------------------------------------------------
create function customer.log_security_event(p_kind text, p_function text, p_code text, p_message text, p_detail jsonb default '{}')
returns void language sql volatile security definer set search_path = '' as $$
  insert into customer.security_events (tenant_id, user_profile_id, kind, function_name, code, message, detail)
  select p.tenant_id, p.id, p_kind, p_function, p_code, left(p_message, 300), coalesce(p_detail, '{}'::jsonb)
    from (select (public.current_profile()).*) p
   where p.tenant_id is not null;
$$;

-- The web app gets refusals as answers (so they are kept); everyone else gets the error.
create function customer.refusals_as_answers() returns boolean
language sql stable set search_path = '' as $$
  select coalesce((nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-client-info') like 'supabase-js-web/%', false);
$$;

create function customer.refuse(p_function text, p_code text, p_message text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform customer.log_security_event(case when p_code = '53400' then 'rate_limited' else 'refused' end, p_function, p_code, p_message);
  if not customer.refusals_as_answers() then
    raise exception '%', p_message using errcode = p_code;
  end if;
  return jsonb_build_object('jewelos_refused', true, 'code', p_code, 'message', p_message, 'details', null, 'hint', null);
end $$;

do $$ declare f text; begin
  foreach f in array array['customer.limits()', 'customer.access_kind(text)', 'customer.count_access(text)',
    'customer.log_security_event(text,text,text,text,jsonb)', 'customer.refusals_as_answers()', 'customer.refuse(text,text,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Exports: a reason, kept on the export and in the security events.
-- ---------------------------------------------------------------------------
create function customer.export_reason(p_request jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := btrim(coalesce(p_request ->> 'reason', ''));
begin
  if length(v) < 5 or length(v) > 300 then
    raise exception 'Say why this export is needed (5 to 300 characters)' using errcode = '22023';
  end if;
  return v;
end $$;

create function customer.export_started(p_result jsonb, p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update customer.exports set reason = p_reason where id = (p_result ->> 'id')::uuid;
  perform customer.log_security_event('export_started', 'customer_export_start', null, null,
    jsonb_build_object('export_id', p_result ->> 'id', 'customers', p_result -> 'total', 'reason', p_reason));
end $$;
revoke all on function customer.export_reason(jsonb) from public, anon, authenticated, service_role;
revoke all on function customer.export_started(jsonb, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. The walk-in lookup and customer_search join the wrapper pattern.
-- ---------------------------------------------------------------------------
alter function public.crm_v2_walkin_lookup(text) rename to crm_v2_walkin_lookup__unmasked;
create function public.crm_v2_walkin_lookup(p_q text) returns jsonb language sql as $$ select null::jsonb $$; -- rebuilt below
grant execute on function public.crm_v2_walkin_lookup(text) to authenticated;
revoke all on function public.crm_v2_walkin_lookup(text) from public, anon;
revoke all on function public.crm_v2_walkin_lookup__unmasked(text) from public, anon, authenticated, service_role;

create or replace function customer.mask_exempt() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'crm_walkin_entry', 'crm_walkin_save_draft', 'crm_walkin_submit', 'customer_reveal_phone',
    'customer_dup_ai_start', 'customer_dup_ai_finish',
    'customer_std_ai_start', 'customer_std_ai_finish', 'customer_std_ai_edit', 'customer_std_ai_review',
    'customer_std_ai_auto', 'customer_std_ai_progress', 'customer_std_ai_suggestions', 'customer_std_ai_suggestion_ids'];
$$;

create or replace function public.customer_search(p_query text, p_limit integer default 20)
 returns table(client_id uuid, client_code text, household_code text, referral_code text, primary_name text, primary_phone text,
               segment text, lifecycle_stage text, city text, matched_on text)
 language plpgsql volatile security definer set search_path = '' as $$
begin
  perform customer.count_access('customer_search');
  return query
  select s.client_id, s.client_code, s.household_code, s.referral_code, s.primary_name,
         case when customer.phone_full_allowed() or s.primary_phone = any (customer.typed_phones(array[p_query])) then s.primary_phone
              else customer.mask_phone(s.primary_phone) end,
         s.segment, s.lifecycle_stage, s.city, s.matched_on
    from public.customer_search__unmasked(p_query, p_limit) s;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Rebuild every masking wrapper: count, refuse (kept), mask.
-- ---------------------------------------------------------------------------
do $$
declare
  r record; v_args text; v_keep text; v_body text; v_inner text; v_crm boolean; v_mask boolean; v_pre text; v_post text;
begin
  for r in select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as idargs,
                  p.pronargs, p.proargtypes
             from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(crm|customer)_' and p.proname !~ '__'
              and has_function_privilege('authenticated', p.oid, 'EXECUTE')
              and pg_get_function_result(p.oid) = 'jsonb'
              and not (p.proname = any (customer.mask_exempt()))
            order by p.proname loop
    v_inner := case
      when exists (select 1 from pg_proc q where q.pronamespace = 'public'::regnamespace and q.proname = r.proname || '__v2') then r.proname || '__v2'
      when exists (select 1 from pg_proc q where q.pronamespace = 'public'::regnamespace and q.proname = r.proname || '__unmasked') then r.proname || '__unmasked'
    end;
    if v_inner is null then raise exception '0558: % has no inner body', r.proname; end if;
    v_crm := r.proname ~ '^crm_';
    v_mask := r.proname <> 'crm_walkin_register';
    v_args := (select coalesce(string_agg('$' || n, ', ' order by n), '') from generate_series(1, r.pronargs) n);
    v_args := case r.proname
      when 'customer_verify' then '$1, customer.unmask_for_client($1, $2), $3, $4, $5, $6'
      when 'customer_save_edits' then '$1, $2, customer.unmask_changes($1, $3), $4'
      when 'crm_v2_main_matches' then 'case when customer.is_masked($1) then null else $1 end, $2'
      when 'crm_walkin_register' then 'customer.unmask_walkin_request($1)'
      else v_args end;
    v_keep := (select coalesce(string_agg(case when t = 'text'::regtype then '$' || n
                                               else format('$%1$s ->> ''q'', $%1$s ->> ''search'', $%1$s ->> ''phone''', n) end, ', '), '')
                 from unnest(r.proargtypes::oid[]) with ordinality a(t, n) where t in ('text'::regtype, 'jsonb'::regtype));
    -- The reason is checked after the export's own checks (permission, columns), so those answer first.
    v_pre := '';
    v_post := case when r.proname = 'customer_export_start'
                   then E'    v_reason := customer.export_reason($1);\n    perform customer.export_started(v_result, v_reason);\n' else '' end;
    v_body := 'declare v_book text := current_setting(''customer.book'', true); v_result jsonb; v_reason text;'
      || E'\nbegin\n'
      || case when v_crm then E'  perform set_config(''customer.book'', ''v2'', true);\n' else '' end
      || E'  begin\n'
      || format(E'    perform customer.count_access(%L);\n', r.proname)
      || v_pre
      || format(E'    v_result := public.%I(%s);\n', v_inner, v_args)
      || v_post
      || E'  exception when insufficient_privilege or sqlstate ''53400'' then\n'
      || case when v_crm then E'    perform set_config(''customer.book'', coalesce(v_book, ''''), true);\n' else '' end
      || format(E'    return customer.refuse(%L, sqlstate, sqlerrm);\n', r.proname)
      || E'  end;\n'
      || case when v_crm then E'  perform set_config(''customer.book'', coalesce(v_book, ''''), true);\n' else '' end
      || case when v_mask then format(E'  return customer.mask_out(v_result, customer.typed_phones(array[%s]::text[]));\n', v_keep)
              else E'  return v_result;\n' end
      || 'end';
    execute format('create or replace function public.%I(%s) returns jsonb language plpgsql volatile security definer set search_path = '''' as %L',
                   r.proname, r.args, v_body);
  end loop;
end $$;

notify pgrst, 'reload schema';
