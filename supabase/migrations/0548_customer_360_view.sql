-- 0548: Customer 360 layout and timeline (owner 2026-12-12, Customer 360 brief parts A, F, G).
--
--   * Timeline: latest or earliest first, sorted on the server before the page is cut (contacts without a
--     date stay last either way); a journey summary over the whole history (first contact and its source,
--     first visit, first and last purchase, counts by kind, calls reached).
--   * Customize view: each person's own choice of sections shown, their order, the tab the page opens on
--     and the timeline order. A preference of the person, never customer data; only they read or change it.
--   * Sources and evidence: every source that holds something about the customer, with its sheet rows,
--     values (and how many are the value shown now), names, numbers, identifiers and contacts.

-- 1. Timeline -----------------------------------------------------------------------------------------
drop function if exists public.customer_get_timeline_v2(uuid, text, integer, integer);
create function public.customer_get_timeline_v2(p_client_id uuid, p_kind text default 'all', p_offset integer default 0, p_limit integer default 50,
                                                p_sort text default 'latest')
returns jsonb
language plpgsql stable security definer set search_path = public set statement_timeout = '15s'
as $function$
declare v_tenant uuid; v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_kind text := coalesce(nullif(p_kind, ''), 'all'); v_sort text := coalesce(nullif(p_sort, ''), 'latest'); v_result jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then
    raise exception 'Section access denied' using errcode = '42501';
  end if;
  if v_kind not in ('all', 'purchase', 'visit', 'call', 'message', 'other') then
    raise exception 'Unknown kind of contact' using errcode = '22023';
  end if;
  if v_sort not in ('latest', 'earliest') then raise exception 'Unknown order' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  if not exists (select 1 from customer.clients where id = p_client_id and tenant_id = v_tenant and customer.franchise_visible(franchise_group_id)) then
    raise exception 'Client not found' using errcode = 'P0002';
  end if;

  with base as (
    select i.*, customer.interaction_kind(i.channel, i.purpose) as kind,
           not exists (select 1 from customer.ingest_rows r where r.id = i.source_row and r.received_at = i.occurred_at) as date_given
      from customer.interactions i
     where i.client_id = p_client_id and i.tenant_id = v_tenant and i.archived_at is null),
  ordered as (
    select b.*, row_number() over (order by b.date_given desc,
                                            case when v_sort = 'latest' then b.occurred_at end desc,
                                            case when v_sort = 'earliest' then b.occurred_at end asc,
                                            b.created_at desc, b.id) as pos
      from base b where v_kind = 'all' or b.kind = v_kind),
  shown as (select * from ordered where pos > v_offset and pos <= v_offset + v_limit)
  select jsonb_build_object(
    'sort', v_sort,
    'total', (select count(*) from ordered),
    'undated', (select count(*) from ordered where not date_given),
    'counts', (select jsonb_build_object('all', count(*),
                 'purchase', count(*) filter (where kind = 'purchase'), 'visit', count(*) filter (where kind = 'visit'),
                 'call', count(*) filter (where kind = 'call'), 'message', count(*) filter (where kind = 'message'),
                 'other', count(*) filter (where kind = 'other')) from base),
    'journey', (select jsonb_build_object(
                 'first_contact_at', min(occurred_at) filter (where date_given),
                 'first_source', (select coalesce(so.label, x.source) from base x left join customer.sources so on so.source = x.source
                                   where x.date_given order by x.occurred_at, x.created_at limit 1),
                 'last_contact_at', max(occurred_at) filter (where date_given),
                 'last_reached_at', max(occurred_at) filter (where date_given and successful),
                 'first_visit_at', min(occurred_at) filter (where date_given and kind = 'visit'),
                 'last_visit_at', max(occurred_at) filter (where date_given and kind = 'visit'),
                 'first_purchase_at', min(occurred_at) filter (where date_given and kind = 'purchase'),
                 'last_purchase_at', max(occurred_at) filter (where date_given and kind = 'purchase'),
                 'purchases', count(*) filter (where kind = 'purchase'),
                 'visits', count(*) filter (where kind = 'visit'),
                 'calls', count(*) filter (where kind = 'call'),
                 'calls_reached', count(*) filter (where kind = 'call' and successful),
                 'messages', count(*) filter (where kind = 'message'),
                 'undated', count(*) filter (where not date_given)) from base),
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
      'interaction_id', i.id, 'interaction_code', i.interaction_code, 'occurred_at', i.occurred_at, 'date_given', i.date_given, 'kind', i.kind,
      'channel', i.channel, 'direction', i.direction, 'purpose', i.purpose,
      'outcome', i.outcome, 'result', i.result, 'successful', i.successful,
      'non_contact_reason', i.non_contact_reason, 'notes', i.notes, 'source', i.source,
      'source_label', (select so.label from customer.sources so where so.source = i.source),
      'staff', coalesce(su.employee_name, i.staff_name), 'attended_by', coalesce(au.employee_name, i.attended_by_name),
      'branch', coalesce(b.name, i.store_name), 'fms_stage', i.fms_stage,
      'has_interaction_form', i.has_interaction_form, 'sheets', customer.interaction_sheets(i.id),
      'call', case when i.has_call_log then jsonb_strip_nulls(jsonb_build_object('started_at', i.call_started_at,
                'duration_seconds', i.call_duration_seconds, 'type', i.call_type, 'tag', i.call_tag, 'status', i.call_status, 'caller', i.caller_name)) end,
      'campaign_id', i.campaign_id, 'lead_id', i.lead_id, 'parent_interaction_id', i.parent_interaction_id,
      'products', (select coalesce(jsonb_agg(jsonb_build_object('code', p.product_code, 'category', p.product_category, 'interest', p.interest)), '[]'::jsonb)
                     from customer.interaction_products p where p.interaction_id = i.id),
      'follow_ups', (select coalesce(jsonb_agg(jsonb_build_object('code', f.follow_up_code, 'kind', f.kind, 'due_at', f.due_at, 'status', f.status)), '[]'::jsonb)
                       from customer.follow_ups f where f.origin_interaction_id = i.id),
      'appointments', (select coalesce(jsonb_agg(jsonb_build_object('code', a.appointment_code, 'type', a.type, 'scheduled_at', a.scheduled_at, 'status', a.status)), '[]'::jsonb)
                         from customer.appointments a where a.origin_interaction_id = i.id))
      order by i.pos)
      from shown i
      left join public.user_profiles su on su.id = i.staff_user_id
      left join public.user_profiles au on au.id = i.attended_by_user_id
      left join public.branches b on b.id = i.branch_id), '[]'::jsonb))
  into v_result;
  return v_result;
