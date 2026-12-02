-- 0486: Clean up by rules shows what is left for the AI, biggest first, and who decided what.
--
-- Owner, 2026-12-02 (AI "only when necessary"): the first full preview showed a
-- few spellings left for the AI that cover many customers (Store: 5 spellings,
-- 29,095 customers). A person deciding those costs nothing, so the box now
-- lists, per field, the biggest spellings left for the AI, and how many
-- decisions were made by rules, by the AI and by people.
--
-- Also: a spelling the rules sent to the AI or to a person, and that has been
-- decided since, is no longer counted as waiting.

do $$
declare body text;
  v_tail text := $o$                                order by e2.rule_id is null desc, coalesce(s2.customers, 0) desc limit 5) z)) as x$o$;
  v_join text := $o$          left join customer.std_value_stats s on s.field_key = e.field_key and s.input_key = e.input_key
         where f.policy <> 'none'$o$;
begin
  body := replace(pg_get_functiondef('public.customer_std_rules_overview()'::regprocedure), E'\r', '');
  if position(v_tail in body) = 0 or position(v_join in body) = 0 then raise exception '0486: customer_std_rules_overview has changed'; end if;
  body := replace(body, v_tail, $n$                                order by e2.rule_id is null desc, coalesce(s2.customers, 0) desc limit 5) z),
          -- The biggest spellings left for the AI: deciding them yourself is free (0486).
          'ai_examples', (select coalesce(jsonb_agg(jsonb_build_object('spelling', z.input_key, 'written', z.written, 'customers', z.customers)), '[]')
                         from (select e2.input_key, s2.examples ->> 0 as written, coalesce(s2.customers, 0) as customers
                                 from customer.std_engine_results e2
                                 left join customer.std_value_stats s2 on s2.field_key = e2.field_key and s2.input_key = e2.input_key
                                where e2.field_key = f.key and e2.outcome = 'ai' and e2.version = customer.std_engine_version()
                                  and not exists (select 1 from customer.std_rules r where r.field_key = e2.field_key and r.input_key = e2.input_key and r.status = 'approved')
                                order by coalesce(s2.customers, 0) desc, e2.input_key limit 5) z),
          -- Who made the decisions in force.
          'decided', (select jsonb_build_object('rule', count(*) filter (where r.proposed_by = 'rule'), 'ai', count(*) filter (where r.proposed_by = 'ai'),
                                                'person', count(*) filter (where r.proposed_by = 'person'))
                        from customer.std_rules r where r.field_key = f.key and r.status = 'approved')) as x$n$);
  -- Waiting counts leave out spellings decided since the rules looked at them.
  body := replace(body, v_join, v_join || $n$
           and (e.outcome = 'resolved' or e.rule_id is not null
                or not exists (select 1 from customer.std_rules r where r.field_key = e.field_key and r.input_key = e.input_key and r.status = 'approved'))$n$);
  execute body;
end $$;
