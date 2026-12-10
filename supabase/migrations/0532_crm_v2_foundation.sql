-- 0532: CRM V2, phase 1 (owner, 2026-12-10).
--
-- Owner decisions for CRM V2 (see docs/architecture/crm-v2.md):
--   * One customer master. CRM V2 is a new set of screens over the existing
--     customer schema; there is no second customer database and nothing is
--     copied. The current CRM screens and their functions are unchanged.
--   * CRM V2 opens for Super Admin, and for anyone a Super Admin grants the
--     new permission `crm.version_two` (Settings -> Permissions).
--
-- This migration adds only reads:
--   public.crm_v2_find_by_phone(phone)       everyone holding a number, for
--                                            "+ Add client entry"
--   public.crm_v2_client_360(client_code)    the Client 360 summary
--   public.crm_v2_timeline(code, filters, offset, limit)
--                                            the customer journey, filtered by
--                                            period, kind and branch, newest or
--                                            oldest first, a page at a time
-- Each needs the CRM section switched on, `crm.view` and `crm.version_two`, and sees
-- only customers in the person's franchises (customer.franchise_visible), the
-- same rule as the Client database. Nothing here writes.
set search_path = public, extensions;

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('crm.version_two', 'action', null, '{super_admin}', 1413);
-- permission-catalog:end

create function public.crm_v2_assert_access() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('crm.version_two')) then
    raise exception 'You cannot open CRM V2' using errcode = '42501';
  end if;
  return public.current_tenant_id();
end $$;
revoke all on function public.crm_v2_assert_access() from public, anon, authenticated, service_role;

-- A visible customer by code; a merged code answers with the customer it went into.
create function public.crm_v2_client_by_code(p_tenant uuid, p_client_code text) returns customer.clients
language plpgsql stable security definer set search_path = '' as $$
declare v customer.clients;
begin
  select * into v from customer.clients k
   where k.tenant_id = p_tenant and k.client_code = upper(btrim(coalesce(p_client_code, '')))
     and customer.franchise_visible(k.franchise_group_id);
  if v.id is null then raise exception 'Client not found' using errcode = 'P0002'; end if;
  return v;
