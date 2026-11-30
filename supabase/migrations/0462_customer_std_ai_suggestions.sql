-- 0462: AI suggests what each spelling means; a person approves.
--
-- Owner, 2026-11-30: "we need to automate instead of selecting the correct
-- ones manually ... it should then give it to me on approval".
--
-- Design (docs/superpowers/specs/2026-11-30-customer-std-ai-design.md):
--   * One suggestion per spelling of a standardized field (city, state,
--     country, community, beverage, how they came...), never per customer.
--     The model sees the spelling, its examples, customer count, sheet names
--     and the field's correct values; never names, phones or notes.
--   * A suggestion is a draft rule (customer.std_rules status 'draft',
--     proposed_by 'ai') with a confidence and a reason. Nothing changes until
--     a person approves it; approval is the existing customer_std_review_draft
--     (same permissions: high-impact suggestions need approve_high_impact),
--     and every approved rule can be ended later as before.
--   * A suggested new value ("Paris, a city in France") is created only when
--     the suggestion is approved, by someone allowed to add values.
--   * customer-std-ai (Edge Function) runs as the person who pressed the
--     button: customer_std_ai_start hands it the spellings, it asks the model,
--     customer_std_ai_finish checks every answer here and stores the drafts.
--   * Community is cleaned only within what was written: a suggestion never
--     moves a value from another field into community.

alter table customer.std_rules
  add column proposed_by text not null default 'person' check (proposed_by in ('person', 'ai')),
  add column confidence numeric(3, 2) check (confidence between 0 and 1),
  add column ai_run_id uuid;

