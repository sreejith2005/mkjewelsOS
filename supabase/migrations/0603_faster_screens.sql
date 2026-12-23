-- 0603: faster screens, step 1 of the speed work (owner request 2026-12-23).
--
-- Production statistics (pg_stat_statements, 14-23 Dec) named the slowest calls staff wait for. This
-- migration changes how four of them work, never what they return:
--
--   1. customer.crm_analytics_clients (CRM Analytics, its filters, drill-downs and referrals): the three
--      label joins multiplied the planner's row estimates, so every client went through sorts and merge
--      joins. The labels are now one lookup. About 3x faster on 126,000 customers, same rows.
--   2. CRM Analytics' filter choices are counted once per 15 minutes per CRM and franchise view, kept in
--      customer.result_cache (server only: no grants, no policies). Access is checked before it is read and
--      the sensitive list is still removed for those without the permission.
--   3. customer_list_filters (the Client database's counts): one grouping pass instead of ten passes, and a
--      covering index so the counts read 18 MB instead of the whole customer table.
--   4. pc_work_rows_v1 (Process Coordinator Home and the All lists): supervision and follow-up details are
--      worked out once per item instead of being searched again for every row. 3,000 supervised tasks:
--      2.1 s -> 0.05 s, same rows.
--
-- And the scheduled job history (cron.job_run_details, 214,000 rows, 339 MB, never trimmed) keeps 3 days.
-- Each new version was compared row for row with the one it replaces on generated data of production size
-- (126,000 customers, 173,000 contacts, 98,000 review items; 3,000 supervised tasks); supabase/tests/0603 covers the rest.

-- 0. A small store for results that take long to count -----------------------------------------------------------
create table customer.result_cache (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (name ~ '^[a-z_]{1,60}$'),
  cache_key text not null check (length(cache_key) between 1 and 64),
  payload jsonb not null,
  computed_at timestamptz not null default now(),
  primary key (tenant_id, name, cache_key)
);
comment on table customer.result_cache is 'Counts that take seconds and change slowly (0603). Read and written only inside server functions that check access first.';
alter table customer.result_cache enable row level security;
revoke all on customer.result_cache from public, anon, authenticated, service_role;

create function customer.cached_result(p_tenant uuid, p_name text, p_key text, p_max_age interval) returns jsonb
language sql stable set search_path = '' as $$
  select r.payload from customer.result_cache r
   where r.tenant_id = p_tenant and r.name = p_name and r.cache_key = p_key and r.computed_at > now() - p_max_age;
$$;

create function customer.keep_result(p_tenant uuid, p_name text, p_key text, p_payload jsonb) returns void
language plpgsql volatile set search_path = '' as $$
begin
  insert into customer.result_cache (tenant_id, name, cache_key, payload) values (p_tenant, p_name, p_key, p_payload)
  on conflict (tenant_id, name, cache_key) do update set payload = excluded.payload, computed_at = now();
  delete from customer.result_cache where tenant_id = p_tenant and name = p_name and computed_at < now() - interval '1 day';
exception when read_only_sql_transaction then
  null; -- A read-only call still gets its answer; it is just not kept.
end $$;
revoke all on function customer.cached_result(uuid, text, text, interval) from public, anon, authenticated;
revoke all on function customer.keep_result(uuid, text, text, jsonb) from public, anon, authenticated;

-- 1. CRM Analytics: the clients in view -------------------------------------------------------------------------
create or replace function customer.crm_analytics_clients(p_tenant uuid, p_view uuid[], p_to date, p_branches uuid[], p_crm text, p_sales text)
 RETURNS TABLE(client_id uuid, client_code text, client_name text, household_id uuid, added_at timestamp with time zone, added_day date, bought_at timestamp with time zone, state text, city text, community text, source text, is_main boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with x as materialized (select coalesce(nullif(current_setting('customer.visit_filters', true), '')::jsonb, '{}'::jsonb) as f, customer.current_book() as book),
  a as materialized (
    select customer.text_list(f -> 'states') as states, customer.text_list(f -> 'cities') as cities, customer.text_list(f -> 'communities') as communities,
           customer.text_list(f -> 'sources') as sources, f ->> 'referred' as referred,
           p_branches is not null or p_crm is not null or p_sales is not null
             or f ?| array['crms', 'salespeople', 'categories', 'products', 'reasons', 'client_type', 'buyer', 'buyer_type'] as by_visit from x),
  -- Each written value is read once, not once per client.
  c as materialized (
    select c.id, c.client_code, c.primary_name, c.household_id, coalesce(c.first_seen_at, c.created_at) as added_at, c.state, c.city, c.community, c.referred_by_client_id, c.first_source
      from customer.clients_all c
     where c.tenant_id = p_tenant and c.book = (select book from x) and c.merged_into_client_id is null and c.archived_at is null
       and (p_view is null or c.franchise_group_id = any (p_view))
       and (p_to is null or coalesce(c.first_seen_at, c.created_at) < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata'))),
  -- The few distinct written values as one lookup (0603): joined three times as tables, their row estimates
  -- multiplied and pushed every client through sorts and merge joins.
  names as materialized (select coalesce(jsonb_object_agg(v, customer.dim_label(v)), '{}'::jsonb) as m
                           from (select state as v from c union select city from c union select community from c) u where v is not null),
  -- Each outcome classified once, after the distinct values are found (OFFSET 0 keeps the filter outside).
  outcomes as materialized (select array_agg(outcome) as list from (select distinct i.outcome from customer.interactions_all i where i.tenant_id = p_tenant and i.channel = 'walk_in' and i.archived_at is null offset 0) o
                             where 'bought' = any (customer.visit_status_classes(o.outcome))),
  b as materialized (select i.client_id, min(i.occurred_at) as bought_at from customer.interactions_all i
                      where i.tenant_id = p_tenant and i.book = (select book from x) and i.archived_at is null
                        and (i.purpose = 'purchase' or (i.channel = 'walk_in' and i.outcome = any ((select list from outcomes)::text[]))) group by 1),
  s as materialized (select distinct on (i.client_id) i.client_id, f.source from customer.visit_facts f join customer.interactions_all i on i.id = f.interaction_id
                      where f.tenant_id = p_tenant and f.source is not null and i.archived_at is null and i.book = (select book from x) order by i.client_id, i.occurred_at),
  k as (
    select c.id, c.client_code, c.primary_name, c.household_id, c.added_at, b.bought_at, n.m ->> c.state as state, n.m ->> c.city as city, n.m ->> c.community as community,
           coalesce(s.source, case when c.referred_by_client_id is not null or c.first_source in ('crm_referral', 'referral') then 'Referral' end) as source,
           coalesce(h.main_client_id = c.id, true) as is_main
      from c cross join names n
      left join b on b.client_id = c.id left join s on s.client_id = c.id left join customer.households h on h.id = c.household_id)
  select k.id, k.client_code, k.primary_name, k.household_id, k.added_at, (k.added_at at time zone 'Asia/Kolkata')::date, k.bought_at, k.state, k.city, k.community, k.source, k.is_main
    from k cross join a
   where (a.states is null or coalesce(upper(k.state), 'NONE') = any (a.states)) and (a.cities is null or coalesce(upper(k.city), 'NONE') = any (a.cities))
     and (a.communities is null or coalesce(upper(k.community), 'NONE') = any (a.communities)) and (a.sources is null or coalesce(upper(k.source), 'NONE') = any (a.sources))
     and (a.referred is null or customer.client_was_referred(k.id) = (a.referred = 'yes'))
     and (not a.by_visit or k.id in (select v.client_id from customer.crm_visits(p_tenant, p_view, null, p_to, p_branches, p_crm, p_sales) v));
$function$;

-- 2. CRM Analytics: the filter choices ----------------------------------------------------------------------------
create or replace function public.crm_v2_analytics_options__v2(p_franchise text)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_tenant uuid := public.crm_v2_assert_access(); v_view uuid[]; v_out jsonb; v_key text;
begin
  perform customer.crm_assert_view();
  v_view := customer.crm_filter_view(jsonb_build_object('franchise', p_franchise));
  perform set_config('customer.visit_filters', '', true);
  -- 0603: the choices change slowly and take seconds to count, so one count serves for 15 minutes, per CRM
  -- (its store) and per set of franchises in view. What the person may see is still checked above and below.
  v_key := md5(jsonb_build_object('book', customer.current_book(), 'view', v_view)::text);
  v_out := customer.cached_result(v_tenant, 'crm_analytics_options', v_key, interval '15 minutes');
  if v_out is not null then
    return case when public.has_permission('customers.view_sensitive') then v_out else v_out - 'communities' end;
  end if;
  with v as materialized (select x.client_id, coalesce(x.branch_id::text, 'none') as branch_key, x.branch_label, x.crm_key, x.crm_label, x.sales_key, x.sales_label, f.source,
            coalesce(f.viewed_groups, '{}') as viewed, coalesce(f.reasons, '{}') as reasons, coalesce(f.tags_seen, '{}') as tags_seen, coalesce(f.tags_bought, '{}') as tags_bought
       from customer.crm_visits(v_tenant, v_view, null, null, null, null, null) x left join customer.visit_facts f on f.interaction_id = x.interaction_id),
  cl as materialized (select * from customer.crm_analytics_clients(v_tenant, v_view, null, null, null, null)),
  o as (
    select 'states' as list, coalesce(upper(state), 'NONE') as value, max(coalesce(state, 'Not recorded')) as label, count(*) as n from cl group by 2
    union all select 'cities', coalesce(upper(city), 'NONE'), max(coalesce(city, 'Not recorded')), count(*) from cl group by 2
    union all select 'communities', coalesce(upper(community), 'NONE'), max(coalesce(community, 'Not recorded')), count(*) from cl group by 2
    union all select 'sources', coalesce(upper(x.source), 'NONE'), max(coalesce(x.source, 'Not recorded')), count(*) from (select client_id, source from cl union select client_id, source from v) x group by 2
    union all select 'categories', g, g, count(distinct client_id) from v, unnest(viewed) g group by 2, 3
    union all select 'reasons', r, r, count(distinct client_id) from v, unnest(reasons) r group by 2, 3
    union all select * from (select 'products', t, t, count(distinct client_id) from v, unnest(tags_seen || tags_bought) t group by 2, 3 order by 4 desc, 2 limit 300) p
    union all select 'branches', branch_key, max(branch_label), count(*) from v where branch_key <> 'none' group by 2
    union all select 'crms', crm_key, max(crm_label), count(*) from v group by 2
    union all select 'salespeople', sales_key, max(sales_label), count(*) from v group by 2)
  select coalesce(jsonb_object_agg(list, rows), '{}') into v_out from (select list, jsonb_agg(jsonb_build_object('value', value, 'label', label, 'count', n) order by n desc, label) as rows from o group by list) z;
  perform customer.keep_result(v_tenant, 'crm_analytics_options', v_key, v_out);
  return case when public.has_permission('customers.view_sensitive') then v_out else v_out - 'communities' end;
end $function$;

-- 3. Client database counts -------------------------------------------------------------------------------------
-- Every column the counts read, so they come from this index and not from the 256 MB table.
create index if not exists clients_list_counts_idx on customer.clients_all (tenant_id, book)
  include (franchise_group_id, city, community, first_origin, first_source, segment, data_problems, data_review, verify_status, buyer_marks)
  where archived_at is null;

create or replace function public.customer_list_filters__unmasked(p_franchise text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_tenant uuid; v_view uuid[]; v_sensitive boolean;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then
    raise exception 'Section access denied' using errcode = '42501';
  end if;
  v_tenant := public.current_tenant_id();
  v_view := customer.franchises_in_view(p_franchise);
  v_sensitive := public.has_permission('customers.view_sensitive');
  -- One read of the customers, only the columns counted (0476), and one grouping pass for every list of
  -- counts (0603): the lists used to read the copy again, once each.
  return (with customer_list_base as materialized (
    select city, community, coalesce(first_origin, first_source) as first_source, segment, data_problems as problems, data_review as review, verify_status as verify,
           (segment is distinct from 'buyer' and coalesce(cardinality(buyer_marks), 0) > 0) as possible,
           (data_problems = '{}' or data_review = 'main') as shown
      from customer.clients where tenant_id = v_tenant and archived_at is null and (v_view is null or franchise_group_id = any (v_view))),
  counted as materialized (
    select grouping(city, community, first_source, segment, verify) as g, city, community, first_source, segment, verify,
           count(*) as n_all, count(*) filter (where shown) as n_shown,
           count(*) filter (where possible and shown) as n_possible,
           count(*) filter (where problems <> '{}' and review is distinct from 'main') as n_problems
      from customer_list_base
     group by grouping sets ((), (city), (community), (first_source), (segment), (verify))),
  -- grouping() bits, left to right: city 16, community 8, first_source 4, segment 2, verify 1.
  whole as (select * from counted where g = 31)
  select jsonb_build_object(
    'franchise_view', to_jsonb(v_view),
    'franchises', (select coalesce(jsonb_agg(jsonb_build_object('id', fg.id, 'name', fg.name) order by fg.name), '[]'::jsonb)
                     from public.franchise_groups fg where fg.tenant_id = v_tenant and fg.is_active and customer.franchise_visible(fg.id)),
    'duplicates_to_review', case when public.has_permission('customers.review_duplicates') then
      (select count(*) from customer.identity_review r where r.tenant_id = v_tenant and r.status = 'open'
          and r.reason in ('possible_same_person', 'joined_check')) end,
    'same_name_to_review', case when public.has_permission('customers.review_duplicates') then
      (select count(*) from customer.identity_review r where r.tenant_id = v_tenant and r.status = 'open' and r.reason = 'same_name_check') end,
    'shared_phone_to_review', case when public.has_permission('customers.review_duplicates') then
      (select count(*) from customer.identity_review r where r.tenant_id = v_tenant and r.status = 'open' and r.reason = 'shared_phone_check') end,
    -- 0527: customers by what their check found (all customers in view, set aside ones included).
    'verification', (select coalesce(jsonb_object_agg(verify, n_all), '{}'::jsonb) from counted where g = 30 and verify is not null),
    'total', coalesce((select n_all from whole), 0),
    -- 0554: non-clients marked a buyer elsewhere (in the Lead count of 'segments' too).
    'possible_clients', coalesce((select n_possible from whole), 0),
    'can_view_data_quality', public.has_permission('customers.view_data_quality'),
    -- Customers with bad data, each kind counted (migration 0451); they are not in the main list.
    'data_problems', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (
        select k, count(*) n from customer_list_base, unnest(problems) k where problems <> '{}' group by k) t),
    'with_data_problems', coalesce((select n_problems from whole), 0),
    'cities', (select coalesce(jsonb_agg(jsonb_build_object('value', city, 'count', n) order by n desc, city), '[]'::jsonb)
                 from (select city, n_shown n from counted where g = 15 and city is not null and n_shown > 0 order by n_shown desc limit 300) t),
    'communities', (select coalesce(jsonb_agg(jsonb_build_object('value', community, 'count', n) order by n desc, community), '[]'::jsonb)
                      from (select community, n_shown n from counted where g = 23 and community is not null and v_sensitive and n_shown > 0 order by n_shown desc limit 300) t),
    'first_sources', (select coalesce(jsonb_agg(jsonb_build_object('value', t.first_source, 'label', coalesce(s.label, t.first_source), 'count', t.n) order by t.n desc), '[]'::jsonb)
                        from (select b.first_source, b.n_shown n from counted b where b.g = 27 and b.first_source is not null and b.n_shown > 0) t
                        left join customer.sources s on s.source = t.first_source),
    'segments', (select coalesce(jsonb_object_agg(segment, n_shown), '{}'::jsonb) from counted where g = 29 and n_shown > 0),
    'import', (select coalesce(jsonb_agg(jsonb_build_object('source', i.source, 'label', coalesce(s.label, i.source), 'scheduled', coalesce(s.scheduled, false),
                         'last_run_at', i.last_run_at, 'rows_received', i.rows_received, 'failed', i.last_error is not null,
                         'error', i.last_error, 'error_since', i.error_since, 'last_ok_at', i.last_ok_at, 'last_full_pass_at', i.last_full_pass_at)
                         order by coalesce(s.label, i.source)), '[]'::jsonb)
                 from customer.ingest_state i left join customer.source_tables s on s.source = i.source
                where i.tenant_id = v_tenant)));
end $function$;

-- 4. Process Coordinator work rows --------------------------------------------------------------------------------
create or replace function public.pc_work_rows_v1(p_actor uuid, p_tenant uuid, p_tz text)
 RETURNS TABLE(work_id uuid, kind text, category text, task_id uuid, stage_id uuid, instance_id uuid, flow_id uuid, flow_name text, stage_key text, stage_name text, stage_order integer, title text, reference_number text, due timestamp with time zone, status text, priority text, done_at timestamp with time zone, created_by uuid, mine boolean, supervised boolean, bucket text, result text, days_late integer, supervised_since timestamp with time zone, doer_ids uuid[], doer_names text, department_names text, assigner_name text, follow_ups_today jsonb, followed_slots text[], last_follow_up_at timestamp with time zone, follow_ups_total integer, revisions integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with clock as (
    select now() t_now,((now() at time zone p_tz)::date) today,
      ((now() at time zone p_tz)::date)::timestamp at time zone p_tz day_start,
      (((now() at time zone p_tz)::date)+1)::timestamp at time zone p_tz day_end
  ), sup as materialized (
    select coalesce(w.task_instance_id,w.fms_instance_stage_id) wid,w.doer_id,w.department_id,w.assigned_at
    from work_supervisions w where w.tenant_id=p_tenant and w.coordinator_id=p_actor and w.ended_at is null
  ), own as materialized (
    select ta.task_instance_id wid from task_assignees ta
    where ta.user_profile_id=p_actor and ta.is_active and (ta.role_at_task='doer' or ta.role_at_task is null)
    union
    select v.id from fms_instance_stages v,clock c where p_actor=any(v.assigned_to)
      and (v.status::text in ('pending','in_progress','in_review','overdue','blocked') or v.actual_datetime>=c.day_start)
  ), keys as materialized (select wid from sup union select wid from own),
  -- 0603: what each item's supervision and follow-ups add, worked out once per item. Looked up row by row in
  -- the lists above (which have no index), they made a coordinator's Home slower with every item supervised.
  sup_by as materialized (
    select s.wid,min(s.assigned_at) since,array_agg(distinct s.doer_id) doer_ids,
      string_agg(distinct u.employee_name,', ') doer_names,string_agg(distinct d.name,', ') department_names
    from sup s left join user_profiles u on u.id=s.doer_id left join departments d on d.id=s.department_id
    group by s.wid
  ), acts as materialized (
    select coalesce(x.task_instance_id,x.fms_instance_stage_id) wid,x.created_at,x.action,x.remark,x.revised_to,x.actor_id
    from supervision_activities x
    where coalesce(x.task_instance_id,x.fms_instance_stage_id) in (select wid from keys)
      and (pc_follow_up_counts(x.action) or x.action='revise')
  ), mine_today as materialized (
    select distinct on (a.wid,a.created_at,a.action) a.*,pc_follow_up_slot_of(a.created_at,p_tz) slot
    from acts a cross join clock c
    where a.actor_id=p_actor and pc_follow_up_counts(a.action) and a.created_at>=c.day_start and a.created_at<c.day_end
  ), today_by as materialized (
    select m.wid,jsonb_agg(jsonb_build_object('slot',m.slot,'at',m.created_at,'action',m.action,'remark',m.remark,'revised_to',m.revised_to) order by m.created_at) follow_ups,
      array_agg(distinct m.slot) slots
    from mine_today m group by m.wid
  ), acts_by as materialized (
    select a.wid,
      max(a.created_at) filter (where a.actor_id is not null and pc_follow_up_counts(a.action)) last_at,
      (count(distinct (a.created_at,a.action)) filter (where a.actor_id is not null and pc_follow_up_counts(a.action)))::int total,
      (count(distinct a.created_at) filter (where a.action='revise'))::int revisions
    from acts a group by a.wid
  ),
  work as materialized (
    select t.id wid,'task'::text kind,
      case t.task_type::text when 'checklist' then 'checklist' when 'fms' then 'fms' else 'delegation' end category,
      t.id task_id,null::uuid stage_id,null::uuid instance_id,null::uuid flow_id,null::text flow_name,null::text stage_key,
      null::text stage_name,null::integer stage_order,t.title,null::text reference_number,
      coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime) due,t.status::text status,t.priority::text priority,
      t.actual_datetime done_at,t.created_by
    from task_instances t join keys k on k.wid=t.id cross join clock c
    where t.tenant_id=p_tenant and t.deleted_at is null
      and (t.status::text not in ('completed','rejected') or (t.status::text='completed' and t.actual_datetime>=c.day_start))
    union all
    select v.id,'fms','fms',null,v.id,fi.id,fi.flow_family_id,ff.name,st.stage_key,st.name,st.sort_order,
      concat(ff.name,' · ',st.name),fi.reference_number,v.planned_datetime,v.status::text,fi.priority::text,v.actual_datetime,fi.started_by
    from fms_instance_stages v join keys k on k.wid=v.id join fms_instances fi on fi.id=v.fms_instance_id
      join fms_stages st on st.id=v.fms_stage_id join fms_flows ff on ff.id=fi.fms_flow_id cross join clock c
    where fi.tenant_id=p_tenant and fi.status::text<>'cancelled' and st.step_type in ('task','approval','form')
      and coalesce(v.outcome,'') not in ('condition_skipped','workflow_closed')
      and (v.status::text in ('pending','in_progress','in_review','overdue','blocked') or (v.status::text='completed' and v.actual_datetime>=c.day_start))
  )
  select w.wid,w.kind,w.category,w.task_id,w.stage_id,w.instance_id,w.flow_id,w.flow_name,w.stage_key,w.stage_name,w.stage_order,
    w.title,w.reference_number,w.due,w.status,w.priority,w.done_at,w.created_by,
    o.wid is not null,sb.wid is not null,
    case when w.status='completed' then 'done' when w.due is null then 'no_date'
      when w.status='overdue' or w.due<c.t_now then 'overdue' when w.due<c.day_end then 'today' else 'upcoming' end,
    case when w.status<>'completed' then null when w.done_at is null then 'untimed' when w.due is null or w.done_at<=w.due then 'on_time' else 'late' end,
    case when w.due is not null and w.status<>'completed' then greatest(c.today-(w.due at time zone p_tz)::date,0) end,
    sb.since,
    coalesce(sb.doer_ids,array[p_actor]),
    coalesce(sb.doer_names,(select u.employee_name from user_profiles u where u.id=p_actor)),
    sb.department_names,
    (select u.employee_name from user_profiles u where u.id=w.created_by),
    coalesce(t.follow_ups,'[]'::jsonb),
    coalesce(t.slots,'{}'::text[]),
    ab.last_at,
    coalesce(ab.total,0),
    coalesce(ab.revisions,0)
  from work w cross join clock c
    left join own o on o.wid=w.wid left join sup_by sb on sb.wid=w.wid
    left join today_by t on t.wid=w.wid left join acts_by ab on ab.wid=w.wid
$function$;

-- 5. Scheduled job history: three days are enough to see what ran ---------------------------------------------------
do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('cron-history-trim', '17 22 * * *', $c$delete from cron.job_run_details where end_time < now() - interval '3 days'$c$);
  end if;
end $$;
