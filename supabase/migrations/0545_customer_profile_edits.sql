-- 0545: edit a customer from their page, and keep the correction (owner 2026-12-12, Customer 360 brief part A).
--
-- A correction is a value with its own source, "manual" ("Correction in the app"), ranked
-- above every sheet. Every place that picks a customer's current value already orders by
-- source rank (recompute_profile_field, current_answer, refresh_client_answers, the clean-up
-- candidates), so the correction stays the value through re-imports, clean-up, tags,
-- verification, search rebuilds and duplicate checks; sheet values keep arriving as evidence.
--   * A field cleared on purpose stays cleared: the correction is an empty value, which
--     wins like any other and is read as "nothing" (columns, answers, dates).
--   * A cleaned field (a list value such as a city, occupation or store) is corrected by
--     choosing its value: customer.value_corrections (0455) holds it, as the clean-up page does.
--   * Client or lead: a person's choice beats the billing rule (0501); the page still says
--     whether billing shows a purchase.
--   * The main name: a name a person wrote is the main name (0453's rule).
--   * Phone numbers: add one (a number another customer has is refused: merge instead),
--     make one the main number, or change what kind it is.
-- Every change is checked on the server (permission, tenant, franchise, store), saved in one
-- transaction with the version the person saw (a newer edit by someone else is refused),
-- written to customer.manual_corrections (what, before, after, who, when, why) and to
-- audit_logs. "Use the sheet value again" undoes a field or classification correction.

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('customers.edit', 'action', null, '{super_admin,admin}', 127),
('customers.edit_identity', 'action', null, '{super_admin,admin}', 128),
('customers.view_edit_history', 'action', null, '{super_admin,admin,manager}', 129);
-- permission-catalog:end

-- 1. The source and the record of corrections --------------------------------------------
insert into customer.sources (source, source_rank, label) values ('manual', 100, 'Correction in the app')
on conflict (source) do update set source_rank = excluded.source_rank, label = excluded.label;

create table customer.manual_corrections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  book text not null default 'main' check (book in ('main', 'v2')),
  client_id uuid not null references customer.clients_all(id) on delete cascade,
  kind text not null check (kind in ('field', 'classification', 'name', 'phone')),
  field_key text not null,
  value text,
  code text,
  cleared boolean not null default false,
  previous_value text,
  source_value text,
  reason text,
  made_by uuid references public.user_profiles(id),
  made_at timestamptz not null default now(),
  active boolean not null default true,
  reverted_by uuid references public.user_profiles(id),
  reverted_at timestamptz,
  field_value_id uuid,
  version integer not null
);
create index manual_corrections_client_idx on customer.manual_corrections (client_id, made_at desc);
create unique index manual_corrections_active_idx on customer.manual_corrections (client_id, kind, field_key) where active and kind in ('field', 'classification');
alter table customer.manual_corrections enable row level security;
revoke all on customer.manual_corrections from public, anon, authenticated;
comment on table customer.manual_corrections is 'Migration 0545: every correction made on a customer page (field, classification, name, phone), with before and after, who and why; active field and classification corrections are the values in force.';

-- The edit version of each customer (a save names the version it started from).
create table customer.client_edit_versions (client_id uuid primary key references customer.clients_all(id) on delete cascade, version integer not null default 0);
alter table customer.client_edit_versions enable row level security;
revoke all on customer.client_edit_versions from public, anon, authenticated;

create function customer.edit_version(p_client_id uuid) returns integer
language sql stable set search_path = ''
as $$ select coalesce((select version from customer.client_edit_versions where client_id = p_client_id), 0); $$;

