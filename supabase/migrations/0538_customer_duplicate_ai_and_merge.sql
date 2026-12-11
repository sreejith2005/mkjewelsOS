-- 0538 Review duplicates by rule, part 2 (Customer Master Database V2, phase 4).
--
-- Owner, 2026-12-11: "complete whatevers left": the AI button for cases no
-- rule decides, and the merge step for pairs confirmed as the same person.
--
-- AI, only on request (the brief: "AI must never start automatically"):
--   * A person ticks cases under "No rule fits" (N1) or "Rejected, decide
--     yourself" and presses "Ask AI". customer_dup_ai_start (as that person,
--     customers.review_duplicates) hands out at most 40 cases a call, only
--     open ones of those lists, within a company limit of 1,000 cases a day,
--     and sends only what is needed to judge: the names, how they relate, the
--     sheet the second name came from, the city, and same/different flags.
--     Never a phone number, customer code, address or email.
--   * customer_dup_ai_finish stores the AI's suggestion and short reason on the
--     case. It decides nothing: a person accepts suggestions ("Accept AI",
--     decided_via 'ai') or decides otherwise. Runs, tokens and model are kept
--     (customer.dup_ai_runs) and today's use is shown.
--   * The Edge Function customer-dup-ai calls the model; every database call
--     runs as the signed-in person; it never reads the service-role key.
--
-- Merge, a separate deliberate step:
--   * "Ready to merge": same-name pairs confirmed as the same person whose two
--     records are still apart. Merging joins them with customer.merge_clients
--     (every number and name kept; the older record stays), up to 50 pairs a
--     call, each pair its own recorded identity change (0526).
--   * "Merged": each merge can be undone exactly with
--     customer.reverse_identity_change; the case goes back to "Ready to merge".
--   * Nothing else merges: rule decisions still only record decisions.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Columns, runs
-- ---------------------------------------------------------------------------
alter table customer.identity_review_all
  add column ai_suggestion text check (ai_suggestion in ('same', 'different', 'not_a_person', 'family', 'unsure')),
  add column ai_confidence text check (ai_confidence in ('high', 'low')),
  add column ai_reason text check (length(ai_reason) <= 300),
  add column ai_at timestamptz,
  add column ai_run uuid,
  add column merge_change uuid references customer.identity_changes(id);
create or replace view customer.identity_review as
  select * from customer.identity_review_all where book = (select customer.current_book()) with local check option;
revoke all on customer.identity_review from public, anon, authenticated;
create index identity_review_ready_merge_idx on customer.identity_review_all (tenant_id, resolved_at desc)
  where status = 'confirmed' and decision = 'same' and reason = 'same_name_check';
create index identity_review_merged_rule_idx on customer.identity_review_all (tenant_id, resolved_at desc)
  where status = 'merged' and merge_change is not null;

alter table customer.review_batches drop constraint review_batches_action_check;
alter table customer.review_batches add constraint review_batches_action_check
  check (action in ('approve', 'reject', 'same', 'different', 'not_a_person', 'family', 'accept_ai'));

create table customer.dup_ai_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  actor_user_id uuid references public.user_profiles(id),
  case_ids uuid[] not null,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  provider text, model text, input_tokens integer, output_tokens integer,
  suggested integer,
  error text
);
create index dup_ai_runs_day_idx on customer.dup_ai_runs (tenant_id, created_at desc);
alter table customer.dup_ai_runs enable row level security;
revoke all on customer.dup_ai_runs from public, anon, authenticated;
grant all on customer.dup_ai_runs to service_role;

-- Cases a company may send to the AI in one India day.
create function customer.dup_ai_daily_limit() returns integer language sql immutable set search_path = '' as $$ select 1000 $$;

create function customer.dup_ai_used_today(p_tenant uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cardinality(r.case_ids)), 0)::integer from customer.dup_ai_runs r
   where r.tenant_id = p_tenant and r.created_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
$$;