end $$;
revoke all on function public.crm_v2_client_by_code(uuid, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- + Add client entry: who holds this number
-- ---------------------------------------------------------------------------
create function public.crm_v2_find_by_phone(p_phone text) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '10s' as $$
declare v_tenant uuid := public.crm_v2_assert_access(); v_phone text := customer.normalize_phone(p_phone); v_home uuid[];
begin
  if v_phone is null then
    return jsonb_build_object('phone', null, 'valid', false, 'matches', '[]'::jsonb);
  end if;
  v_home := customer.franchises_in_view('home');
  return jsonb_build_object('phone', v_phone, 'valid', true, 'matches', (
    select coalesce(jsonb_agg(jsonb_build_object(
        'client_id', k.id, 'client_code', k.client_code, 'name', k.primary_name,
        'city', coalesce(nullif(k.city, ''), nullif(k.locality, '')),
        'customer_type', coalesce(nullif(k.segment, ''), nullif(k.lifecycle_stage, '')),
        'original_source', coalesce((select so.label from customer.sources so where so.source = k.first_source), k.first_source),
        'first_seen_at', k.first_seen_at,
        'last_interaction_at', k.last_contacted_at,
        'last_branch', (select coalesce(b.name, i.store_name) from customer.interactions i
                          left join public.branches b on b.id = i.branch_id
                         where i.client_id = k.id and i.archived_at is null and coalesce(b.name, i.store_name) is not null
                         order by i.occurred_at desc, i.created_at desc limit 1),
        'franchise', (select fg.name from public.franchise_groups fg where fg.id = k.franchise_group_id),
        'other_names', (select coalesce(jsonb_agg(n.name order by n.last_seen_at desc), '[]'::jsonb) from (
            select n.name, n.last_seen_at from customer.client_names n
             where n.client_id = k.id and n.name_key is distinct from customer.name_key(k.primary_name)
             order by n.last_seen_at desc limit 5) n),
        'verify_status', k.verify_status,
        'interaction_count', k.interaction_count,
        'last_purchase_at', k.last_purchase_at)
        order by (k.franchise_group_id = any (coalesce(v_home, '{}'))) desc, k.last_contacted_at desc nulls last, k.client_code), '[]'::jsonb)
      from customer.client_phones p
      join customer.clients k on k.id = p.client_id
     where p.tenant_id = v_tenant and p.phone = v_phone
       and k.merged_into_client_id is null and k.archived_at is null
       and customer.franchise_visible(k.franchise_group_id)));
end $$;
revoke all on function public.crm_v2_find_by_phone(text) from public, anon;
grant execute on function public.crm_v2_find_by_phone(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Client 360 summary
-- ---------------------------------------------------------------------------
create function public.crm_v2_client_360(p_client_code text) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '15s' as $$
declare v_tenant uuid := public.crm_v2_assert_access(); k customer.clients; v jsonb;
begin
  k := public.crm_v2_client_by_code(v_tenant, p_client_code);
  if k.merged_into_client_id is not null then
    return jsonb_build_object('merged_into', (select m.client_code from customer.clients m where m.id = k.merged_into_client_id));
  end if;

  with base as (
    select i.*, customer.interaction_kind(i.channel, i.purpose) as kind, coalesce(b.name, i.store_name) as branch
      from customer.interactions i
      left join public.branches b on b.id = i.branch_id
     where i.client_id = k.id and i.tenant_id = v_tenant and i.archived_at is null),
  first_purchase as (select * from base where kind = 'purchase' order by occurred_at, created_at limit 1),
  latest as (select * from base order by occurred_at desc, created_at desc limit 1)
  select jsonb_build_object(
    'client', jsonb_build_object(
      'id', k.id, 'client_code', k.client_code, 'name', k.primary_name,
      'phones', (select coalesce(jsonb_agg(jsonb_build_object('phone', p.phone, 'kind', p.kind) order by (p.kind = 'primary') desc, p.first_seen_at), '[]'::jsonb)
                   from customer.client_phones p where p.client_id = k.id),
      'city', k.city, 'locality', k.locality, 'state', k.state, 'pincode', k.pincode,
      'customer_type', coalesce(nullif(k.segment, ''), nullif(k.lifecycle_stage, '')),
      'segment', k.segment, 'lifecycle_stage', k.lifecycle_stage,
      'original_source', coalesce((select so.label from customer.sources so where so.source = k.first_source), k.first_source),
      'first_seen_at', k.first_seen_at, 'last_contacted_at', k.last_contacted_at,
      'franchise', (select fg.name from public.franchise_groups fg where fg.id = k.franchise_group_id),
      'verify_status', k.verify_status, 'do_not_call', k.do_not_call,
      'archived', k.archived_at is not null, 'archive_reason', k.archive_reason,
      'communication_preference', k.communication_preference,
      'has_birthday', k.dob is not null, 'has_anniversary', k.anniversary is not null),
    'journey', jsonb_build_object(
      'first_interaction_at', (select min(occurred_at) from base),
      'latest_interaction_at', (select max(occurred_at) from base),
      'total', (select count(*) from base),
      'counts', (select jsonb_build_object(
          'purchase', count(*) filter (where kind = 'purchase'), 'visit', count(*) filter (where kind = 'visit'),
          'call', count(*) filter (where kind = 'call'), 'message', count(*) filter (where kind = 'message'),
          'other', count(*) filter (where kind = 'other')) from base),
      'branches_visited', (select count(distinct branch) from base where kind in ('visit', 'purchase') and branch is not null),
      'follow_ups', (select count(*) from customer.follow_ups f where f.client_id = k.id),
      'open_follow_ups', (select count(*) from customer.follow_ups f where f.client_id = k.id and f.status = 'pending'),
      'last_purchase_at', (select max(occurred_at) from base where kind = 'purchase')),
    'sources', jsonb_build_object(
      'original_source', coalesce((select so.label from customer.sources so where so.source = k.first_source), k.first_source),
      'first_capture_at', k.first_seen_at,
      'latest_channel', (select channel from latest),
      'latest_source', (select coalesce(so.label, l.source) from latest l left join customer.sources so on so.source = l.source),
      'conversion_branch', (select branch from first_purchase)),
    'recent_visit', (select jsonb_build_object('occurred_at', occurred_at, 'branch', branch, 'outcome', outcome, 'interaction_code', interaction_code)
                       from base where kind = 'visit' order by occurred_at desc, created_at desc limit 1),
    'latest_purchase', (select jsonb_build_object('occurred_at', occurred_at, 'branch', branch, 'outcome', outcome, 'interaction_code', interaction_code)
                          from base where kind = 'purchase' order by occurred_at desc, created_at desc limit 1),
    'next_follow_up', (select jsonb_build_object('code', f.follow_up_code, 'kind', f.kind, 'due_at', f.due_at, 'reason', f.reason,
                              'assigned_to', u.employee_name)
                         from customer.follow_ups f left join public.user_profiles u on u.id = f.assigned_to_user_id
                        where f.client_id = k.id and f.status = 'pending' order by f.due_at limit 1),
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('category', c.category, 'seen', c.seen, 'bought', c.bought) order by c.total desc, c.category), '[]'::jsonb)
                     from (select p.product_category as category, count(*) as total,
                                  count(*) filter (where p.interest in ('seen', 'interested')) as seen,
                                  count(*) filter (where p.interest in ('ordered', 'bought')) as bought
                             from customer.interaction_products p
                            where p.client_id = k.id and p.product_category is not null
                            group by p.product_category order by count(*) desc limit 6) c),
    'branches', (select coalesce(jsonb_agg(b.branch order by b.branch), '[]'::jsonb) from (select distinct branch from base where branch is not null) b))
  into v;
  return v;
