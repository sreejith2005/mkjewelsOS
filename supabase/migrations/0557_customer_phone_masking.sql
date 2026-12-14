-- 0557 CRM data protection, step B (docs/security/crm-data-protection.md).
--
-- Owner decisions 2026-12-14:
--   * Full customer numbers: Super Admin, Admin, Manager, and any department,
--     designation or person granted customers.view_full_phone (Directors too).
--     Everyone else sees the last 4 digits (••••••1234).
--   * Reveal: customers.reveal_phone (crm by default) shows a customer's
--     numbers for 30 seconds; each reveal is logged and counted (50 a day).
--   * Main database search from the CRM V2 walk-in lookup:
--     customers.lookup_main (same group as full numbers). Others find a main
--     database person only by typing the full number.
--   * Franchise scope unchanged (all franchises).
--
-- How: masking happens on the server, in one place (customer.mask_out). Every
-- staff-callable crm_* / customer_* function that returns customer data is a
-- thin wrapper that masks its result:
--   * a CRM V2 entry wrapper (0535) is rebuilt in place: switch to V2, call
--     public.<name>__v2, switch back, mask;
--   * any other function is renamed public.<name>__unmasked (internal, no
--     grants) and a masking wrapper takes its name.
-- To change one of these functions later, replace its __v2 / __unmasked body;
-- replacing the public name removes the masking (0557's test fails then).
-- A masked number the app sends back (verify, edit, register a walk-in) is
-- turned back into the real number on the server from the customer and the
-- last 4 digits, so no workflow needs the full number in the browser.
-- No customer record is changed by this migration.

set search_path = '';

-- ---------------------------------------------------------------------------
-- 1. Permissions. view_sensitive (community, gender) follows the full-number
--    group instead of every role.
-- ---------------------------------------------------------------------------
-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('customers.view_sensitive', 'action', null, '{super_admin,admin,manager}', 1400),
('customers.view_full_phone', 'action', null, '{super_admin,admin,manager}', 1416),
('customers.reveal_phone', 'action', null, '{crm}', 1417),
('customers.lookup_main', 'action', null, '{super_admin,admin,manager}', 1418)
on conflict (key) do update set default_roles = excluded.default_roles;
-- permission-catalog:end

-- ---------------------------------------------------------------------------
-- 2. Reveal log. Holds the customer and the reason, never the number.
-- ---------------------------------------------------------------------------
create table customer.phone_reveals (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id),
  user_profile_id uuid not null references public.user_profiles(id),
  client_id uuid not null,
  book text not null check (book in ('main', 'v2')),
  reason text not null check (reason in ('reveal', 'walkin_register')),
  created_at timestamptz not null default now()
);
create index phone_reveals_user_day_idx on customer.phone_reveals (tenant_id, user_profile_id, created_at desc);
alter table customer.phone_reveals enable row level security;
revoke all on customer.phone_reveals from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Masking helpers.
-- ---------------------------------------------------------------------------
create function customer.phone_full_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_permission('customers.view_full_phone');
$$;

create function customer.mask_phone(p_phone text) returns text
language sql immutable set search_path = '' as $$
  select case when p_phone is null then null else '••••••' || right(regexp_replace(p_phone, '\D', '', 'g'), 4) end;
$$;

-- A key whose string value is a customer number.
create function customer.phone_key(p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(lower(p_key) ~ '(^|_)(phone|phones|mobile|whatsapp|number|numbers)($|_)'
     and lower(p_key) !~ '(product|repair|invoice|bill|order|receipt|certificate|gift|serial|voucher|tag|hallmark|huid|version|page|row)_?numbers?', false);
$$;

-- The numbers the caller typed (search box, lookup): those stay readable.
create function customer.typed_phones(p_values text[]) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct customer.normalize_phone(v)) filter (where customer.normalize_phone(v) is not null), '{}')
    from unnest(coalesce(p_values, '{}')) v
   where v ~ '^[+0-9 ()-]{8,25}$';
$$;

