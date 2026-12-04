-- 0508: The customer Timeline: rows without a date, and a clearer layout.
--
-- (Merged first as 0504, then 0506; neither number was free on production,
-- where a parallel session also applied 0506 reconcile_customer_timeline_v2.
-- This version replaces whatever that created, so the database matches the
-- web app on main: the functions are dropped if present and created again.)
--
-- Several sheets give no date for a row (old customer data, master sheet rows
-- without LAST INTERACTION DATE, Ahmedabad lists, account lists ...). Their
-- importers date such a row on the day the sheet was read, so a customer's
-- Timeline showed old contacts as if they happened that day, above real ones.
--
-- customer_get_timeline_v2 (customer_get_timeline is unchanged):
-- * date_given: false when the contact's date is the moment its sheet row was
--   read (customer.ingest_rows.received_at, set once when the row first
--   arrives), i.e. the sheet had no date. Such contacts come after every dated
--   one, in their own group, never mixed in by the read date.
-- * kind: purchase (purpose purchase, or the billing software), visit (store
--   or exhibition), call, message (WhatsApp, Instagram, website) or other;
--   the Timeline filters by it, and counts each kind.
-- * source_label: the sheet the contact came from (customer.sources).
-- * Paged by position (offset), as dated and undated contacts are ordered
--   apart; the same access rules as customer_get_timeline.

-- Whatever an earlier attempt created under these names is replaced.
drop function if exists public.customer_get_timeline_v2(uuid, text, integer, integer);
drop function if exists customer.interaction_kind(text, text);

create function customer.interaction_kind(p_channel text, p_purpose text) returns text
language sql immutable set search_path = '' as $$
  select case when p_purpose = 'purchase' or p_channel = 'software' then 'purchase'
              when p_channel in ('walk_in', 'exhibition') then 'visit'
              when p_channel in ('call', 'video_call') then 'call'
              when p_channel in ('whatsapp', 'instagram', 'instagram_ads', 'website') then 'message'
              else 'other' end;
$$;
revoke all on function customer.interaction_kind(text, text) from public, anon, authenticated;

create function public.customer_get_timeline_v2(p_client_id uuid, p_kind text default 'all', p_offset integer default 0, p_limit integer default 50)
returns jsonb
language plpgsql stable security definer set search_path = 'public' set statement_timeout = '15s' as $$
declare v_tenant uuid; v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_kind text := coalesce(nullif(p_kind, ''), 'all'); v_result jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then
    raise exception 'Section access denied' using errcode = '42501';
  end if;
  if v_kind not in ('all', 'purchase', 'visit', 'call', 'message', 'other') then
    raise exception 'Unknown kind of contact' using errcode = '22023';
  end if;
  v_tenant := public.current_tenant_id();
  if not exists (select 1 from customer.clients where id = p_client_id and tenant_id = v_tenant and customer.franchise_visible(franchise_group_id)) then
    raise exception 'Client not found' using errcode = 'P0002';
  end if;

  with base as (
    select i.*, customer.interaction_kind(i.channel, i.purpose) as kind,
           not exists (select 1 from customer.ingest_rows r where r.id = i.source_row and r.received_at = i.occurred_at) as date_given
      from customer.interactions i
     where i.client_id = p_client_id and i.tenant_id = v_tenant and i.archived_at is null),
  shown as (
    select * from base where v_kind = 'all' or kind = v_kind
     order by date_given desc, occurred_at desc, created_at desc, id
     offset v_offset limit v_limit)
  select jsonb_build_object(
    'total', (select count(*) from base where v_kind = 'all' or kind = v_kind),
    'undated', (select count(*) from base where not date_given and (v_kind = 'all' or kind = v_kind)),
    'counts', (select jsonb_build_object('all', count(*),
                 'purchase', count(*) filter (where kind = 'purchase'), 'visit', count(*) filter (where kind = 'visit'),
                 'call', count(*) filter (where kind = 'call'), 'message', count(*) filter (where kind = 'message'),
                 'other', count(*) filter (where kind = 'other')) from base),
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
      order by i.date_given desc, i.occurred_at desc, i.created_at desc, i.id)
      from shown i
      left join public.user_profiles su on su.id = i.staff_user_id
      left join public.user_profiles au on au.id = i.attended_by_user_id
      left join public.branches b on b.id = i.branch_id), '[]'::jsonb))
  into v_result;
  return v_result;
end $$;
revoke all on function public.customer_get_timeline_v2(uuid, text, integer, integer) from public, anon;
grant execute on function public.customer_get_timeline_v2(uuid, text, integer, integer) to authenticated, service_role;
