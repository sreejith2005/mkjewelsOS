-- 0478: export the customer master, however it is filtered.
--
-- Owner, 2026-12-01: "I want to be able to export this entire master database
-- with any filters that I might have put and set. Maximum customizability, but
-- the easiest to use." Broadcast lists are exported from here only (owner,
-- 2026-11-28), and later lists must be able to leave out customers who were on
-- a recent one.
--
-- How it works (the file itself is built in the browser):
-- 1. customer_export_start(request): the Customer table's own filter, search,
--    franchise, sort and "Include data problems", plus an optional pick of
--    ticked rows ("codes") or rows left out ("except_codes"), the columns, the
--    file type and options. It checks the permission and every column, counts
--    the customers, records the export and writes an audit row.
-- 2. customer_export_prepare(id), called until done: saves who is in the
--    export, in the table's order, 20,000 at a time (each call stays well inside
--    the 8-second limit). This list is kept, so a later list can leave out
--    customers who were on a recent one (contact limits, to come).
-- 3. customer_export_rows(id, after, limit): the chosen columns for the next
--    customers in the saved list, plus every valid phone number of each.
-- 4. customer_export_finish(id, rows): marks it downloaded (audited).
-- customer_export_history(limit) lists recent exports.
--
-- The table's filtering moves into customer.table_where / customer.table_order
-- so the table and the export can never disagree; customer_table is otherwise
-- unchanged.
--
-- New permission "Export customers" (customers.export), Super Admin by default.

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('customers.export', 'action', null, '{super_admin}', 124);
-- permission-catalog:end

-- ---------------------------------------------------------------------------
-- 1. The table's filter and order, shared
-- ---------------------------------------------------------------------------
create function customer.table_where(p_request jsonb) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  r jsonb := coalesce(p_request, '{}'::jsonb);
  v_view uuid[]; v_where text; v_filter text; v_q text := btrim(coalesce(r ->> 'q', '')); v_phone text; v_key text;
begin
  v_view := customer.franchises_in_view(r ->> 'franchise');
  v_where := format('c.tenant_id = %L and c.archived_at is null and c.merged_into_client_id is null', public.current_tenant_id());
  if v_view is not null then v_where := v_where || format(' and c.franchise_group_id = any (%L::uuid[])', v_view); end if;
  if v_q <> '' then
    if v_q ~ '^[+0-9 ()-]+$' then v_phone := customer.normalize_phone(v_q); end if;
    v_key := customer.name_key(v_q);
    v_where := v_where || format(' and (c.client_code = %L or exists (select 1 from customer.client_phones p where p.client_id = c.id and p.phone = %L)'
      || ' or exists (select 1 from customer.client_names n where n.client_id = c.id and n.name_key like %L))',
      upper(v_q), coalesce(v_phone, '-'), case when v_phone is null and length(coalesce(v_key, '')) >= 2 then v_key || '%' else '-' end);
  end if;
  if jsonb_typeof(r -> 'filter') = 'object' then v_filter := customer.table_condition(r -> 'filter'); end if;
  if v_filter is not null then v_where := v_where || ' and (' || v_filter || ')'; end if;
  -- Bad data stays out unless asked about or searched for (migrations 0451, 0452).
  if not coalesce((r ->> 'include_data_problems')::boolean, false) and not customer.filter_mentions(r -> 'filter', 'data_problems') and v_q = '' then
    v_where := v_where || ' and (c.data_problems = ''{}'' or c.data_review = ''main'')';
  end if;
  -- Ticked rows only, or every match except the unticked ones (0478).
  if jsonb_typeof(r -> 'codes') = 'array' then
    v_where := v_where || format(' and c.client_code = any (%L::text[])', array(select upper(btrim(x)) from jsonb_array_elements_text(r -> 'codes') x limit 50000));
  end if;
  if jsonb_typeof(r -> 'except_codes') = 'array' and jsonb_array_length(r -> 'except_codes') > 0 then
    v_where := v_where || format(' and c.client_code <> all (%L::text[])', array(select upper(btrim(x)) from jsonb_array_elements_text(r -> 'except_codes') x limit 50000));
  end if;
  -- Export options (0478): leave out do-not-call customers, or those without a usable number.
  if coalesce((r ->> 'skip_do_not_call')::boolean, false) then
    v_where := v_where || ' and not c.do_not_call';
  end if;
  if coalesce((r ->> 'only_with_phone')::boolean, false) then
    v_where := v_where || ' and exists (select 1 from customer.client_phones ph where ph.client_id = c.id and ph.is_valid)';
  end if;
  return v_where;
