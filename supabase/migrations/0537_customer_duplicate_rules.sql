-- 0537 Review duplicates by rule (Customer Master Database V2, phase 4).
--
-- Owner, 2026-12-11, after the audit: "ok you can use r1 to r5. you can use s1
-- till s3 and rest but none of these should be actually merged or seperated. i
-- should be able to approve, bulk approve or all approve or multi select approve
-- and same for reject for each rules that you have made. make it easy to go
-- through everything fast".
--
-- Every open "One number, different names" and "Same name, different numbers"
-- case is sorted into one rule, with what the rule proposes:
--
--   One number, different names (shared_phone_check), by how the names relate
--   (customer.name_relation, 0526):
--     R1  the same name once tidied                         -> same person
--     R2  written differently: spelling, spacing, word order,
--         initials, short form, middle name added/dropped   -> same person
--     R3  one name is part of the other                     -> same person
--     R4  the other name is a shop, an address, not a name  -> not a person
--     R5  same surname, different first name                -> family on one number
--     N1  no rule fits (different names, one word different,
--         a name added, same first name other surname)      -> a person decides
--   Same name, different numbers (same_name_check), by the evidence the two
--   customers share (both present: same / different):
--     S2  date of birth, anniversary or email different     -> different people
--     S3  two or more strong matches (date of birth,
--         anniversary, email, full address, a shared number) -> same person
--     S1  nothing in common besides the name                 -> different people
--     S4  weak evidence only (pincode, locality, family,
--         another name), strongest first                     -> different people
--
-- Deciding NEVER merges, separates or splits anything, and changes no customer
-- data: it records the decision on the case and closes it (status
-- 'confirmed'). Approve takes the rule's proposal; Reject keeps the case open
-- for a person ("Rejected suggestions"), who can then decide it by hand (same
-- person, different people, not a person, family). Decisions are made one by
-- one, for ticked cases, or for every case of a rule (in chunks the page loops
-- through), and each action is a batch that can be undone. A confirmed "same
-- person" is the list a later, separately approved merge step starts from.
--
-- A background job (customer-rule-review, every 2 minutes) sorts new and
-- changed cases into rules; the nightly check no longer re-asks a pair that
-- was confirmed.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Columns on the case, the batches
-- ---------------------------------------------------------------------------
alter table customer.identity_review_all
  add column rule text,
  add column rule_proposal text,
  add column rule_evidence jsonb,
  add column rule_score integer,
  add column rule_at timestamptz,
  add column rule_rejected_at timestamptz,
  add column rule_rejected_by uuid references public.user_profiles(id),
  add column decided_via text check (decided_via in ('rule', 'manual', 'ai')),
  add column decided_batch uuid;
alter table customer.identity_review_all drop constraint identity_review_status_check;
alter table customer.identity_review_all add constraint identity_review_status_check
  check (status in ('open', 'merged', 'dismissed', 'linked', 'confirmed'));
alter table customer.identity_review_all drop constraint identity_review_decision_check;
alter table customer.identity_review_all add constraint identity_review_decision_check
  check (decision in ('same', 'different', 'not_a_person', 'family'));
alter table customer.identity_review_all add constraint identity_review_rule_check
  check (rule in ('R1', 'R2', 'R3', 'R4', 'R5', 'N1', 'S1', 'S2', 'S3', 'S4'));

create index identity_review_rule_open_idx on customer.identity_review_all (tenant_id, rule, (rule_rejected_at is not null), rule_score desc, id)
  where status = 'open';
create index identity_review_rule_todo_idx on customer.identity_review_all (rule_at nulls first)
  where status = 'open' and reason in ('shared_phone_check', 'same_name_check');
create index identity_review_batch_idx on customer.identity_review_all (decided_batch) where decided_batch is not null;
create index identity_review_rule_done_idx on customer.identity_review_all (tenant_id, rule) where status = 'confirmed';

-- The view shows the store in use (0535); it is recreated to carry the new columns.
create or replace view customer.identity_review as
  select * from customer.identity_review_all where book = (select customer.current_book()) with local check option;
revoke all on customer.identity_review from public, anon, authenticated;