end $$;
revoke all on function public.crm_v2_client_360(text) from public, anon;
grant execute on function public.crm_v2_client_360(text) to authenticated;

-- ---------------------------------------------------------------------------
-- The journey, filtered and paged
-- ---------------------------------------------------------------------------
create function public.crm_v2_timeline(p_client_code text, p_filters jsonb default '{}'::jsonb, p_offset integer default 0, p_limit integer default 50)
returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '15s' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  k customer.clients;
  v_filters jsonb := coalesce(p_filters, '{}'::jsonb);
  v_kind text := coalesce(nullif(v_filters->>'kind', ''), 'all');
  v_branch text := nullif(btrim(coalesce(v_filters->>'branch', '')), '');
  v_order text := coalesce(nullif(v_filters->>'order', ''), 'newest');
  v_tz text;
  v_from timestamptz; v_to timestamptz;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_result jsonb;
begin
  if v_kind not in ('all', 'purchase', 'visit', 'call', 'message', 'other') then
    raise exception 'Unknown kind of contact' using errcode = '22023';
  end if;
  if v_order not in ('newest', 'oldest') then raise exception 'Unknown order' using errcode = '22023'; end if;
  k := public.crm_v2_client_by_code(v_tenant, p_client_code);
  select coalesce(t.timezone, 'Asia/Kolkata') into v_tz from public.tenants t where t.id = v_tenant;
  begin
    v_from := case when nullif(v_filters->>'from', '') is null then null else ((v_filters->>'from')::date)::timestamp at time zone v_tz end;
    v_to := case when nullif(v_filters->>'to', '') is null then null else ((v_filters->>'to')::date + 1)::timestamp at time zone v_tz end;
  exception when others then
    raise exception 'Choose valid dates' using errcode = '22023';
  end;
  if v_from is not null and v_to is not null and v_to <= v_from then
    raise exception 'The end date is before the start date' using errcode = '22023';
  end if;

  with base as (
    select i.*, customer.interaction_kind(i.channel, i.purpose) as kind, coalesce(b.name, i.store_name) as branch_name,
           not exists (select 1 from customer.ingest_rows r where r.id = i.source_row and r.received_at = i.occurred_at) as date_given
      from customer.interactions i
      left join public.branches b on b.id = i.branch_id
     where i.client_id = k.id and i.tenant_id = v_tenant and i.archived_at is null
       and (v_from is null or i.occurred_at >= v_from)
       and (v_to is null or i.occurred_at < v_to)
       and (v_branch is null or coalesce(b.name, i.store_name) = v_branch)),
  shown as (
    select * from base where v_kind = 'all' or kind = v_kind
     order by date_given desc,
              case when v_order = 'oldest' then occurred_at end asc,
              case when v_order = 'newest' then occurred_at end desc,
              created_at, id
     offset v_offset limit v_limit)
  select jsonb_build_object(
    'timezone', v_tz,
    'total', (select count(*) from base where v_kind = 'all' or kind = v_kind),
    'counts', (select jsonb_build_object('all', count(*),
                 'purchase', count(*) filter (where kind = 'purchase'), 'visit', count(*) filter (where kind = 'visit'),
                 'call', count(*) filter (where kind = 'call'), 'message', count(*) filter (where kind = 'message'),
                 'other', count(*) filter (where kind = 'other')) from base),
    'entries', (select coalesce(jsonb_agg(jsonb_build_object(
      'interaction_id', i.id, 'interaction_code', i.interaction_code, 'occurred_at', i.occurred_at, 'date_given', i.date_given, 'kind', i.kind,
      'channel', i.channel, 'direction', i.direction, 'purpose', i.purpose,
      'outcome', i.outcome, 'result', i.result, 'successful', i.successful,
      'non_contact_reason', i.non_contact_reason, 'notes', i.notes, 'source', i.source,
      'source_label', (select so.label from customer.sources so where so.source = i.source),
      'staff', coalesce(su.employee_name, i.staff_name), 'attended_by', coalesce(au.employee_name, i.attended_by_name),
      'branch', i.branch_name, 'fms_stage', i.fms_stage, 'process_name', i.process_name,
      'has_interaction_form', i.has_interaction_form,
      'products', (select coalesce(jsonb_agg(jsonb_build_object('code', p.product_code, 'category', p.product_category, 'interest', p.interest)), '[]'::jsonb)
                     from customer.interaction_products p where p.interaction_id = i.id),
      'follow_ups', (select coalesce(jsonb_agg(jsonb_build_object('code', f.follow_up_code, 'kind', f.kind, 'due_at', f.due_at, 'status', f.status)), '[]'::jsonb)
                       from customer.follow_ups f where f.origin_interaction_id = i.id),
      'appointments', (select coalesce(jsonb_agg(jsonb_build_object('code', a.appointment_code, 'type', a.type, 'scheduled_at', a.scheduled_at, 'status', a.status)), '[]'::jsonb)
                         from customer.appointments a where a.origin_interaction_id = i.id))
      order by i.date_given desc,
               case when v_order = 'oldest' then i.occurred_at end asc,
               case when v_order = 'newest' then i.occurred_at end desc,
               i.created_at, i.id), '[]'::jsonb)
      from shown i
      left join public.user_profiles su on su.id = i.staff_user_id
      left join public.user_profiles au on au.id = i.attended_by_user_id))
  into v_result;
  return v_result;
end $$;
revoke all on function public.crm_v2_timeline(text, jsonb, integer, integer) from public, anon;
grant execute on function public.crm_v2_timeline(text, jsonb, integer, integer) to authenticated;

notify pgrst, 'reload schema';
