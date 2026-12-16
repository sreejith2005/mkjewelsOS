-- 0569: the Client 360 timeline tells who the client is (owner, 2026-12-16). Both CRMs, each over its own clients.
--
--   * A new "persona" answer of crm_v2_client_tab / crm_v1_client_tab: the profile the Client Database keeps (ticket
--     size, occasion, preferences ...), the journey, habits worked out from the visits and calls, family, and the
--     remarks, follow-ups, appointments, referrals and gifts that are not part of a contact.
--   * Each timeline entry names its form or FMS and step, the call, the sheets, and the answers kept with it.
-- Rules and counts only, no AI. Reads only; sensitive fields and gift amounts keep their own permissions.
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text, p_times integer default 1) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  -- A Windows checkout may have CRLF line ends.
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> p_times then raise exception '0569: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- The answers that describe a person or a visit, with the words shown for them (not addresses, numbers or data checks).
create function customer.persona_fields() returns table(field_key text, label text)
language sql immutable set search_path = '' as $$
  values ('client_category', 'Ticket size'), ('potential', 'Potential'), ('potential_reason', 'Why high potential'), ('bridal', 'Occasion'), ('wedding_month', 'Wedding month'), ('wedding_year', 'Wedding year'),
    ('product_requirement', 'Product requirement'), ('categories_wanted', 'Wants to see more'), ('other_store_wanted', 'Wants to visit'), ('not_bought_reasons', 'Why not bought'),
    ('lead_source', 'Came through'), ('acquisition_source', 'How they found us'), ('salesperson', 'Salesperson'), ('store', 'Store'),
    ('gender', 'Gender'), ('marital_status', 'Marital status'), ('occupation', 'Occupation'), ('community', 'Community'),
    ('beverage', 'Beverage'), ('sugar', 'Sugar'), ('snack', 'Snack'), ('gift_given', 'Gift given'),
    ('communication_preference', 'Prefers contact by'), ('marketing_message', 'Marketing messages'), ('instagram_follow', 'Instagram'), ('google_review', 'Google review'),
    ('testimonial', 'Testimonial'), ('feedback', 'Feedback'), ('seen_categories', 'Seen categories'), ('bought_categories', 'Bought categories');
$$;

-- The FMS an entry belongs to, its reference and the step; the step of a form filled in JewelOS is read from its submission.
create function customer.interaction_fms(p_instance uuid, p_stage text, p_source text, p_ref text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', fl.name, 'reference', fi.reference_number, 'stage', coalesce(p_stage, (
      select st.name from public.form_submissions s join public.fms_instance_stages x on x.id = s.linked_record_id join public.fms_stages st on st.id = x.fms_stage_id
       where s.linked_module = 'fms_stage' and s.id = case when p_source = 'app_fms' and p_ref ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then p_ref::uuid end)))
    from public.fms_instances fi left join public.fms_flows fl on fl.id = fi.fms_flow_id where fi.id = p_instance and fi.tenant_id = public.current_tenant_id();
$$;