end $function$;
revoke all on function public.customer_get_timeline_v2(uuid, text, integer, integer, text) from public, anon;
grant execute on function public.customer_get_timeline_v2(uuid, text, integer, integer, text) to authenticated, service_role;

-- 2. Each person's view of the customer page ------------------------------------------------------------
create table customer.profile_view_prefs (
  user_id uuid primary key references public.user_profiles(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  prefs jsonb not null default '{}' check (pg_column_size(prefs) <= 4096),
  updated_at timestamptz not null default now()
);
alter table customer.profile_view_prefs enable row level security;
revoke all on customer.profile_view_prefs from public, anon, authenticated;
comment on table customer.profile_view_prefs is 'Migration 0548: one person''s choice of customer page sections, order, opening tab and timeline order; never customer data.';

create function public.customer_view_prefs() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_me uuid;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select id into v_me from public.current_profile();
  return coalesce((select p.prefs from customer.profile_view_prefs p where p.user_id = v_me), '{}');
end $$;
revoke all on function public.customer_view_prefs() from public, anon;
grant execute on function public.customer_view_prefs() to authenticated;

-- Section keys are short words chosen by the app; only their shape is checked here.
create function public.customer_view_prefs_save(p_prefs jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_me uuid; v_tenant uuid; v jsonb := '{}'; k text;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select id, tenant_id into v_me, v_tenant from public.current_profile();
  if v_me is null then raise exception 'Section access denied' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_prefs, '{}')) <> 'object' then raise exception 'Preferences must be an object' using errcode = '22023'; end if;
  foreach k in array array['hidden', 'order'] loop
    if p_prefs ? k then
      if jsonb_typeof(p_prefs -> k) <> 'array' or jsonb_array_length(p_prefs -> k) > 40
         or exists (select 1 from jsonb_array_elements(p_prefs -> k) x where jsonb_typeof(x) <> 'string' or (x #>> '{}') !~ '^[a-z_]{1,30}$') then
        raise exception 'Unknown sections in %', k using errcode = '22023';
      end if;
      v := v || jsonb_build_object(k, p_prefs -> k);
    end if;
  end loop;
  if p_prefs ? 'timeline_sort' then
    if (p_prefs ->> 'timeline_sort') not in ('latest', 'earliest') then raise exception 'Unknown order' using errcode = '22023'; end if;
    v := v || jsonb_build_object('timeline_sort', p_prefs ->> 'timeline_sort');
  end if;
  if p_prefs ? 'default_tab' then
    if (p_prefs ->> 'default_tab') not in ('overview', 'activity') then raise exception 'Unknown tab' using errcode = '22023'; end if;
    v := v || jsonb_build_object('default_tab', p_prefs ->> 'default_tab');
  end if;
  insert into customer.profile_view_prefs (user_id, tenant_id, prefs) values (v_me, v_tenant, v)
  on conflict (user_id) do update set prefs = excluded.prefs, updated_at = now();
  return v;
end $$;
revoke all on function public.customer_view_prefs_save(jsonb) from public, anon;
grant execute on function public.customer_view_prefs_save(jsonb) to authenticated;

-- 3. Sources and evidence -----------------------------------------------------------------------------
create function public.customer_sources_summary(p_client_code text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare c customer.clients; v_sens boolean := public.has_permission('customers.view_sensitive'); v_hidden text[];
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into c from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_client_code, '')))
     and customer.franchise_visible(franchise_group_id);
  if c.id is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  if c.merged_into_client_id is not null then select * into c from customer.clients where id = c.merged_into_client_id; end if;
  v_hidden := case when v_sens then '{}'::text[] else coalesce((select array_agg(f.key) from customer.field_catalog f where f.sensitive), '{}') end;

  return coalesce((
    with v as (
      select x.source, x.field_key,
             row_number() over (partition by x.field_key order by s.source_rank desc, x.observed_at desc, x.created_at desc, x.id) = 1 as shown
        from customer.client_field_values x join customer.sources s on s.source = x.source
       where x.client_id = c.id and not (x.field_key = any (v_hidden))),
    per as (
      select src as source from (
        select r.source as src from customer.ingest_rows r where r.client_id = c.id and r.removed_at is null
        union select v.source from v
        union select n.source from customer.client_names n where n.client_id = c.id
        union select p.source from customer.client_phones p where p.client_id = c.id
        union select i.source from customer.client_identifiers i where i.client_id = c.id
        union select i.source from customer.interactions i where i.client_id = c.id and i.archived_at is null) z
       where src is not null)
    select jsonb_agg(jsonb_build_object(
             'source', per.source, 'label', coalesce(s.label, per.source), 'rank', s.source_rank,
             'rows', (select count(*) from customer.ingest_rows r where r.client_id = c.id and r.source = per.source and r.removed_at is null),
             'first_row_at', (select min(r.received_at) from customer.ingest_rows r where r.client_id = c.id and r.source = per.source and r.removed_at is null),
             'last_row_at', (select max(r.received_at) from customer.ingest_rows r where r.client_id = c.id and r.source = per.source and r.removed_at is null),
             'values', (select count(*) from v where v.source = per.source),
             'shown_values', (select count(*) from v where v.source = per.source and v.shown),
             'fields_shown', (select coalesce(jsonb_agg(distinct coalesce(pf.label, initcap(replace(v.field_key, '_', ' ')))), '[]')
                                from v left join customer.profile_fields pf on pf.field_key = v.field_key where v.source = per.source and v.shown),
             'names', (select count(*) from customer.client_names n where n.client_id = c.id and n.source = per.source),
             'phones', (select count(*) from customer.client_phones p where p.client_id = c.id and p.source = per.source),
             'identifiers', (select count(*) from customer.client_identifiers i where i.client_id = c.id and i.source = per.source),
             'contacts', (select count(*) from customer.interactions i where i.client_id = c.id and i.source = per.source and i.archived_at is null))
             order by s.source_rank desc nulls last, coalesce(s.label, per.source))
      from per left join customer.sources s on s.source = per.source), '[]');
end $$;
revoke all on function public.customer_sources_summary(text) from public, anon;
grant execute on function public.customer_sources_summary(text) to authenticated;
