-- 0489: Clean up data fixes after the first look at the one-page table (owner, 2026-12-02).
--
-- 1. The rules were stuck ("0 fixed by rules · 4 ready · 1,027 being looked
--    at"): spellings of fields whose answers were never read yet (status
--    "pending": Script status, Buyer status, Data status ...) were skipped by
--    the rule pass. The pass and its counts now include them; what the rules
--    fix is then applied to those answers by the usual jobs. They are never
--    sent to the AI before they are read (std_ai_enqueue is unchanged).
-- 2. Bulk: "Approve chosen" and "Approve all N shown" in the table.
--    customer_std_board_keys lists every row the filter shows that can be
--    approved (a rule fix ready, or a suggestion waiting); a rule fix is
--    applied by customer_std_rules_apply_many (up to 100 at a time, audited),
--    a suggestion by the existing review RPCs.
-- 3. One definition of a row's step (customer.std_board_rows), used by the
--    table and the bulk list.

do $$
declare body text; f text;
  v_old text := $o$and s.status in ('unmapped', 'ambiguous', 'other', 'wrong_field')$o$;
  v_new text := $n$and s.status in ('unmapped', 'ambiguous', 'other', 'wrong_field', 'pending')$n$;
begin
  foreach f in array array['public.customer_std_rules_pass()', 'public.customer_std_rules_overview()'] loop
    body := replace(pg_get_functiondef(f::regprocedure), E'\r', '');
    if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0489: % has changed', f; end if;
    execute replace(body, v_old, v_new);
  end loop;
end $$;

-- Every spelling of every cleaned field, with its step (same rules as 0488).
create view customer.std_board_rows as
with b as (
      select s.field_key, f.label as field_label, f.policy as field_policy, f.ref_domain as field_domain, s.input_key, s.customers,
             s.examples ->> 0 as written, f.sensitive,
             a.id as rule_id, a.proposed_by as rule_by, a.outputs as rule_outputs,
             d.id as draft_id, d.proposed_by as draft_by, d.outputs as draft_outputs,
             e.outcome, e.outputs as engine_outputs, e.candidates, q.state as queue_state, q.last_error, s.status as stat
        from customer.std_value_stats s
        join customer.field_catalog f on f.key = s.field_key and f.policy <> 'none'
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
        from b)
select * from c;
revoke all on customer.std_board_rows from public, anon, authenticated;
grant select on customer.std_board_rows to service_role;

create or replace function public.customer_std_board(p_status text default 'todo', p_field text default null, p_q text default null, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '20s' as $$
declare v_q text := customer.std_key(p_q); v_sensitive boolean;
begin
  perform customer.std_require('customers.view_data_quality');
  v_sensitive := public.has_permission('customers.view_sensitive');
  return (
    with c as (select * from customer.std_board_rows where not sensitive or v_sensitive),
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
      'approvable', (select count(*) from shown where status = 'rule_ready' or (status = 'check' and draft_id is not null)),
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
                                when z.status = 'check' and z.draft_by = 'person' then 'Waiting for approval'
                                when z.status = 'waiting' and z.stat = 'pending' then 'Answers not read yet' end)
                 order by z.customers desc, z.field_key, z.input_key), '[]')
                  from (select * from shown order by customers desc, field_key, input_key offset greatest(coalesce(p_offset, 0), 0) limit 50) z))
    from (select 1) one);
end $$;

-- Every row the filter shows that can be approved, for "Approve all N shown" (at most 5,000).
create function public.customer_std_board_keys(p_status text default 'todo', p_field text default null, p_q text default null) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '20s' as $$
declare v_q text := customer.std_key(p_q); v_sensitive boolean;
begin
  perform customer.std_require('customers.approve_mappings');
  v_sensitive := public.has_permission('customers.view_sensitive');
  return (select coalesce(jsonb_agg(jsonb_build_object('field', r.field_key, 'input_key', r.input_key, 'status', r.status, 'draft_id', r.draft_id, 'by', r.by)), '[]')
            from (select * from customer.std_board_rows
                   where (not sensitive or v_sensitive)
                     and (p_field is null or field_key = p_field)
                     and (v_q is null or input_key like '%' || v_q || '%')
                     and (coalesce(p_status, 'todo') in ('all', 'todo') or status = p_status)
                     and (status = 'rule_ready' or (status = 'check' and draft_id is not null))
                   order by customers desc limit 5000) r);
end $$;

-- Apply many rule fixes at once (up to 100); what cannot be applied is counted, not an error.
create function public.customer_std_rules_apply_many(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare x jsonb; v jsonb; v_rule uuid; n_done integer := 0; n_skipped integer := 0;
begin
  perform customer.std_require('customers.approve_mappings');
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 100 then raise exception 'Send up to 100 rows' using errcode = '22023'; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    v := customer.std_engine_eval(x ->> 'field', x ->> 'input_key');
    v_rule := case when v ->> 'outcome' = 'resolved' then customer.std_engine_apply(x ->> 'field', x ->> 'input_key', v) end;
    if v_rule is null then n_skipped := n_skipped + 1; continue; end if;
    update customer.std_engine_results set rule_id = v_rule, evaluated_at = now() where field_key = x ->> 'field' and input_key = x ->> 'input_key';
    n_done := n_done + 1;
  end loop;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
  values (public.current_tenant_id(), (select id from public.current_profile()), 'customer_std_rule_matches_applied', 'customer',
          jsonb_build_object('applied', n_done, 'skipped', n_skipped));
  return jsonb_build_object('done', n_done, 'skipped', n_skipped);
end $$;

revoke all on function public.customer_std_board_keys(text, text, text), public.customer_std_rules_apply_many(jsonb) from public, anon;
grant execute on function public.customer_std_board_keys(text, text, text), public.customer_std_rules_apply_many(jsonb) to authenticated;