create table customer.review_batches (
  id uuid primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  rule text,
  action text not null check (action in ('approve', 'reject', 'same', 'different', 'not_a_person', 'family')),
  items integer not null default 0,
  created_by uuid references public.user_profiles(id),
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references public.user_profiles(id)
);
create index review_batches_recent_idx on customer.review_batches (tenant_id, created_at desc);
alter table customer.review_batches enable row level security;
revoke all on customer.review_batches from public, anon, authenticated;
grant all on customer.review_batches to service_role;

-- ---------------------------------------------------------------------------
-- 2. Which rule a case falls under
-- ---------------------------------------------------------------------------
-- Identity evidence two customers share. Each field: same / different / missing (one side empty).
create function customer.same_name_evidence(p_a uuid, p_b uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'dob', case when a.dob is null or b.dob is null then 'missing' when a.dob = b.dob then 'same' else 'different' end,
    'anniversary', case when a.anniversary is null or b.anniversary is null then 'missing' when a.anniversary = b.anniversary then 'same' else 'different' end,
    'email', case when nullif(lower(btrim(a.email)), '') is null or nullif(lower(btrim(b.email)), '') is null then 'missing'
                  when lower(btrim(a.email)) = lower(btrim(b.email)) then 'same' else 'different' end,
    'address', case when nullif(regexp_replace(lower(coalesce(a.address, '')), '[^a-z0-9]', '', 'g'), '') is null
                      or nullif(regexp_replace(lower(coalesce(b.address, '')), '[^a-z0-9]', '', 'g'), '') is null then 'missing'
                    when regexp_replace(lower(a.address), '[^a-z0-9]', '', 'g') = regexp_replace(lower(b.address), '[^a-z0-9]', '', 'g') then 'same' else 'different' end,
    'pincode', case when nullif(btrim(a.pincode), '') is null or nullif(btrim(b.pincode), '') is null then 'missing'
                    when btrim(a.pincode) = btrim(b.pincode) then 'same' else 'different' end,
    'locality', case when nullif(a.locality, '') is null or nullif(b.locality, '') is null then 'missing' when a.locality = b.locality then 'same' else 'different' end,
    'same_family', coalesce(a.household_id = b.household_id, false),
    'share_a_number', exists (select 1 from customer.client_phones pa join customer.client_phones pb on pb.phone = pa.phone
                               where pa.client_id = a.id and pb.client_id = b.id),
    'share_another_name', exists (select 1 from customer.client_names na join customer.client_names nb on nb.name_key = na.name_key
                                   where na.client_id = a.id and nb.client_id = b.id and na.name_key <> customer.name_key(a.primary_name)),
    'both_buyers', (a.segment = 'buyer') and (b.segment = 'buyer'))
  from customer.clients a, customer.clients b where a.id = p_a and b.id = p_b;
$$;

