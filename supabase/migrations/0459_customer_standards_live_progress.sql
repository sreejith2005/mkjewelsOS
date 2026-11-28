-- 0459: "% clean" moves as soon as a spelling is decided; places read first.
--
-- Owner, 2026-11-28: "i selected multiple cities ... but still the clean
-- percentage has still not moved ... and i still dont see anything merged in
-- the cities dropdown".
--
-- * The field cards counted answers from a recount that runs every 15
--   minutes. They now add up the per-spelling counts, which change the moment
--   a spelling is decided: a decided spelling counts as clean ("decided")
--   while its customers are being updated.
-- * The first reading of the place fields (city, state, country) runs before
--   the other fields, since the City filter is what people look at first.

update customer.std_jobs set priority = case field_key when 'city' then 5 when 'state' then 4 when 'country' then 4 else priority end
 where input_key is null and status in ('pending', 'running');

create or replace function customer.enqueue_std_job(p_field text, p_input_key text, p_reason text, p_actor uuid) returns uuid
language sql security definer set search_path = '' as $$
  insert into customer.std_jobs (field_key, input_key, reason, created_by, priority)
  values (p_field, p_input_key, p_reason, p_actor,
          case when p_input_key is not null then 10 when p_field = 'city' then 5 when p_field in ('state', 'country') then 4 else 0 end)
  returning id;
$$;

create or replace function public.customer_std_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform customer.std_require('customers.view_data_quality');
  return jsonb_build_object(
    'fields', coalesce((
      select jsonb_agg(jsonb_build_object('key', f.key, 'label', f.label, 'policy', f.policy, 'domain', f.ref_domain, 'multi', f.multi,
               'sensitive', f.sensitive, 'output_field', coalesce(f.output_field, f.key), 'meaning', f.meaning,
               'observations', coalesce(s.observations, 0), 'customers', coalesce(s.customers, 0),
               -- Per-spelling counts: live after each decision and each new answer.
               'statuses', case when f.policy = 'none' then '{}'::jsonb else coalesce((
                   select jsonb_object_agg(t.st, t.n) from (
                     select case when v.has_rule and v.status in ('unmapped', 'ambiguous', 'wrong_field', 'pending') then 'decided' else v.status end as st,
                            sum(v.observations)::integer as n
                       from customer.std_value_stats v where v.field_key = f.key group by 1) t), '{}'::jsonb) end,
               'values', (select count(*) from customer.ref_values r where r.domain = f.ref_domain and r.active),
               'counted_at', s.refreshed_at)
             order by f.policy = 'none', f.sort_order, f.label)
        from customer.field_catalog f
        left join customer.std_field_stats s on s.field_key = f.key
       where f.kind in ('column', 'answer') and (not f.sensitive or public.has_permission('customers.view_sensitive'))
         and (f.policy <> 'none' or coalesce(s.observations, 0) > 0)), '[]'::jsonb),
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'field', j.field_key, 'reason', j.reason, 'status', j.status,
               'processed', j.processed, 'clients', j.clients, 'created_at', j.created_at, 'finished_at', j.finished_at, 'error', j.error,
               'priority', j.priority) order by j.created_at desc), '[]'::jsonb)
               from (select * from customer.std_jobs order by created_at desc limit 20) j),
    'reading', (select coalesce(jsonb_object_agg(j.field_key, jsonb_build_object('processed', j.processed,
                  'total', (select observations from customer.std_field_stats x where x.field_key = j.field_key))), '{}'::jsonb)
                  from customer.std_jobs j where j.input_key is null and j.status in ('pending', 'running')),
    'can', jsonb_build_object('suggest', public.has_permission('customers.suggest_mappings'), 'approve', public.has_permission('customers.approve_mappings'),
             'high_impact', public.has_permission('customers.approve_high_impact'), 'reference', public.has_permission('customers.manage_reference_values'),
             'policies', public.has_permission('customers.manage_field_policies'), 'reprocess', public.has_permission('customers.reprocess_data'),
             'rollback', public.has_permission('customers.rollback_standards')));
end $$;
