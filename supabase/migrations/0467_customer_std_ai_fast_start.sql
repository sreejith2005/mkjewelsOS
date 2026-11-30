-- 0467: "Clean up all fields with AI" starts at once; progress and the list of
-- doubts load fast; all doubts of all fields on one page.
--
-- Owner, 2026-11-30 16:14: pressing "Clean up all fields with AI" showed
-- "canceling statement due to statement timeout", and the field's AI box
-- stayed on "Loading…".
-- Cause: customer_std_ai_auto queued every open spelling and re-checked every
-- earlier decision inside the button's request, and customer_std_ai_progress /
-- customer_std_ai_suggestions counted customers over value_interpretations
-- and client_field_values while the page waited. Requests time out after
-- about 8 seconds.
-- Now:
--   * The button only switches the clean-up on and asks for a queue refresh;
--     the cron job customer-std-ai-prepare (every minute, up to 55 seconds)
--     queues spellings, re-checks earlier decisions, sends suggestions of the
--     first, browser-only AI (0462/0463) back to the AI, and stores the counts.
--   * Progress reads those stored counts plus small live queue counts.
--   * Suggestions: one list for all fields (filter by field, search, pages of
--     up to 100), the ids of everything shown for "Approve all", and sensitive
--     fields only for people allowed to see them.

set statement_timeout = '20min';

alter table customer.std_ai_settings
  add column enqueue_requested boolean not null default false,
  add column counts jsonb not null default '{}',
  add column counted_at timestamptz;

create index client_field_values_derived_client_idx on customer.client_field_values (client_id) where source = 'std_derived';
create index value_interpretations_cross_rule_idx on customer.value_interpretations (client_id) where status = 'cross_field' and method = 'rule';

-- The heavy part, on the server.
create function customer.std_ai_prepare() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_set customer.std_ai_settings; n integer := 0; m integer := 0; v integer := 0;
begin
  select * into v_set from customer.std_ai_settings for update;
  if v_set.enqueue_requested then
    -- Suggestions of the first AI (browser, 0462/0463) are read again by the
    -- server AI, which keeps more detail.
    with old as (
      update customer.std_rules r set status = 'rejected', ended_at = now(),
             reason = left(coalesce(r.reason, '') || ' (read again by the server AI)', 240)
       where r.status = 'draft' and r.proposed_by = 'ai'
         and exists (select 1 from customer.std_ai_runs x where x.id = r.ai_run_id and x.mode = 'person')
      returning r.field_key, r.input_key)
    insert into customer.std_ai_queue (field_key, input_key)
    select distinct field_key, input_key from old
    on conflict (field_key, input_key) do update set state = 'pending', next_at = now(), attempts = 0, updated_at = now();
    get diagnostics v = row_count;
    n := customer.std_ai_enqueue(null);
    m := customer.std_ai_queue_rechecks();
    update customer.std_ai_queue set state = 'pending', attempts = 0, next_at = now(), updated_at = now() where state = 'failed';
    update customer.std_ai_settings set enqueue_requested = false;
  end if;

  update customer.std_ai_settings set counted_at = now(), counts = jsonb_build_object(
    'fields', (select coalesce(jsonb_object_agg(t.field_key, jsonb_build_object(
                  'spellings', t.spellings, 'spellings_clean', t.spellings_clean, 'answers', t.answers, 'answers_clean', t.answers_clean,
                  'auto_applied', (select count(*) from customer.std_rules r where r.field_key = t.field_key and r.status = 'approved' and r.auto_applied))), '{}')
                 from (select s.field_key, count(*) as spellings,
                              count(*) filter (where s.status in ('standardized', 'missing') or s.has_rule) as spellings_clean,
                              coalesce(sum(s.observations), 0) as answers,
                              coalesce(sum(s.observations) filter (where s.status in ('standardized', 'missing')), 0) as answers_clean
                         from customer.std_value_stats s join customer.field_catalog f on f.key = s.field_key and f.policy <> 'none'
                        group by s.field_key) t),
    'moved', (select count(distinct client_id) from customer.value_interpretations where status = 'cross_field' and method = 'rule'),
    'enriched', (select count(distinct client_id) from customer.client_field_values where source = 'std_derived'),
    'customers', (select count(*) from customer.clients where merged_into_client_id is null and archived_at is null),
    'customers_waiting', (select count(*) from customer.place_queue));
  return jsonb_build_object('queued', n, 'rechecks', m, 'reread', v);
end $$;
revoke all on function customer.std_ai_prepare() from public, anon, authenticated;
create function public.customer_std_ai_prepare() returns jsonb
language sql security definer set search_path = '' as $$ select customer.std_ai_prepare(); $$;
revoke all on function public.customer_std_ai_prepare() from public, anon, authenticated;
grant execute on function public.customer_std_ai_prepare() to service_role;