-- The rule, its proposal, the evidence shown on screen, and a score (strongest first).
create function customer.review_rule_for(p_reason text, p_a uuid, p_b uuid, p_other_name text,
  out rule text, out proposal text, out evidence jsonb, out score integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_rel text; e jsonb; v_strong integer; v_conflict boolean; v_none boolean;
begin
  if p_reason = 'shared_phone_check' then
    select customer.name_relation(c.primary_name, p_other_name) into v_rel from customer.clients c where c.id = p_a;
    rule := case
      when v_rel = 'same_after_cleanup' then 'R1'
      when v_rel in ('spelling', 'spacing', 'word_order', 'initials', 'short_form', 'middle_name_added_or_dropped') then 'R2'
      when v_rel in ('first_name_only', 'surname_only', 'one_word_inside') then 'R3'
      when v_rel in ('other_address_or_shop', 'other_not_a_name', 'main_not_a_name') then 'R4'
      when v_rel = 'same_surname_other_first_name' then 'R5'
      else 'N1' end;
    proposal := case rule when 'R4' then 'not_a_person' when 'R5' then 'family' when 'N1' then null else 'same' end;
    evidence := jsonb_build_object('relation', v_rel);
    score := 0;
  elsif p_reason = 'same_name_check' then
    e := customer.same_name_evidence(p_a, p_b);
    if e is null then return; end if;
    v_strong := (case when e ->> 'dob' = 'same' then 1 else 0 end) + (case when e ->> 'anniversary' = 'same' then 1 else 0 end)
              + (case when e ->> 'email' = 'same' then 1 else 0 end) + (case when e ->> 'address' = 'same' then 1 else 0 end)
              + (case when (e ->> 'share_a_number')::boolean then 1 else 0 end);
    v_conflict := 'different' in (e ->> 'dob', e ->> 'anniversary', e ->> 'email');
    v_none := e ->> 'dob' = 'missing' and e ->> 'anniversary' = 'missing' and e ->> 'email' = 'missing' and e ->> 'address' = 'missing'
              and e ->> 'pincode' = 'missing' and not (e ->> 'share_a_number')::boolean and not (e ->> 'same_family')::boolean;
    rule := case when v_conflict then 'S2' when v_strong >= 2 then 'S3' when v_none then 'S1' else 'S4' end;
    proposal := case when rule = 'S3' then 'same' else 'different' end;
    evidence := e || jsonb_build_object('strong', v_strong);
    score := v_strong * 100 + (case when e ->> 'pincode' = 'same' then 10 else 0 end) + (case when e ->> 'locality' = 'same' then 5 else 0 end)
           + (case when (e ->> 'same_family')::boolean then 20 else 0 end) + (case when (e ->> 'share_another_name')::boolean then 20 else 0 end);
  end if;
end $$;

-- Sorts up to p_limit open cases that have no rule yet (or one older than a week). Returns how many.
create function customer.classify_review_batch(p_limit integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  with todo as (
    select r.id, r.reason, customer.current_client(r.client_a) as a,
           case when r.client_b is not null then customer.current_client(r.client_b) end as b, r.other_name
      from customer.identity_review r
     where r.status = 'open' and r.reason in ('shared_phone_check', 'same_name_check')
       and (r.rule_at is null or r.rule_at < now() - interval '7 days')
     order by r.rule_at nulls first
     limit p_limit
  ), calc as (
    select t.id, x.rule, x.proposal, x.evidence, x.score
      from todo t cross join lateral customer.review_rule_for(t.reason, t.a, t.b, t.other_name) x
  )
  update customer.identity_review r
     set rule = calc.rule, rule_proposal = calc.proposal, rule_evidence = calc.evidence, rule_score = calc.score, rule_at = now()
    from calc where r.id = calc.id;
  get diagnostics n = row_count;
  return n;
end $$;

create function public.customer_rule_review_pass() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz; v_busy boolean; v_batch integer; n integer; v_total integer := 0;
begin
  if not pg_try_advisory_xact_lock(537, 0) then return jsonb_build_object('skipped', 'running'); end if;
  v_busy := customer.app_busy(3) or (not customer.quiet_hours() and customer.app_in_use());
  v_batch := case when v_busy then 1000 else 4000 end;
  v_until := clock_timestamp() + case when v_busy then interval '10 seconds' else interval '40 seconds' end;
  loop
    exit when clock_timestamp() > v_until;
    n := customer.classify_review_batch(v_batch);
    v_total := v_total + n;
    exit when n < v_batch;
  end loop;
  return jsonb_build_object('sorted', v_total);
end $$;
revoke all on function public.customer_rule_review_pass() from public, anon, authenticated;
grant execute on function public.customer_rule_review_pass() to service_role;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('customer-rule-review', '*/2 * * * *', $j$set statement_timeout = '55s'; select public.customer_rule_review_pass();$j$);
  end if;
end $$;

-- The nightly check never re-asks a pair that was confirmed (either way).
do $$
declare body text;
  v_old text := $o$                        and (x.decision = 'different' or (x.status = 'open' and x.reason = 'same_name_check')))$o$;
  v_new text := $n$                        and (x.decision = 'different' or x.status = 'confirmed' or (x.status = 'open' and x.reason = 'same_name_check')))$n$;