-- ---------------------------------------------------------------------------
-- 2. AI: hand out cases, store suggestions
-- ---------------------------------------------------------------------------
create function public.customer_dup_ai_start(p_ids uuid[]) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_tenant uuid; v_actor uuid; v_ids uuid[]; v_run uuid; v_left integer;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  select id into v_actor from public.current_profile();
  perform pg_advisory_xact_lock(538, hashtext(v_tenant::text));
  v_left := customer.dup_ai_daily_limit() - customer.dup_ai_used_today(v_tenant);
  if v_left <= 0 then raise exception 'dup_ai_daily_limit_reached' using errcode = 'P0001'; end if;
  -- Only open cases no rule decides: N1, or a rejected suggestion.
  v_ids := array(select r.id from customer.identity_review r
                  where r.id = any (coalesce(p_ids, '{}')) and r.tenant_id = v_tenant and r.status = 'open'
                    and r.reason in ('shared_phone_check', 'same_name_check') and (r.rule = 'N1' or r.rule_rejected_at is not null)
                  order by r.id limit least(40, v_left));
  if cardinality(v_ids) = 0 then return jsonb_build_object('run_id', null, 'items', '[]'::jsonb, 'left_today', v_left); end if;
  insert into customer.dup_ai_runs (tenant_id, actor_user_id, case_ids) values (v_tenant, v_actor, v_ids) returning id into v_run;
  return jsonb_build_object('run_id', v_run, 'left_today', v_left - cardinality(v_ids), 'items', (
    select coalesce(jsonb_agg(case when r.reason = 'shared_phone_check' then jsonb_build_object(
        'id', r.id, 'kind', 'one_number',
        'main_name', a.primary_name, 'other_name', r.other_name,
        'relation', coalesce(r.rule_evidence ->> 'relation', customer.name_relation(a.primary_name, r.other_name)),
        'other_name_sheet', (select coalesce(s.label, n.source) from customer.client_names n left join customer.sources s on s.source = n.source
                              where n.client_id = a.id and n.name_key = customer.name_key(r.other_name) limit 1),
        'names_on_this_number', (select count(*) from customer.client_names n where n.client_id = a.id),
        'client_or_lead', case when a.segment = 'buyer' then 'client' else 'lead' end,
        'city', a.city)
      else jsonb_build_object(
        'id', r.id, 'kind', 'same_name',
        'name_a', a.primary_name, 'name_b', b.primary_name,
        'city_a', a.city, 'city_b', b.city,
        'first_sheet_a', (select s.label from customer.sources s where s.source = a.first_source),
        'first_sheet_b', (select s.label from customer.sources s where s.source = b.first_source),
        'evidence', coalesce(r.rule_evidence, customer.same_name_evidence(a.id, b.id)) - 'strong',
        'client_or_lead_a', case when a.segment = 'buyer' then 'client' else 'lead' end,
        'client_or_lead_b', case when b.segment = 'buyer' then 'client' else 'lead' end) end order by r.id), '[]'::jsonb)
      from customer.identity_review r
      join customer.clients a on a.id = customer.current_client(r.client_a)
      left join customer.clients b on b.id = case when r.client_b is not null then customer.current_client(r.client_b) end
     where r.id = any (v_ids)));
end $$;
revoke all on function public.customer_dup_ai_start(uuid[]) from public, anon;
grant execute on function public.customer_dup_ai_start(uuid[]) to authenticated, service_role;

