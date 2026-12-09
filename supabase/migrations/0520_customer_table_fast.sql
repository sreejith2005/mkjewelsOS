-- 0520: Client database table and filters without "The request took too long"
-- (owner, 2026-12-09: "i keep getting this error in table view. also when i
-- put the filter, it is not showing the values ... please fix this forever").
--
-- Measured on a copy the size of production (140,000 customers, 3.5 million
-- answers), with nobody else on the database; the hosted database stops any
-- request at 8 seconds:
--   * opening a filter's list of values (customer_table_values): 4.5 - 9.6 s.
--     Every opening read every answer of the field and checked each one against
--     its clean-up result, for every customer.
--   * a filter on a standard value (City = Mumbai): 3.0 s. The choice and every
--     value under it (Mumbai has hundreds of localities) became one "or" test
--     each, run on every customer.
--   * a filter on an answer "as written": 5.6 s. Every customer's answers were
--     read and turned into spellings one by one.
--
-- 1. Lists of values are counted in the background (customer.table_value_counts,
--    job customer-table-values, every minute): a field someone opened first,
--    then the others, each again every 30 minutes, and only while the app is
--    not busy (a list never counted, or opened when over an hour old, is
--    counted even then). Opening a
--    filter reads the counted list (milliseconds) and searching it stays in
--    that list. Counts can be up to about 30 minutes old. A field never
--    counted yet says "being counted, try again in a minute" and is counted
--    next.
-- 2. A standard value is one test per customer: the field's codes against the
--    choice and everything under it (?|), however many values that is.
-- 3. An answer as written is found through the spelling indexes that already
--    exist (client_field_values_std_key_idx and the comma-parts index), not by
--    reading every customer.
-- 4. Phone, other numbers, other names, details and Employee are read through
--    a query per customer; a filter on them now finds the matching customers
--    once (field_catalog.set_sql) instead of running that query for each one.
-- Results on that copy: City = Mumbai 3.0 -> 0.6 s, as written 5.6 -> 0.015 s,
-- Phone contains 2.8 -> 0.4 s, Employee 2.9 -> 0.03 s, opening a list
-- 4.5-9.6 s -> 4-60 ms.

-- ---------------------------------------------------------------------------
-- 2 and 3. The filter conditions
-- ---------------------------------------------------------------------------
do $$
declare body text; k integer;
  v_patches text[][] := array[
    [$o$      select string_agg(format('c.std_codes @> %L or c.std_codes @> %L', jsonb_build_object(v_like, z), jsonb_build_object(v_like, jsonb_build_array(z))), ' or ')
        into v_part$o$,
     $n$      -- One test per customer, whatever the number of values under the choice (0520: Mumbai has hundreds of localities).
      select case when count(z) > 0 then format('coalesce((c.std_codes -> %L) ?| %L::text[], false)', v_like, array_agg(z)) end
        into v_part$n$],
    [$o$        '(exists (select 1 from customer.client_field_values w where w.client_id = c.id and w.field_key = any (%L::text[])'
        || ' and (customer.std_key(w.value) = any (%L::text[]) or exists (select 1 from unnest(string_to_array(w.value, '','')) wp where customer.std_key(wp) = any (%L::text[])))))',
        customer.table_field_sources(f.key), v_text, v_text);$o$,
     $n$        -- The customers holding these spellings, found through the spelling indexes (0520), not by reading every customer's answers.
        '(c.id in (select w.client_id from customer.client_field_values w where w.field_key = any (%1$L::text[]) and customer.std_key(w.value) = any (%2$L::text[])'
        || ' union all select w.client_id from customer.client_field_values w where w.value like ''%%,%%'' and customer.std_part_keys(w.field_key, w.value) && %3$L::text[]))',
        customer.table_field_sources(f.key), v_text,
        array(select s || ':' || k from unnest(customer.table_field_sources(f.key)) s, unnest(v_text) k));$n$]];
begin
  body := replace(pg_get_functiondef('customer.table_condition(jsonb,integer)'::regprocedure), E'\r', '');
  for k in 1 .. array_length(v_patches, 1) loop
    if (length(body) - length(replace(body, v_patches[k][1], ''))) / length(v_patches[k][1]) <> 1 then
      raise exception '0520: table_condition has changed (patch %)', k;
    end if;
    body := replace(body, v_patches[k][1], v_patches[k][2]);
  end loop;
  execute body;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Lists of values, counted in the background
-- ---------------------------------------------------------------------------
create table customer.table_value_counts (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  field_key text not null,
  franchise_key uuid not null,  -- the customers' franchise; 00000000-... for none
  kind text not null check (kind in ('code', 'written', 'value')),
  value_key text not null,
  label text not null,
  n integer not null,
  primary key (tenant_id, field_key, kind, franchise_key, value_key)
);
comment on table customer.table_value_counts is
  'Migration 0520: the Client database filter lists, counted per franchise in the background (job customer-table-values). code: a standard value; written: an answer not standardized yet, by spelling; value: a field without answers of its own.';