begin
  body := replace(pg_get_functiondef('customer.refresh_review_checks(uuid)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0537: refresh_review_checks has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- ---------------------------------------------------------------------------
-- 3. Reading: the rules with their counts, and one rule's cases
-- ---------------------------------------------------------------------------
create function public.customer_rule_review_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  return jsonb_build_object(
    'rules', (select coalesce(jsonb_object_agg(rule, jsonb_build_object('open', open, 'rejected', rejected, 'decided', decided)), '{}'::jsonb) from (
        select r.rule,
               count(*) filter (where r.status = 'open' and r.rule_rejected_at is null) as open,
               count(*) filter (where r.status = 'open' and r.rule_rejected_at is not null) as rejected,
               count(*) filter (where r.status = 'confirmed') as decided
          from customer.identity_review r
         where r.tenant_id = v_tenant and r.rule is not null and r.status in ('open', 'confirmed')
         group by r.rule) t),
    'unsorted', (select count(*) from customer.identity_review r
                  where r.tenant_id = v_tenant and r.status = 'open' and r.reason in ('shared_phone_check', 'same_name_check') and r.rule is null),
    'batches', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', b.id, 'rule', b.rule, 'action', b.action, 'items', b.items, 'at', b.created_at, 'by', u.employee_name,
          'undone_at', b.undone_at) order by b.created_at desc), '[]'::jsonb)
        from (select * from customer.review_batches x where x.tenant_id = v_tenant order by x.created_at desc limit 20) b
        left join public.user_profiles u on u.id = b.created_by));
end $$;
revoke all on function public.customer_rule_review_overview() from public, anon;
grant execute on function public.customer_rule_review_overview() to authenticated, service_role;

-- What a person needs to judge one side of a case, without the heavier counts of review_side.
create function customer.rule_review_side(p_client uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'client_code', c.client_code, 'name', c.primary_name,
    'other_names', coalesce((select jsonb_agg(n.name order by n.last_seen_at desc) from (
        select n.name, n.last_seen_at from customer.client_names n
         where n.client_id = c.id and n.name_key is distinct from customer.name_key(c.primary_name)
         order by n.last_seen_at desc limit 6) n), '[]'::jsonb),
    'phones', coalesce((select jsonb_agg(p.phone order by p.kind = 'primary' desc, p.first_seen_at) from customer.client_phones p where p.client_id = c.id), '[]'::jsonb),
    'city', c.city, 'pincode', c.pincode, 'segment', c.segment,
    'first_source', (select s.label from customer.sources s where s.source = c.first_source),
    'first_seen_at', c.first_seen_at, 'interaction_count', c.interaction_count)
  from customer.clients c where c.id = p_client;
$$;

-- p_view: 'open' (the rule's suggestions) or 'rejected' (suggestions someone rejected: decide by hand).
create function public.customer_rule_review_items(p_rule text, p_view text default 'open', p_offset integer default 0, p_limit integer default 50)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid; v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_rejected boolean := p_view = 'rejected';
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if p_rule is null or p_rule not in ('R1', 'R2', 'R3', 'R4', 'R5', 'N1', 'S1', 'S2', 'S3', 'S4') then raise exception 'Unknown rule' using errcode = '22023'; end if;
  if coalesce(p_view, 'open') not in ('open', 'rejected') then raise exception 'Unknown view' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  return (
    with page as (
      select r.* from customer.identity_review r
       where r.tenant_id = v_tenant and r.status = 'open' and r.rule = p_rule and (r.rule_rejected_at is not null) = v_rejected
       order by r.rule_score desc nulls last, r.id
       offset greatest(coalesce(p_offset, 0), 0) limit v_limit
    )
    select jsonb_build_object(
      'total', (select count(*) from customer.identity_review r
                 where r.tenant_id = v_tenant and r.status = 'open' and r.rule = p_rule and (r.rule_rejected_at is not null) = v_rejected),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'id', p.id, 'kind', case p.reason when 'shared_phone_check' then 'shared_phone' else 'same_name' end,
          'rule', p.rule, 'proposal', p.rule_proposal, 'evidence', p.rule_evidence, 'other_name', p.other_name,
          'other_name_source', case when p.reason = 'shared_phone_check' then (
              select coalesce(st.label, n.source) from customer.client_names n left join customer.sources st on st.source = n.source
               where n.client_id = customer.current_client(p.client_a) and n.name_key = customer.name_key(p.other_name) limit 1) end,
          'a', customer.rule_review_side(customer.current_client(p.client_a)),
          'b', case when p.client_b is not null then customer.rule_review_side(customer.current_client(p.client_b)) end)
        order by p.rule_score desc nulls last, p.id) from page p), '[]'::jsonb)));