-- 2. Cleared means cleared --------------------------------------------------------------
do $$
declare v_def text; v_old text; v_new text; v_old2 text; v_new2 text;
begin
  select pg_get_functiondef('customer.recompute_profile_field(uuid, text)'::regprocedure) into v_def;
  v_old := $o$    execute format('update customer.clients set %I = $1 where id = $2 and %I is distinct from $1', p_field_key, p_field_key)
      using v_win.value, p_client_id;$o$;
  v_new := $n$    execute format('update customer.clients set %I = $1 where id = $2 and %I is distinct from $1', p_field_key, p_field_key)
      using nullif(btrim(v_win.value), ''), p_client_id;$n$;
  v_old2 := $o$    select d.value, d.year_known into v_date, v_year_known from customer.parse_profile_date(v_win.value) d;$o$;
  v_new2 := $n$    -- 0545: an empty winning value (a field cleared on purpose) is no date.
    if nullif(btrim(v_win.value), '') is not null then
      select d.value, d.year_known into v_date, v_year_known from customer.parse_profile_date(v_win.value) d;
    end if;$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0545: recompute text update not found once'; end if;
  if (length(v_def) - length(replace(v_def, v_old2, ''))) / length(v_old2) <> 1 then raise exception '0545: recompute date parse not found once'; end if;
  execute replace(replace(v_def, v_old, v_new), v_old2, v_new2);
end $$;

do $$
declare v_def text; v_old text; v_new text;
begin
  select pg_get_functiondef('customer.refresh_client_answers(uuid)'::regprocedure) into v_def;
  v_old := $o$              order by v.field_key, s.source_rank desc, v.observed_at desc, v.created_at desc, v.id) w), '{}'::jsonb)$o$;
  v_new := $n$              order by v.field_key, s.source_rank desc, v.observed_at desc, v.created_at desc, v.id) w where btrim(w.value) <> ''), '{}'::jsonb)$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0545: refresh_client_answers order not found once'; end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- Client or lead: a person's choice beats the billing rule.
create function customer.manual_classification(p_client_id uuid, p_key text) returns text
language sql stable set search_path = ''
as $$ select value from customer.manual_corrections where client_id = p_client_id and kind = 'classification' and field_key = p_key and active; $$;

do $$
declare v_def text; v_old text; v_new text;
begin
  select pg_get_functiondef('customer.refresh_client_stats(uuid)'::regprocedure) into v_def;
  v_old := $o$         segment = case when v_marked then 'buyer' else 'lead' end,$o$;
  v_new := $n$         segment = coalesce(customer.manual_classification(p_client_id, 'segment'), case when v_marked then 'buyer' else 'lead' end),$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0545: refresh_client_stats segment not found once'; end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- 3. What can be edited -------------------------------------------------------------------
-- Every business field of the field catalog held as a value (columns and answers, text, lists and dates),
-- and any other field the sheets recorded; identity, technical and computed fields are corrected their own way.
create function customer.editable_fields(p_client_id uuid) returns table (
  key text, label text, card text, data_type text, domain text, policy text, output_field text, multi boolean, sensitive boolean)
language sql stable set search_path = ''
as $$
  select f.key, f.label, f.card, f.data_type, f.ref_domain, f.policy, coalesce(f.output_field, f.key), f.multi, f.sensitive
    from customer.field_catalog f
   where f.kind in ('column', 'answer') and f.data_type in ('text', 'list', 'date') and f.set_sql is null
     and f.key not in ('client_code', 'name', 'data_problems', 'record_origin', 'verified_phones', 'wrong_phones')
  union all
  select distinct v.field_key, initcap(replace(v.field_key, '_', ' ')), 'Other details', 'text', null::text, 'none', v.field_key, false, false
    from customer.client_field_values v
   where v.client_id = p_client_id and v.source <> 'std_derived'
     and not exists (select 1 from customer.field_catalog f where f.key = v.field_key)
     and v.field_key !~ '(phone|mobile)' and v.field_key !~ '_status$';
$$;

