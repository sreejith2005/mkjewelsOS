-- 0560 CRM V2 isolation (owner brief 2026-12-15, docs/architecture/crm-v2-isolation.md).
--
-- CRM V2 runs as an independent customer database while the project manager
-- validates it. One server-side setting per tenant decides how CRM V2 relates
-- to the main client database (CRM V1):
--   isolated (default, active now): CRM V2 reads and writes only CRM V2.
--     No main-database lookup, autofill, suggestion, existence note, profile
--     link, history or report figure reaches a CRM V2 screen, form or FMS.
--   linked (future, off): the behaviour before 0560: authorized main-database
--     lookups from CRM V2 (walk-in search, main-database note, form autofill
--     fallback, dashboards counting the main database before the switch day).
--   unified (future): reserved for the merged database; it cannot be chosen.
-- The mode only controls lookups and reads. Changing it moves no record, so a
-- switch either way keeps every CRM V2 customer, visit, form and FMS entry.
-- Only a Super Admin changes it, with a reason; every change is versioned,
-- kept in customer.integration_history and audit_logs.
--
-- Also in this migration:
--   * Forms Library / FMS forms look customers up in CRM V2
--     (crm_form_lookup, crm_form_verify_lookup, crm_form_verify).
--   * Walk-ins: the CRM who registers a visit (when in the branch's CRM pool)
--     is its assigned CRM; every CRM of the branch sees the branch's pending
--     visits, including ones left from earlier days; crm_walkin_take_over
--     moves a pending visit to the caller (draft kept, audited); a returning
--     CRM V2 customer's visit is prefilled with stable profile details only;
--     the visit time is the registration time unless the form gives one.
--   * Form capture into CRM V2 runs through customer.v2_capture_submission,
--     which can be retried safely (one interaction per submission); a number
--     that cannot be read is logged as skipped, never silently dropped; a
--     phone question about an employee, emergency contact or supplier is not
--     the customer's number.
--   * A Super Admin dry run of the CRM V2 store and an archive (store mark
--     v2_archive) that empties CRM V2 for a fresh start, with restore. The
--     archive is not run by this migration.
-- Every function changed here keeps its masking, counting and refusal
-- wrappers (0557, 0558): only __v2 / __unmasked bodies are replaced.

set search_path = '';

-- ---------------------------------------------------------------------------
-- 1. The integration mode.
-- ---------------------------------------------------------------------------
create table customer.integration_settings (
  tenant_id uuid primary key references public.tenants(id),
  mode text not null default 'isolated' check (mode in ('isolated', 'linked', 'unified')),
  version integer not null default 1,
  changed_by uuid references public.user_profiles(id),
  changed_at timestamptz not null default now(),
  reason text
);
create table customer.integration_history (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id),
  from_mode text not null,
  to_mode text not null,
  version integer not null,
  changed_by uuid references public.user_profiles(id),
  changed_at timestamptz not null default now(),
  reason text not null
);
alter table customer.integration_settings enable row level security;
alter table customer.integration_history enable row level security;
revoke all on customer.integration_settings, customer.integration_history from public, anon, authenticated, service_role;

create function customer.integration_mode(p_tenant uuid default null) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.mode from customer.integration_settings s where s.tenant_id = coalesce(p_tenant, public.current_tenant_id())), 'isolated');
$$;
revoke all on function customer.integration_mode(uuid) from public, anon, authenticated, service_role;

-- What CRM V2 screens need to know (the mode; who changed it only for a Super Admin).
create function public.settings_crm_integration_mode() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile(); s customer.integration_settings; v_super boolean;
begin
  if v_me.id is null or not public.current_profile_is_active() then raise exception 'Sign in again' using errcode = '42501'; end if;
  if not public.has_permission('crm.view') and v_me.user_role <> 'super_admin' then
    raise exception 'Section access denied' using errcode = '42501';
  end if;
  select * into s from customer.integration_settings where tenant_id = v_me.tenant_id;
  v_super := v_me.user_role = 'super_admin';
  return jsonb_build_object('mode', coalesce(s.mode, 'isolated'), 'can_change', v_super)
    || case when v_super then jsonb_build_object('version', coalesce(s.version, 0), 'changed_at', s.changed_at, 'reason', s.reason,
         'changed_by', (select employee_name from public.user_profiles where id = s.changed_by),
         'history', coalesce((select jsonb_agg(jsonb_build_object('from', h.from_mode, 'to', h.to_mode, 'version', h.version, 'at', h.changed_at,
                       'reason', h.reason, 'by', (select employee_name from public.user_profiles where id = h.changed_by)) order by h.changed_at desc)
                       from (select * from customer.integration_history where tenant_id = v_me.tenant_id order by changed_at desc limit 20) h), '[]'::jsonb))
       else '{}'::jsonb end;
end $$;

create function public.settings_crm_integration_mode_set(p_mode text, p_reason text, p_expected_version integer) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile(); s customer.integration_settings; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_me.id is null or not public.current_profile_is_active() or v_me.user_role <> 'super_admin' then
    raise exception 'Only a Super Admin can change how CRM V2 connects to the main client database' using errcode = '42501';
  end if;
  if p_mode = 'unified' then
    raise exception 'UNIFIED is not available until the CRM V1 and CRM V2 merge has been completed and checked' using errcode = '22023';
  end if;
  if p_mode is null or p_mode not in ('isolated', 'linked') then raise exception 'Choose isolated or linked' using errcode = '22023'; end if;
  if length(v_reason) < 5 or length(v_reason) > 300 then raise exception 'Say why (5 to 300 characters)' using errcode = '22023'; end if;
  insert into customer.integration_settings (tenant_id, mode, version) values (v_me.tenant_id, 'isolated', 0) on conflict (tenant_id) do nothing;
  select * into s from customer.integration_settings where tenant_id = v_me.tenant_id for update;
  if p_expected_version is distinct from s.version then
    raise exception 'The setting was changed by someone else. Reload and try again.' using errcode = '40001';
  end if;
  if s.mode = p_mode then return public.settings_crm_integration_mode(); end if;
  insert into customer.integration_history (tenant_id, from_mode, to_mode, version, changed_by, reason)
  values (v_me.tenant_id, s.mode, p_mode, s.version + 1, v_me.id, v_reason);
  update customer.integration_settings set mode = p_mode, version = s.version + 1, changed_by = v_me.id, changed_at = now(), reason = v_reason
   where tenant_id = v_me.tenant_id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, old_value, new_value)
  values (v_me.tenant_id, v_me.id, 'crm_integration_mode_changed', 'crm', jsonb_build_object('mode', s.mode, 'version', s.version),
          jsonb_build_object('mode', p_mode, 'version', s.version + 1, 'reason', v_reason));
  return public.settings_crm_integration_mode();
end $$;
revoke all on function public.settings_crm_integration_mode(), public.settings_crm_integration_mode_set(text, text, integer) from public, anon;
grant execute on function public.settings_crm_integration_mode(), public.settings_crm_integration_mode_set(text, text, integer) to authenticated;

-- Dashboards, Not bought and Purchase shifted: the main database counts before the switch day only when linked.
create or replace function customer.crm_v2_from(p_tenant uuid default null) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case when customer.integration_mode(p_tenant) = 'linked' then coalesce((select v2_from from customer.store_switch), now())
              else '-infinity'::timestamptz end;
$$;

