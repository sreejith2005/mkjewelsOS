-- 0488: Clean up data as one step-by-step page with one table.
--
-- Owner, 2026-12-02: "i only want one thing. and it should be step by step ...
-- first, it should be rule based corrections whatever it can and then the ai
-- engines thing. and i want to see all in one big table. nothing separate. one
-- ui." The rules box (0482) and the AI box (0464) are replaced on the page by
-- three steps (Rules, AI, You) over one table of every spelling.
--
-- public.customer_std_board: every spelling of every cleaned field (sensitive
-- ones only with "See sensitive customer fields"), with
--   status  done        a decision is in force, or the list already knows it
--           rule_ready  the rules found it; applied when "Apply rule fixes" is on
--           check       a person decides: an AI or person suggestion waiting,
--                       the rules were unsure, or the AI could not answer
--           ai          only the AI can try (when a person starts it)
--           waiting     the rules have not looked yet (within minutes)
--   by      rule, ai, person or list (who made what is in force or suggested)
--   means   what it means, in words
-- with counts per status and per field, and the steps' totals.
-- public.customer_std_rules_apply_one: apply one rule fix now (audited).

-- What outputs mean, in words ("Coffee + No Sugar (Sugar) + Quantity 3").
create function customer.std_outputs_text(p_field text, p_outputs jsonb) returns text
language sql stable set search_path = '' as $$
  select string_agg(
    case when o ? 'code' then coalesce((select v.label from customer.ref_values v where v.id = customer.ref_by_code(o ->> 'code')), o ->> 'code')
         when o ? 'create' then (o -> 'create' ->> 'label') || ' (new)'
         when o ? 'text' then o ->> 'text'
         when o ? 'status' then case o ->> 'status' when 'missing' then 'Not given' when 'invalid' then 'Not a real value'
                                                   when 'ambiguous' then 'Can''t tell' when 'other' then 'Another field' else o ->> 'status' end
    end
    || case when o ->> 'field' not in (p_field, coalesce((select f.output_field from customer.field_catalog f where f.key = p_field), p_field), 'std_details')
              and not o ? 'status'
            then ' (' || coalesce((select f.label from customer.field_catalog f where coalesce(f.output_field, f.key) = o ->> 'field' limit 1), o ->> 'field') || ')'
            else '' end,
    ' + ')
  from jsonb_array_elements(coalesce(p_outputs, '[]')) o;
$$;
revoke all on function customer.std_outputs_text(text, jsonb) from public, anon, authenticated;