-- 4. The edit form: every field with its value now, where it came from, and any correction ------------------
create function public.customer_edit_form(p_client_code text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare c customer.clients; v_sens boolean := public.has_permission('customers.view_sensitive'); v_fields jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.edit')) then raise exception 'Editing customers is not allowed for you' using errcode = '42501'; end if;
  select * into c from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_client_code, '')))
     and merged_into_client_id is null and customer.franchise_visible(franchise_group_id);
  if c.id is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'key', e.key, 'label', e.label, 'card', e.card, 'type', e.data_type, 'domain', e.domain,
           'choose', e.policy <> 'none', 'multi', e.multi, 'sensitive', e.sensitive,
           'value', case when e.policy <> 'none' then coalesce(c.std_values ->> e.output_field, nullif(customer.current_answer(c.id, e.key), ''))
                         else nullif(customer.current_answer(c.id, e.key), '') end,
           'code', case when e.policy <> 'none' then (select string_agg(x, ',') from unnest(customer.search_codes(c.std_codes -> e.output_field)) x) end,
           'sheet_value', (select v.value from customer.client_field_values v join customer.sources s on s.source = v.source
                            where v.client_id = c.id and v.field_key = e.key and v.source not in ('manual', 'std_derived')
                            order by s.source_rank desc, v.observed_at desc limit 1),
           'correction', (select jsonb_build_object('id', m.id, 'value', m.value, 'cleared', m.cleared, 'at', m.made_at, 'reason', m.reason,
                                                    'by', (select p.employee_name from public.user_profiles p where p.id = m.made_by))
                            from customer.manual_corrections m where m.client_id = c.id and m.kind = 'field' and m.field_key = e.key and m.active))
           order by e.card, e.label), '[]')
    into v_fields
    from customer.editable_fields(c.id) e
   where not e.sensitive or v_sens;

  return jsonb_build_object(
    'client_code', c.client_code, 'version', customer.edit_version(c.id),
    'can_edit_identity', public.has_permission('customers.edit_identity'),
    'name', c.primary_name,
    'names', coalesce((select jsonb_agg(jsonb_build_object('name', n.name, 'source', coalesce(s.label, n.source), 'person', n.source = 'person') order by n.last_seen_at desc)
                         from customer.client_names n left join customer.sources s on s.source = n.source where n.client_id = c.id), '[]'),
    'phones', coalesce((select jsonb_agg(jsonb_build_object('phone', p.phone, 'kind', p.kind) order by p.kind = 'primary' desc, p.first_seen_at)
                          from customer.client_phones p where p.client_id = c.id), '[]'),
    'segment', c.segment,
    'segment_correction', customer.manual_classification(c.id, 'segment'),
    'billing_purchase', c.last_purchase_at is not null,
    'buyer_marks', to_jsonb(c.buyer_marks),
    'fields', v_fields);
end $$;
revoke all on function public.customer_edit_form(text) from public, anon;
grant execute on function public.customer_edit_form(text) to authenticated;

-- The values a cleaned field can take (searchable): its list, a place field only its level.
create function public.customer_edit_values(p_field text, p_q text default null) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare f customer.field_catalog; v_q text := customer.std_key(p_q);
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.edit')) then raise exception 'Editing customers is not allowed for you' using errcode = '42501'; end if;
  select * into f from customer.field_catalog where key = p_field and policy <> 'none';
  if f.key is null then raise exception 'This field has no list of values' using errcode = '22023'; end if;
  if f.sensitive and not public.has_permission('customers.view_sensitive') then raise exception 'Unknown field' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('code', v.domain || ':' || v.code, 'label', v.label,
                                                       'parent', (select p.label from customer.ref_values p where p.id = v.parent_id)) order by v.label)
                     from (select v.* from customer.ref_values v
                            where v.domain = f.ref_domain and v.active
                              and (f.policy <> 'place' or v.kind = case f.key when 'district' then 'district' else coalesce(f.output_field, f.key) end)
                              and (v_q is null or customer.std_key(v.label) like v_q || '%'
                                   or exists (select 1 from customer.ref_aliases a where a.value_id = v.id and a.alias_key like v_q || '%'))
                            order by v.label limit 60) v), '[]');
end $$;
revoke all on function public.customer_edit_values(text, text) from public, anon;
grant execute on function public.customer_edit_values(text, text) to authenticated;