create function customer.mask_json(p_value jsonb, p_keep text[], p_key text default null) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare v_phone_key boolean := customer.phone_key(p_key); v_text text; v_label text;
begin
  case jsonb_typeof(p_value)
    when 'object' then
      -- A form answer: {"label": "Customer mobile", "value": "919820012345"}.
      v_label := lower(coalesce(p_value ->> 'label', p_value ->> 'question', p_value ->> 'title', ''));
      return (select coalesce(jsonb_object_agg(e.key,
                case when e.key in ('value', 'answer') and v_label ~ '(phone|mobile|whatsapp|number)'
                     then customer.mask_json(e.value, p_keep, 'phone')
                     else customer.mask_json(e.value, p_keep, e.key) end), '{}'::jsonb)
                from jsonb_each(p_value) e);
    when 'array' then
      return (select coalesce(jsonb_agg(customer.mask_json(e.value, p_keep, p_key) order by e.n), '[]'::jsonb)
                from jsonb_array_elements(p_value) with ordinality e(value, n));
    when 'string' then
      if not v_phone_key then return p_value; end if;
      v_text := p_value #>> '{}';
      if v_text !~ '^\+?[0-9][0-9 ()-]{6,20}[0-9]$' then return p_value; end if;
      if customer.normalize_phone(v_text) = any (coalesce(p_keep, '{}')) then return p_value; end if;
      return to_jsonb(customer.mask_phone(v_text));
    else
      return p_value;
  end case;
end $$;

create function customer.mask_out(p_value jsonb, p_keep text[] default '{}') returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when p_value is null or customer.phone_full_allowed() then p_value
              else customer.mask_json(p_value, p_keep) end;
$$;

-- ---------------------------------------------------------------------------
-- 4. A masked number sent back by the app, turned into the customer's real
--    number (one of theirs, matched on the last 4 digits).
-- ---------------------------------------------------------------------------
-- The mask is exactly six dots and 4 digits; a bullet typed in a note is not.
create function customer.is_masked(p_value text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_value ~ '^•{6}[0-9]{4}$', false);
$$;

create function customer.has_masked_number(p_value text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_value ~ '•{6}[0-9]{4}', false);
$$;