create table customer.table_value_fields (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  field_key text not null,
  refreshed_at timestamptz,
  took_ms integer,
  wanted_at timestamptz,
  primary key (tenant_id, field_key)
);
comment on table customer.table_value_fields is 'Migration 0520: when each filter list was last counted, and when someone last asked for one not counted yet.';
alter table customer.table_value_counts enable row level security;
alter table customer.table_value_fields enable row level security;
revoke all on customer.table_value_counts, customer.table_value_fields from public, anon, authenticated;
grant all on customer.table_value_counts, customer.table_value_fields to service_role;

-- Counts one field's list for one tenant (the work the old list did on every opening).
create function customer.refresh_table_values(p_tenant uuid, p_field text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  f customer.field_catalog; v_keys text[]; v_multi boolean; v_started timestamptz := clock_timestamp(); v_rows integer := 0; n integer;
  v_none constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  select * into f from customer.field_catalog where key = p_field and data_type in ('text', 'list');
  if f.key is null then return 0; end if;
  v_keys := customer.table_field_sources(f.key);
  v_multi := coalesce((select bool_or(multi) from customer.field_catalog where key = any (v_keys)), false);
  delete from customer.table_value_counts where tenant_id = p_tenant and field_key = f.key;

  if f.code_expr is not null then
    execute format(
      'insert into customer.table_value_counts (tenant_id, field_key, franchise_key, kind, value_key, label, n)'
      || ' select %1$L, %2$L, coalesce(c.franchise_group_id, %3$L), ''code'', z, z, count(distinct c.id) from customer.clients c'
      || ' cross join lateral jsonb_array_elements_text(case jsonb_typeof(%4$s) when ''array'' then %4$s when ''string'' then jsonb_build_array(%4$s) else ''[]''::jsonb end) z'
      || ' where c.tenant_id = %1$L and c.archived_at is null and c.merged_into_client_id is null group by 3, z',
      p_tenant, f.key, v_none, f.code_expr);
    get diagnostics n = row_count; v_rows := v_rows + n;
  end if;

  -- Every answer as written, by spelling: for a standardized field only the spellings not standardized yet.
  if exists (select 1 from customer.client_field_values v where v.field_key = any (v_keys) limit 1) then
    insert into customer.table_value_counts (tenant_id, field_key, franchise_key, kind, value_key, label, n)
    select p_tenant, f.key, t.fk, 'written', t.k, t.label, t.n
      from (select w.fk, w.k, min(w.raw) as label, count(distinct w.client_id) as n,
                   row_number() over (partition by w.fk order by count(distinct w.client_id) desc, w.k) as r
              from (select coalesce(c.franchise_group_id, v_none) as fk, customer.std_key(p.part) as k, btrim(p.part) as raw, v.client_id
                      from customer.client_field_values v
                      join customer.clients c on c.id = v.client_id
                      cross join lateral unnest(case when v_multi then string_to_array(v.value, ',') else array[v.value] end) p(part)
                     where v.field_key = any (v_keys) and v.source <> 'std_derived'
                       and c.tenant_id = p_tenant and c.archived_at is null and c.merged_into_client_id is null
                       and (f.code_expr is null or not exists (
                             select 1 from customer.value_interpretations i
                              where i.field_value_id = v.id and coalesce(i.part, v.value) = btrim(p.part) and i.status in ('standardized', 'missing')))) w
             where w.k is not null
             group by w.fk, w.k) t
     where t.r <= 5000;
    get diagnostics n = row_count; v_rows := v_rows + n;
  elsif f.code_expr is null then
    -- Fields without answers of their own (computed): their values.
    execute format(
      'insert into customer.table_value_counts (tenant_id, field_key, franchise_key, kind, value_key, label, n)'
      || ' select %1$L, %2$L, t.fk, ''value'', t.v, t.v, t.n from ('
      || '  select x.fk, x.v, count(*) as n, row_number() over (partition by x.fk order by count(*) desc, x.v) as r'
      || '    from (select coalesce(c.franchise_group_id, %3$L) as fk, %4$s as v from customer.clients c left join customer.client_answers a on a.client_id = c.id'
      || '           where c.tenant_id = %1$L and c.archived_at is null and c.merged_into_client_id is null) x'
      || '   where nullif(btrim(x.v), '''') is not null group by x.fk, x.v) t where t.r <= 5000',
      p_tenant, f.key, v_none, case when f.data_type = 'list' then format('unnest(%s)', f.expr) else f.expr end);
    get diagnostics n = row_count; v_rows := v_rows + n;
  end if;

  insert into customer.table_value_fields (tenant_id, field_key, refreshed_at, took_ms)
  values (p_tenant, f.key, now(), (extract(epoch from clock_timestamp() - v_started) * 1000)::integer)
  on conflict (tenant_id, field_key) do update set refreshed_at = excluded.refreshed_at, took_ms = excluded.took_ms;
  return v_rows;
end $$;
revoke all on function customer.refresh_table_values(uuid, text) from public, anon, authenticated;

-- The background job: lists someone is waiting for first (opened when over an hour old), then never counted, then the oldest (each again after 30 minutes).
create function public.customer_table_values_pass() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz := clock_timestamp() + interval '40 seconds'; r record; n integer := 0; v_busy boolean;
begin
  if not pg_try_advisory_xact_lock(520, 1) then return jsonb_build_object('skipped', 'running'); end if;
  v_busy := customer.app_busy(3);
  for r in
    select t.id as tenant_id, fc.key, s.refreshed_at, s.wanted_at
      from public.tenants t
      cross join customer.field_catalog fc
      left join customer.table_value_fields s on s.tenant_id = t.id and s.field_key = fc.key
     where fc.data_type in ('text', 'list') and fc.filterable
       and exists (select 1 from customer.clients c where c.tenant_id = t.id)
       and (s.refreshed_at is null or s.refreshed_at < now() - interval '30 minutes' or s.wanted_at > s.refreshed_at)
     order by (s.wanted_at is not null and (s.refreshed_at is null or s.wanted_at > s.refreshed_at)) desc,
              s.refreshed_at nulls first, fc.key
  loop
    exit when clock_timestamp() > v_until;
    -- While the app is busy only lists never counted, or someone is waiting for, are counted.
    continue when v_busy and r.refreshed_at is not null and not (r.wanted_at is not null and r.wanted_at > r.refreshed_at);
    perform customer.refresh_table_values(r.tenant_id, r.key);
    n := n + 1;
  end loop;
  return jsonb_build_object('fields', n);
end $$;
revoke all on function public.customer_table_values_pass() from public, anon, authenticated;
grant execute on function public.customer_table_values_pass() to service_role;

-- Opening a filter: the counted list, searched in place. Same answer shape as before.
drop function public.customer_table_values(text, text, text);
create function public.customer_table_values(p_field text, p_q text default null, p_franchise text default null)
returns jsonb
language plpgsql volatile security definer set search_path = 'public' as $$
declare
  v_tenant uuid; v_view uuid[]; f customer.field_catalog; s customer.table_value_fields; v_q text := btrim(coalesce(p_q, ''));
  v_qkey text := customer.std_key(p_q); v_codes jsonb; v_written jsonb; v_values jsonb;
  v_none constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into f from customer.field_catalog where key = p_field and data_type in ('text', 'list');
  if f.key is null or not customer.can_see_field(f.key) then raise exception 'This field has no list of values' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.franchises_in_view(p_franchise);

  select * into s from customer.table_value_fields where tenant_id = v_tenant and field_key = f.key;
  if s.refreshed_at is null then
    -- The background counts every list nobody counted yet first, even while the app is busy.
    raise exception 'The values of "%" are being counted. Try again in a minute.', f.label using errcode = 'P0001';
  end if;
  if s.refreshed_at < now() - interval '60 minutes' then
    update customer.table_value_fields set wanted_at = now() where tenant_id = v_tenant and field_key = f.key;
  end if;

  with picked as (
    select t.kind, t.value_key, min(t.label) as label, sum(t.n)::integer as n
      from customer.table_value_counts t
     where t.tenant_id = v_tenant and t.field_key = f.key
       and (v_view is null or t.franchise_key = any (v_view))
     group by t.kind, t.value_key)
  select
    (select coalesce(jsonb_agg(jsonb_build_object('value', coalesce(r.label, p.value_key), 'code', p.value_key, 'count', p.n,
                       'parent', (select pr.label from customer.ref_values pr where pr.id = r.parent_id and r.domain <> 'place')) order by p.n desc, r.label), '[]')
       from picked p left join customer.ref_values r on r.id = customer.ref_by_code(p.value_key)
      where p.kind = 'code'
        and (v_q = '' or r.label ilike '%' || v_q || '%' or exists (select 1 from customer.ref_aliases a where a.value_id = r.id and a.alias ilike '%' || v_q || '%'))),
    (select coalesce(jsonb_agg(jsonb_build_object('value', x.label, 'code', '@' || x.value_key, 'count', x.n, 'written', true) order by x.n desc, x.label), '[]')
       from (select * from picked p where p.kind = 'written' and (v_qkey is null or p.value_key like '%' || v_qkey || '%')
              order by p.n desc, p.value_key limit 2000) x),
    (select coalesce(jsonb_agg(jsonb_build_object('value', x.label, 'count', x.n) order by x.n desc, x.label), '[]')
       from (select * from picked p where p.kind = 'value' and (v_q = '' or p.label ilike '%' || v_q || '%')
              order by p.n desc, p.label limit 2000) x)
  into v_codes, v_written, v_values;

  if f.code_expr is not null then return v_codes || v_written; end if;
  if jsonb_array_length(v_written) > 0 then return v_written; end if;
  return v_values;
end $$;
revoke all on function public.customer_table_values(text, text, text) from public, anon;
grant execute on function public.customer_table_values(text, text, text) to authenticated, service_role;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('customer-table-values', '* * * * *', $j$set statement_timeout = '55s'; select public.customer_table_values_pass();$j$);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Fields read through a query per customer (phone, other numbers, other
--    names, details, employee) are filtered as one set of customers, found
--    once, instead of one query per customer: Phone contains 2.8 s -> 0.1 s,
--    Other names contains 5.2 s, Employee 2.9 s.
-- ---------------------------------------------------------------------------
alter table customer.field_catalog add column set_sql text;
comment on column customer.field_catalog.set_sql is
  'Migration 0520: for a field read through a query per customer, the same values as rows (id = the customer, v = one value); filters use it as one set.';
update customer.field_catalog set set_sql = x.q from (values
  ('phone', 'select ph.client_id as id, ph.phone as v from customer.client_phones ph where ph.kind = ''primary'''),
  ('other_phones', 'select ph.client_id as id, ph.phone as v from customer.client_phones ph where ph.kind <> ''primary'''),
  ('other_names', 'select n.client_id as id, n.name as v from customer.client_names n join customer.clients c2 on c2.id = n.client_id where n.name_key is distinct from customer.name_key(c2.primary_name)'),
  ('std_details', 'select v.client_id as id, v.value as v from customer.client_field_values v where v.field_key = ''std_details'''),
  ('employee', 'select p.client_id as id, ''yes''::text as v from customer.client_phones p join customer.employee_phones e on e.tenant_id = p.tenant_id and e.phone = p.phone')
) as x(k, q) where customer.field_catalog.key = x.k;

