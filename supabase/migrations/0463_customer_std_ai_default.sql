-- 0463: AI is the default way to clean up data (owner, 2026-11-30: "mostly
-- nothing will be done manually ... only for the values that are not sure
-- for the ai, will be done by us manually").
--
--   * customer_std_ai_finish(p_auto => true): suggestions the AI is sure of
--     (90% and above) are approved at once in the name of the person who ran
--     the AI, through customer_std_ai_review / customer_std_review_draft, so
--     the usual permissions still decide: someone who may only suggest leaves
--     drafts, and a high-impact rule without approve_high_impact stays a draft.
--   * The rest stay as suggestions for a person.
--   * customer_std_ai_suggestions also counts what the AI already applied.

drop function public.customer_std_ai_review(uuid[], boolean);
create function public.customer_std_ai_review(p_rule_ids uuid[], p_approve boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid; r customer.std_rules; o jsonb; v_value uuid; v_actor uuid; done integer := 0; skipped integer := 0; v_reasons jsonb := '{}';
begin
  perform customer.std_require('customers.approve_mappings');
  if cardinality(coalesce(p_rule_ids, '{}')) > 500 then raise exception 'At most 500 at a time' using errcode = '22023'; end if;
  v_actor := (select id from public.current_profile());
  foreach v_id in array coalesce(p_rule_ids, '{}') loop
    begin
      select * into r from customer.std_rules where id = v_id and status = 'draft' and proposed_by = 'ai' for update;
      if r.id is null then skipped := skipped + 1; continue; end if;
      if p_approve and exists (select 1 from jsonb_array_elements(r.outputs) x where x ? 'create') then
        if not public.has_permission('customers.manage_reference_values') then
          raise exception 'Adding a new value needs the permission to manage values' using errcode = '42501';
        end if;
        select x into o from jsonb_array_elements(r.outputs) x where x ? 'create' limit 1;
        v_value := (select x from unnest(customer.ref_lookup((customer.std_field(r.field_key)).ref_domain, customer.std_key(o -> 'create' ->> 'label'))) x
                     where (select kind from customer.ref_values where id = x) is not distinct from nullif(o -> 'create' ->> 'kind', '')
                       and (o -> 'create' ->> 'parent' is null
                            or (select parent_id from customer.ref_values where id = x) = customer.ref_by_code(o -> 'create' ->> 'parent')) limit 1);
        if v_value is null then
          v_value := customer.create_ref_value((customer.std_field(r.field_key)).ref_domain, o -> 'create' ->> 'label',
                                               nullif(o -> 'create' ->> 'kind', ''), customer.ref_by_code(o -> 'create' ->> 'parent'), v_actor);
        end if;
        update customer.std_rules set outputs = jsonb_build_array(jsonb_build_object('field', o ->> 'field', 'code', customer.ref_code(v_value)))
         where id = r.id;
      end if;
      perform public.customer_std_review_draft(r.id, p_approve,
        coalesce(p_reason, case when p_approve then 'AI suggestion approved' else 'AI suggestion rejected' end));
      done := done + 1;
    exception when others then
      skipped := skipped + 1;
      v_reasons := v_reasons || jsonb_build_object(sqlerrm, coalesce((v_reasons ->> sqlerrm)::integer, 0) + 1);
    end;
  end loop;
  return jsonb_build_object('done', done, 'skipped', skipped, 'why_skipped', v_reasons);
end $$;
revoke all on function public.customer_std_ai_review(uuid[], boolean, text) from public, anon;
grant execute on function public.customer_std_ai_review(uuid[], boolean, text) to authenticated;

-- finish: same checks as 0462, then (p_auto) approve the sure ones.
create function customer._patch_0463(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0463: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;
do $$
declare body text;
begin
  body := replace(pg_get_functiondef('public.customer_std_ai_finish(uuid,jsonb,jsonb,text)'::regprocedure), E'\r', '');
  drop function public.customer_std_ai_finish(uuid, jsonb, jsonb, text);
  body := replace(body, 'p_error text DEFAULT NULL::text)', 'p_error text DEFAULT NULL::text, p_auto boolean DEFAULT false)');
  body := replace(body, 'v_actor uuid;', 'v_actor uuid; v_auto jsonb;');
  if position('v_auto jsonb' in body) = 0 or position('p_auto boolean' in body) = 0 then raise exception '0463: finish signature not found'; end if;
  body := replace(body, $o$  return jsonb_build_object('proposed', n, 'skipped', skipped);
end $o$, $n$  if p_auto and public.has_permission('customers.approve_mappings') then
    v_auto := public.customer_std_ai_review(array(select id from customer.std_rules where ai_run_id = run.id and status = 'draft' and confidence >= 0.9),
                                            true, 'Approved automatically: the AI was sure');
  end if;
  return jsonb_build_object('proposed', n, 'skipped', skipped, 'applied', coalesce((v_auto ->> 'done')::integer, 0));
end $n$);
  if position('Approved automatically' in body) = 0 then raise exception '0463: finish end not found'; end if;
  execute body;
end $$;
revoke all on function public.customer_std_ai_finish(uuid, jsonb, jsonb, text, boolean) from public, anon;
grant execute on function public.customer_std_ai_finish(uuid, jsonb, jsonb, text, boolean) to authenticated;

-- suggestions: plus what the AI applied and how many spellings are still unread by it.
select customer._patch_0463('public.customer_std_ai_suggestions(text,text,integer)'::regprocedure,
  $o$      'total', (select count(*) from waiting),$o$,
  $n$      'total', (select count(*) from waiting),
      'applied', (select count(*) from customer.std_rules r where r.status = 'approved' and r.proposed_by = 'ai' and (p_field is null or r.field_key = p_field)),
      'unread', (select count(*) from customer.std_value_stats s
                  where (p_field is null or s.field_key = p_field) and s.status in ('unmapped', 'ambiguous', 'wrong_field') and not s.has_rule
                    and not exists (select 1 from customer.std_ai_items i join customer.std_ai_runs ar on ar.id = i.run_id
                                     where i.field_key = s.field_key and i.input_key = s.input_key and ar.created_at > now() - interval '7 days' and ar.status <> 'failed')),$n$, 1);
drop function customer._patch_0463(regprocedure, text, text, integer);