-- The button: switch on (the queue fills within a minute) or pause.
create or replace function public.customer_std_ai_auto(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_actor uuid;
begin
  perform customer.std_require('customers.approve_mappings');
  v_actor := (select id from public.current_profile());
  if p_on then
    update customer.std_ai_settings set enabled = true, enqueue_requested = true, started_by = v_actor, started_at = now(), paused_by = null, paused_at = null;
  else
    update customer.std_ai_settings set enabled = false, paused_by = v_actor, paused_at = now();
  end if;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
  values (public.current_tenant_id(), v_actor, case when p_on then 'customer_std_ai_started' else 'customer_std_ai_paused' end, 'customer', '{}'::jsonb);
  return jsonb_build_object('enabled', p_on, 'preparing', p_on);
end $$;

-- Progress: stored counts plus small live queue counts.
create or replace function public.customer_std_ai_progress(p_field text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_set customer.std_ai_settings; c jsonb;
begin
  perform customer.std_require('customers.view_data_quality');
  select * into v_set from customer.std_ai_settings;
  c := case when p_field is null then (
          select jsonb_build_object('spellings', coalesce(sum((x.value ->> 'spellings')::bigint), 0),
                                    'spellings_clean', coalesce(sum((x.value ->> 'spellings_clean')::bigint), 0),
                                    'answers', coalesce(sum((x.value ->> 'answers')::bigint), 0),
                                    'answers_clean', coalesce(sum((x.value ->> 'answers_clean')::bigint), 0),
                                    'auto_applied', coalesce(sum((x.value ->> 'auto_applied')::bigint), 0))
            from jsonb_each(coalesce(v_set.counts -> 'fields', '{}')) x)
        else coalesce(v_set.counts -> 'fields' -> p_field, '{}') end;
  return jsonb_build_object(
    'enabled', v_set.enabled, 'preparing', v_set.enqueue_requested, 'started_at', v_set.started_at, 'paused_at', v_set.paused_at,
    'counted_at', v_set.counted_at,
    'started_by', (select employee_name from public.user_profiles where id = v_set.started_by),
    'last_run_at', (select max(created_at) from customer.std_ai_runs where mode = 'auto'),
    'last_error', (select error from customer.std_ai_runs where mode = 'auto' and status = 'failed' and created_at > now() - interval '1 hour' order by created_at desc limit 1),
    'calls_today', (select count(*) from customer.std_ai_runs where mode = 'auto' and created_at > now() - interval '1 day'),
    'daily_calls', v_set.daily_calls,
    'spellings', coalesce((c ->> 'spellings')::bigint, 0), 'spellings_clean', coalesce((c ->> 'spellings_clean')::bigint, 0),
    'answers', coalesce((c ->> 'answers')::bigint, 0), 'answers_clean', coalesce((c ->> 'answers_clean')::bigint, 0),
    'auto_applied', coalesce((c ->> 'auto_applied')::bigint, 0),
    'waiting', (select count(*) from customer.std_ai_queue where state in ('pending', 'asking') and (p_field is null or field_key = p_field)),
    'asking', (select count(*) from customer.std_ai_queue where state = 'asking' and (p_field is null or field_key = p_field)),
    'failed', (select count(*) from customer.std_ai_queue where state = 'failed' and (p_field is null or field_key = p_field)),
    'rechecks', (select count(*) from customer.std_ai_queue where recheck_rule is not null and state in ('pending', 'asking') and (p_field is null or field_key = p_field)),
    'review', (select count(*) from customer.std_rules r where r.status = 'draft' and r.proposed_by = 'ai' and (p_field is null or r.field_key = p_field)),
    'moved', coalesce((v_set.counts ->> 'moved')::bigint, 0),
    'enriched', coalesce((v_set.counts ->> 'enriched')::bigint, 0),
    'customers', coalesce((v_set.counts ->> 'customers')::bigint, 0),
    'customers_waiting', coalesce((v_set.counts ->> 'customers_waiting')::bigint, 0));
end $$;

-- All doubts, one list: field filter, search, pages of up to 100.
drop function public.customer_std_ai_suggestions(text, text, integer);
create function public.customer_std_ai_suggestions(p_field text default null, p_band text default 'all', p_offset integer default 0,
                                                   p_q text default null, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_offset integer := greatest(coalesce(p_offset, 0), 0); v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
        v_q text := customer.std_key(p_q); v_sensitive boolean := public.has_permission('customers.view_sensitive');
begin
  perform customer.std_require('customers.view_data_quality');
  return (
    with waiting as (
      select r.*, coalesce(s.customers, 0) as customers, coalesce(s.examples, '[]') as examples, coalesce(s.sources, '[]') as sources,
             f.label as field_label, f.policy as field_policy, f.ref_domain as field_domain
        from customer.std_rules r
        join customer.field_catalog f on f.key = r.field_key and (v_sensitive or not f.sensitive)
        left join customer.std_value_stats s on s.field_key = r.field_key and s.input_key = r.input_key
       where r.status = 'draft' and r.proposed_by = 'ai' and (p_field is null or r.field_key = p_field)
    ), shown as (
      select * from waiting
       where case p_band when 'sure' then confidence >= 0.9 when 'check' then confidence < 0.9 else true end
         and (v_q is null or input_key like '%' || v_q || '%')
    )
    select jsonb_build_object(
      'total', (select count(*) from waiting),
      'applied', (select count(*) from customer.std_rules r where r.status = 'approved' and r.auto_applied and (p_field is null or r.field_key = p_field)),
      'sure', (select count(*) from waiting where confidence >= 0.9),
      'check', (select count(*) from waiting where confidence < 0.9),
      'sure_ids', (select coalesce(jsonb_agg(id), '[]') from (select id from waiting where confidence >= 0.9 order by customers desc limit 500) t),
      'by_field', (select coalesce(jsonb_object_agg(field_key, jsonb_build_object('label', field_label, 'count', n)), '{}')
                     from (select field_key, field_label, count(*) n from waiting group by field_key, field_label) t),
      'shown', (select count(*) from shown),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'id', w.id, 'field', w.field_key, 'field_label', w.field_label, 'field_policy', w.field_policy, 'field_domain', w.field_domain,
          'input_key', w.input_key, 'customers', w.customers, 'examples', w.examples, 'sheets', w.sources,
          'confidence', w.confidence, 'reason', w.reason, 'why_review', w.evidence ->> 'why',
          'replaces', (select jsonb_agg(case when o ? 'code' then jsonb_build_object('field', o ->> 'field', 'value', customer.ref_brief(customer.ref_by_code(o ->> 'code')))
                                             else o end)
                         from customer.std_rules old, jsonb_array_elements(old.outputs) o where old.id = w.replaces),
          'outputs', (select jsonb_agg(case when o ? 'code' then jsonb_build_object('field', o ->> 'field', 'value', customer.ref_brief(customer.ref_by_code(o ->> 'code')))
                                            when o ? 'create' then jsonb_build_object('field', o ->> 'field', 'create', o -> 'create',
                                                   'parent', customer.ref_brief(customer.ref_by_code(o -> 'create' ->> 'parent')))
                                            when o ? 'text' then jsonb_build_object('field', o ->> 'field', 'text', o ->> 'text')
                                            else jsonb_build_object('field', o ->> 'field', 'status', o ->> 'status') end)
                        from jsonb_array_elements(w.outputs) o))
        order by w.customers desc, w.confidence desc, w.input_key)
        from (select * from shown order by customers desc, confidence desc, input_key limit v_limit offset v_offset) w), '[]'::jsonb)));