do $$
declare body text; k integer;
  v_patches text[][] := array[
    [$o$v_part text; v_like text;$o$, $n$v_part text; v_like text; v_neg boolean;$n$],
    [$o$  v_e := f.expr;
$o$,
     $n$  v_e := f.expr;
  -- 0520: a field read through a query per customer is filtered as one set of customers.
  if f.set_sql is not null and v_op in ('is_any_of', 'is_none_of', 'has_any_of', 'has_none_of', 'contains', 'not_contains', 'is_empty', 'is_not_empty', 'is_true', 'is_false') then
    v_neg := v_op in ('is_none_of', 'has_none_of', 'not_contains', 'is_empty', 'is_false');
    if v_op in ('is_any_of', 'is_none_of', 'has_any_of', 'has_none_of') then
      if jsonb_typeof(v_val) is distinct from 'array' or jsonb_array_length(v_val) = 0 or jsonb_array_length(v_val) > 500 then
        raise exception 'Choose 1 to 500 values' using errcode = '22023';
      end if;
      select array_agg(lower(btrim(x))) into v_text from jsonb_array_elements_text(v_val) x;
      v_part := format('lower(btrim(s.v)) = any (%L::text[])', v_text);
    elsif v_op in ('contains', 'not_contains') then
      if jsonb_typeof(v_val) is distinct from 'string' or length(btrim(v_val #>> '{}')) = 0 then raise exception 'Type the text to look for' using errcode = '22023'; end if;
      v_like := '%' || replace(replace(replace(btrim(v_val #>> '{}'), '\', '\\'), '%', '\%'), '_', '\_') || '%';
      v_part := format('s.v ilike %L', v_like);
    else
      v_part := 'nullif(btrim(s.v), '''') is not null';
    end if;
    v_part := format('c.id in (select s.id from (%s) s where %s)', f.set_sql, v_part);
    return case when v_neg then 'not (' || v_part || ')' else v_part end;
  end if;
$n$]];
begin
  body := replace(pg_get_functiondef('customer.table_condition(jsonb,integer)'::regprocedure), E'\r', '');
  for k in 1 .. array_length(v_patches, 1) loop
    if (length(body) - length(replace(body, v_patches[k][1], ''))) / length(v_patches[k][1]) <> 1 then
      raise exception '0520: table_condition has changed (patch 4.%)', k;
    end if;
    body := replace(body, v_patches[k][1], v_patches[k][2]);
  end loop;
  execute body;
end $$;