end $$;
revoke all on function customer.table_where(jsonb) from public, anon, authenticated;

create function customer.table_order(p_request jsonb) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_order text := ''; s jsonb; f customer.field_catalog;
begin
  if jsonb_typeof(p_request -> 'sort') = 'array' then
    for s in select x from jsonb_array_elements(p_request -> 'sort') x limit 3 loop
      select * into f from customer.field_catalog where key = s ->> 'field' and sortable and customer.can_see_field(key);
      if f.key is null then raise exception 'Cannot sort by %', coalesce(s ->> 'field', '') using errcode = '22023'; end if;
      v_order := v_order || case when f.data_type = 'text' then format('lower(%s)', f.expr) else f.expr end
                 || case when s ->> 'dir' = 'desc' then ' desc nulls last, ' else ' asc nulls last, ' end;
    end loop;
  end if;
  return v_order || 'c.client_code';
end $$;
revoke all on function customer.table_order(jsonb) from public, anon, authenticated;

create or replace function public.customer_table(p_request jsonb)
returns jsonb language plpgsql stable security definer set search_path = 'public' as $$
declare
  r jsonb := coalesce(p_request, '{}'::jsonb);
  v_where text; v_order text; v_cols text[]; v_select text := '';
  v_limit integer; v_offset integer; f customer.field_catalog; v_total bigint; v_rows jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_limit := least(greatest(coalesce(customer.try_number(r ->> 'limit')::integer, 50), 1), 200);
  v_offset := greatest(coalesce(customer.try_number(r ->> 'offset')::integer, 0), 0);
  -- Export-only options never change what the table shows.
  r := r - 'skip_do_not_call' - 'only_with_phone';
  v_where := customer.table_where(r);
  v_order := customer.table_order(r);

  if jsonb_typeof(r -> 'columns') = 'array' then
    select array_agg(x) into v_cols from (select x from jsonb_array_elements_text(r -> 'columns') x limit 60) t;
  end if;
  v_cols := coalesce(v_cols, array['name', 'phone', 'segment', 'city', 'last_attempt_at']);
  for f in select fc.* from customer.field_catalog fc join unnest(v_cols) with ordinality u(k, n) on u.k = fc.key
             where customer.can_see_field(fc.key) order by u.n loop
    v_select := v_select || format('%L, %s, ', f.key, f.expr);
  end loop;
  if v_select = '' then raise exception 'Choose at least one column' using errcode = '22023'; end if;

  execute format('select count(*) from customer.clients c left join customer.client_answers a on a.client_id = c.id where %s', v_where) into v_total;
  execute format(
    'select coalesce(jsonb_agg(t.row order by t.n), ''[]''::jsonb) from ('
    || ' select p.n, jsonb_build_object(''client_code'', c.client_code, ''values'', jsonb_build_object(%s)) as row'
    || ' from (select c.id, row_number() over (order by %s) as n from customer.clients c left join customer.client_answers a on a.client_id = c.id'
    || '        where %s order by %s limit %s offset %s) p'
    || ' join customer.clients c on c.id = p.id left join customer.client_answers a on a.client_id = c.id) t',
    left(v_select, length(v_select) - 2), v_order, v_where, v_order, v_limit, v_offset) into v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows, 'offset', v_offset, 'limit', v_limit);