end $$;
revoke all on function public.customer_rule_review_items(text, text, integer, integer) from public, anon;
grant execute on function public.customer_rule_review_items(text, text, integer, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Deciding: approve / reject suggestions, or decide by hand; never merges or separates
-- ---------------------------------------------------------------------------
-- p_action: approve | reject (a rule's suggestion), or same | different | not_a_person | family (by hand).
-- At most 1,000 cases a call. p_batch continues a batch (approve all of a rule runs as several calls).
create function public.customer_rule_review_decide(p_ids uuid[], p_action text, p_batch uuid default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_tenant uuid; v_actor uuid; v_batch uuid := coalesce(p_batch, gen_random_uuid()); n integer; v_rule text;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if p_action is null or p_action not in ('approve', 'reject', 'same', 'different', 'not_a_person', 'family') then
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
  if cardinality(coalesce(p_ids, '{}')) > 1000 then raise exception 'At most 1,000 cases at a time' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  select id into v_actor from public.current_profile();
  if p_batch is not null and exists (select 1 from customer.review_batches b where b.id = p_batch and (b.tenant_id <> v_tenant or b.undone_at is not null)) then
    raise exception 'That batch cannot be continued' using errcode = '22023';
  end if;

  if p_action = 'approve' then
    update customer.identity_review r
       set status = 'confirmed', decision = r.rule_proposal, decided_via = 'rule', decided_batch = v_batch,
           resolved_by = v_actor, resolved_at = now(), outcome = coalesce(r.outcome, '') || '; rule ' || r.rule || ' approved'
     where r.id = any (p_ids) and r.tenant_id = v_tenant and r.status = 'open'
       and r.rule is not null and r.rule_proposal is not null and r.rule_rejected_at is null;
  elsif p_action = 'reject' then
    update customer.identity_review r
       set rule_rejected_at = now(), rule_rejected_by = v_actor, decided_batch = v_batch
     where r.id = any (p_ids) and r.tenant_id = v_tenant and r.status = 'open'
       and r.rule is not null and r.rule_proposal is not null and r.rule_rejected_at is null;
  else
    -- By hand. Not a person and family are answers about one number, different names only.
    update customer.identity_review r
       set status = 'confirmed', decision = p_action, decided_via = 'manual', decided_batch = v_batch,
           resolved_by = v_actor, resolved_at = now(), outcome = coalesce(r.outcome, '') || '; decided by hand: ' || p_action
     where r.id = any (p_ids) and r.tenant_id = v_tenant and r.status = 'open'
       and r.reason in ('shared_phone_check', 'same_name_check')
       and (p_action in ('same', 'different') or r.reason = 'shared_phone_check');
  end if;
  get diagnostics n = row_count;

  if n > 0 then
    select min(r.rule) into v_rule from customer.identity_review r where r.decided_batch = v_batch;
    insert into customer.review_batches (id, tenant_id, rule, action, items, created_by)
    values (v_batch, v_tenant, v_rule, p_action, n, v_actor)
    on conflict (id) do update set items = customer.review_batches.items + excluded.items;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (v_tenant, v_actor, 'customer_duplicate_rule_decided', 'customer', v_batch,
            jsonb_build_object('batch', v_batch, 'action', p_action, 'rule', v_rule, 'cases', n, 'merges_or_separations', 0));
  end if;
  return jsonb_build_object('done', n, 'batch', v_batch);
end $$;
revoke all on function public.customer_rule_review_decide(uuid[], text, uuid) from public, anon;
grant execute on function public.customer_rule_review_decide(uuid[], text, uuid) to authenticated, service_role;

-- Approve or reject every open suggestion of one rule: up to 2,000 a call; the page calls again with the batch until none remain.
create function public.customer_rule_review_decide_rule(p_rule text, p_action text, p_batch uuid default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_tenant uuid; v_ids uuid[]; r jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if p_action is null or p_action not in ('approve', 'reject') then raise exception 'Choose approve or reject' using errcode = '22023'; end if;
  if p_rule is null or p_rule not in ('R1', 'R2', 'R3', 'R4', 'R5', 'S1', 'S2', 'S3', 'S4') then raise exception 'Unknown rule' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  v_ids := array(select x.id from customer.identity_review x
                  where x.tenant_id = v_tenant and x.status = 'open' and x.rule = p_rule and x.rule_rejected_at is null
                  order by x.rule_score desc nulls last, x.id limit 2000);
  if cardinality(v_ids) = 0 then return jsonb_build_object('done', 0, 'remaining', 0, 'batch', p_batch); end if;
  r := '{}'::jsonb;
  for i in 0 .. (cardinality(v_ids) - 1) / 1000 loop
    r := public.customer_rule_review_decide(v_ids[i * 1000 + 1 : i * 1000 + 1000], p_action, coalesce(p_batch, (r ->> 'batch')::uuid));
    p_batch := (r ->> 'batch')::uuid;
  end loop;
  return jsonb_build_object('done', cardinality(v_ids), 'batch', p_batch,
    'remaining', (select count(*) from customer.identity_review x
                   where x.tenant_id = v_tenant and x.status = 'open' and x.rule = p_rule and x.rule_rejected_at is null));
end $$;
revoke all on function public.customer_rule_review_decide_rule(text, text, uuid) from public, anon;
grant execute on function public.customer_rule_review_decide_rule(text, text, uuid) to authenticated, service_role;

-- Undo a batch: its cases open again exactly as before. Up to 3,000 a call; call again while remaining > 0.
create function public.customer_rule_review_undo(p_batch uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_tenant uuid; v_actor uuid; b customer.review_batches; n integer := 0; m integer := 0; v_left integer;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then raise exception 'Section access denied' using errcode = '42501'; end if;
  v_tenant := public.current_tenant_id();
  select id into v_actor from public.current_profile();
  select * into b from customer.review_batches where id = p_batch and tenant_id = v_tenant for update;
  if b.id is null then raise exception 'Batch not found' using errcode = 'P0002'; end if;
  if b.undone_at is not null then return jsonb_build_object('undone', 0, 'remaining', 0); end if;

  if b.action = 'reject' then
    update customer.identity_review r set rule_rejected_at = null, rule_rejected_by = null, decided_batch = null
     where r.id in (select x.id from customer.identity_review x where x.decided_batch = p_batch and x.status = 'open' and x.rule_rejected_at is not null limit 3000);
    get diagnostics n = row_count;
  else
    update customer.identity_review r
       set status = 'open', decision = null, decided_via = null, decided_batch = null, resolved_by = null, resolved_at = null,
           outcome = coalesce(r.outcome, '') || '; undone'
     where r.id in (select x.id from customer.identity_review x where x.decided_batch = p_batch and x.status = 'confirmed' limit 3000);
    get diagnostics m = row_count;
  end if;
  select count(*) into v_left from customer.identity_review x
   where x.decided_batch = p_batch and (x.status = 'confirmed' or (x.status = 'open' and x.rule_rejected_at is not null));
  if v_left = 0 then
    update customer.review_batches set undone_at = now(), undone_by = v_actor where id = p_batch;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (v_tenant, v_actor, 'customer_duplicate_rule_undone', 'customer', p_batch, jsonb_build_object('batch', p_batch, 'action', b.action, 'rule', b.rule, 'cases', b.items));
  end if;
  return jsonb_build_object('undone', n + m, 'remaining', v_left);
end $$;
revoke all on function public.customer_rule_review_undo(uuid) from public, anon;
grant execute on function public.customer_rule_review_undo(uuid) to authenticated, service_role;

revoke all on function customer.same_name_evidence(uuid, uuid), customer.review_rule_for(text, uuid, uuid, text),
  customer.classify_review_batch(integer), customer.rule_review_side(uuid) from public, anon, authenticated;