-- 5. Saving -------------------------------------------------------------------------------
-- Changes: [{"type": "field", "key": k, "value": text | null (clear), "code": "domain:code" (cleaned fields)},
--           {"type": "segment", "value": "buyer" | "lead" | null (billing decides again)},
--           {"type": "name", "value": text},
--           {"type": "add_phone", "phone": text, "kind": "secondary" | "billing" | "other"},
--           {"type": "primary_phone", "phone": text}, {"type": "phone_kind", "phone": text, "kind": ...}]
create function public.customer_save_edits(p_client_code text, p_version integer, p_changes jsonb, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c customer.clients; ch jsonb; e record; v_me uuid; v_version integer; v_value text; v_code text; v_ref uuid; v_prev text; v_sheet text;
  v_obs uuid; v_phone text; v_owner text; v_done integer := 0; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_date date; v_known boolean;
  v_log jsonb := '[]';
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.edit')) then raise exception 'Editing customers is not allowed for you' using errcode = '42501'; end if;
  if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) = 0 then raise exception 'Nothing to save' using errcode = '22023'; end if;
  if jsonb_array_length(p_changes) > 200 then raise exception 'Save up to 200 changes at a time' using errcode = '22023'; end if;
  if length(coalesce(v_reason, '')) > 500 then raise exception 'Keep the reason under 500 characters' using errcode = '22023'; end if;
  select * into c from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_client_code, '')))
     and merged_into_client_id is null and customer.franchise_visible(franchise_group_id) for update;
  if c.id is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  v_me := (select id from public.current_profile());
  -- The version the person started from: someone else's newer save is not overwritten.
  insert into customer.client_edit_versions (client_id, version) values (c.id, 0) on conflict do nothing;
  select version into v_version from customer.client_edit_versions where client_id = c.id for update;
  if p_version is distinct from v_version then
    raise exception 'Someone else saved changes to this customer. Reload the page to see them, then edit again.' using errcode = '40001';
  end if;
  v_version := v_version + 1;

  for ch in select x from jsonb_array_elements(p_changes) x loop
    case ch ->> 'type'
    when 'field' then
      select * into e from customer.editable_fields(c.id) f where f.key = ch ->> 'key';
      if e.key is null then raise exception 'Unknown field %', coalesce(ch ->> 'key', '') using errcode = '22023'; end if;
      if e.sensitive and not public.has_permission('customers.view_sensitive') then raise exception 'Unknown field %', e.key using errcode = '22023'; end if;
      v_value := nullif(btrim(coalesce(ch ->> 'value', '')), '');
      v_code := nullif(btrim(coalesce(ch ->> 'code', '')), '');
      if length(coalesce(v_value, '')) > 2000 then raise exception '% is too long', e.label using errcode = '22023'; end if;
      v_prev := case when e.policy <> 'none' then coalesce(c.std_values ->> e.output_field, nullif(customer.current_answer(c.id, e.key), ''))
                     else nullif(customer.current_answer(c.id, e.key), '') end;
      v_sheet := (select v.value from customer.client_field_values v join customer.sources s on s.source = v.source
                   where v.client_id = c.id and v.field_key = e.key and v.source not in ('manual', 'std_derived')
                   order by s.source_rank desc, v.observed_at desc limit 1);
      if e.policy <> 'none' and v_value is not null then
        -- A cleaned field takes a value of its list.
        v_ref := customer.ref_by_code(v_code);
        if v_ref is null or split_part(v_code, ':', 1) <> e.domain then raise exception 'Choose a value of % from its list', e.label using errcode = '22023'; end if;
        v_value := (select label from customer.ref_values where id = v_ref);
      end if;
      if e.data_type = 'date' and v_value is not null then
        begin
          select d.value, d.year_known into v_date, v_known from customer.parse_profile_date(v_value) d;
        exception when others then raise exception '% is not a date', e.label using errcode = '22023';
        end;
        v_value := case when v_known then to_char(v_date, 'YYYY-MM-DD') else to_char(v_date, '--MM-DD') end;
      end if;
      -- One correction in force per field: the earlier one ends, its value leaves the winning place.
      update customer.manual_corrections set active = false where client_id = c.id and kind = 'field' and field_key = e.key and active;
      delete from customer.client_field_values where client_id = c.id and field_key = e.key and source = 'manual';
      insert into customer.client_field_values (tenant_id, client_id, field_key, value, source, observed_at)
      values (c.tenant_id, c.id, e.key, coalesce(v_value, ''), 'manual', clock_timestamp()) returning id into v_obs;
      if e.policy <> 'none' then
        update customer.value_corrections set active = false where client_id = c.id and output_field = e.output_field and active;
        insert into customer.value_corrections (tenant_id, client_id, output_field, value_id, cleared, reason, verified_by)
        values (c.tenant_id, c.id, e.output_field, case when v_value is null then null else v_ref end, v_value is null, coalesce(v_reason, 'Corrected on the customer page'), v_me);
        perform customer.project_client_field(c.id, e.key);
      end if;
      perform customer.recompute_profile_field(c.id, e.key);
      insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, code, cleared, previous_value, source_value, reason, made_by, field_value_id, version)
      values (c.tenant_id, c.book, c.id, 'field', e.key, v_value, v_code, v_value is null, v_prev, v_sheet, v_reason, v_me, v_obs, v_version);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', e.key, 'from', v_prev, 'to', v_value));
    when 'segment' then
      v_value := nullif(ch ->> 'value', '');
      if v_value is not null and v_value not in ('buyer', 'lead') then raise exception 'Client or lead' using errcode = '22023'; end if;
      v_prev := c.segment;
      update customer.manual_corrections set active = false where client_id = c.id and kind = 'classification' and field_key = 'segment' and active;
      if v_value is not null then
        insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, previous_value, source_value, reason, made_by, version)
        values (c.tenant_id, c.book, c.id, 'classification', 'segment', v_value, v_prev, case when c.last_purchase_at is not null then 'buyer' else 'lead' end, v_reason, v_me, v_version);
      end if;
      perform customer.refresh_client_stats(c.id);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'segment', 'from', v_prev, 'to', coalesce(v_value, 'billing decides')));
    when 'name' then
      if not public.has_permission('customers.edit_identity') then raise exception 'Correcting names and numbers is not allowed for you' using errcode = '42501'; end if;
      v_value := customer.clean_name(ch ->> 'value');
      if v_value is null or customer.name_key(v_value) is null or length(v_value) > 120 then raise exception 'Write a name' using errcode = '22023'; end if;
      v_prev := c.primary_name;
      insert into customer.client_names (tenant_id, client_id, name, name_key, source, first_seen_at, last_seen_at, reviewed_by, reviewed_at)
      values (c.tenant_id, c.id, v_value, customer.name_key(v_value), 'person', now(), clock_timestamp(), v_me, now())
      on conflict (client_id, name_key) do update set name = excluded.name, source = 'person', last_seen_at = clock_timestamp(),
        reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at, tidy_name = null, tidy_review = null, tidy_removed = null;
      perform customer.refresh_primary_name(c.id);
      insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, previous_value, reason, made_by, version, active)
      values (c.tenant_id, c.book, c.id, 'name', 'name', v_value, v_prev, v_reason, v_me, v_version, false);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'name', 'from', v_prev, 'to', v_value));
    when 'add_phone', 'primary_phone', 'phone_kind' then
      if not public.has_permission('customers.edit_identity') then raise exception 'Correcting names and numbers is not allowed for you' using errcode = '42501'; end if;
      v_phone := customer.normalize_phone(ch ->> 'phone');
      if v_phone is null then raise exception 'Not a phone number: %', coalesce(ch ->> 'phone', '') using errcode = '22023'; end if;
      if ch ->> 'type' = 'add_phone' then
        if coalesce(ch ->> 'kind', 'secondary') not in ('secondary', 'billing', 'other') then raise exception 'Choose the kind of number' using errcode = '22023'; end if;
        select o.client_code into v_owner from customer.client_phones p join customer.clients o on o.id = p.client_id
         where p.tenant_id = c.tenant_id and p.phone = v_phone and p.franchise_group_id is not distinct from c.franchise_group_id and p.client_id <> c.id limit 1;
        if v_owner is not null then
          raise exception 'This number belongs to customer %. If they are the same person, merge them instead.', v_owner using errcode = '23505';
        end if;
        insert into customer.client_phones (tenant_id, client_id, phone, kind, source, first_seen_at, last_seen_at, franchise_group_id)
        values (c.tenant_id, c.id, v_phone, coalesce(ch ->> 'kind', 'secondary'), 'manual', now(), now(), c.franchise_group_id)
        on conflict do nothing;
        v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'phone', 'from', null, 'to', v_phone));
      else
        if not exists (select 1 from customer.client_phones where client_id = c.id and phone = v_phone) then raise exception 'This number is not one of the customer''s' using errcode = '22023'; end if;
        if ch ->> 'type' = 'primary_phone' then
          v_prev := (select phone from customer.client_phones where client_id = c.id and kind = 'primary');
          update customer.client_phones set kind = 'secondary' where client_id = c.id and kind = 'primary' and phone <> v_phone;
          update customer.client_phones set kind = 'primary' where client_id = c.id and phone = v_phone;
          v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'main_phone', 'from', v_prev, 'to', v_phone));
        else
          if coalesce(ch ->> 'kind', '') not in ('secondary', 'billing', 'other') then raise exception 'Choose the kind of number' using errcode = '22023'; end if;
          if exists (select 1 from customer.client_phones where client_id = c.id and phone = v_phone and kind = 'primary') then
            raise exception 'Choose another main number first' using errcode = '22023';
          end if;
          v_prev := (select kind from customer.client_phones where client_id = c.id and phone = v_phone);
          update customer.client_phones set kind = ch ->> 'kind' where client_id = c.id and phone = v_phone;
          v_log := v_log || jsonb_build_array(jsonb_build_object('field', 'phone_kind', 'phone', v_phone, 'from', v_prev, 'to', ch ->> 'kind'));
        end if;
      end if;
      insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, previous_value, reason, made_by, version, active)
      values (c.tenant_id, c.book, c.id, 'phone', ch ->> 'type', v_phone || coalesce(' (' || (ch ->> 'kind') || ')', ''), v_prev, v_reason, v_me, v_version, false);
    else
      raise exception 'Unknown change %', coalesce(ch ->> 'type', '') using errcode = '22023';
    end case;
    v_done := v_done + 1;
  end loop;

  perform customer.refresh_client_answers(c.id);
  update customer.client_edit_versions set version = v_version where client_id = c.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (c.tenant_id, v_me, 'customer_profile_edited', 'customer', c.id, jsonb_build_object('changes', v_log, 'reason', v_reason, 'version', v_version));
  return jsonb_build_object('client_code', c.client_code, 'version', v_version, 'saved', v_done);