create function public.customer_std_board(p_status text default 'todo', p_field text default null, p_q text default null, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '20s' as $$
declare v_q text := customer.std_key(p_q); v_sensitive boolean;
begin
  perform customer.std_require('customers.view_data_quality');
  v_sensitive := public.has_permission('customers.view_sensitive');
  return (
    with b as (
      select s.field_key, f.label as field_label, f.policy as field_policy, f.ref_domain as field_domain, s.input_key, s.customers,
             s.examples ->> 0 as written,
             a.id as rule_id, a.proposed_by as rule_by, a.outputs as rule_outputs,
             d.id as draft_id, d.proposed_by as draft_by, d.outputs as draft_outputs,
             e.outcome, e.outputs as engine_outputs, e.candidates, q.state as queue_state, q.last_error, s.status as stat
        from customer.std_value_stats s
        join customer.field_catalog f on f.key = s.field_key and f.policy <> 'none' and (not f.sensitive or v_sensitive)
        left join lateral (select r.id, r.proposed_by, r.outputs from customer.std_rules r
                            where r.field_key = s.field_key and r.input_key = s.input_key and r.status = 'approved' and r.source is null
                            order by r.approved_at desc nulls last limit 1) a on true
        left join lateral (select r.id, r.proposed_by, r.outputs from customer.std_rules r
                            where r.field_key = s.field_key and r.input_key = s.input_key and r.status = 'draft'
                            order by (r.proposed_by = 'person') desc, r.created_at desc limit 1) d on true
        left join customer.std_engine_results e on e.field_key = s.field_key and e.input_key = s.input_key and e.version = customer.std_engine_version()
        left join customer.std_ai_queue q on q.field_key = s.field_key and q.input_key = s.input_key),
    c as (
      select b.*,
             case when rule_id is not null then 'done'
                  when draft_id is not null then 'check'
                  when stat in ('standardized', 'missing', 'invalid') or (stat = 'wrong_field' and field_policy = 'place') then 'done'
                  when outcome = 'resolved' then 'rule_ready'
                  when outcome = 'review' then 'check'
                  when outcome = 'ai' and queue_state in ('failed', 'review') then 'check'
                  when outcome = 'ai' then 'ai'
                  when outcome is null then 'waiting'
                  else 'check' end as status,
             case when rule_id is not null then rule_by
                  when draft_id is not null then draft_by
                  when stat in ('standardized', 'missing', 'invalid') or (stat = 'wrong_field' and field_policy = 'place') then 'list'
                  when outcome in ('resolved', 'review') then 'rule'
                  when outcome = 'ai' and queue_state in ('failed', 'review') then 'ai' end as by
        from b),
    shown as (
      select * from c
       where (p_field is null or field_key = p_field)
         and (v_q is null or input_key like '%' || v_q || '%')
         and (coalesce(p_status, 'todo') = 'all'
              or (coalesce(p_status, 'todo') = 'todo' and status in ('rule_ready', 'check', 'ai', 'waiting'))
              or status = p_status))
    select jsonb_build_object(
      'counts', (select coalesce(jsonb_object_agg(x.status, x.n), '{}') from (select status, count(*) as n from c where p_field is null or field_key = p_field group by 1) x),
      'customers', (select coalesce(jsonb_object_agg(x.status, x.n), '{}') from (select status, sum(customers) as n from c where p_field is null or field_key = p_field group by 1) x),
      'done_by', (select coalesce(jsonb_object_agg(x.by, x.n), '{}') from (select coalesce(by, 'list') as by, count(*) as n from c where status = 'done' and (p_field is null or field_key = p_field) group by 1) x),
      'fields', (select coalesce(jsonb_agg(jsonb_build_object('field', x.field_key, 'label', x.field_label, 'todo', x.todo) order by x.todo desc, x.field_label), '[]')
                   from (select field_key, field_label, count(*) filter (where status in ('rule_ready', 'check', 'ai', 'waiting')) as todo from c group by 1, 2) x),
      'total', (select count(*) from shown),
      'items', (select coalesce(jsonb_agg(jsonb_build_object(
                   'field', z.field_key, 'field_label', z.field_label, 'field_policy', z.field_policy, 'field_domain', z.field_domain,
                   'input_key', z.input_key, 'written', z.written, 'customers', z.customers, 'status', z.status, 'by', z.by,
                   'rule_id', z.rule_id, 'draft_id', z.draft_id,
                   'means', customer.std_outputs_text(z.field_key, case when z.rule_id is not null then z.rule_outputs
                                                                       when z.draft_id is not null then z.draft_outputs
                                                                       else z.engine_outputs end),
                   'options', case when z.status = 'check' and z.draft_id is null and z.candidates is not null then z.candidates end,
                   'note', case when z.status = 'check' and z.draft_id is null and z.outcome = 'ai' then 'The AI could not answer'
                                when z.status = 'check' and z.draft_id is null then 'The rules were not sure'
                                when z.status = 'check' and z.draft_by = 'ai' then 'Suggested by the AI'
                                when z.status = 'check' and z.draft_by = 'person' then 'Waiting for approval' end)
                 order by z.customers desc, z.field_key, z.input_key), '[]')
                  from (select * from shown order by customers desc, field_key, input_key offset greatest(coalesce(p_offset, 0), 0) limit 50) z))
    from (select 1) one);
end $$;

create function public.customer_std_rules_apply_one(p_field text, p_input_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_rule uuid; v_actor uuid;
begin
  perform customer.std_require('customers.approve_mappings');
  v := customer.std_engine_eval(p_field, p_input_key);
  if v ->> 'outcome' <> 'resolved' then raise exception 'The rules cannot fix this spelling' using errcode = '22023'; end if;
  v_rule := customer.std_engine_apply(p_field, p_input_key, v);
  if v_rule is null then raise exception 'A person already decided this spelling' using errcode = '22023'; end if;
  update customer.std_engine_results set rule_id = v_rule, evaluated_at = now()
   where field_key = p_field and input_key = p_input_key;
  v_actor := (select id from public.current_profile());
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (public.current_tenant_id(), v_actor, 'customer_std_rule_match_applied', 'customer', v_rule,
          jsonb_build_object('field', p_field, 'input_key', p_input_key, 'method', v ->> 'method'));
  return jsonb_build_object('rule_id', v_rule);
end $$;

revoke all on function public.customer_std_board(text, text, text, integer), public.customer_std_rules_apply_one(text, text) from public, anon;
grant execute on function public.customer_std_board(text, text, text, integer), public.customer_std_rules_apply_one(text, text) to authenticated;