create function customer.client_persona(p_client customer.clients) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_hidden text[] := '{}'; v_gifts boolean := public.has_permission('crm.gift_entries'); v jsonb;
begin
  if not public.has_permission('customers.view_sensitive') then
    select coalesce(array_agg(key), '{}') into v_hidden from customer.field_catalog where sensitive;
  end if;
  with base as materialized (
    select i.id, i.occurred_at, i.channel, i.purpose, i.successful, i.outcome, customer.interaction_kind(i.channel, i.purpose) as kind,
           coalesce(b.name, nullif(btrim(i.store_name), '')) as branch, coalesce(u.employee_name, nullif(btrim(i.staff_name), '')) as staff,
           not exists (select 1 from customer.ingest_rows r where r.id = i.source_row and r.received_at = i.occurred_at) as date_given
      from customer.interactions i left join public.branches b on b.id = i.branch_id left join public.user_profiles u on u.id = i.staff_user_id
     where i.client_id = p_client.id and i.archived_at is null),
  came as (select base.*, case when date_given then (occurred_at at time zone 'Asia/Kolkata')::date::text else id::text end as day from base where kind in ('visit', 'purchase')),
  answers as (
    select distinct on (f.field_key) f.field_key, f.label, v.value, v.observed_at
      from customer.client_field_values v join customer.persona_fields() f on f.field_key = v.field_key join customer.sources s on s.source = v.source
     where v.client_id = p_client.id and not (f.field_key = any (v_hidden))
     order by f.field_key, s.source_rank desc, v.observed_at desc, v.created_at desc, v.id),
  facts as (
    -- The cleaned value where the field is standardized (0455), as the Client Database shows it.
    select a.field_key, a.label, a.observed_at, coalesce(case jsonb_typeof(p_client.std_values -> a.field_key)
             when 'array' then (select nullif(string_agg(x, ', '), '') from jsonb_array_elements_text(p_client.std_values -> a.field_key) x)
             when 'string' then nullif(btrim(p_client.std_values ->> a.field_key), '') end, nullif(btrim(a.value), '')) as value from answers a)
  select jsonb_build_object(
    'facts', (select coalesce(jsonb_object_agg(f.field_key, jsonb_build_object('label', f.label, 'value', f.value, 'at', f.observed_at)), '{}') from facts f where f.value is not null),
    'birthday', case when p_client.dob is not null and not ('dob' = any (v_hidden)) then jsonb_build_object('month', extract(month from p_client.dob), 'day', extract(day from p_client.dob),
                  'year', case when coalesce(p_client.dob_year_known, false) then extract(year from p_client.dob) end) end,
    'anniversary', case when p_client.anniversary is not null and not ('anniversary' = any (v_hidden)) then jsonb_build_object('month', extract(month from p_client.anniversary), 'day', extract(day from p_client.anniversary),
                  'year', case when coalesce(p_client.anniversary_year_known, false) then extract(year from p_client.anniversary) end) end,
    'journey', (select jsonb_build_object(
        'first_contact_at', min(occurred_at) filter (where date_given),
        'first_source', coalesce((select so.label from customer.sources so where so.source = p_client.first_source), p_client.first_source),
        'last_contact_at', max(occurred_at) filter (where date_given), 'last_reached_at', max(occurred_at) filter (where date_given and successful),
        'first_visit_at', min(occurred_at) filter (where date_given and kind = 'visit'), 'last_visit_at', max(occurred_at) filter (where date_given and kind = 'visit'),
        'first_purchase_at', min(occurred_at) filter (where date_given and kind = 'purchase'), 'last_purchase_at', max(occurred_at) filter (where date_given and kind = 'purchase'),
        'purchases', count(*) filter (where kind = 'purchase'), 'visits', count(*) filter (where kind = 'visit'),
        'calls', count(*) filter (where kind = 'call'), 'calls_reached', count(*) filter (where kind = 'call' and successful), 'messages', count(*) filter (where kind = 'message'),
        'undated', count(*) filter (where not date_given)) from base),
    -- Days, not records: one visit can be in the walk-in form, a sheet and the billing software.
    'bought_days', (select count(distinct day) from came where kind = 'purchase' or 'bought' = any (customer.visit_status_classes(outcome))),
    'last_came_at', (select max(occurred_at) from came where date_given),
    'came_days', (select count(distinct day) from came),
    'stores', (select coalesce(jsonb_agg(jsonb_build_object('name', branch, 'n', n) order by n desc, branch), '[]') from (select branch, count(*) as n from came where branch is not null group by 1 order by 2 desc, 1 limit 3) x),
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('name', staff, 'n', n) order by n desc, staff), '[]') from (select staff, count(*) as n from came where staff is not null group by 1 order by 2 desc, 1 limit 3) x),
    -- A sheet that gives only a day is stored at midnight: no time of day can be read from it.
    'times', (select jsonb_build_object('n', count(*), 'weekend', count(*) filter (where extract(isodow from t) in (6, 7)), 'morning', count(*) filter (where extract(hour from t) < 13),
                 'afternoon', count(*) filter (where extract(hour from t) between 13 and 16), 'evening', count(*) filter (where extract(hour from t) >= 17))
                from (select occurred_at at time zone 'Asia/Kolkata' as t from came where date_given) x where t::time <> '00:00'),
    'reached', (select coalesce(jsonb_agg(jsonb_build_object('channel', channel, 'n', n, 'ok', ok) order by ok desc, n desc, channel), '[]')
                  from (select channel, count(*) as n, count(*) filter (where successful) as ok from base where kind in ('call', 'message') group by 1 order by 3 desc, 2 desc limit 3) x),
    'reasons', (select coalesce(jsonb_agg(jsonb_build_object('name', reason, 'n', n) order by n desc, reason), '[]') from (
                  select r as reason, count(*) as n from base join customer.visit_facts f on f.interaction_id = base.id cross join unnest(f.reasons) r group by 1 order by 2 desc, 1 limit 4) x),
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('name', category, 'seen', seen, 'bought', bought) order by bought desc, seen desc, category), '[]') from (
                  select p.product_category as category, count(distinct p.interaction_id) as seen, count(distinct p.interaction_id) filter (where p.interest = 'bought') as bought
                    from customer.interaction_products p where p.client_id = p_client.id and p.product_category is not null group by 1 order by 3 desc, 2 desc, 1 limit 8) x),
    'family', (select count(*) from customer.clients m where m.household_id = p_client.household_id and m.id <> p_client.id and m.merged_into_client_id is null and m.archived_at is null
                  and customer.franchise_visible(m.franchise_group_id)),
    'referred_by', (select g.primary_name from customer.clients g where g.id = p_client.referred_by_client_id and customer.franchise_visible(g.franchise_group_id)),
    'referrals', (select count(*) from customer.referrals r where r.giver_client_id = p_client.id),
    'do_not_call', coalesce(p_client.do_not_call, false), 'segment', p_client.segment,
    -- What happened besides the contacts. A follow-up or appointment made in a contact is shown with it.
    'events', (select coalesce(jsonb_agg(to_jsonb(e) order by e.at desc, e.id), '[]') from (
        select r.id, r.created_at as at, 'remark' as type, r.body as text, u.employee_name as by, case when r.important then 'important' end as state, null::timestamptz as due_at, null::text as kind
          from customer.client_remarks r left join public.user_profiles u on u.id = r.created_by where r.client_id = p_client.id and r.withdrawn_at is null
        union all
        select f.id, f.created_at, 'follow_up', f.reason, u.employee_name, f.status, f.due_at, f.kind
          from customer.follow_ups f left join public.user_profiles u on u.id = f.assigned_to_user_id where f.client_id = p_client.id and f.origin_interaction_id is null
        union all
        select a.id, a.created_at, 'appointment', (select b.name from public.branches b where b.id = a.branch_id), null, a.status, a.scheduled_at, a.type
          from customer.appointments a where a.client_id = p_client.id and a.origin_interaction_id is null
        union all
        select r.id, r.created_at, 'referral', r.referral_name_captured, coalesce(r.crm_name, r.salesperson_name), null, null, null
          from customer.referrals r where r.giver_client_id = p_client.id
        union all
        select g.id, g.created_at, 'gift', g.gift_count || case g.gift_count when 1 then ' certificate' else ' certificates' end, g.salesperson_name, null, null, null
          from customer.gift_entries g where v_gifts and g.client_id = p_client.id and g.book = customer.current_book()
        order by 2 desc, 1 limit 200) e))
  into v;
  return v;