end $$;
revoke all on function public.customer_save_edits(text, integer, jsonb, text) from public, anon;
grant execute on function public.customer_save_edits(text, integer, jsonb, text) to authenticated;

-- 6. Use the sheet value again (undo a field or classification correction) -----------------------
create function public.customer_revert_edit(p_correction_id uuid, p_version integer) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare m customer.manual_corrections; c customer.clients; v_me uuid; v_version integer; f customer.field_catalog;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.edit')) then raise exception 'Editing customers is not allowed for you' using errcode = '42501'; end if;
  select * into m from customer.manual_corrections where id = p_correction_id and tenant_id = public.current_tenant_id() for update;
  if m.id is null then raise exception 'Correction not found' using errcode = 'P0002'; end if;
  select * into c from customer.clients where id = m.client_id and merged_into_client_id is null and customer.franchise_visible(franchise_group_id) for update;
  if c.id is null then raise exception 'Correction not found' using errcode = 'P0002'; end if;
  if not m.active or m.kind not in ('field', 'classification') then raise exception 'This change is no longer in force' using errcode = '22023'; end if;
  insert into customer.client_edit_versions (client_id, version) values (c.id, 0) on conflict do nothing;
  select version into v_version from customer.client_edit_versions where client_id = c.id for update;
  if p_version is distinct from v_version then
    raise exception 'Someone else saved changes to this customer. Reload the page to see them, then try again.' using errcode = '40001';
  end if;
  v_me := (select id from public.current_profile());
  update customer.manual_corrections set active = false, reverted_by = v_me, reverted_at = now() where id = m.id;
  if m.kind = 'field' then
    delete from customer.client_field_values where client_id = c.id and field_key = m.field_key and source = 'manual';
    select * into f from customer.field_catalog where key = m.field_key;
    if f.policy is not null and f.policy <> 'none' then
      update customer.value_corrections set active = false where client_id = c.id and output_field = coalesce(f.output_field, f.key) and active;
      perform customer.project_client_field(c.id, m.field_key);
    end if;
    -- With no value left the column is emptied; otherwise the next value takes over.
    if not exists (select 1 from customer.client_field_values where client_id = c.id and field_key = m.field_key)
       and exists (select 1 from customer.profile_fields where field_key = m.field_key) then
      execute format('update customer.clients set %I = null where id = $1', m.field_key) using c.id;
    end if;
    perform customer.recompute_profile_field(c.id, m.field_key);
  else
    perform customer.refresh_client_stats(c.id);
  end if;
  perform customer.refresh_client_answers(c.id);
  update customer.client_edit_versions set version = v_version + 1 where client_id = c.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value)
  values (c.tenant_id, v_me, 'customer_profile_edit_reverted', 'customer', c.id, jsonb_build_object('field', m.field_key, 'value', m.value, 'cleared', m.cleared));
  return jsonb_build_object('client_code', c.client_code, 'version', v_version + 1);
