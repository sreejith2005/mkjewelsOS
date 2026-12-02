-- 0485: Rules also settle spellings whose AI suggestion is waiting for a person.
--
-- Owner, 2026-12-02, first rules preview: rules looked at only about 60
-- spellings. A spelling with an AI suggestion under "Needs you" counts as
-- having a rule (std_value_stats.has_rule covers drafts, 0456), so the rule
-- pass of 0482 skipped the whole waiting AI backlog (City alone had about 950).
--
-- Now the pass also works out a spelling whose only decision is an AI
-- suggestion waiting for a person. While "Apply rule matches" is off it only
-- shows in the preview. Once on, a rule match becomes the approved decision
-- and the AI suggestion is set aside (customer.std_engine_apply, 0482), so it
-- leaves "Needs you". A person's decision, or a person's change waiting for
-- approval, is never touched.

create function customer.std_engine_ai_draft_only(p_field text, p_key text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from customer.std_rules r where r.field_key = p_field and r.input_key = p_key and r.status = 'draft' and r.proposed_by = 'ai')
     and not exists (select 1 from customer.std_rules r where r.field_key = p_field and r.input_key = p_key
                       and (r.status = 'approved' or (r.status = 'draft' and r.proposed_by <> 'ai')));
$$;
revoke all on function customer.std_engine_ai_draft_only(text, text) from public, anon, authenticated;

do $$
declare body text; f text;
  v_old text := $o$where not s.has_rule and s.status in ('unmapped', 'ambiguous', 'other', 'wrong_field')$o$;
  v_new text := $n$where (not s.has_rule or customer.std_engine_ai_draft_only(s.field_key, s.input_key)) and s.status in ('unmapped', 'ambiguous', 'other', 'wrong_field')$n$;
begin
  foreach f in array array['public.customer_std_rules_pass()', 'public.customer_std_rules_overview()'] loop
    body := replace(pg_get_functiondef(f::regprocedure), E'\r', '');
    if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0485: % has changed', f; end if;
    execute replace(body, v_old, v_new);
  end loop;
end $$;