end $$;

-- ---------------------------------------------------------------------------
-- 2. Exports and who was in them
-- ---------------------------------------------------------------------------
create table customer.exports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  requested_by uuid not null references public.user_profiles(id),
  requested_at timestamptz not null default now(),
  name text not null check (length(name) between 1 and 120),
  purpose text not null check (purpose in ('file', 'list')),
  request jsonb not null,
  columns text[] not null check (cardinality(columns) between 1 and 250),
  file_type text not null check (file_type in ('xlsx', 'csv', 'whatsapp', 'vcard')),
  options jsonb not null default '{}',
  total integer not null,
  prepared integer not null default 0,
  status text not null default 'preparing' check (status in ('preparing', 'ready', 'downloaded')),
  row_count integer,
  downloaded_at timestamptz
);
comment on table customer.exports is 'Migration 0478: every export of the customer master: who, when, the Customer table request (filter, search, franchise, sort, picked rows), columns, file type and options.';
create index exports_tenant_time_idx on customer.exports (tenant_id, requested_at desc);
alter table customer.exports enable row level security;
revoke all on customer.exports from public, anon, authenticated;
grant all on customer.exports to service_role;

create table customer.export_members (
  export_id uuid not null references customer.exports(id) on delete cascade,
  n integer not null,
  client_id uuid not null references customer.clients(id) on delete cascade,
  primary key (export_id, n),
  unique (export_id, client_id)
);
comment on table customer.export_members is 'Migration 0478: the customers in each export, in the order of the file. Kept for 180 days so a later list can leave out recent ones.';
create index export_members_client_idx on customer.export_members (client_id);
alter table customer.export_members enable row level security;
revoke all on customer.export_members from public, anon, authenticated;
grant all on customer.export_members to service_role;

-- The export, checked: the caller's own, and they may still export.
create function customer.my_export(p_id uuid) returns customer.exports
language plpgsql stable security definer set search_path = '' as $$
declare e customer.exports;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') or not public.has_permission('customers.export') then
    raise exception 'Exporting customers is not allowed for you' using errcode = '42501';
  end if;
  select * into e from customer.exports where id = p_id and tenant_id = public.current_tenant_id()
     and requested_by = (public.current_profile()).id;
  if e.id is null then raise exception 'Export not found' using errcode = 'P0002'; end if;
  return e;
end $$;
revoke all on function customer.my_export(uuid) from public, anon, authenticated;