end $$;
revoke all on function public.customer_revert_edit(uuid, integer) from public, anon;
grant execute on function public.customer_revert_edit(uuid, integer) to authenticated;

-- 7. Edit history -------------------------------------------------------------------------
create function public.customer_edit_history(p_client_code text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare c customer.clients; v_sens boolean := public.has_permission('customers.view_sensitive');
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and (public.has_permission('customers.view_edit_history') or public.has_permission('customers.edit'))) then
    raise exception 'Edit history is not available to you' using errcode = '42501';
  end if;
  select * into c from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_client_code, '')))
     and merged_into_client_id is null and customer.franchise_visible(franchise_group_id);
  if c.id is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('version', customer.edit_version(c.id), 'items', coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', m.id, 'kind', m.kind, 'field', m.field_key,
             'label', coalesce((select f.label from customer.field_catalog f where f.key = m.field_key),
                               case m.field_key when 'segment' then 'Client or lead' when 'name' then 'Name' when 'add_phone' then 'Number added'
                                                when 'primary_phone' then 'Main number' when 'phone_kind' then 'Kind of number' else initcap(replace(m.field_key, '_', ' ')) end),
             'from', m.previous_value, 'to', case when m.cleared then null else m.value end, 'cleared', m.cleared, 'sheet_value', m.source_value,
             'reason', m.reason, 'by', (select p.employee_name from public.user_profiles p where p.id = m.made_by), 'at', m.made_at,
             'in_force', m.active, 'reverted_at', m.reverted_at, 'reverted_by', (select p.employee_name from public.user_profiles p where p.id = m.reverted_by),
             'can_undo', m.active and m.kind in ('field', 'classification'))
           order by m.made_at desc)
      from customer.manual_corrections m
     where m.client_id = c.id
       and (v_sens or not exists (select 1 from customer.field_catalog f where f.key = m.field_key and f.sensitive))), '[]'));
end $$;
revoke all on function public.customer_edit_history(text) from public, anon;
grant execute on function public.customer_edit_history(text) to authenticated;