create table customer.std_ai_runs (
  id uuid primary key default gen_random_uuid(),
  field_key text not null references customer.field_catalog(key),
  requested_by uuid references public.user_profiles(id) on delete set null,
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  items integer not null default 0,
  proposed integer not null default 0,
  provider text,
  model text,
  input_tokens integer,
  output_tokens integer,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index std_ai_runs_day_idx on customer.std_ai_runs (created_at);
alter table customer.std_ai_runs enable row level security;
revoke all on customer.std_ai_runs from public, anon, authenticated;
grant all on customer.std_ai_runs to service_role;

-- Which spellings a run was given: a spelling the model could not place is
-- not offered again for a week, so "Suggest" always moves on.
create table customer.std_ai_items (
  run_id uuid not null references customer.std_ai_runs(id) on delete cascade,
  field_key text not null,
  input_key text not null,
  primary key (run_id, input_key)
);
create index std_ai_items_key_idx on customer.std_ai_items (field_key, input_key);
alter table customer.std_ai_items enable row level security;
revoke all on customer.std_ai_items from public, anon, authenticated;
grant all on customer.std_ai_items to service_role;

alter table customer.std_rules
  add constraint std_rules_ai_run_fkey foreign key (ai_run_id) references customer.std_ai_runs(id) on delete set null;
create index std_rules_ai_draft_idx on customer.std_rules (field_key, confidence desc) where status = 'draft' and proposed_by = 'ai';

-- A value as the model and the page see it.
create function customer.ref_brief(p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('code', v.domain || ':' || v.code, 'label', v.label, 'kind', v.kind, 'path', customer.ref_path(v.id))
    from customer.ref_values v where v.id = p_id;
$$;
revoke all on function customer.ref_brief(uuid) from public, anon, authenticated;

-- Who may ask: people who may suggest or approve decisions.
create function customer.std_ai_require() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform customer.std_require('customers.view_data_quality');
  if not (public.has_permission('customers.suggest_mappings') or public.has_permission('customers.approve_mappings')) then
    raise exception 'Section access denied' using errcode = '42501';
  end if;
end $$;
revoke all on function customer.std_ai_require() from public, anon, authenticated;

-- 1. The next spellings of a field for the model, with what it needs.
create function public.customer_std_ai_start(p_field text, p_limit integer default 40) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  f customer.field_catalog; v_run uuid; v_limit integer := least(greatest(coalesce(p_limit, 40), 1), 60);
  v_items jsonb; v_values jsonb; v_left integer;
begin
  perform customer.std_ai_require();
  f := customer.std_field(p_field);
  if f.policy = 'none' then raise exception 'This field is not standardized yet' using errcode = '22023'; end if;
  if (select count(*) from customer.std_ai_runs where created_at > now() - interval '1 day') >= 400 then
    raise exception 'std_ai_daily_limit_reached' using errcode = 'P0001';
  end if;

  create temp table if not exists std_ai_pick (input_key text primary key, customers integer, observations integer, status text,
                                               examples jsonb, sources jsonb, candidates uuid[]) on commit drop;
  truncate std_ai_pick;
  insert into std_ai_pick
  select s.input_key, s.customers, s.observations, s.status, s.examples, s.sources, s.candidates
    from customer.std_value_stats s
   where s.field_key = f.key and s.status in ('unmapped', 'ambiguous', 'wrong_field') and not s.has_rule
     and not exists (select 1 from customer.std_rules r where r.field_key = f.key and r.input_key = s.input_key and r.status in ('draft', 'approved'))
     and not exists (select 1 from customer.std_ai_items i join customer.std_ai_runs r on r.id = i.run_id
                      where i.field_key = f.key and i.input_key = s.input_key and r.created_at > now() - interval '7 days'
                        and r.status <> 'failed')
   order by s.customers desc, s.input_key
   limit v_limit;
  v_left := (select count(*) from customer.std_value_stats s
              where s.field_key = f.key and s.status in ('unmapped', 'ambiguous', 'wrong_field') and not s.has_rule
                and not exists (select 1 from customer.std_ai_items i join customer.std_ai_runs r on r.id = i.run_id
                                 where i.field_key = f.key and i.input_key = s.input_key and r.created_at > now() - interval '7 days'
                                   and r.status <> 'failed'));
  if not exists (select 1 from std_ai_pick) then
    return jsonb_build_object('run_id', null, 'field', f.key, 'items', '[]'::jsonb, 'left', v_left);
  end if;

  insert into customer.std_ai_runs (field_key, requested_by, items)
  values (f.key, (select id from public.current_profile()), (select count(*) from std_ai_pick)) returning id into v_run;
  insert into customer.std_ai_items (run_id, field_key, input_key) select v_run, f.key, input_key from std_ai_pick;

  v_items := (select jsonb_agg(jsonb_build_object(
      'input_key', p.input_key, 'customers', p.customers, 'answers', p.observations, 'status', p.status,
      'examples', p.examples, 'sheets', p.sources,
      'candidates', (select coalesce(jsonb_agg(customer.ref_brief(x)), '[]') from unnest(coalesce(p.candidates, '{}')) x),
      'similar', (select coalesce(jsonb_agg(customer.ref_brief(t.id)), '[]') from (
                    select rv.id from customer.ref_aliases a join customer.ref_values rv on rv.id = a.value_id
                     where a.domain = f.ref_domain and rv.active and a.alias_key operator(extensions.%) p.input_key
                     group by rv.id order by max(extensions.similarity(a.alias_key, p.input_key)) desc limit 5) t)
    ) order by p.customers desc) from std_ai_pick p);

  -- The correct values: all of a small list; for places every country and
  -- state and the cities with most customers (others arrive as "similar").
  v_values := (select coalesce(jsonb_agg(customer.ref_brief(v.id) order by v.kind, v.label), '[]')
                 from customer.ref_values v
                where v.domain = f.ref_domain and v.active
                  and (f.policy <> 'place' or v.kind in ('country', 'state')
                       or v.id in (select c.value_id from customer.std_ref_counts c join customer.ref_values x on x.id = c.value_id
                                    where x.domain = 'place' and x.kind = 'city' order by c.customers desc limit 150)));

  return jsonb_build_object(
    'run_id', v_run, 'field', f.key, 'label', f.label, 'policy', f.policy, 'domain', f.ref_domain, 'sensitive', f.sensitive,
    'multi', f.multi, 'items', v_items, 'values', v_values, 'left', v_left);
end $$;
revoke all on function public.customer_std_ai_start(text, integer) from public, anon;
grant execute on function public.customer_std_ai_start(text, integer) to authenticated;

-- 2. The model's answers, each checked here, stored as drafts.
--    p_answers: [{input_key, action: map|new|status, code?, label?, kind?,
--                 parent?, status?, confidence, reason}]
create function public.customer_std_ai_finish(p_run uuid, p_answers jsonb, p_usage jsonb default null, p_error text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  run customer.std_ai_runs; f customer.field_catalog; a jsonb; v_out text; v_key text; v_conf numeric; v_reason text;
  v_value uuid; v_kind text; v_target text; v_outputs jsonb; v_parent uuid; n integer := 0; skipped integer := 0; v_actor uuid;
begin
  perform customer.std_ai_require();
  v_actor := (select id from public.current_profile());
  select * into run from customer.std_ai_runs where id = p_run for update;
  if run.id is null or run.status <> 'running' or run.requested_by is distinct from v_actor then
    raise exception 'Run not found' using errcode = 'P0002';
  end if;
  f := customer.std_field(run.field_key);
  v_out := coalesce(f.output_field, f.key);

  if p_error is not null then
    update customer.std_ai_runs set status = 'failed', error = left(p_error, 300), finished_at = now(),
           provider = p_usage ->> 'provider', model = p_usage ->> 'model' where id = run.id;
    return jsonb_build_object('proposed', 0, 'skipped', 0);
  end if;
  if jsonb_typeof(p_answers) is distinct from 'array' or jsonb_array_length(p_answers) > 100 then
    raise exception 'Answers must be a list' using errcode = '22023';
  end if;

  for a in select x from jsonb_array_elements(p_answers) x loop
    v_key := a ->> 'input_key';
    v_conf := least(greatest(coalesce((a ->> 'confidence')::numeric, 0), 0), 1);
    v_reason := left(nullif(btrim(coalesce(a ->> 'reason', '')), ''), 240);
    v_outputs := null; v_value := null; v_kind := null; v_target := null; v_parent := null;
    -- Only spellings this run was given, still open.
    if not exists (select 1 from customer.std_ai_items i where i.run_id = run.id and i.input_key = v_key)
       or exists (select 1 from customer.std_rules r where r.field_key = f.key and r.input_key = v_key and r.status in ('draft', 'approved')) then
      skipped := skipped + 1; continue;
    end if;

    if a ->> 'action' = 'map' then
      v_value := customer.ref_by_code(a ->> 'code');
      if v_value is null then skipped := skipped + 1; continue; end if;
      select kind into v_kind from customer.ref_values where id = v_value;
      if split_part(a ->> 'code', ':', 1) = f.ref_domain then
        v_target := case when f.policy = 'place' then customer.place_output(v_kind) else v_out end;
      elsif split_part(a ->> 'code', ':', 1) = 'place' then
        -- A place written in another field (a city typed as community) goes
        -- to the place field; nothing is ever moved into community.
        v_target := customer.place_output(v_kind);
      end if;
      if v_target is null then skipped := skipped + 1; continue; end if;
      v_outputs := jsonb_build_array(jsonb_build_object('field', v_target, 'code', customer.ref_code(v_value)));
    elsif a ->> 'action' = 'new' then
      v_kind := nullif(a ->> 'kind', '');
      if f.policy = 'place' then
        if v_kind not in ('country', 'state', 'district', 'city', 'locality') then skipped := skipped + 1; continue; end if;
        v_parent := customer.ref_by_code(a ->> 'parent');
        -- Every place but a country hangs under an existing place.
        if v_kind <> 'country' and (v_parent is null or split_part(a ->> 'parent', ':', 1) <> 'place') then skipped := skipped + 1; continue; end if;
        v_target := customer.place_output(v_kind);
      else
        v_kind := null;
        v_target := v_out;
      end if;
      if length(btrim(coalesce(a ->> 'label', ''))) not between 1 and 80 then skipped := skipped + 1; continue; end if;
      -- Already a value with that name: map to it instead.
      v_value := (select x from unnest(customer.ref_lookup(f.ref_domain, customer.std_key(a ->> 'label'))) x
                   where f.policy <> 'place' or ((select kind from customer.ref_values where id = x) = v_kind
                         and (v_parent is null or (select parent_id from customer.ref_values where id = x) = v_parent)) limit 1);
      v_outputs := case when v_value is not null
        then jsonb_build_array(jsonb_build_object('field', v_target, 'code', customer.ref_code(v_value)))
        else jsonb_build_array(jsonb_build_object('field', v_target, 'create', jsonb_build_object(
               'label', btrim(a ->> 'label'), 'kind', v_kind, 'parent', case when v_parent is not null then customer.ref_code(v_parent) end))) end;
    elsif a ->> 'action' = 'status' and a ->> 'status' in ('missing', 'invalid', 'ambiguous', 'other') then
      v_outputs := jsonb_build_array(jsonb_build_object('field', v_out, 'status', a ->> 'status'));
    else
      skipped := skipped + 1; continue;
    end if;

    insert into customer.std_rules (field_key, input_key, outputs, status, reason, created_by, proposed_by, confidence, ai_run_id)
    values (f.key, v_key, v_outputs, 'draft', v_reason, v_actor, 'ai', v_conf, run.id);
    n := n + 1;
  end loop;

  update customer.std_ai_runs set status = 'done', proposed = n, finished_at = now(),
         provider = left(p_usage ->> 'provider', 20), model = left(p_usage ->> 'model', 60),
         input_tokens = (p_usage ->> 'input_tokens')::integer, output_tokens = (p_usage ->> 'output_tokens')::integer
   where id = run.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (public.current_tenant_id(), v_actor, 'customer_std_ai_suggested', 'customer', run.id,
          jsonb_build_object('field', f.key, 'items', run.items, 'proposed', n, 'skipped', skipped, 'model', p_usage ->> 'model'));
  return jsonb_build_object('proposed', n, 'skipped', skipped);
end $$;
revoke all on function public.customer_std_ai_finish(uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.customer_std_ai_finish(uuid, jsonb, jsonb, text) to authenticated;

-- 3. The suggestions waiting, surest first ('sure' >= 0.9).
create function public.customer_std_ai_suggestions(p_field text default null, p_band text default 'all', p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  perform customer.std_require('customers.view_data_quality');
  return (
    with waiting as (
      select r.*, coalesce(s.customers, 0) as customers, coalesce(s.examples, '[]') as examples, coalesce(s.sources, '[]') as sources
        from customer.std_rules r
        left join customer.std_value_stats s on s.field_key = r.field_key and s.input_key = r.input_key
       where r.status = 'draft' and r.proposed_by = 'ai' and (p_field is null or r.field_key = p_field)
    ), shown as (
      select * from waiting where case p_band when 'sure' then confidence >= 0.9 when 'check' then confidence < 0.9 else true end
    )
    select jsonb_build_object(
      'total', (select count(*) from waiting),
      'sure', (select count(*) from waiting where confidence >= 0.9),
      'check', (select count(*) from waiting where confidence < 0.9),
      'sure_ids', (select coalesce(jsonb_agg(id), '[]') from (select id from waiting where confidence >= 0.9 order by customers desc limit 500) t),
      'by_field', (select coalesce(jsonb_object_agg(field_key, n), '{}') from (select field_key, count(*) n from waiting group by field_key) t),
      'shown', (select count(*) from shown),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'id', w.id, 'field', w.field_key, 'input_key', w.input_key, 'customers', w.customers, 'examples', w.examples, 'sheets', w.sources,
          'confidence', w.confidence, 'reason', w.reason,
          'outputs', (select jsonb_agg(case when o ? 'code' then jsonb_build_object('field', o ->> 'field', 'value', customer.ref_brief(customer.ref_by_code(o ->> 'code')))
                                            when o ? 'create' then jsonb_build_object('field', o ->> 'field', 'create', o -> 'create',
                                                   'parent', customer.ref_brief(customer.ref_by_code(o -> 'create' ->> 'parent')))
                                            else jsonb_build_object('field', o ->> 'field', 'status', o ->> 'status') end)
                        from jsonb_array_elements(w.outputs) o))
        order by w.confidence desc, w.customers desc, w.input_key)
        from (select * from shown order by confidence desc, customers desc, input_key limit 50 offset v_offset) w), '[]'::jsonb)));
end $$;
revoke all on function public.customer_std_ai_suggestions(text, text, integer) from public, anon;
grant execute on function public.customer_std_ai_suggestions(text, text, integer) to authenticated;

-- 4. Approve or reject many at once. Each goes through customer_std_review_draft
--    (its permission checks and audit row); one that is not allowed is skipped.
create function public.customer_std_ai_review(p_rule_ids uuid[], p_approve boolean) returns jsonb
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
                     where (select kind from customer.ref_values where id = x) is not distinct from nullif(o -> 'create' ->> 'kind', '') limit 1);
        if v_value is null then
          v_value := customer.create_ref_value((customer.std_field(r.field_key)).ref_domain, o -> 'create' ->> 'label',
                                               nullif(o -> 'create' ->> 'kind', ''), customer.ref_by_code(o -> 'create' ->> 'parent'), v_actor);
        end if;
        update customer.std_rules set outputs = jsonb_build_array(jsonb_build_object('field', o ->> 'field', 'code', customer.ref_code(v_value)))
         where id = r.id;
      end if;
      perform public.customer_std_review_draft(r.id, p_approve, case when p_approve then 'AI suggestion approved' else 'AI suggestion rejected' end);
      done := done + 1;
    exception when others then
      skipped := skipped + 1;
      v_reasons := v_reasons || jsonb_build_object(sqlerrm, coalesce((v_reasons ->> sqlerrm)::integer, 0) + 1);
    end;
  end loop;
  return jsonb_build_object('done', done, 'skipped', skipped, 'why_skipped', v_reasons);
end $$;
revoke all on function public.customer_std_ai_review(uuid[], boolean) from public, anon;
grant execute on function public.customer_std_ai_review(uuid[], boolean) to authenticated;