create function public.customer_export_start(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb := coalesce(p_request, '{}'::jsonb); t jsonb; v_cols text[]; v_bad text; v_where text; v_total bigint;
  v_me public.user_profiles; e customer.exports; v_name text;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') or not public.has_permission('customers.export') then
    raise exception 'Exporting customers is not allowed for you' using errcode = '42501';
  end if;
  v_me := public.current_profile();
  t := coalesce(r -> 'table', '{}'::jsonb) - 'columns' - 'limit' - 'offset';
  if jsonb_typeof(r -> 'columns') <> 'array' then raise exception 'Choose at least one column' using errcode = '22023'; end if;
  select array_agg(x order by n) into v_cols from jsonb_array_elements_text(r -> 'columns') with ordinality u(x, n);
  if coalesce(cardinality(v_cols), 0) = 0 then raise exception 'Choose at least one column' using errcode = '22023'; end if;
  if cardinality(v_cols) > 250 then raise exception 'An export holds up to 250 columns' using errcode = '22023'; end if;
  if cardinality(v_cols) <> (select count(distinct k) from unnest(v_cols) k) then raise exception 'A column is chosen twice' using errcode = '22023'; end if;
  select k into v_bad from unnest(v_cols) k
   where not exists (select 1 from customer.field_catalog f where f.key = k and customer.can_see_field(f.key)) limit 1;
  if v_bad is not null then raise exception 'Unknown column %', v_bad using errcode = '22023'; end if;
  if coalesce(r ->> 'file_type', '') not in ('xlsx', 'csv', 'whatsapp', 'vcard') then
    raise exception 'Choose Excel, CSV, WhatsApp list or phone contacts' using errcode = '22023';
  end if;
  if coalesce(r ->> 'purpose', 'file') not in ('file', 'list') then raise exception 'Unknown purpose' using errcode = '22023'; end if;
  v_name := left(btrim(coalesce(nullif(btrim(r ->> 'name'), ''), 'Customers ' || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI'))), 120);

  v_where := customer.table_where(t);
  perform customer.table_order(t);
  execute format('select count(*) from customer.clients c left join customer.client_answers a on a.client_id = c.id where %s', v_where) into v_total;
  if v_total > 200000 then raise exception 'An export holds up to 2,00,000 customers; narrow the filter' using errcode = '22023'; end if;

  insert into customer.exports (tenant_id, requested_by, name, purpose, request, columns, file_type, options, total, status)
  values (v_me.tenant_id, v_me.id, v_name, coalesce(r ->> 'purpose', 'file'), t, v_cols, r ->> 'file_type',
          coalesce(r -> 'options', '{}'::jsonb), v_total, case when v_total = 0 then 'ready' else 'preparing' end)
  returning * into e;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_me.tenant_id, v_me.id, 'customer_export_started', 'customer', e.id,
          jsonb_build_object('name', e.name, 'purpose', e.purpose, 'file_type', e.file_type, 'customers', v_total,
                             'columns', to_jsonb(v_cols), 'request', t, 'options', e.options));
  return jsonb_build_object('id', e.id, 'name', e.name, 'total', v_total, 'status', e.status,
    'columns', (select jsonb_agg(jsonb_build_object('key', f.key, 'label', f.label, 'data_type', f.data_type) order by u.n)
                  from unnest(v_cols) with ordinality u(k, n) join customer.field_catalog f on f.key = u.k));
end $$;

create function public.customer_export_prepare(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e customer.exports; v_where text; v_order text; v_added integer;
begin
  e := customer.my_export(p_id);
  if e.status <> 'preparing' then return jsonb_build_object('prepared', e.prepared, 'total', e.total, 'done', true); end if;
  perform pg_advisory_xact_lock(hashtextextended(e.id::text, 0));
  select * into e from customer.exports where id = p_id;
  if e.status <> 'preparing' then return jsonb_build_object('prepared', e.prepared, 'total', e.total, 'done', true); end if;
  v_where := customer.table_where(e.request);
  v_order := customer.table_order(e.request);
  execute format(
    'insert into customer.export_members (export_id, n, client_id)'
    || ' select %L::uuid, %s + row_number() over (order by %s), c.id from customer.clients c left join customer.client_answers a on a.client_id = c.id'
    || ' where %s order by %s limit 20000 offset %s on conflict do nothing',
    e.id, e.prepared, v_order, v_where, v_order, e.prepared);
  get diagnostics v_added = row_count;
  -- A customer who no longer matches is simply not there; one added meanwhile may come in at the end.
  update customer.exports
     set prepared = prepared + 20000,
         status = case when v_added < 20000 or prepared + 20000 >= total then 'ready' else 'preparing' end
   where id = e.id
  returning * into e;
  return jsonb_build_object('prepared', least(e.prepared, e.total), 'total', e.total, 'done', e.status <> 'preparing');
end $$;

create function public.customer_export_rows(p_id uuid, p_after integer, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e customer.exports; v_select text := ''; f customer.field_catalog; v_rows jsonb; v_limit integer;
begin
  e := customer.my_export(p_id);
  if e.status = 'preparing' then raise exception 'The export is still being prepared' using errcode = '22023'; end if;
  v_limit := least(greatest(coalesce(p_limit, 1000), 1), 2000);
  for f in select fc.* from customer.field_catalog fc join unnest(e.columns) with ordinality u(k, n) on u.k = fc.key
             where customer.can_see_field(fc.key) order by u.n loop
    v_select := v_select || format('%L, %s, ', f.key, f.expr);
  end loop;
  if v_select = '' then raise exception 'None of the export''s columns can be shown to you' using errcode = '42501'; end if;
  execute format(
    'select coalesce(jsonb_agg(jsonb_build_object(''n'', m.n, ''client_code'', c.client_code, ''name'', c.primary_name,'
    || ' ''phones'', array(select ph.phone from customer.client_phones ph where ph.client_id = c.id and ph.is_valid'
    || '                   order by (ph.kind = ''primary'') desc, ph.first_seen_at),'
    || ' ''values'', jsonb_build_object(%s)) order by m.n), ''[]''::jsonb)'
    || ' from (select * from customer.export_members where export_id = %L and n > %s order by n limit %s) m'
    || ' join customer.clients c on c.id = m.client_id left join customer.client_answers a on a.client_id = c.id',
    left(v_select, length(v_select) - 2), e.id, greatest(coalesce(p_after, 0), 0), v_limit) into v_rows;
  return jsonb_build_object('rows', v_rows,
    'next', case when jsonb_array_length(v_rows) < v_limit then null else (v_rows -> -1 ->> 'n')::integer end);
end $$;

create function public.customer_export_finish(p_id uuid, p_rows integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e customer.exports;
begin
  e := customer.my_export(p_id);
  update customer.exports set status = 'downloaded', row_count = greatest(coalesce(p_rows, 0), 0), downloaded_at = now()
   where id = e.id returning * into e;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (e.tenant_id, e.requested_by, 'customer_export_downloaded', 'customer', e.id,
          jsonb_build_object('name', e.name, 'file_type', e.file_type, 'customers', e.total, 'file_rows', e.row_count));
  return jsonb_build_object('id', e.id, 'status', e.status, 'row_count', e.row_count);
end $$;

-- Recent exports of everyone allowed to export (an export is an admin action).
create function public.customer_export_history(p_limit integer default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') or not public.has_permission('customers.export') then
    raise exception 'Exporting customers is not allowed for you' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(x order by x ->> 'requested_at' desc), '[]'::jsonb) from (
    select jsonb_build_object('id', e.id, 'name', e.name, 'purpose', e.purpose, 'file_type', e.file_type,
             'customers', e.total, 'file_rows', e.row_count, 'status', e.status, 'requested_at', e.requested_at,
             'requested_by', u.employee_name, 'mine', e.requested_by = (public.current_profile()).id,
             'request', e.request, 'columns', to_jsonb(e.columns), 'options', e.options) as x
      from customer.exports e left join public.user_profiles u on u.id = e.requested_by
     where e.tenant_id = public.current_tenant_id()
     order by e.requested_at desc limit least(greatest(coalesce(p_limit, 20), 1), 100)) t);
end $$;

revoke all on function public.customer_export_start(jsonb), public.customer_export_prepare(uuid),
  public.customer_export_rows(uuid, integer, integer), public.customer_export_finish(uuid, integer),
  public.customer_export_history(integer) from public, anon;
grant execute on function public.customer_export_start(jsonb), public.customer_export_prepare(uuid),
  public.customer_export_rows(uuid, integer, integer), public.customer_export_finish(uuid, integer),
  public.customer_export_history(integer) to authenticated;

-- Who was in an export is kept 180 days, then dropped every night.
create function public.customer_purge_export_members() returns integer
language sql security definer set search_path = '' as $$
  with d as (delete from customer.export_members m using customer.exports e
              where e.id = m.export_id and e.requested_at < now() - interval '180 days' returning 1)
  select count(*)::integer from d;
$$;
revoke all on function public.customer_purge_export_members() from public, anon, authenticated;
grant execute on function public.customer_purge_export_members() to service_role;
do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('customer-export-members-purge', '40 21 * * *', 'select public.customer_purge_export_members()');
  end if;
end $$;