-- Add walk-in for someone found in the lookup with a masked number: a CRM V2 customer only, unless linked.
create or replace function customer.unmask_walkin_request(p_request jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c customer.clients_all;
begin
  if not customer.is_masked(p_request ->> 'phone') then return p_request; end if;
  c := customer.client_by_code(p_request ->> 'client_code');
  if c.id is null or (c.book <> 'v2' and customer.integration_mode() <> 'linked') then
    raise exception 'Type the client''s full mobile number' using errcode = '22023';
  end if;
  perform customer.note_reveal(c, 'walkin_register');
  return p_request || jsonb_build_object('phone', customer.unmask_for_client(c.id, p_request ->> 'phone'));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Forms Library and FMS forms look customers up in CRM V2.
-- ---------------------------------------------------------------------------
create function public.crm_form_lookup__v2(p_phone text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_result jsonb;
begin
  v_result := public.customer_form_lookup__unmasked(p_phone);
  if v_result is not null then
    -- The CRM V2 customer's Client ID, so the form can open their Client 360.
    return v_result || jsonb_strip_nulls(jsonb_build_object('client_code', (
      select k.client_code from customer.client_phones p join customer.clients k on k.id = p.client_id
       where p.tenant_id = public.current_tenant_id() and p.phone = customer.normalize_phone(p_phone) and p.is_valid
         and k.merged_into_client_id is null and k.archived_at is null and customer.franchise_visible(k.franchise_group_id)
       order by k.last_contacted_at desc nulls last, k.created_at desc limit 1)));
  end if;
  if customer.integration_mode() = 'linked' then
    perform set_config('customer.book', 'main', true);
    v_result := public.customer_form_lookup__unmasked(p_phone);
    perform set_config('customer.book', 'v2', true);
  end if;
  return v_result;
end $$;

create function public.crm_form_verify_lookup__v2(p_phone text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_result jsonb;
begin
  v_result := public.customer_verify_lookup__unmasked(p_phone);
  if coalesce(jsonb_array_length(v_result), 0) = 0 and customer.integration_mode() = 'linked' then
    perform set_config('customer.book', 'main', true);
    v_result := public.customer_verify_lookup__unmasked(p_phone);
    perform set_config('customer.book', 'v2', true);
  end if;
  return v_result;
end $$;

create function public.crm_form_verify__v2(p_client_id uuid, p_phone text, p_outcome text, p_fields text[] default '{}', p_note text default null,
                                           p_form_template_id uuid default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_book text; v_result jsonb;
begin
  select c.book into v_book from customer.clients_all c where c.id = p_client_id and c.tenant_id = public.current_tenant_id();
  if v_book is null or (v_book <> 'v2' and not (v_book = 'main' and customer.integration_mode() = 'linked')) then
    raise exception 'Client not found' using errcode = 'P0002';
  end if;
  perform set_config('customer.book', v_book, true);
  v_result := public.customer_verify__unmasked(p_client_id, customer.unmask_for_client(p_client_id, p_phone), p_outcome, p_fields, p_note, p_form_template_id);
  perform set_config('customer.book', 'v2', true);
  return v_result;
end $$;
revoke all on function public.crm_form_lookup__v2(text), public.crm_form_verify_lookup__v2(text),
  public.crm_form_verify__v2(uuid, text, text, text[], text, uuid) from public, anon, authenticated, service_role;

-- The CRM V2 entry points for forms, with the 0557/0558 wrapper: count, keep refusals, mask.
do $$
declare r record; v_body text;
begin
  for r in select * from (values
      ('crm_form_lookup', 'p_phone text', '$1', 'array[$1]'),
      ('crm_form_verify_lookup', 'p_phone text', '$1', 'array[$1]'),
      ('crm_form_verify', 'p_client_id uuid, p_phone text, p_outcome text, p_fields text[] default ''{}'', p_note text default null, p_form_template_id uuid default null',
       '$1, $2, $3, $4, $5, $6', 'array[$2, $3, $5]')) as x(name, args, call, keep) loop
    v_body := 'declare v_book text := current_setting(''customer.book'', true); v_result jsonb;'
      || E'\nbegin\n  perform set_config(''customer.book'', ''v2'', true);\n  begin\n'
      || format(E'    perform customer.count_access(%L);\n    v_result := public.%I(%s);\n', r.name, r.name || '__v2', r.call)
      || E'  exception when insufficient_privilege or sqlstate ''53400'' then\n    perform set_config(''customer.book'', coalesce(v_book, ''''), true);\n'
      || format(E'    return customer.refuse(%L, sqlstate, sqlerrm);\n  end;\n', r.name)
      || E'  perform set_config(''customer.book'', coalesce(v_book, ''''), true);\n'
      || format(E'  return customer.mask_out(v_result, customer.typed_phones(%s::text[]));\nend', r.keep);
    execute format('create function public.%I(%s) returns jsonb language plpgsql volatile security definer set search_path = '''' as %L', r.name, r.args, v_body);
    execute format('revoke all on function public.%I from public, anon', r.name);
    execute format('grant execute on function public.%I to authenticated', r.name);
  end loop;
end $$;

create or replace function customer.access_kind(p_function text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_function in ('customer_list', 'customer_table', 'customer_table_values', 'customer_form_lookup', 'customer_verify_lookup',
                        'customer_search_data_counts', 'customer_search_data_suggest', 'customer_search_suggest', 'customer_search_why',
                        'customer_search_data_why', 'crm_v2_clients', 'crm_v2_customer_list', 'crm_v2_walkin_lookup', 'crm_v2_find_by_phone',
                        'crm_gift_lookup', 'customer_search', 'crm_form_lookup', 'crm_form_verify_lookup') then 'search'
    when p_function in ('customer_get_client_page', 'customer_get_profile', 'customer_get_interaction_page', 'crm_v2_client_360') then 'profile'
  end;
$$;

create or replace function customer.mask_exempt() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'crm_walkin_entry', 'crm_walkin_save_draft', 'crm_walkin_submit', 'crm_walkin_take_over', 'customer_reveal_phone',
    'customer_dup_ai_start', 'customer_dup_ai_finish',
    'customer_std_ai_start', 'customer_std_ai_finish', 'customer_std_ai_edit', 'customer_std_ai_review',
    'customer_std_ai_auto', 'customer_std_ai_progress', 'customer_std_ai_suggestions', 'customer_std_ai_suggestion_ids'];
$$;

-- ---------------------------------------------------------------------------
-- 3. Walk-ins: the branch's CRMs, taking over a visit, returning customers.
-- ---------------------------------------------------------------------------
-- A CRM of the visit's branch: their own branch, the branch's CRM pool, or a branch they manage.
create function customer.walkin_branch_crm(q customer.walkin_queue, p_actor public.user_profiles) returns boolean
language sql stable security definer set search_path = '' as $$
  select q.tenant_id = p_actor.tenant_id and (
       q.branch_id = p_actor.branch_id
    or exists (select 1 from customer.crm_branch_pool_users(q.branch_id) u where u.user_id = p_actor.id)
    or (public.has_permission('crm.manage_queue') and q.branch_id = any (customer.crm_manage_branches(p_actor.id))));
$$;
revoke all on function customer.walkin_branch_crm(customer.walkin_queue, public.user_profiles) from public, anon, authenticated, service_role;

alter table customer.walkin_queue_events drop constraint walkin_queue_events_kind_check;
alter table customer.walkin_queue_events add constraint walkin_queue_events_kind_check
  check (kind in ('registered', 'assigned', 'reassigned', 'taken_over', 'completed', 'cancelled'));

-- A returning CRM V2 customer: their stable profile details (never the last visit's answers).
create function customer.walkin_prefill(q customer.walkin_queue) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform set_config('customer.book', 'v2', true);
  begin
    v_result := public.customer_form_lookup__unmasked(q.phone);
  exception when others then v_result := null;
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return v_result;
end $$;
revoke all on function customer.walkin_prefill(customer.walkin_queue) from public, anon, authenticated, service_role;

-- Continue a colleague's visit: the caller becomes its CRM; answers, registration time and registrant stay.
create function public.crm_walkin_take_over(p_queue_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_book text := current_setting('customer.book', true); v_actor public.user_profiles; q customer.walkin_queue;
begin
  perform set_config('customer.book', 'v2', true);
  perform customer.crm_assert_view();
  if not public.has_permission('crm.walkin') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_actor := public.current_profile();
  select * into q from customer.walkin_queue where id = p_queue_id and tenant_id = v_actor.tenant_id for update;
  if q.id is null or not customer.walkin_branch_crm(q, v_actor) then raise exception 'Queue entry not found' using errcode = 'P0002'; end if;
  if q.status <> 'pending' then raise exception 'Only a waiting visit can be taken over' using errcode = '22023'; end if;
  if q.assigned_user_id is distinct from v_actor.id then
    insert into customer.walkin_queue_events (tenant_id, queue_id, kind, from_user_id, from_name, to_user_id, to_name, actor_user_id, note)
    values (q.tenant_id, q.id, 'taken_over', q.assigned_user_id, q.assigned_name, v_actor.id, v_actor.employee_name, v_actor.id, null);
    update customer.walkin_queue set assigned_user_id = v_actor.id, assigned_name = v_actor.employee_name, updated_at = now()
     where id = q.id returning * into q;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (q.tenant_id, v_actor.id, 'crm_walkin_taken_over', 'crm', q.id, jsonb_build_object('assigned_user_id', v_actor.id));
  end if;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return customer.walkin_entry_json(q);
end $$;
revoke all on function public.crm_walkin_take_over(uuid) from public, anon;
grant execute on function public.crm_walkin_take_over(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Form capture into CRM V2: retryable, one interaction per submission.
-- ---------------------------------------------------------------------------
alter table customer.v2_capture_log drop constraint if exists v2_capture_log_result_check;
alter table customer.v2_capture_log add constraint v2_capture_log_result_check check (result in ('captured', 'failed', 'skipped'));
create index if not exists v2_capture_log_submission_idx on customer.v2_capture_log (form_submission_id, at desc);

-- A phone question about someone other than the customer is not the customer's number.
create or replace function customer.is_client_phone_question(p_type text, p_label text, p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_type = 'phone' then customer.question_words(p_label) !~ '(billing|reference|referral|employee|staff|emergency|supplier|vendor|karigar|salesperson)'
    when p_type = 'text' then customer.question_words(p_label) = any (customer.client_phone_wording())
                           or customer.question_words(p_key) = any (customer.client_phone_wording())
    else false end;
$$;

create function customer.v2_capture_submission(p_submission_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  s public.form_submissions;
  v_book text := current_setting('customer.book', true);
  v_franchise text := current_setting('customer.current_franchise', true);
  v_phone_key text; v_name_key text; v_raw text; v_phone text; v_name text;
  v_branch public.branches; v_template_name text; v_source text := 'app_form'; v_fms_instance uuid;
  v_client uuid; v_interaction uuid; v_at timestamptz;
begin
  select * into s from public.form_submissions where id = p_submission_id;
  if s.id is null or s.form_template_id is null then return jsonb_build_object('result', 'none'); end if;
  select ff.field_key into v_phone_key from public.form_fields ff
   where ff.form_template_id = s.form_template_id and customer.is_client_phone_question(ff.field_type, ff.field_name, ff.field_key)
   order by ff.sort_order, ff.created_at limit 1;
  if v_phone_key is null then return jsonb_build_object('result', 'none'); end if;
  v_raw := nullif(btrim(s.data ->> v_phone_key), '');
  if v_raw is null then return jsonb_build_object('result', 'none'); end if;
  v_phone := customer.normalize_phone(v_raw);
  if v_phone is null then
    -- Never the number itself in the log.
    insert into customer.v2_capture_log (tenant_id, form_submission_id, form_template_id, result, error)
    values (s.tenant_id, s.id, s.form_template_id, 'skipped', 'The customer number in the form could not be read');
    return jsonb_build_object('result', 'skipped');
  end if;
  v_at := coalesce(s.submitted_at, now());

  perform set_config('customer.book', 'v2', true);
  select ff.field_key into v_name_key from public.form_fields ff
   where ff.form_template_id = s.form_template_id and customer.is_client_name_question(ff.field_type, ff.field_name, ff.field_key)
   order by ff.sort_order, ff.created_at limit 1;
  v_name := nullif(btrim(s.data ->> v_name_key), '');
  select * into v_branch from public.branches where id = s.branch_id;
  select t.name into v_template_name from public.form_templates t where t.id = s.form_template_id;
  if s.linked_module in ('fms_stage', 'fms_entry') then
    v_source := 'app_fms';
    if s.linked_module = 'fms_stage' then
      select st.fms_instance_id into v_fms_instance from public.fms_instance_stages st where st.id = s.linked_record_id;
    end if;
  end if;
  perform set_config('customer.current_franchise', coalesce(v_branch.franchise_group_id::text, ''), true);
  v_client := customer.find_or_create_client(s.tenant_id, v_phone, v_name, v_source, v_at, '{}'::text[], null, s.submitted_by, null);
  perform set_config('customer.current_franchise', coalesce(v_franchise, ''), true);
  select coalesce(c.merged_into_client_id, c.id) into v_client from customer.clients c where c.id = v_client;
  -- record_interaction returns the existing interaction for the same source and submission, so a retry adds nothing.
  v_interaction := customer.record_interaction(v_client, jsonb_strip_nulls(jsonb_build_object(
    'occurred_at', v_at, 'channel', 'not_recorded', 'direction', 'not_recorded', 'purpose', 'other',
    'source', v_source, 'external_ref', s.id::text, 'branch_id', s.branch_id, 'store_name', v_branch.name,
    'staff_user_id', s.submitted_by, 'process_name', v_template_name, 'fms_instance_id', v_fms_instance)));
  update customer.interactions set has_interaction_form = true where id = v_interaction;
  perform customer.refresh_client_stats(v_client);
  insert into customer.v2_capture_log (tenant_id, form_submission_id, form_template_id, result, client_id, interaction_id)
  values (s.tenant_id, s.id, s.form_template_id, 'captured', v_client, v_interaction);
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return jsonb_build_object('result', 'captured', 'client_id', v_client, 'interaction_id', v_interaction);
end $$;
revoke all on function customer.v2_capture_submission(uuid) from public, anon, authenticated, service_role;

create or replace function customer.v2_capture_form() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.form_template_id is null or current_setting('customer.capture', true) is not distinct from 'off' then return null; end if;
  begin
    perform customer.v2_capture_submission(new.id);
  exception when others then
    -- The form is saved either way; the failure is listed in Settings and can be retried.
    insert into customer.v2_capture_log (tenant_id, form_submission_id, form_template_id, result, error)
    values (new.tenant_id, new.id, new.form_template_id, 'failed', left(sqlerrm, 500));
  end;
  return null;
end $$;

-- Settings > Customer data security: forms whose customer was not captured, and a retry.
create function public.settings_customer_capture_problems(p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.assert_security_admin();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('submission_id', l.form_submission_id, 'form', t.name, 'at', l.at, 'result', l.result, 'error', l.error) order by l.at desc)
      from (select distinct on (form_submission_id) * from customer.v2_capture_log
             where tenant_id = v_me.tenant_id order by form_submission_id, at desc, id desc) l
      left join public.form_templates t on t.id = l.form_template_id
     where l.result in ('failed', 'skipped')
     limit least(greatest(coalesce(p_limit, 50), 1), 200)), '[]'::jsonb);
end $$;

create function public.settings_customer_capture_retry(p_submission_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.assert_security_admin(); s public.form_submissions; v_result jsonb;
begin
  select * into s from public.form_submissions where id = p_submission_id and tenant_id = v_me.tenant_id;
  if s.id is null then raise exception 'Form submission not found' using errcode = 'P0002'; end if;
  begin
    v_result := customer.v2_capture_submission(s.id);
  exception when others then
    insert into customer.v2_capture_log (tenant_id, form_submission_id, form_template_id, result, error)
    values (s.tenant_id, s.id, s.form_template_id, 'failed', left(sqlerrm, 500));
    v_result := jsonb_build_object('result', 'failed', 'error', left(sqlerrm, 300));
  end;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'customer_capture_retried', 'settings', s.id, jsonb_build_object('result', v_result ->> 'result'));
  return v_result - 'client_id' - 'interaction_id';
end $$;
revoke all on function public.settings_customer_capture_problems(integer), public.settings_customer_capture_retry(uuid) from public, anon;
grant execute on function public.settings_customer_capture_problems(integer), public.settings_customer_capture_retry(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. CRM V2 fresh start: a dry run, an archive (store mark v2_archive) and a restore.
-- ---------------------------------------------------------------------------
do $$ declare r record; begin
  for r in select c.conrelid::regclass as rel, c.conname from pg_constraint c
            where c.connamespace = 'customer'::regnamespace and c.contype = 'c'
              and pg_get_constraintdef(c.oid) = 'CHECK ((book = ANY (ARRAY[''main''::text, ''v2''::text])))'
              and c.conrelid <> 'customer.phone_reveals'::regclass loop
    execute format('alter table %s drop constraint %I', r.rel, r.conname);
    -- Existing rows are 'main' or 'v2' already: NOT VALID skips rereading them.
    execute format('alter table %s add constraint %I check (book in (''main'', ''v2'', ''v2_archive'')) not valid', r.rel, r.conname);
  end loop;
end $$;

create table customer.v2_archive_batches (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id),
  action text not null check (action in ('archive', 'restore')),
  counts jsonb not null,
  reason text not null,
  done_by uuid not null references public.user_profiles(id),
  done_at timestamptz not null default now()
);
alter table customer.v2_archive_batches enable row level security;
revoke all on customer.v2_archive_batches from public, anon, authenticated, service_role;

-- The customer tables that carry a store mark (phone_reveals is a log and keeps its own).
create function customer.store_tables() returns text[]
language sql stable set search_path = '' as $$
  select array_agg(c.relname::text order by c.relname = 'clients_all', c.relname)
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'book' and not a.attisdropped
   where c.relnamespace = 'customer'::regnamespace and c.relkind = 'r' and c.relname <> 'phone_reveals'
     and exists (select 1 from pg_attribute t where t.attrelid = c.oid and t.attname = 'tenant_id' and not t.attisdropped);
$$;
revoke all on function customer.store_tables() from public, anon, authenticated, service_role;

create function customer.store_counts(p_tenant uuid, p_book text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_table text; v_n bigint; v_out jsonb := '{}'::jsonb;
begin
  foreach v_table in array customer.store_tables() loop
    execute format('select count(*) from customer.%I where tenant_id = $1 and book = $2', v_table) into v_n using p_tenant, p_book;
    v_out := v_out || jsonb_build_object(regexp_replace(v_table, '_all$', ''), v_n);
  end loop;
  return v_out;
end $$;
revoke all on function customer.store_counts(uuid, text) from public, anon, authenticated, service_role;

create function public.settings_crm_v2_store(p_action text default 'inventory', p_confirm text default null, p_reason text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles := public.current_profile();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_table text; v_conflicts integer; v_cancelled integer := 0; v_counts jsonb;
begin
  if v_me.id is null or not public.current_profile_is_active() or v_me.user_role <> 'super_admin' then
    raise exception 'Only a Super Admin can see or reset the CRM V2 store' using errcode = '42501';
  end if;
  if p_action not in ('inventory', 'archive', 'restore') then raise exception 'Unknown action' using errcode = '22023'; end if;

  if p_action = 'archive' then
    if p_confirm is distinct from 'ARCHIVE CRM V2' then raise exception 'Type ARCHIVE CRM V2 to confirm' using errcode = '22023'; end if;
    if length(v_reason) < 5 then raise exception 'Say why (5 to 300 characters)' using errcode = '22023'; end if;
    v_counts := customer.store_counts(v_me.tenant_id, 'v2');
    foreach v_table in array customer.store_tables() loop
      execute format('update customer.%I set book = ''v2_archive'' where tenant_id = $1 and book = ''v2''', v_table) using v_me.tenant_id;
    end loop;
    with c as (
      update customer.walkin_queue set status = 'cancelled', cancelled_at = now(), cancelled_by = v_me.id,
             cancel_reason = 'CRM V2 fresh start', updated_at = now()
       where tenant_id = v_me.tenant_id and status = 'pending' returning id, tenant_id, assigned_user_id, assigned_name)
    insert into customer.walkin_queue_events (tenant_id, queue_id, kind, from_user_id, from_name, actor_user_id, note)
    select tenant_id, id, 'cancelled', assigned_user_id, assigned_name, v_me.id, 'CRM V2 fresh start' from c;
    get diagnostics v_cancelled = row_count;
    v_counts := v_counts || jsonb_build_object('pending_visits_cancelled', v_cancelled);
    insert into customer.v2_archive_batches (tenant_id, action, counts, reason, done_by) values (v_me.tenant_id, 'archive', v_counts, v_reason, v_me.id);
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
    values (v_me.tenant_id, v_me.id, 'crm_v2_store_archived', 'crm', jsonb_build_object('counts', v_counts, 'reason', v_reason));
  elsif p_action = 'restore' then
    if p_confirm is distinct from 'RESTORE CRM V2' then raise exception 'Type RESTORE CRM V2 to confirm' using errcode = '22023'; end if;
    if length(v_reason) < 5 then raise exception 'Say why (5 to 300 characters)' using errcode = '22023'; end if;
    -- A number captured again since the archive would be one customer twice: those are left for the merge review.
    select count(*) into v_conflicts from customer.client_phones_all a
     where a.tenant_id = v_me.tenant_id and a.book = 'v2_archive'
       and exists (select 1 from customer.client_phones_all b where b.tenant_id = a.tenant_id and b.book = 'v2' and b.phone = a.phone);
    if v_conflicts > 0 then
      raise exception '% archived numbers were captured again in CRM V2 since the archive; restore would duplicate them. They need the merge review.', v_conflicts
        using errcode = '23505';
    end if;
    v_counts := customer.store_counts(v_me.tenant_id, 'v2_archive');
    foreach v_table in array customer.store_tables() loop
      execute format('update customer.%I set book = ''v2'' where tenant_id = $1 and book = ''v2_archive''', v_table) using v_me.tenant_id;
    end loop;
    insert into customer.v2_archive_batches (tenant_id, action, counts, reason, done_by) values (v_me.tenant_id, 'restore', v_counts, v_reason, v_me.id);
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
    values (v_me.tenant_id, v_me.id, 'crm_v2_store_restored', 'crm', jsonb_build_object('counts', v_counts, 'reason', v_reason));
  end if;

  return jsonb_build_object(
    'mode', customer.integration_mode(v_me.tenant_id),
    'v2', customer.store_counts(v_me.tenant_id, 'v2'),
    'archived', customer.store_counts(v_me.tenant_id, 'v2_archive'),
    'v2_by_source', coalesce((select jsonb_object_agg(coalesce(src, 'unknown'), n) from (
        select c.first_source as src, count(*) as n from customer.clients_all c
         where c.tenant_id = v_me.tenant_id and c.book = 'v2' group by c.first_source) x), '{}'::jsonb),
    'moved_from_main_by_0536', (select count(distinct j.to_client) from customer.v2_move_journal j
                                  join customer.clients_all c on c.id = j.to_client where c.tenant_id = v_me.tenant_id),
    'pending_visits', (select count(*) from customer.walkin_queue q where q.tenant_id = v_me.tenant_id and q.status = 'pending'),
    'pending_visits_older_than_today', (select count(*) from customer.walkin_queue q where q.tenant_id = v_me.tenant_id and q.status = 'pending'
                                          and q.business_day < customer.india_today()),
    'referrals_with_v2_customers', (select count(*) from customer.referrals x join customer.clients_all c on c.id = x.referral_client_id
                                      where x.tenant_id = v_me.tenant_id and c.book = 'v2'),
    'gift_entries_with_v2_customers', (select count(*) from customer.gift_entries g join customer.clients_all c on c.id = g.client_id
                                         where g.tenant_id = v_me.tenant_id and c.book = 'v2'),
    'capture_log', coalesce((select jsonb_object_agg(result, n) from (select result, count(*) as n from customer.v2_capture_log
                                where tenant_id = v_me.tenant_id group by result) x), '{}'::jsonb),
    'batches', coalesce((select jsonb_agg(jsonb_build_object('action', b.action, 'at', b.done_at, 'reason', b.reason, 'counts', b.counts,
                           'by', (select employee_name from public.user_profiles where id = b.done_by)) order by b.done_at desc)
                           from customer.v2_archive_batches b where b.tenant_id = v_me.tenant_id), '[]'::jsonb));
end $$;
revoke all on function public.settings_crm_v2_store(text, text, text) from public, anon;
grant execute on function public.settings_crm_v2_store(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Existing CRM V2 bodies, changed (generated from their current definitions).
-- ---------------------------------------------------------------------------

-- Walk-in lookup: CRM V2 only unless linked (0560).
CREATE OR REPLACE FUNCTION public.crm_v2_walkin_lookup__unmasked(p_q text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_q text := btrim(coalesce(p_q, ''));
  v_digits text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
  v_number boolean := btrim(coalesce(p_q, '')) !~ '[[:alpha:]]';
  v_book text := current_setting('customer.book', true);
  v_linked boolean := customer.integration_mode() = 'linked';
  v_main_ok boolean := customer.integration_mode() = 'linked' and public.has_permission('customers.lookup_main');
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
  if v_linked and jsonb_array_length(v_v2) < 3 and (v_main_ok or v_typed is not null) then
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

-- Main-database note: only when linked (0560).
CREATE OR REPLACE FUNCTION public.crm_v2_main_matches__unmasked(p_phone text DEFAULT NULL::text, p_client_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_phones text[];
  v_book text := current_setting('customer.book', true);
  v_result jsonb;
begin
  -- Isolated: CRM V2 does not say whether a number is in the main database (0560).
  if customer.integration_mode(v_tenant) <> 'linked' then return '[]'::jsonb; end if;
  if nullif(btrim(coalesce(p_client_code, '')), '') is not null then
    select array_agg(distinct p.phone) into v_phones
      from customer.clients_all c join customer.client_phones_all p on p.client_id = c.id
     where c.tenant_id = v_tenant and c.book = 'v2' and c.client_code = upper(btrim(p_client_code))
       and customer.franchise_visible(c.franchise_group_id);
  else
    v_phones := array_remove(array[customer.normalize_phone(p_phone)], null);
  end if;
  if v_phones is null or cardinality(v_phones) = 0 then return '[]'::jsonb; end if;
  perform set_config('customer.book', 'main', true);
  v_result := coalesce((
    select jsonb_agg(jsonb_build_object('client_code', c.client_code, 'name', c.primary_name,
                                        'franchise', (select g.name from public.franchise_groups g where g.id = c.franchise_group_id))
                     order by c.client_code)
      from (select distinct c.id, c.client_code, c.primary_name, c.franchise_group_id
              from customer.client_phones p join customer.clients c on c.id = p.client_id
             where p.tenant_id = v_tenant and p.phone = any (v_phones) and c.merged_into_client_id is null
               and customer.franchise_visible(c.franchise_group_id)
             limit 10) c), '[]'::jsonb);
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return v_result;
end $function$;

-- Referrals: CRM V2 customers only unless linked (0560).
CREATE OR REPLACE FUNCTION public.crm_referrals__v2(p_filters jsonb DEFAULT '{}'::jsonb, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid; v_view uuid[];
  v_q text := nullif(btrim(coalesce(f ->> 'q', '')), '');
  v_digits text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total bigint; v_rows jsonb;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.referrals') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.crm_filter_view(f);
  v_digits := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  with rows as (
    select x.*, g.client_code as giver_code, g.primary_name as giver_name, c.client_code as referral_code, c.primary_name as referral_current_name,
           c.first_purchase_at, b.name as branch_name
      from customer.referrals x
      join customer.clients_all g on g.id = x.giver_client_id
      join customer.clients_all c on c.id = x.referral_client_id
      left join public.branches b on b.id = x.branch_id
     where x.tenant_id = v_tenant and (v_view is null or x.franchise_group_id = any (v_view))
       and (customer.integration_mode(v_tenant) = 'linked' or (g.book = 'v2' and c.book = 'v2'))
       and (v_q is null or x.referral_name_captured ilike '%' || v_q || '%' or g.primary_name ilike '%' || v_q || '%'
            or c.client_code = upper(v_q) or g.client_code = upper(v_q)
            or (v_digits is not null and length(v_digits) >= 4 and x.referral_phone like '%' || v_digits || '%')))
  select (select count(*) from rows),
         (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'created_at', created_at, 'giver_code', giver_code, 'giver_name', coalesce(giver_name_captured, giver_name),
                   'referral_code', referral_code, 'referral_name', referral_name_captured, 'phone', referral_phone, 'branch', branch_name,
                   'crm', crm_name, 'salesperson', salesperson_name, 'bought', first_purchase_at is not null and first_purchase_at > created_at) order by created_at desc), '[]')
            from (select * from rows order by created_at desc offset v_offset limit v_limit) p)
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $function$;

-- Gift entries: CRM V2 customers (or not yet linked, made since the switch) unless linked (0560).
CREATE OR REPLACE FUNCTION public.crm_gifts__v2(p_filters jsonb DEFAULT '{}'::jsonb, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tenant uuid; v_view uuid[];
  v_q text := nullif(btrim(coalesce(f ->> 'q', '')), '');
  v_digits text; v_from date; v_to date; v_branch uuid; v_sales uuid; v_unresolved boolean;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_out jsonb;
begin
  perform customer.crm_assert_gifts();
  v_tenant := public.current_tenant_id();
  v_view := customer.crm_filter_view(f);
  begin
    v_from := nullif(f ->> 'from', '')::date; v_to := nullif(f ->> 'to', '')::date;
    v_branch := nullif(f ->> 'branch_id', '')::uuid; v_sales := nullif(f ->> 'salesperson_user_id', '')::uuid;
    v_unresolved := coalesce((f ->> 'unresolved')::boolean, false);
  exception when others then raise exception 'Choose valid filters' using errcode = '22023';
  end;
  v_digits := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');
  with e as materialized (
    select g.* from customer.gift_entries g
     where g.tenant_id = v_tenant and (v_view is null or g.franchise_group_id = any (v_view))
       and (customer.integration_mode(v_tenant) = 'linked'
            or exists (select 1 from customer.clients_all k2 where k2.id = g.client_id and k2.book = 'v2')
            or (g.client_id is null and g.created_at >= coalesce((select v2_from from customer.store_switch), '-infinity'::timestamptz)))
       and (v_from is null or g.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata'))
       and (v_to is null or g.created_at < ((v_to + 1)::timestamp at time zone 'Asia/Kolkata'))
       and (v_branch is null or g.branch_id = v_branch) and (v_sales is null or g.salesperson_user_id = v_sales)
       and (not v_unresolved or g.client_id is null)
       and (v_q is null or g.client_name ilike '%' || v_q || '%' or g.entry_code = upper(v_q)
            or (v_digits is not null and length(v_digits) >= 4 and g.phone like '%' || v_digits || '%')
            or exists (select 1 from customer.gift_certificates c where c.entry_id = g.id and c.certificate_key = upper(regexp_replace(v_q, '\s+', '', 'g')))
            or exists (select 1 from customer.clients_all k where k.id = g.client_id and k.client_code = upper(v_q))))
  -- Each entry's amount counts once, however many certificates it has.
  select jsonb_build_object(
    'total', (select count(*) from e),
    'totals', (select jsonb_build_object('entries', count(*), 'certificates', coalesce(sum(gift_count), 0), 'amount', coalesce(sum(amount), 0),
                                         'unresolved', count(*) filter (where client_id is null)) from e),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('entry_code', g.entry_code, 'created_at', g.created_at, 'client_name', g.client_name, 'phone', g.phone,
               'client_code', k.client_code, 'salesperson', g.salesperson_name, 'branch', g.branch_name, 'amount', g.amount, 'gift_count', g.gift_count,
               'entered_by', g.entered_by_name,
               'certificates', (select jsonb_agg(c.certificate order by c.position) from customer.gift_certificates c where c.entry_id = g.id)) order by g.created_at desc), '[]')
      from (select * from e order by created_at desc offset v_offset limit v_limit) g
      left join customer.clients_all k on k.id = g.client_id))
    into v_out;
  return v_out;
end $function$;

-- Walk-in register: the registering CRM is the assigned CRM (0560).
CREATE OR REPLACE FUNCTION public.crm_walkin_register__v2(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r jsonb := coalesce(p_request, '{}'::jsonb);
  v_actor public.user_profiles;
  v_branch public.branches;
  v_name text := upper(regexp_replace(btrim(coalesce(r ->> 'client_name', '')), '\s+', ' ', 'g'));
  v_phone_raw text := btrim(coalesce(r ->> 'phone', ''));
  v_phone text;
  v_key uuid;
  v_origin uuid;
  v_confirm text := nullif(btrim(coalesce(r ->> 'confirmation_key', '')), '');
  v_day date := customer.india_today();
  v_same record;
  v_client uuid;
  v_assignee uuid;
  v_token_no integer;
  q customer.walkin_queue;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.walkin') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into v_actor from public.current_profile();
  begin
    v_key := (r ->> 'idempotency_key')::uuid;
    v_origin := nullif(r ->> 'origin_interaction_id', '')::uuid;
    select * into v_branch from public.branches where id = (r ->> 'branch_id')::uuid and tenant_id = v_actor.tenant_id and is_active;
  exception when others then raise exception 'Choose the branch' using errcode = '22023';
  end;
  if v_key is null then raise exception 'A request key is required' using errcode = '22023'; end if;

  -- A retry of a request already saved returns that entry.
  select * into q from customer.walkin_queue where tenant_id = v_actor.tenant_id and idempotency_key = v_key;
  if q.id is not null then
    return jsonb_build_object('result', 'registered', 'entry', customer.walkin_entry_json(q), 'repeated_request', true);
  end if;

  if v_branch.id is null then raise exception 'Choose the branch' using errcode = '22023'; end if;
  if not (v_branch.id = any (customer.crm_register_branches(v_actor.id))) then
    raise exception 'You cannot register walk-ins at this branch' using errcode = '42501';
  end if;
  if v_name = '' then raise exception 'Enter the client''s name' using errcode = '22023'; end if;
  v_phone := customer.normalize_phone(v_phone_raw);
  if v_phone is null then raise exception 'Enter a valid mobile number' using errcode = '22023'; end if;
  if v_origin is not null and not exists (select 1 from customer.interactions i join customer.clients c on c.id = i.client_id
                                           where i.id = v_origin and i.tenant_id = v_actor.tenant_id and customer.franchise_visible(c.franchise_group_id)) then
    raise exception 'The earlier visit was not found' using errcode = 'P0002';
  end if;

  -- One number on one day is registered by one transaction at a time; nothing wider is locked.
  perform pg_advisory_xact_lock(hashtextextended('crm_walkin|' || v_actor.tenant_id || '|' || v_phone || '|' || v_day, 0));
  select * into q from customer.walkin_queue where tenant_id = v_actor.tenant_id and idempotency_key = v_key;
  if q.id is not null then
    return jsonb_build_object('result', 'registered', 'entry', customer.walkin_entry_json(q), 'repeated_request', true);
  end if;

  select * into v_same from customer.walkin_same_day(v_actor.tenant_id, v_branch.franchise_group_id, v_phone, v_day);
  if jsonb_array_length(v_same.entries) > 0 then
    if v_confirm is distinct from v_same.fingerprint then
      return jsonb_build_object('result', case when v_confirm is null then 'needs_confirmation' else 'confirmation_expired' end,
                                'entries', v_same.entries, 'confirmation_key', v_same.fingerprint);
    end if;
  elsif v_confirm is not null then
    return jsonb_build_object('result', 'confirmation_expired', 'entries', '[]'::jsonb, 'confirmation_key', null);
  end if;

  v_client := customer.client_by_phone_in(v_actor.tenant_id, v_branch.franchise_group_id, v_phone);
  -- The CRM who registers the visit keeps it; others' registrations go round the CRMs on duty (0560).
  v_assignee := case when exists (select 1 from customer.crm_branch_pool_users(v_branch.id) u where u.user_id = v_actor.id) then v_actor.id
                     else customer.crm_next_assignee(v_actor.tenant_id, v_branch.id, v_day) end;

  perform pg_advisory_xact_lock(hashtextextended('crm_token|' || v_branch.id || '|' || v_day, 0));
  select coalesce(max(token_no), 0) + 1 into v_token_no from customer.walkin_queue where branch_id = v_branch.id and business_day = v_day;

  insert into customer.walkin_queue (tenant_id, franchise_group_id, branch_id, branch_name, business_day, token_no, token,
    client_name, phone, phone_as_entered, client_id, is_existing_client, assigned_user_id, assigned_name, idempotency_key,
    origin_interaction_id, registered_by, registered_by_name)
  values (v_actor.tenant_id, v_branch.franchise_group_id, v_branch.id, v_branch.name, v_day, v_token_no,
    coalesce(nullif(upper(v_branch.code), ''), upper(left(regexp_replace(v_branch.name, '[^A-Za-z]', '', 'g'), 3))) || '-' || lpad(v_token_no::text, 3, '0'),
    v_name, v_phone, v_phone_raw, v_client, v_client is not null, v_assignee,
    (select employee_name from public.user_profiles where id = v_assignee), v_key, v_origin, v_actor.id, v_actor.employee_name)
  returning * into q;

  insert into customer.walkin_queue_events (tenant_id, queue_id, kind, to_user_id, to_name, actor_user_id, note)
  values (q.tenant_id, q.id, 'registered', q.assigned_user_id, q.assigned_name, v_actor.id,
          case when jsonb_array_length(v_same.entries) > 0 then 'Separate same-day visit confirmed' end);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (q.tenant_id, v_actor.id, 'crm_walkin_registered', 'crm', q.id,
          jsonb_build_object('branch_id', q.branch_id, 'token', q.token, 'assigned_user_id', q.assigned_user_id,
                             'client_id', q.client_id, 'same_day_confirmed', jsonb_array_length(v_same.entries) > 0));
  return jsonb_build_object('result', 'registered', 'entry', customer.walkin_entry_json(q), 'repeated_request', false);
end $function$;

-- Walk-in queue: the branch's waiting visits and carried-over ones (0560).
CREATE OR REPLACE FUNCTION public.crm_walkin_queue__v2(p_filters jsonb DEFAULT '{}'::jsonb, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_actor public.user_profiles;
  v_scope text := coalesce(nullif(f ->> 'scope', ''), 'mine');
  v_status text := coalesce(nullif(f ->> 'status', ''), 'pending');
  v_branch uuid;
  v_day date;
  v_manage uuid[];
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_out jsonb;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.walkin') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into v_actor from public.current_profile();
  if v_scope not in ('mine', 'all') or v_status not in ('pending', 'completed', 'cancelled', 'all') then
    raise exception 'Unknown filter' using errcode = '22023';
  end if;
  begin
    v_branch := nullif(f ->> 'branch_id', '')::uuid;
    v_day := coalesce(nullif(f ->> 'day', '')::date, customer.india_today());
  exception when others then raise exception 'Choose valid filters' using errcode = '22023';
  end;
  v_manage := case when public.has_permission('crm.manage_queue') then customer.crm_manage_branches(v_actor.id) else '{}' end;

  with e as materialized (
    select q.* from customer.walkin_queue q
     where q.tenant_id = v_actor.tenant_id
       -- Waiting visits from earlier days stay in today's waiting list until they are completed (0560).
       and (q.business_day = v_day or (v_status = 'pending' and q.status = 'pending' and q.business_day < v_day and v_day = customer.india_today()))
       and (v_branch is null or q.branch_id = v_branch)
       and (q.assigned_user_id = v_actor.id or q.registered_by = v_actor.id
            or (q.assigned_user_id is null and q.branch_id = v_actor.branch_id)
            or (v_scope = 'all' and q.branch_id = any (v_manage))
            -- Every CRM of the branch sees its waiting visits, to take one over (0560).
            or (q.status = 'pending' and customer.walkin_branch_crm(q, v_actor)))),
       s as (select * from e where v_status = 'all' or status = v_status)
  select jsonb_build_object(
    'total', (select count(*) from s),
    'counts', (select jsonb_build_object('pending', count(*) filter (where status = 'pending'), 'completed', count(*) filter (where status = 'completed'),
                      'cancelled', count(*) filter (where status = 'cancelled'), 'unassigned', count(*) filter (where status = 'pending' and assigned_user_id is null)) from e),
    'rows', (select coalesce(jsonb_agg(customer.walkin_entry_json(x::customer.walkin_queue) order by x.registered_at, x.token_no), '[]')
               from (select * from s order by registered_at, token_no offset v_offset limit v_limit) x),
    'day', v_day, 'can_manage', cardinality(v_manage) > 0, 'manage_branches', to_jsonb(v_manage))
    into v_out;
  return v_out;
end $function$;

-- Walk-in entry: profile prefill for returning CRM V2 customers (0560).
CREATE OR REPLACE FUNCTION public.crm_walkin_entry__v2(p_queue_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor public.user_profiles; q customer.walkin_queue; v_stamp text; v_template uuid;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.walkin') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into v_actor from public.current_profile();
  select * into q from customer.walkin_queue where id = p_queue_id and tenant_id = v_actor.tenant_id;
  if q.id is null or not customer.walkin_can_work(q, v_actor) then raise exception 'Queue entry not found' using errcode = 'P0002'; end if;
  v_template := customer.published_template_of(v_actor.tenant_id, (select form_family_id from customer.crm_form_bindings where tenant_id = v_actor.tenant_id and purpose = 'walkin'));
  select updated_at::text into v_stamp from public.form_templates where id = v_template;
  return customer.walkin_entry_json(q) || jsonb_build_object(
    'binding', public.crm_form_binding(),
    -- A returning CRM V2 customer's stable profile details, for the new visit's form (0560).
    'prefill', customer.walkin_prefill(q),
    'template_stamp', v_stamp,
    'draft', case when q.draft_answers is null then null else jsonb_build_object(
        'answers', q.draft_answers, 'template_id', q.draft_template_id, 'template_stamp', q.draft_template_stamp,
        'version', q.draft_version, 'saved_at', q.draft_saved_at,
        'saved_by', (select employee_name from public.user_profiles where id = q.draft_saved_by)) end,
    'history', (select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'from', e.from_name, 'to', e.to_name, 'at', e.at, 'note', e.note,
                         'by', (select employee_name from public.user_profiles where id = e.actor_user_id)) order by e.at), '[]')
                  from customer.walkin_queue_events e where e.queue_id = q.id),
    'can_manage', public.has_permission('crm.manage_queue') and q.branch_id = any (customer.crm_manage_branches(v_actor.id)));
end $function$;

-- Walk-in submit: the visit time is when it was registered, unless the form gives one (0560).
CREATE OR REPLACE FUNCTION public.crm_walkin_submit__v2(p_queue_id uuid, p_template_id uuid, p_answers jsonb, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor public.user_profiles;
  q customer.walkin_queue;
  b customer.crm_form_bindings;
  v_map jsonb;
  v_submission uuid;
  v_phone text; v_name text; v_billing text;
  v_status text; v_classes text[];
  v_at timestamptz := now();
  v_client uuid; v_interaction uuid;
  v_staff uuid; v_staff_name text; v_raw jsonb;
  v_crm uuid; v_crm_name text;
  v_value text; v_due timestamptz;
  m record; v_item text;
begin
  perform customer.crm_assert_view();
  if not public.has_permission('crm.walkin') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_answers, 'null'::jsonb)) <> 'object' then raise exception 'The form has no answers' using errcode = '22023'; end if;
  select * into v_actor from public.current_profile();
  select * into q from customer.walkin_queue where id = p_queue_id and tenant_id = v_actor.tenant_id for update;
  if q.id is null or not customer.walkin_can_work(q, v_actor) then raise exception 'Queue entry not found' using errcode = 'P0002'; end if;

  -- A retry after the visit was saved returns it.
  if q.status = 'completed' then
    return jsonb_build_object('result', 'completed', 'repeated_request', true, 'entry', customer.walkin_entry_json(q),
      'client_code', (select client_code from customer.clients where id = q.client_id), 'form_submission_id', q.form_submission_id);
  end if;
  if q.status <> 'pending' then raise exception 'This entry was cancelled' using errcode = '22023'; end if;

  select * into b from customer.crm_form_bindings where tenant_id = v_actor.tenant_id and purpose = 'walkin';
  if b.tenant_id is null then raise exception 'The walk-in form is not set up yet' using errcode = '22023'; end if;
  if p_template_id is distinct from customer.published_template_of(v_actor.tenant_id, b.form_family_id) then
    raise exception 'The walk-in form changed. Reopen the visit to use the current form; your answers are kept.' using errcode = '40001';
  end if;
  v_map := b.field_map;

  -- The form's own checks and its submission record (Forms Library).
  v_submission := public.submit_form_with_audit(p_template_id, p_answers, null, null);

  v_name := coalesce(customer.walkin_target(p_template_id, v_map, p_answers, 'primary_name'), q.client_name);
  v_phone := coalesce(customer.normalize_phone(customer.walkin_target(p_template_id, v_map, p_answers, 'primary_phone')), q.phone);
  v_billing := customer.walkin_target(p_template_id, v_map, p_answers, 'billing_phone');
  v_status := customer.walkin_target(p_template_id, v_map, p_answers, 'visit_status');
  if v_status is null then raise exception 'Answer "Client bought any product?"' using errcode = '22023'; end if;
  v_classes := customer.visit_status_classes(v_status);
  v_value := customer.walkin_target(p_template_id, v_map, p_answers, 'event_date');
  begin
    -- A date and time without a zone is India time.
    v_at := case when v_value is null then q.registered_at
                 when v_value ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' then v_value::timestamptz
                 else v_value::timestamp at time zone 'Asia/Kolkata' end;
  exception when others then v_at := q.registered_at;
  end;
  if v_at > now() + interval '1 hour' then v_at := now(); end if;

  -- The customer: by number within the branch's franchise (one number is one client).
  perform set_config('customer.current_franchise', coalesce(q.franchise_group_id::text, ''), true);
  v_client := customer.find_or_create_client(v_actor.tenant_id, v_phone, v_name, 'crm_walkin', v_at, '{}'::text[], v_billing, v_actor.id, null);
  perform set_config('customer.current_franchise', '', true);
  select coalesce(merged_into_client_id, id) into v_client from customer.clients where id = v_client;

  -- People: an answered user question is a person; a typed name is matched as the importers do.
  v_raw := customer.walkin_target_raw(v_map, p_answers, 'salesperson');
  if jsonb_typeof(v_raw) = 'string' and (v_raw #>> '{}') ~ '^[0-9a-f-]{36}$' and exists (select 1 from public.user_profiles where id = (v_raw #>> '{}')::uuid and tenant_id = v_actor.tenant_id) then
    v_staff := (v_raw #>> '{}')::uuid;
  end if;
  v_staff_name := customer.walkin_target(p_template_id, v_map, p_answers, 'salesperson');
  if v_staff is null and v_staff_name is not null then v_staff := customer.resolve_staff(v_actor.tenant_id, v_staff_name); end if;
  v_raw := customer.walkin_target_raw(v_map, p_answers, 'crm_name');
  if jsonb_typeof(v_raw) = 'string' and (v_raw #>> '{}') ~ '^[0-9a-f-]{36}$' and exists (select 1 from public.user_profiles where id = (v_raw #>> '{}')::uuid and tenant_id = v_actor.tenant_id) then
    v_crm := (v_raw #>> '{}')::uuid;
  end if;
  v_crm := coalesce(v_crm, q.assigned_user_id, v_actor.id);
  select employee_name into v_crm_name from public.user_profiles where id = v_crm;

  v_interaction := customer.record_interaction(v_client, jsonb_strip_nulls(jsonb_build_object(
    'occurred_at', v_at, 'channel', 'walk_in', 'direction', 'in_person',
    'purpose', case when 'bought' = any (v_classes) then 'purchase' else 'visit' end,
    'source', 'crm_walkin', 'external_ref', q.id::text,
    'outcome', v_status, 'result', case when 'bought' = any (v_classes) then 'positive' else 'neutral' end, 'successful', true,
    'staff_user_id', v_staff, 'staff_name', coalesce(v_staff_name, (select employee_name from public.user_profiles where id = v_staff)),
    'branch_id', q.branch_id, 'store_name', q.branch_name, 'process_name', 'Walk-in form',
    'parent_interaction_id', q.origin_interaction_id,
    'notes', customer.walkin_target(p_template_id, v_map, p_answers, 'remark'))));
  update customer.interactions set recorded_by_user_id = v_crm, recorded_by_name = v_crm_name where id = v_interaction;

  -- Answers kept on the customer (a blank never erases a value; newer facts win by source and time).
  for m in select * from (values
      ('gender', 'gender', null), ('country', 'country', null), ('state', 'state', null), ('city', 'city', 'city_other'),
      ('pincode', 'pincode', null), ('address', 'address', null), ('community', 'community', 'community_other'),
      ('occupation', 'occupation', 'occupation_other'), ('marketing_message_sent', 'marketing_message', null),
      ('communication_preference', 'communication_preference', null), ('beverage', 'beverage', 'beverage_other'),
      ('sugar', 'sugar', 'sugar_other'), ('snack', 'snack', 'snack_other'), ('gift', 'gift_given', 'gift_other'),
      ('source_of_lead', 'lead_source', 'source_of_lead_other'), ('bridal_or_non_bridal', 'bridal', null),
      ('wedding_month', 'wedding_month', null), ('wedding_year', 'wedding_year', null),
      ('client_potential_category', 'potential', null), ('high_potential_reason', 'potential_reason', null),
      ('product_requirement', 'product_requirement', null), ('other_store_client_wants_to_visit', 'other_store_wanted', null),
      ('categories_client_wants_more', 'categories_wanted', null), ('repair_or_order_approach', 'repair_order_approach', null),
      ('new_things_choice', 'new_things_choice', null),
      ('engagement_instagram', 'instagram_follow', null), ('engagement_instagram_reason', 'instagram_follow_no_reason', null),
      ('engagement_google_review', 'google_review', null), ('engagement_google_review_reason', 'google_review_no_reason', null),
      ('engagement_testimonial', 'testimonial', null), ('engagement_testimonial_reason', 'testimonial_no_reason', null),
      ('engagement_feedback_form', 'feedback_form', null), ('engagement_feedback_form_reason', 'feedback_form_no_reason', null),
      ('engagement_thank_you_note', 'thank_you_note', null), ('engagement_thank_you_note_reason', 'thank_you_note_no_reason', null),
      ('engagement_referrals', 'referrals_asked', null), ('engagement_referrals_reason', 'referrals_no_reason', null),
      ('not_bought_reasons', 'not_bought_reasons', 'not_bought_other')) as t(target, field_key, other_target)
  loop
    v_value := customer.walkin_target(p_template_id, v_map, p_answers, m.target);
    if m.other_target is not null then
      v_value := nullif(concat_ws('; ', v_value, customer.walkin_target(p_template_id, v_map, p_answers, m.other_target)), '');
    end if;
    if v_value is not null then
      perform customer.set_source_field(v_client, m.field_key, v_value, 'crm_walkin', v_at, null, v_interaction);
    end if;
  end loop;
  foreach v_item in array array['dob', 'anniversary'] loop
    v_value := customer.walkin_target(p_template_id, v_map, p_answers, v_item);
    if v_value is not null then
      begin
        perform customer.set_source_field(v_client, v_item, v_value, 'crm_walkin', v_at, null, v_interaction);
      exception when others then
        perform customer.set_source_field(v_client, v_item || '_as_written', v_value, 'crm_walkin', v_at, null, v_interaction);
      end;
    end if;
  end loop;

  -- Product categories seen, bought and ordered.
  for m in select * from (values ('seen_categories', 'seen'), ('bought_categories', 'bought'), ('order_categories', 'ordered'),
                                 ('new_things_categories', 'ordered')) as t(target, interest) loop
    v_value := customer.walkin_target(p_template_id, v_map, p_answers, m.target);
    continue when v_value is null;
    for v_item in select distinct btrim(x) from regexp_split_to_table(v_value, '\s*,\s*') x where btrim(x) <> '' loop
      perform customer.add_interaction_product(v_interaction, null, v_item, m.interest);
    end loop;
  end loop;

  -- The next visit the customer gave.
  begin
    v_due := (nullif(customer.walkin_target(p_template_id, v_map, p_answers, 'next_visit_date'), '')::date + time '11:00') at time zone 'Asia/Kolkata';
  exception when others then v_due := null;
  end;
  if v_due is not null and v_due > now() - interval '1 day' then
    perform customer.create_appointment(v_client, 'store', v_due, v_interaction, q.branch_id);
  end if;

  perform customer.refresh_client_stats(v_client);
  perform customer.close_follow_ups(v_client, v_interaction);

  update customer.walkin_queue
     set status = 'completed', completed_at = now(), completed_by = v_actor.id, interaction_id = v_interaction,
         form_submission_id = v_submission, client_id = v_client, updated_at = now()
   where id = q.id returning * into q;
  insert into customer.walkin_queue_events (tenant_id, queue_id, kind, actor_user_id) values (q.tenant_id, q.id, 'completed', v_actor.id);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (q.tenant_id, v_actor.id, 'crm_walkin_submitted', 'crm', q.id,
          jsonb_build_object('interaction_id', v_interaction, 'client_id', v_client, 'form_submission_id', v_submission,
                             'idempotency_key', p_idempotency_key, 'classes', to_jsonb(v_classes)));

  return jsonb_build_object('result', 'completed', 'repeated_request', false, 'entry', customer.walkin_entry_json(q),
    'client_code', (select client_code from customer.clients where id = v_client),
    'interaction_code', (select interaction_code from customer.interactions where id = v_interaction),
    'form_submission_id', v_submission);
end $function$;

-- Walk-in entry JSON: can the caller continue it (0560).
CREATE OR REPLACE FUNCTION customer.walkin_entry_json(q customer.walkin_queue)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', q.id, 'token', q.token, 'branch_id', q.branch_id, 'branch', q.branch_name, 'business_day', q.business_day,
    'client_name', q.client_name, 'phone', q.phone, 'client_code', c.client_code, 'is_existing_client', q.is_existing_client,
    'assigned_user_id', q.assigned_user_id, 'assigned_name', q.assigned_name, 'status', q.status,
    'registered_at', q.registered_at, 'registered_by', q.registered_by_name,
    'has_draft', q.draft_answers is not null, 'draft_version', q.draft_version, 'draft_saved_at', q.draft_saved_at,
    'completed_at', q.completed_at, 'interaction_code', i.interaction_code, 'cancel_reason', q.cancel_reason,
    'origin_interaction_code', o.interaction_code,
    -- Whether the caller may continue it now, or must take it over first (0560).
    'can_work', customer.walkin_can_work(q, public.current_profile()))
    from (select 1) x
    left join customer.clients_all c on c.id = q.client_id
    left join customer.interactions_all i on i.id = q.interaction_id
    left join customer.interactions_all o on o.id = q.origin_interaction_id;
$function$;

-- ---------------------------------------------------------------------------
-- 7. Every tenant starts isolated (owner brief 2026-12-15).
-- ---------------------------------------------------------------------------
insert into customer.integration_settings (tenant_id, mode, version, reason)
select id, 'isolated', 1, 'CRM V2 runs independently while it is validated (migration 0560)' from public.tenants
on conflict (tenant_id) do nothing;

notify pgrst, 'reload schema';