-- p_answers: [{id, suggestion: same|different|not_a_person|family|unsure, confidence: high|low, reason}]
create function public.customer_dup_ai_finish(p_run uuid, p_answers jsonb, p_usage jsonb default null, p_error text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_tenant uuid; v_actor uuid; run customer.dup_ai_runs; n integer := 0;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  select id into v_actor from public.current_profile();
  select * into run from customer.dup_ai_runs where id = p_run and tenant_id = v_tenant for update;
  if run.id is null or run.finished_at is not null or run.actor_user_id is distinct from v_actor then
    raise exception 'AI run not found' using errcode = 'P0002';
  end if;
  if jsonb_typeof(coalesce(p_answers, '[]'::jsonb)) <> 'array' then raise exception 'Answers must be a list' using errcode = '22023'; end if;

  -- Each answer is checked again: a case of this run, still open, a known suggestion; one-number answers only where they fit.
  with a as (
    select (x ->> 'id')::uuid as id, x ->> 'suggestion' as suggestion,
           case when x ->> 'confidence' = 'high' then 'high' else 'low' end as confidence,
           left(nullif(btrim(coalesce(x ->> 'reason', '')), ''), 300) as reason
      from jsonb_array_elements(coalesce(p_answers, '[]'::jsonb)) x
     where (x ->> 'id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and x ->> 'suggestion' in ('same', 'different', 'not_a_person', 'family', 'unsure')
  )
  update customer.identity_review r
     set ai_suggestion = a.suggestion, ai_confidence = a.confidence, ai_reason = a.reason, ai_at = now(), ai_run = run.id
    from a
   where r.id = a.id and r.id = any (run.case_ids) and r.status = 'open'
     and (a.suggestion in ('same', 'different', 'unsure') or r.reason = 'shared_phone_check');
  get diagnostics n = row_count;

  update customer.dup_ai_runs
     set finished_at = now(), provider = p_usage ->> 'provider', model = p_usage ->> 'model',
         input_tokens = nullif(p_usage ->> 'input_tokens', '')::integer, output_tokens = nullif(p_usage ->> 'output_tokens', '')::integer,
         suggested = n, error = left(p_error, 200)
   where id = run.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_tenant, v_actor, 'customer_duplicate_ai_suggested', 'customer', run.id,
          jsonb_build_object('run', run.id, 'cases', cardinality(run.case_ids), 'suggested', n, 'model', p_usage ->> 'model', 'error', p_error));
  return jsonb_build_object('suggested', n, 'cases', cardinality(run.case_ids));
end $$;
revoke all on function public.customer_dup_ai_finish(uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.customer_dup_ai_finish(uuid, jsonb, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Deciding: "Accept AI" takes the AI's suggestion (never "unsure")
-- ---------------------------------------------------------------------------
do $$
declare body text;
  v_old1 text := $o$  if p_action is null or p_action not in ('approve', 'reject', 'same', 'different', 'not_a_person', 'family') then$o$;
  v_new1 text := $n$  if p_action is null or p_action not in ('approve', 'reject', 'same', 'different', 'not_a_person', 'family', 'accept_ai') then$n$;
  v_old2 text := $o$  else
    -- By hand. Not a person and family are answers about one number, different names only.$o$;
  v_new2 text := $n$  elsif p_action = 'accept_ai' then
    -- 0538: the AI's suggestion, accepted by a person.
    update customer.identity_review r
       set status = 'confirmed', decision = r.ai_suggestion, decided_via = 'ai', decided_batch = v_batch,
           resolved_by = v_actor, resolved_at = now(), outcome = coalesce(r.outcome, '') || '; AI suggestion accepted: ' || r.ai_suggestion
     where r.id = any (p_ids) and r.tenant_id = v_tenant and r.status = 'open'
       and r.ai_suggestion in ('same', 'different', 'not_a_person', 'family')
       and (r.ai_suggestion in ('same', 'different') or r.reason = 'shared_phone_check');
  else
    -- By hand. Not a person and family are answers about one number, different names only.$n$;
begin
  body := replace(pg_get_functiondef('public.customer_rule_review_decide(uuid[],text,uuid)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old1, ''))) / length(v_old1) <> 1
     or (length(body) - length(replace(body, v_old2, ''))) / length(v_old2) <> 1 then
    raise exception '0538: customer_rule_review_decide has changed';
  end if;
  execute replace(replace(body, v_old1, v_new1), v_old2, v_new2);
end $$;

-- The lists show the AI's suggestion.
do $$
declare body text;
  v_old text := $o$          'rule', p.rule, 'proposal', p.rule_proposal, 'evidence', p.rule_evidence, 'other_name', p.other_name,$o$;
  v_new text := $n$          'rule', p.rule, 'proposal', p.rule_proposal, 'evidence', p.rule_evidence, 'other_name', p.other_name,
          'ai', case when p.ai_suggestion is not null then jsonb_build_object('suggestion', p.ai_suggestion, 'confidence', p.ai_confidence, 'reason', p.ai_reason, 'at', p.ai_at) end,$n$;
begin
  body := replace(pg_get_functiondef('public.customer_rule_review_items(text,text,integer,integer)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0538: customer_rule_review_items has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- The overview adds the merge lists and today's AI use.
do $$
declare body text;
  v_old text := $o$    'unsorted', (select count(*) from customer.identity_review r$o$;
  v_new text := $n$    'ready_to_merge', (select count(*) from customer.identity_review r
                        where r.tenant_id = v_tenant and r.status = 'confirmed' and r.decision = 'same' and r.reason = 'same_name_check'
                          and customer.current_client(r.client_a) is distinct from customer.current_client(r.client_b)),
    'merged', (select count(*) from customer.identity_review r where r.tenant_id = v_tenant and r.status = 'merged' and r.merge_change is not null),
    'ai', jsonb_build_object('used_today', customer.dup_ai_used_today(v_tenant), 'daily_limit', customer.dup_ai_daily_limit()),
    'unsorted', (select count(*) from customer.identity_review r$n$;
begin
  body := replace(pg_get_functiondef('public.customer_rule_review_overview()'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0538: customer_rule_review_overview has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Merge step: list, merge, undo
-- ---------------------------------------------------------------------------
-- p_view: 'ready' (confirmed same person, still two records) or 'merged' (merged here; can be undone).
create function public.customer_rule_merge_items(p_view text default 'ready', p_offset integer default 0, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid; v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if coalesce(p_view, 'ready') not in ('ready', 'merged') then raise exception 'Unknown view' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  if coalesce(p_view, 'ready') = 'ready' then
    return (
      with base as (
        select r.* from customer.identity_review r
         where r.tenant_id = v_tenant and r.status = 'confirmed' and r.decision = 'same' and r.reason = 'same_name_check'
           and customer.current_client(r.client_a) is distinct from customer.current_client(r.client_b)
      ), page as (select * from base order by resolved_at desc, id offset greatest(coalesce(p_offset, 0), 0) limit v_limit)
      select jsonb_build_object('total', (select count(*) from base), 'items', coalesce((select jsonb_agg(jsonb_build_object(
          'id', p.id, 'rule', p.rule, 'decided_via', p.decided_via, 'evidence', p.rule_evidence, 'decided_at', p.resolved_at,
          'a', customer.rule_review_side(customer.current_client(p.client_a)),
          'b', customer.rule_review_side(customer.current_client(p.client_b))) order by p.resolved_at desc, p.id) from page p), '[]'::jsonb)));
  end if;
  return (
    with base as (select r.* from customer.identity_review r where r.tenant_id = v_tenant and r.status = 'merged' and r.merge_change is not null),
    page as (select * from base order by resolved_at desc, id offset greatest(coalesce(p_offset, 0), 0) limit v_limit)
    select jsonb_build_object('total', (select count(*) from base), 'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'rule', p.rule, 'merged_at', p.resolved_at,
        'a', customer.rule_review_side(customer.current_client(p.client_a)),
        'merged_code', (select c.client_code from customer.clients c
                         where c.id in (p.client_a, p.client_b) and c.merged_into_client_id is not null limit 1),
        'can_undo', (select x.reversed_at is null from customer.identity_changes x where x.id = p.merge_change))
      order by p.resolved_at desc, p.id) from page p), '[]'::jsonb)));
end $$;
revoke all on function public.customer_rule_merge_items(text, integer, integer) from public, anon;
grant execute on function public.customer_rule_merge_items(text, integer, integer) to authenticated, service_role;

-- Merge pairs confirmed as the same person: at most 50 a call, each its own recorded change.
create function public.customer_rule_merge(p_ids uuid[]) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_tenant uuid; v_actor uuid; r record; a uuid; b uuid; ca customer.clients; cb customer.clients; v_keep uuid; v_remove uuid;
  v_change uuid; v_record uuid; n integer := 0; v_skipped integer := 0;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if cardinality(coalesce(p_ids, '{}')) > 50 then raise exception 'At most 50 pairs at a time' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  select id into v_actor from public.current_profile();
  for r in select x.* from customer.identity_review x
            where x.id = any (coalesce(p_ids, '{}')) and x.tenant_id = v_tenant and x.status = 'confirmed' and x.decision = 'same'
              and x.reason = 'same_name_check' order by x.id for update loop
    a := customer.current_client(r.client_a);
    b := customer.current_client(r.client_b);
    if a is null or b is null or a = b then v_skipped := v_skipped + 1; continue; end if;
    select * into ca from customer.clients where id = a;
    select * into cb from customer.clients where id = b;
    -- The older record stays, as when a pair is merged by hand (0438).
    if coalesce(ca.first_seen_at, 'infinity') < coalesce(cb.first_seen_at, 'infinity')
       or (ca.first_seen_at is not distinct from cb.first_seen_at and ca.client_code <= cb.client_code) then
      v_keep := a; v_remove := b;
    else
      v_keep := b; v_remove := a;
    end if;
    v_change := customer.identity_change_begin('merge', 'review ' || coalesce(r.rule, 'manual'), v_actor, 'Review duplicates: merge confirmed same person', v_tenant);
    perform customer.merge_clients(v_keep, v_remove, 'approved_same_person', v_actor);
    perform customer.identity_change_end();
    select m.id into v_record from customer.merge_records m where m.keep_id = v_keep and m.removed_id = v_remove order by m.created_at desc limit 1;
    update customer.identity_review
       set status = 'merged', merge_change = v_change, merge_record_id = v_record, resolved_at = now(), resolved_by = v_actor,
           outcome = coalesce(outcome, '') || '; merged'
     where id = r.id;
    n := n + 1;
  end loop;
  if n > 0 then
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (v_tenant, v_actor, 'customer_duplicates_merged', 'customer', null, jsonb_build_object('pairs', n, 'skipped', v_skipped));
  end if;
  return jsonb_build_object('merged', n, 'skipped', v_skipped);
end $$;
revoke all on function public.customer_rule_merge(uuid[]) from public, anon;
grant execute on function public.customer_rule_merge(uuid[]) to authenticated, service_role;

-- Undo merges: each is reversed exactly (0526); the pair goes back to "Ready to merge". At most 20 a call.
create function public.customer_rule_unmerge(p_ids uuid[]) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_tenant uuid; v_actor uuid; r record; v_result jsonb; n integer := 0; v_conflicts integer := 0;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if cardinality(coalesce(p_ids, '{}')) > 20 then raise exception 'At most 20 merges at a time' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  select id into v_actor from public.current_profile();
  for r in select x.* from customer.identity_review x
            where x.id = any (coalesce(p_ids, '{}')) and x.tenant_id = v_tenant and x.status = 'merged' and x.merge_change is not null
            order by x.id for update loop
    if exists (select 1 from customer.identity_changes c where c.id = r.merge_change and c.reversed_at is null) then
      v_result := customer.reverse_identity_change(r.merge_change, v_actor);
      perform customer.identity_change_end();
      v_conflicts := v_conflicts + coalesce(jsonb_array_length(v_result -> 'conflicts'), 0);
    end if;
    update customer.identity_review
       set status = 'confirmed', merge_change = null, merge_record_id = null, outcome = coalesce(outcome, '') || '; merge undone'
     where id = r.id;
    n := n + 1;
  end loop;
  if n > 0 then
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (v_tenant, v_actor, 'customer_duplicates_unmerged', 'customer', null, jsonb_build_object('pairs', n, 'rows_left_as_changed_since', v_conflicts));
  end if;
  return jsonb_build_object('undone', n, 'rows_left_as_changed_since', v_conflicts);
end $$;
revoke all on function public.customer_rule_unmerge(uuid[]) from public, anon;
grant execute on function public.customer_rule_unmerge(uuid[]) to authenticated, service_role;

revoke all on function customer.dup_ai_used_today(uuid) from public, anon, authenticated;