end $$;
revoke all on function public.customer_std_ai_suggestions(text, text, integer, text, integer) from public, anon;
grant execute on function public.customer_std_ai_suggestions(text, text, integer, text, integer) to authenticated;

-- "Approve all": the ids of every suggestion the list shows (the page sends
-- them in small groups to customer_std_ai_review).
create function public.customer_std_ai_suggestion_ids(p_field text default null, p_band text default 'all', p_q text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := customer.std_key(p_q); v_sensitive boolean := public.has_permission('customers.view_sensitive');
begin
  perform customer.std_require('customers.approve_mappings');
  return (select coalesce(jsonb_agg(t.id), '[]') from (
    select r.id from customer.std_rules r
      join customer.field_catalog f on f.key = r.field_key and (v_sensitive or not f.sensitive)
      left join customer.std_value_stats s on s.field_key = r.field_key and s.input_key = r.input_key
     where r.status = 'draft' and r.proposed_by = 'ai' and (p_field is null or r.field_key = p_field)
       and case p_band when 'sure' then r.confidence >= 0.9 when 'check' then r.confidence < 0.9 else true end
       and (v_q is null or r.input_key like '%' || v_q || '%')
     order by coalesce(s.customers, 0) desc, r.id limit 5000) t);
end $$;
revoke all on function public.customer_std_ai_suggestion_ids(text, text, text) from public, anon;
grant execute on function public.customer_std_ai_suggestion_ids(text, text, text) to authenticated;

select customer.std_ai_prepare();

do $$
begin
  if to_regnamespace('cron') is not null then
    if exists (select 1 from cron.job where jobname = 'customer-std-ai-prepare') then perform cron.unschedule('customer-std-ai-prepare'); end if;
    perform cron.schedule('customer-std-ai-prepare', '* * * * *', 'set statement_timeout = ''55s''; select public.customer_std_ai_prepare();');
  end if;
end $$;
reset statement_timeout;