create function customer.unmask_for_client(p_client_id uuid, p_value text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_last text := right(regexp_replace(coalesce(p_value, ''), '\D', '', 'g'), 4); v_phones text[];
begin
  if not customer.is_masked(p_value) then return p_value; end if;
  select array_agg(distinct p.phone) into v_phones from customer.client_phones_all p
   where p.client_id = p_client_id and p.tenant_id = public.current_tenant_id() and right(p.phone, 4) = v_last;
  if coalesce(cardinality(v_phones), 0) <> 1 then
    raise exception 'Choose the number again' using errcode = '22023';
  end if;
  return v_phones[1];
end $$;

create function customer.client_by_code(p_code text) returns customer.clients_all
language sql stable security definer set search_path = '' as $$
  select c.* from customer.clients_all c
   where c.tenant_id = public.current_tenant_id() and c.client_code = upper(btrim(coalesce(p_code, '')))
     and c.merged_into_client_id is null and customer.franchise_visible(c.franchise_group_id)
   order by c.book = 'v2' desc limit 1;
$$;

create function customer.unmask_changes(p_client_code text, p_changes jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c customer.clients_all := customer.client_by_code(p_client_code);
begin
  if jsonb_typeof(p_changes) is distinct from 'array' or c.id is null then return p_changes; end if;
  p_changes := (select coalesce(jsonb_agg(case when customer.is_masked(ch ->> 'phone')
                  then ch || jsonb_build_object('phone', customer.unmask_for_client(c.id, ch ->> 'phone')) else ch end order by n), '[]'::jsonb)
                   from jsonb_array_elements(p_changes) with ordinality x(ch, n));
  if customer.has_masked_number(p_changes::text) then
    raise exception 'A hidden number (••••••) cannot be saved. Type the full number.' using errcode = '22023';
  end if;
  return p_changes;
end $$;

-- A form filled from the customer database (autofill) must never store a
-- masked number: the app skips masked values, and the database refuses them.
create function public.form_submission_refuse_masked_numbers() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if customer.has_masked_number(new.data::text) then
    raise exception 'A hidden number (••••••) cannot be saved. Type the full number.' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function public.form_submission_refuse_masked_numbers() from public, anon, authenticated;
create trigger a_form_submission_refuse_masked_numbers before insert or update of data on public.form_submissions
  for each row execute function public.form_submission_refuse_masked_numbers();

-- ---------------------------------------------------------------------------
-- 5. Reveal: permission, daily budget, log.
-- ---------------------------------------------------------------------------
create function customer.reveal_daily_limit() returns integer
language sql immutable set search_path = '' as $$ select 50 $$;

create function customer.reveals_today() returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from customer.phone_reveals r
   where r.tenant_id = public.current_tenant_id() and r.user_profile_id = (public.current_profile()).id
     and r.created_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
$$;

create function customer.note_reveal(p_client customer.clients_all, p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile();
begin
  if customer.phone_full_allowed() then return; end if;
  if not public.has_permission('customers.reveal_phone') then
    raise exception 'You cannot see customer numbers' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('customer.reveal|' || v_me.id, 0));
  if customer.reveals_today() >= customer.reveal_daily_limit() then
    raise exception 'Daily limit of % numbers reached', customer.reveal_daily_limit() using errcode = '42501';
  end if;
  insert into customer.phone_reveals (tenant_id, user_profile_id, client_id, book, reason)
  values (v_me.tenant_id, v_me.id, p_client.id, p_client.book, p_reason);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'customer_phone_revealed', 'customer', p_client.id,
          jsonb_build_object('client_code', p_client.client_code, 'reason', p_reason));
end $$;

create function public.customer_reveal_phone(p_client_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c customer.clients_all;
begin
  perform public.assert_module_enabled('crm');
  if not public.current_profile_is_active() or not public.has_permission('crm.view') then
    raise exception 'You cannot open CRM' using errcode = '42501';
  end if;
  c := customer.client_by_code(p_client_code);
  if c.id is null then raise exception 'Client not found' using errcode = 'P0002'; end if;
  perform customer.note_reveal(c, 'reveal');
  return jsonb_build_object(
    'client_code', c.client_code, 'seconds', 30,
    'left', case when customer.phone_full_allowed() then null else customer.reveal_daily_limit() - customer.reveals_today() end,
    'phones', coalesce((select jsonb_agg(jsonb_build_object('phone', p.phone, 'kind', p.kind)
                         order by p.kind = 'primary' desc, p.first_seen_at, p.phone)
                          from customer.client_phones_all p where p.client_id = c.id), '[]'::jsonb));
end $$;
revoke all on function public.customer_reveal_phone(text) from public, anon;
grant execute on function public.customer_reveal_phone(text) to authenticated;

-- Registering a walk-in for someone found in the lookup (masked number): the
-- app sends the customer's code with the masked number. Counted as a reveal,
-- since the walk-in entry shows the number to the person handling the visit.
create function customer.unmask_walkin_request(p_request jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c customer.clients_all;
begin
  if not customer.is_masked(p_request ->> 'phone') then return p_request; end if;
  c := customer.client_by_code(p_request ->> 'client_code');
  if c.id is null then raise exception 'Type the client''s full mobile number' using errcode = '22023'; end if;
  perform customer.note_reveal(c, 'walkin_register');
  return p_request || jsonb_build_object('phone', customer.unmask_for_client(c.id, p_request ->> 'phone'));
end $$;

do $$ declare f text; begin
  foreach f in array array['customer.phone_full_allowed()', 'customer.typed_phones(text[])', 'customer.mask_json(jsonb,text[],text)',
    'customer.mask_out(jsonb,text[])', 'customer.unmask_for_client(uuid,text)', 'customer.client_by_code(text)',
    'customer.unmask_changes(text,jsonb)', 'customer.reveals_today()', 'customer.note_reveal(customer.clients_all,text)',
    'customer.unmask_walkin_request(jsonb)', 'customer.mask_phone(text)', 'customer.phone_key(text)', 'customer.is_masked(text)',
    'customer.has_masked_number(text)',
    'customer.reveal_daily_limit()'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Walk-in lookup (0556): CRM V2 people with masked numbers; the main
--    database only with customers.lookup_main, or for a full typed number
--    (name and code only). A typed full number stays readable.
-- ---------------------------------------------------------------------------
create or replace function public.crm_v2_walkin_lookup(p_q text)
 returns jsonb language plpgsql stable security definer
 set search_path to '' set statement_timeout to '5s'
as $function$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_q text := btrim(coalesce(p_q, ''));
  v_digits text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
  v_number boolean := btrim(coalesce(p_q, '')) !~ '[[:alpha:]]';
  v_book text := current_setting('customer.book', true);
  v_main_ok boolean := public.has_permission('customers.lookup_main');
  v_typed text := case when v_number and length(v_digits) >= 10 then customer.normalize_phone(v_digits) end;
  v_v2 jsonb; v_main jsonb := '[]'::jsonb; v_seen text[];
begin
  if length(v_q) > 80 then raise exception 'Type at most 80 characters' using errcode = '22023'; end if;
  if (v_number and length(v_digits) < 6) or (not v_number and length(v_q) < 2) then
    return jsonb_build_object('q', v_q, 'people', '[]'::jsonb);
  end if;
  if not v_number then v_digits := ''; end if;
  perform set_config('customer.book', 'v2', true);
  v_v2 := customer.walkin_lookup_rows(v_tenant, customer.search_client_ids(v_q), v_q, v_digits, 3);
  if jsonb_array_length(v_v2) < 3 and (v_main_ok or v_typed is not null) then
    perform set_config('customer.book', 'main', true);
    select coalesce(array_agg(x ->> 'phone'), '{}') into v_seen from jsonb_array_elements(v_v2) x;
    select coalesce(jsonb_agg(m), '[]'::jsonb) into v_main
      from (select case when v_main_ok then m
                        else jsonb_build_object('store', 'main', 'client_code', m ->> 'client_code', 'name', m ->> 'name',
                                                'phone', m ->> 'phone', 'type', m ->> 'type', 'city', null,
                                                'last_contacted_at', null, 'verify_status', null, 'franchise', null) end as m
              from jsonb_array_elements(customer.walkin_lookup_rows(v_tenant, customer.search_client_ids(v_q), v_q, v_digits, 3)) m
             where not ((m ->> 'phone') = any (v_seen))
               and (v_main_ok or (m ->> 'phone') = v_typed)
             limit 3 - jsonb_array_length(v_v2)) z;
  end if;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return customer.mask_out(jsonb_build_object('q', v_q, 'people', v_v2 || v_main, 'phone', v_typed),
                           array_remove(array[v_typed], null));
end $function$;

-- customer_search returns rows, not JSON: its own wrapper.
alter function public.customer_search(text, integer) rename to customer_search__unmasked;
revoke all on function public.customer_search__unmasked(text, integer) from public, anon, authenticated, service_role;
create function public.customer_search(p_query text, p_limit integer default 20)
 returns table(client_id uuid, client_code text, household_code text, referral_code text, primary_name text, primary_phone text,
               segment text, lifecycle_stage text, city text, matched_on text)
 language sql stable security definer set search_path = '' as $$
  select s.client_id, s.client_code, s.household_code, s.referral_code, s.primary_name,
         case when customer.phone_full_allowed() or s.primary_phone = any (customer.typed_phones(array[p_query])) then s.primary_phone
              else customer.mask_phone(s.primary_phone) end,
         s.segment, s.lifecycle_stage, s.city, s.matched_on
    from public.customer_search__unmasked(p_query, p_limit) s;
$$;
revoke all on function public.customer_search(text, integer) from public, anon;
grant execute on function public.customer_search(text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Masking wrappers for every other staff-callable crm_* / customer_*
--    function that returns JSON.
-- ---------------------------------------------------------------------------
create function customer.mask_exempt() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    -- the walk-in visit a CRM person is handling needs the number (form fill)
    'crm_walkin_entry', 'crm_walkin_save_draft', 'crm_walkin_submit',
    -- rebuilt above
    'crm_v2_walkin_lookup', 'customer_reveal_phone',
    -- data-quality jobs (Super Admin keys) compare raw values
    'customer_dup_ai_start', 'customer_dup_ai_finish',
    'customer_std_ai_start', 'customer_std_ai_finish', 'customer_std_ai_edit', 'customer_std_ai_review',
    'customer_std_ai_auto', 'customer_std_ai_progress', 'customer_std_ai_suggestions', 'customer_std_ai_suggestion_ids'];
$$;

do $$
declare
  r record; v_args text; v_call text; v_keep text; v_body text; v_inner text; v_crm boolean; v_mask boolean; g record;
begin
  for r in select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as idargs,
                  p.pronargs, p.provolatile, p.proargtypes,
                  p.prosrc ~ ('public\.' || p.proname || '__v2\(') as v2_wrapper
             from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(crm|customer)_' and p.proname !~ '__'
              and has_function_privilege('authenticated', p.oid, 'EXECUTE')
              and pg_get_function_result(p.oid) = 'jsonb'
              and not (p.proname = any (customer.mask_exempt()))
            order by p.proname loop
    v_crm := r.proname ~ '^crm_';
    v_mask := r.proname <> 'crm_walkin_register';
    v_inner := case when r.v2_wrapper then r.proname || '__v2' else r.proname || '__unmasked' end;
    if not r.v2_wrapper then
      execute format('alter function public.%I(%s) rename to %I', r.proname, r.idargs, v_inner);
    end if;
    v_args := (select coalesce(string_agg('$' || n, ', ' order by n), '') from generate_series(1, r.pronargs) n);
    -- Masked numbers sent back by the app.
    v_args := case r.proname
      when 'customer_verify' then '$1, customer.unmask_for_client($1, $2), $3, $4, $5, $6'
      when 'customer_save_edits' then '$1, $2, customer.unmask_changes($1, $3), $4'
      when 'crm_v2_main_matches' then 'case when customer.is_masked($1) then null else $1 end, $2'
      when 'crm_walkin_register' then 'customer.unmask_walkin_request($1)'
      else v_args end;
    -- Numbers the caller typed stay readable.
    v_keep := (select coalesce(string_agg(case when t = 'text'::regtype then '$' || n
                                               else format('$%1$s ->> ''q'', $%1$s ->> ''search'', $%1$s ->> ''phone''', n) end, ', '), '')
                 from unnest(r.proargtypes::oid[]) with ordinality a(t, n) where t in ('text'::regtype, 'jsonb'::regtype));
    v_call := format('public.%I(%s)', v_inner, v_args);
    v_body := 'declare v_book text := current_setting(''customer.book'', true); v_capture text := current_setting(''customer.capture'', true); v_result jsonb;'
      || E'\nbegin\n'
      || case when v_crm then E'  perform set_config(''customer.book'', ''v2'', true);\n' else '' end
      || case when r.proname = 'crm_walkin_submit' then E'  perform set_config(''customer.capture'', ''off'', true);\n' else '' end
      || format(E'  v_result := %s;\n', v_call)
      || case when v_crm then E'  perform set_config(''customer.book'', coalesce(v_book, ''''), true);\n' else '' end
      || case when v_mask then format(E'  return customer.mask_out(v_result, customer.typed_phones(array[%s]::text[]));\n', v_keep)
              else E'  return v_result;\n' end
      || 'end';
    execute format('create or replace function public.%I(%s) returns jsonb language plpgsql %s security definer set search_path = '''' as %L',
                   r.proname, r.args, case when r.provolatile = 'v' then 'volatile' else 'stable' end, v_body);
    execute format('revoke all on function public.%I(%s) from public, anon', r.proname, r.idargs);
    if not r.v2_wrapper then
      for g in select distinct a.grantee::regrole::text as grantee from pg_proc p, aclexplode(p.proacl) a
                where p.proname = v_inner and p.pronamespace = 'public'::regnamespace
                  and a.privilege_type = 'EXECUTE' and a.grantee <> 0 and a.grantee <> p.proowner loop
        execute format('grant execute on function public.%I(%s) to %s', r.proname, r.idargs, g.grantee);
      end loop;
      execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', v_inner, r.idargs);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Hardening: a definer function without a fixed search_path.
-- ---------------------------------------------------------------------------
alter function public.notify_fms_stage_assignment() set search_path = public;

notify pgrst, 'reload schema';