end $$;

-- 2. The new answer of the client tabs ------------------------------------------------------------------------------------
do $$
declare v_fn text := (select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crm_v2_client_tab__v2');
begin
  perform pg_temp.swap(v_fn, $a$'family', 'remarks') then$a$, $b$'family', 'remarks', 'persona') then$b$);
  perform pg_temp.swap(v_fn, $a$  if p_tab in ('visits', 'purchases', 'orders', 'forms_fms') then$a$, $b$  if p_tab = 'persona' then
    return jsonb_build_object('tab', p_tab, 'total', null, 'rows', customer.client_persona(k));
  end if;

  if p_tab in ('visits', 'purchases', 'orders', 'forms_fms') then$b$);
end $$;

-- 3. What each timeline entry says of itself --------------------------------------------------------------------------------
do $$
declare v_fn text := (select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crm_v2_timeline__v2');
begin
  perform pg_temp.swap(v_fn, $a$      'has_interaction_form', i.has_interaction_form,
$a$, $b$      'has_interaction_form', i.has_interaction_form, 'sheets', customer.interaction_sheets(i.id),
      'call', case when i.has_call_log then jsonb_strip_nulls(jsonb_build_object('started_at', i.call_started_at,
                'duration_seconds', i.call_duration_seconds, 'type', i.call_type, 'tag', i.call_tag, 'status', i.call_status, 'caller', i.caller_name)) end,
      'fms', customer.interaction_fms(i.fms_instance_id, i.fms_stage, i.source, i.external_ref),
      'answers', (select coalesce(jsonb_agg(jsonb_build_object('key', f.field_key, 'label', f.label, 'value', x.value) order by f.field_key), '[]'::jsonb)
                    from customer.client_field_values x join customer.persona_fields() f on f.field_key = x.field_key
                   where x.client_id = k.id and x.interaction_id = i.id and not (f.field_key = any (v_hidden))),
$b$);
  perform pg_temp.swap(v_fn, '  v_result jsonb;', '  v_result jsonb;
  v_hidden text[] := case when public.has_permission(''customers.view_sensitive'') then ''{}''::text[] else coalesce((select array_agg(c.key) from customer.field_catalog c where c.sensitive), ''{}'') end;');
end $$;

-- The Client Database page's own timeline names them too.
do $$
declare v_fn text := (select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'customer_get_timeline_v2__unmasked');
begin
  perform pg_temp.swap(v_fn, $a$'fms_stage', i.fms_stage,$a$, $b$'fms_stage', i.fms_stage, 'process_name', i.process_name, 'fms', customer.interaction_fms(i.fms_instance_id, i.fms_stage, i.source, i.external_ref),$b$);
end $$;

revoke all on function customer.interaction_fms(uuid, text, text, text), customer.persona_fields(), customer.client_persona(customer.clients) from public, anon, authenticated;
notify pgrst, 'reload schema';
