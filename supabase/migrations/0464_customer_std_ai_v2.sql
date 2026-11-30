-- 0464: AI clean-up v2. One answer can fill several fields, keeps every
-- detail, runs on the server until everything is read, and applies itself
-- only with evidence. Owner brief 2026-11-30 ("Improve AI Customer Master
-- Data Standardization and Enrichment"); design in
-- docs/superpowers/specs/2026-11-30-customer-std-ai-v2-design.md.
--
-- What was wrong (audit of 0455-0463):
--   1. An AI answer was one action in the spelling's own field: "Coffee, No
--      Sugar" could not become Coffee + No Sugar, "MUMBAI" in Community could
--      only be "other", "UP" could not reach State.
--   2. The prompt treated the list of values as complete and asked to map
--      close values onto it, so Cold Coffee became Coffee.
--   3. value_interpretations allowed one unread part per answer and field: in
--      "Tea, Coffee" (both new) the second part was dropped.
--   4. A rule's output for another reference field (beverage -> sugar) was
--      interpreted but that field was never projected.
--   5. The work ran in the browser (25 rounds, 7-day skip, partial replies
--      accepted, attempts counted as done).
--   6. Automatic approvals were stored as approved by the person (0463).
--   7. Occupation and the other list-like fields were never turned on.
--
-- What this adds:
--   * Rule outputs for any standardized field (code, a value to create with a
--     parent, a status) and a detail text ("Quantity: 3") kept as a derived
--     answer of "Other details". A derived answer is a new row in
--     client_field_values (source std_derived, lowest rank, derived_from the
--     original); originals are never changed or deleted.
--   * customer.std_ai_queue: every open spelling (and every earlier decision to
--     re-check) with its state: pending, asking, done, review, failed.
--     The Edge Function customer-std-ai-worker (cron, service role) claims a
--     batch, asks Claude, asks OpenAI about answers without evidence, and
--     completes the batch here; unanswered spellings go back to the queue.
--   * Evidence decides automatic application, not the model's confidence
--     alone: the value matches what was written, or both models agree; never
--     a move into a sensitive field, never over a person's decision.
--     Automatic rules: approved_by null, auto_applied true, audited as
--     customer_std_rule_auto_applied.
--   * Every list-like field is standardized; protected fields are not.

set statement_timeout = '30min';

-- 1. Schema ------------------------------------------------------------------

insert into customer.sources (source, label, source_rank)
values ('std_derived', 'Worked out by JewelOS', -5)
on conflict (source) do nothing;

alter table customer.client_field_values
  add column derived_from uuid references customer.client_field_values(id) on delete cascade,
  add column derived_rule uuid references customer.std_rules(id) on delete set null,
  add column derived_value uuid references customer.ref_values(id);
create index client_field_values_derived_idx on customer.client_field_values (derived_from) where derived_from is not null;

alter table customer.value_interpretations drop constraint value_interpretations_method_check;
alter table customer.value_interpretations add constraint value_interpretations_method_check
  check (method in ('rule', 'label', 'alias', 'placeholder', 'context', 'none', 'pattern', 'derived'));
-- One interpretation per part: "Tea, Coffee" keeps both unread parts.
drop index customer.value_interpretations_one_idx;
create unique index value_interpretations_one_idx on customer.value_interpretations
  (field_value_id, output_field, coalesce(value_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(part, ''));

alter table customer.std_rules
  add column auto_applied boolean not null default false,
  add column evidence jsonb;
alter table customer.std_rules drop constraint std_rules_outputs_check;
alter table customer.std_rules add constraint std_rules_outputs_check
  check (jsonb_typeof(outputs) = 'array' and jsonb_array_length(outputs) between 1 and 8);
-- 0463 approved sure suggestions in the name of the person who ran the AI.
update customer.std_rules set auto_applied = true
 where proposed_by = 'ai' and status in ('approved', 'inactive') and reason = 'Approved automatically: the AI was sure';

alter table customer.std_ai_runs
  add column mode text not null default 'person' check (mode in ('person', 'auto')),
  add column answered integer not null default 0,
  add column applied integer not null default 0,
  add column secondary_provider text,
  add column secondary_model text,
  add column secondary_items integer not null default 0;

-- Customers whose place answers changed, for the PIN code and address
-- enrichment (0465).
create table customer.place_queue (
  client_id uuid primary key references customer.clients(id) on delete cascade,
  queued_at timestamptz not null default now()
);
alter table customer.place_queue enable row level security;
revoke all on customer.place_queue from public, anon, authenticated;
grant all on customer.place_queue to service_role;

-- India Post directory (0465): one district and state per PIN code when the
-- PIN code has exactly one.
alter table customer.pincodes
  add column district text,
  add column district_value uuid references customer.ref_values(id),
  add column state_value uuid references customer.ref_values(id),
  add column source text;

-- "Other details" kept by the clean-up ("Beverage: Quantity 3").
insert into customer.field_catalog (key, label, card, data_type, kind, expr, sort_order, filterable, sortable)
values ('std_details', 'Other details (from clean-up)', 'Other details', 'list', 'computed',
        'array(select v.value from customer.client_field_values v where v.client_id = c.id and v.field_key = ''std_details'' order by v.value)',
        990, true, false)
on conflict (key) do nothing;

-- 2. Every list-like field is standardized (owner: no field to enable by hand).
--    Protected: names, phones, email, dates, amounts, notes, feedback,
--    remarks, codes, computed fields, and the operational flags that other
--    rules read as written (buyer status, client category, data status,
--    contact type, wrong number and do-not-contact details).
--    Gender is sensitive: only what was written is cleaned, never inferred.
update customer.field_catalog f
   set policy = 'reference', ref_domain = coalesce(f.ref_domain, f.key), multi = x.multi, sensitive = x.sensitive
  from (values ('occupation', true, false), ('gender', false, true), ('marital_status', false, false), ('sugar', false, false),
               ('snack', true, false), ('communication_preference', false, false), ('not_bought_reasons', true, false),
               ('seen_categories', true, false), ('bought_categories', true, false), ('seen_tags', true, false),
               ('bought_tags', true, false), ('gift_given', false, false), ('wedding_month', false, false), ('store', false, false))
       as x(key, multi, sensitive)
 where f.key = x.key and f.policy = 'none';
-- "Tea, Coffee" is two drinks.
update customer.field_catalog set multi = true where key = 'beverage';
-- District is a place (filled from the PIN code, 0465).
update customer.field_catalog set policy = 'place', ref_domain = 'place' where key = 'district' and policy = 'none';
-- The table filters standardized codes of these fields.
update customer.field_catalog set code_expr = format('(c.std_codes -> %L)', key)
 where key in ('occupation', 'gender', 'marital_status', 'sugar', 'snack', 'communication_preference', 'gift_given', 'store')
   and code_expr is null;
update customer.field_catalog set code_expr = format('(c.std_codes -> %L)', key)
 where key in ('wedding_month', 'not_bought_reasons', 'seen_categories', 'bought_categories', 'seen_tags', 'bought_tags')
   and code_expr is null;

-- 3. Projection helpers --------------------------------------------------------

-- Project one output field (a place level or a reference field).
create function customer.project_output(p_client_id uuid, p_output text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_output in ('locality', 'city', 'district', 'state', 'country') then
    perform customer.project_place(p_client_id);
  elsif exists (select 1 from customer.field_catalog f where coalesce(f.output_field, f.key) = p_output and f.policy = 'reference') then
    perform customer.project_reference_field(p_client_id, p_output);
    if exists (select 1 from customer.field_catalog f where coalesce(f.output_field, f.key) = p_output and f.kind = 'answer') then
      perform customer.refresh_client_answers(p_client_id);
    end if;
  end if;
end $$;
revoke all on function customer.project_output(uuid, text) from public, anon, authenticated;

-- interpret_observation: as 0455, plus derived answers, detail texts, and
-- one interpretation per part.
create or replace function customer.interpret_observation(p_field_value_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v customer.client_field_values; f customer.field_catalog; v_out text; v_parts text[]; v_part text; v_key text;
  r customer.std_rules; o jsonb; v_ids uuid[]; v_id uuid; v_kind text; v_target text; v_pin text; v_ctx uuid[];
begin
  select * into v from customer.client_field_values where id = p_field_value_id;
  if v.id is null then return; end if;
  delete from customer.value_interpretations where field_value_id = v.id;
  -- Details a rule kept from this answer are worked out again below.
  delete from customer.client_field_values where derived_from = v.id and derived_rule is not null;
  f := customer.field_policy(v.field_key);
  if f.key is null or f.policy = 'none' then return; end if;
  v_out := coalesce(f.output_field, f.key);

  -- A derived answer already knows its value (PIN code, address, 0465).
  if v.derived_value is not null then
    v_kind := (select kind from customer.ref_values where id = v.derived_value);
    v_target := case when f.policy = 'place' then coalesce(customer.place_output(v_kind), v_out) else v_out end;
    insert into customer.value_interpretations (field_value_id, client_id, part, output_field, value_id, status, method)
    values (v.id, v.client_id, v.value, v_target, v.derived_value, case when v_target = v_out then 'standardized' else 'cross_field' end, 'derived')
    on conflict do nothing;
    return;
  end if;

  v_parts := case when f.multi then array(select btrim(x) from unnest(string_to_array(v.value, ',')) x where btrim(x) <> '') else array[v.value] end;

  foreach v_part in array v_parts loop
    v_key := customer.std_key(v_part);
    if v_key is null then continue; end if;
    -- 1. An approved rule, the one for this source first.
    select * into r from customer.std_rules
     where field_key = v.field_key and input_key = v_key and status = 'approved' and (source is null or source = v.source)
     order by (source is not null) desc limit 1;
    if r.id is not null then
      for o in select x from jsonb_array_elements(r.outputs) x loop
        if o ? 'text' then
          -- A detail kept from the answer, as a derived "Other details" answer.
          insert into customer.client_field_values (tenant_id, client_id, field_key, value, source, observed_at, derived_from, derived_rule)
          values (v.tenant_id, v.client_id, 'std_details', left(f.label || ': ' || (o ->> 'text'), 200), 'std_derived', v.observed_at, v.id, r.id)
          on conflict do nothing;
          continue;
        end if;
        if o ? 'create' then continue; end if;
        v_id := case when o ? 'code' then customer.ref_by_code(o ->> 'code') end;
        insert into customer.value_interpretations (field_value_id, client_id, part, output_field, value_id, status, method, rule_id, rule_version)
        values (v.id, v.client_id, v_part, coalesce(o ->> 'field', v_out), v_id,
                case when v_id is not null then case when coalesce(o ->> 'field', v_out) = v_out then 'standardized' else 'cross_field' end
                     else coalesce(o ->> 'status', 'unmapped') end,
                'rule', r.id, r.version)
        on conflict do nothing;
      end loop;
      -- Nothing for the answer's own field: it was written in the wrong field.
      if not exists (select 1 from jsonb_array_elements(r.outputs) x where coalesce(x ->> 'field', v_out) = v_out) then
        insert into customer.value_interpretations (field_value_id, client_id, part, output_field, status, method, rule_id, rule_version)
        values (v.id, v.client_id, v_part, v_out, 'wrong_field', 'rule', r.id, r.version) on conflict do nothing;
      end if;
      r := null;
      continue;
    end if;
    -- 2. Not recorded.
    if customer.std_placeholder(v_key) then
      insert into customer.value_interpretations (field_value_id, client_id, part, output_field, status, method)
      values (v.id, v.client_id, v_part, v_out, 'missing', 'placeholder') on conflict do nothing;
      continue;
    end if;
    -- 3. A place: one letter or no letters is not a place.
    if f.policy = 'place' and (v_key !~ '[a-z]' or length(replace(v_key, ' ', '')) < 2) then
      insert into customer.value_interpretations (field_value_id, client_id, part, output_field, status, method)
      values (v.id, v.client_id, v_part, v_out, 'invalid', 'pattern') on conflict do nothing;
      continue;
    end if;
    -- 4. A label or alias of the field's values.
    v_ids := customer.ref_lookup(f.ref_domain, v_key);
    if cardinality(v_ids) > 1 and f.policy = 'place' then
      v_pin := (select c.pincode from customer.clients c where c.id = v.client_id);
      select coalesce(array_agg(x), '{}') into v_ctx from unnest(v_ids) x
       where exists (select 1 from customer.pincodes p where p.pincode = v_pin
                       and (customer.ref_ancestor(x, 'state') = p.state_value
                            or customer.ref_ancestor(x, 'city') = any (customer.ref_lookup('place', customer.std_key(p.city)))))
          or exists (select 1 from customer.client_field_values o
                      where o.client_id = v.client_id and o.field_key in ('state', 'city') and o.id <> v.id
                        and customer.ref_ancestor(x, 'state') = any (customer.ref_lookup('place', customer.std_key(o.value))));
      if cardinality(v_ctx) = 1 then v_ids := v_ctx; end if;
    end if;
    if cardinality(v_ids) = 1 then
      v_id := v_ids[1];
      v_kind := (select kind from customer.ref_values where id = v_id);
      v_target := case when f.policy = 'place' then customer.place_output(v_kind) else v_out end;
      if v_target = v_out or v_target is null then
        insert into customer.value_interpretations (field_value_id, client_id, part, output_field, value_id, status, method)
        values (v.id, v.client_id, v_part, v_out, v_id, 'standardized', case when cardinality(v_ctx) = 1 then 'context' else 'alias' end)
        on conflict do nothing;
      else
        insert into customer.value_interpretations (field_value_id, client_id, part, output_field, status, method)
        values (v.id, v.client_id, v_part, v_out, 'wrong_field', 'alias') on conflict do nothing;
        insert into customer.value_interpretations (field_value_id, client_id, part, output_field, value_id, status, method)
        values (v.id, v.client_id, v_part, v_target, v_id, 'cross_field', 'alias') on conflict do nothing;
      end if;
    elsif cardinality(v_ids) > 1 then
      insert into customer.value_interpretations (field_value_id, client_id, part, output_field, status, method, candidates)
      values (v.id, v.client_id, v_part, v_out, 'ambiguous', 'alias', v_ids) on conflict do nothing;
    else
      -- 5. Not known yet: kept as written; the AI queue picks it up.
      insert into customer.value_interpretations (field_value_id, client_id, part, output_field, status, method)
      values (v.id, v.client_id, v_part, v_out,
              case when f.policy <> 'place' and f.sensitive and cardinality(customer.ref_lookup('place', v_key)) > 0 then 'wrong_field' else 'unmapped' end,
              'none') on conflict do nothing;
    end if;
    v_ctx := null;
  end loop;
end $$;

-- An import: read the answer, mark its spelling for a recount, and update any
-- other field it fills ("MUMBAI" in Community fills City).
create or replace function customer.on_field_value_added() returns trigger language plpgsql security definer set search_path = '' as $$
declare f customer.field_catalog; v_other text;
begin
  if new.source <> 'std_derived' and new.field_key in ('address', 'pincode', 'city', 'state', 'country') then
    insert into customer.place_queue (client_id) values (new.client_id) on conflict do nothing;
  end if;
  select * into f from customer.field_catalog c where c.key = new.field_key and c.policy <> 'none';
  if f.key is null then return null; end if;
  perform customer.interpret_observation(new.id);
  insert into customer.std_dirty (field_key, input_key)
  select distinct f.key, k from (
    select customer.std_key(case when f.multi then coalesce(x.part, new.value) else new.value end) as k
      from customer.value_interpretations x where x.field_value_id = new.id and x.output_field = coalesce(f.output_field, f.key)) t
   where k is not null
  on conflict do nothing;
  for v_other in select distinct output_field from customer.value_interpretations
                  where field_value_id = new.id and output_field <> coalesce(f.output_field, f.key) loop
    perform customer.project_output(new.client_id, v_other);
  end loop;
  return null;
end $$;

-- The worker: every field an answer fills is projected, not only its own.
create or replace function customer.run_std_job_batch(p_job uuid, p_size integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare j customer.std_jobs; v_ids uuid[]; v_clients uuid[]; v_id uuid; v_msg text; v_failed text; v_done boolean; v_out text; v_own text;
begin
  select * into j from customer.std_jobs where id = p_job;
  v_own := (select coalesce(output_field, key) from customer.field_catalog where key = j.field_key);
  if j.input_key is null or not coalesce((select multi from customer.field_catalog where key = j.field_key), false) then
    select coalesce(array_agg(id order by id), '{}') into v_ids from (
      select v.id from customer.client_field_values v
       where v.field_key = j.field_key and (j.input_key is null or customer.std_key(v.value) = j.input_key)
         and (j.cursor_id is null or v.id > j.cursor_id)
       order by v.id limit p_size) t;
  else
    select coalesce(array_agg(id order by id), '{}') into v_ids from (
      select v.id from customer.client_field_values v
       where v.field_key = j.field_key
         and exists (select 1 from unnest(string_to_array(v.value, ',')) p where customer.std_key(p) = j.input_key)
         and (j.cursor_id is null or v.id > j.cursor_id)
       order by v.id limit p_size) t;
  end if;
  foreach v_id in array v_ids loop
    begin
      perform customer.interpret_observation(v_id);
    exception when others then
      get stacked diagnostics v_msg = message_text;
      v_failed := left(coalesce(v_failed || '; ', '') || v_id || ': ' || v_msg, 1000);
      insert into customer.std_retry (kind, item_id, field_key, last_error) values ('answer', v_id, j.field_key, left(v_msg, 300))
      on conflict (kind, item_id, field_key) do update set last_error = excluded.last_error;
    end;
  end loop;
  select coalesce(array_agg(distinct client_id order by client_id), '{}') into v_clients from customer.client_field_values where id = any (v_ids);
  foreach v_id in array v_clients loop
    begin
      perform customer.project_client_field(v_id, j.field_key);
      for v_out in select distinct i.output_field from customer.value_interpretations i
                    where i.client_id = v_id and i.field_value_id = any (v_ids) and i.output_field <> v_own
                      and not (v_own in ('city', 'district', 'state', 'country') and i.output_field in ('locality', 'city', 'district', 'state', 'country')) loop
        perform customer.project_output(v_id, v_out);
      end loop;
      if (select kind from customer.field_catalog where key = j.field_key) = 'answer' then
        perform customer.refresh_client_answers(v_id);
      end if;
    exception when others then
      get stacked diagnostics v_msg = message_text;
      v_failed := left(coalesce(v_failed || '; ', '') || v_id || ': ' || v_msg, 1000);
      insert into customer.std_retry (kind, item_id, field_key, last_error) values ('customer', v_id, j.field_key, left(v_msg, 300))
      on conflict (kind, item_id, field_key) do update set last_error = excluded.last_error;
    end;
  end loop;
  v_done := cardinality(v_ids) < p_size;
  update customer.std_jobs
     set status = case when v_done then 'done' else 'running' end, finished_at = case when v_done then now() end,
         processed = processed + cardinality(v_ids), clients = clients + cardinality(v_clients),
         cursor_id = coalesce(v_ids[cardinality(v_ids)], cursor_id), error = coalesce(v_failed, error)
   where id = j.id;
  if v_done and j.input_key is not null then
    perform customer.recount_std_value(j.field_key, j.input_key);
  end if;
  return cardinality(v_ids);
end $$;

-- A filter on a value includes the values under it (Coffee includes Cold Coffee).
create function customer.ref_with_children(p_id uuid) returns uuid[]
language sql stable set search_path = '' as $$
  with recursive down(id, depth) as (
    select p_id, 0 union all
    select v.id, d.depth + 1 from customer.ref_values v join down d on v.parent_id = d.id where d.depth < 6)
  select array_agg(id) from down;
$$;
revoke all on function customer.ref_with_children(uuid) from public, anon, authenticated;

-- 4. Rule outputs from an AI answer -----------------------------------------------

-- The fields an answer may fill: every standardized field (by its output
-- name), and "details" for a kept detail.
create function customer.std_target(p_name text) returns customer.field_catalog
language sql stable set search_path = '' as $$
  select f.* from customer.field_catalog f
   where f.policy <> 'none' and coalesce(f.output_field, f.key) = p_name
   order by (f.key = p_name) desc, f.key limit 1;
$$;
revoke all on function customer.std_target(text) from public, anon, authenticated;

-- Checks one AI answer for a spelling of p_field and turns it into rule
-- outputs. Returns null when any part is not acceptable (the answer is then
-- sent back to the queue, never half-applied).
-- v2: {"outputs": [{"field": "beverage", "code": "beverage:coffee"},
--                  {"field": "beverage", "new": {"label": "Cold Coffee", "parent": "beverage:coffee"}},
--                  {"field": "city", "new": {"label": "Sion", "kind": "locality", "parent": "place:mumbai"}},
--                  {"field": "details", "text": "Quantity: 3"},
--                  {"field": "<own>", "status": "missing|invalid|ambiguous"}]}
-- v1 (0462): {"action": "map|new|status", ...} is still read.
create function customer.std_ai_outputs(p_field text, p_answer jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  f customer.field_catalog; t customer.field_catalog; v_own text; o jsonb; v_out jsonb := '[]'; v_value uuid; v_kind text; v_parent uuid;
  v_domain text; v_name text; v_items jsonb;
begin
  f := customer.field_policy(p_field);
  if f.key is null or f.policy = 'none' then return null; end if;
  v_own := coalesce(f.output_field, f.key);
  v_items := case
    when jsonb_typeof(p_answer -> 'outputs') = 'array' then p_answer -> 'outputs'
    when p_answer ->> 'action' = 'map' then jsonb_build_array(jsonb_build_object('code', p_answer ->> 'code'))
    when p_answer ->> 'action' = 'new' then jsonb_build_array(jsonb_build_object('field', v_own, 'new',
           jsonb_build_object('label', p_answer ->> 'label', 'kind', p_answer ->> 'kind', 'parent', p_answer ->> 'parent')))
    when p_answer ->> 'action' = 'status' then jsonb_build_array(jsonb_build_object('field', v_own, 'status', p_answer ->> 'status'))
  end;
  if v_items is null or jsonb_array_length(v_items) not between 1 and 6 then return null; end if;

  for o in select x from jsonb_array_elements(v_items) x loop
    if jsonb_typeof(o) <> 'object' then return null; end if;
    v_name := nullif(o ->> 'field', '');
    if o ? 'text' then
      if coalesce(v_name, 'details') <> 'details' or length(btrim(coalesce(o ->> 'text', ''))) not between 1 and 120 then return null; end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object('field', 'std_details', 'text', btrim(o ->> 'text')));
      continue;
    end if;
    if o ? 'status' then
      if o ->> 'status' not in ('missing', 'invalid', 'ambiguous') or coalesce(v_name, v_own) <> v_own then return null; end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object('field', v_own, 'status', o ->> 'status'));
      continue;
    end if;
    if o ? 'code' then
      v_value := customer.ref_by_code(o ->> 'code');
      if v_value is null then return null; end if;
      v_domain := split_part(o ->> 'code', ':', 1);
      v_kind := (select kind from customer.ref_values where id = v_value);
      -- The level of a place decides its field; otherwise the named field.
      v_name := case when v_domain = 'place' then customer.place_output(v_kind) else coalesce(v_name, v_own) end;
      t := customer.std_target(v_name);
      if t.key is null or t.ref_domain <> v_domain then return null; end if;
      -- Nothing is ever moved into a sensitive field from another field.
      if t.sensitive and coalesce(t.output_field, t.key) <> v_own then return null; end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object('field', v_name, 'code', customer.ref_code(v_value)));
      continue;
    end if;
    if o ? 'new' then
      v_kind := nullif(o -> 'new' ->> 'kind', '');
      v_name := coalesce(v_name, v_own);
      if length(btrim(coalesce(o -> 'new' ->> 'label', ''))) not between 1 and 80 then return null; end if;
      v_parent := customer.ref_by_code(o -> 'new' ->> 'parent');
      if o -> 'new' ->> 'parent' is not null and v_parent is null then return null; end if;
      if v_kind in ('country', 'state', 'district', 'city', 'locality') then
        -- A place: country has no parent; the rest hang under an existing place.
        if v_kind <> 'country' and (v_parent is null or split_part(o -> 'new' ->> 'parent', ':', 1) <> 'place') then return null; end if;
        v_name := customer.place_output(v_kind);
        t := customer.std_target(v_name);
        if t.key is null or t.ref_domain <> 'place' then return null; end if;
      else
        v_kind := null;
        t := customer.std_target(v_name);
        if t.key is null or t.policy = 'place' then return null; end if;
        -- A category parent is a value of the same list (Coffee for Cold Coffee).
        if v_parent is not null and split_part(o -> 'new' ->> 'parent', ':', 1) <> t.ref_domain then return null; end if;
      end if;
      if t.sensitive and coalesce(t.output_field, t.key) <> v_own then return null; end if;
      -- Already a value with that name (and parent): use it.
      v_value := (select x from unnest(customer.ref_lookup(t.ref_domain, customer.std_key(o -> 'new' ->> 'label'))) x
                   where (select kind from customer.ref_values where id = x) is not distinct from v_kind
                     and (v_parent is null or (select parent_id from customer.ref_values where id = x) = v_parent) limit 1);
      v_out := v_out || jsonb_build_array(case when v_value is not null
        then jsonb_build_object('field', v_name, 'code', customer.ref_code(v_value))
        else jsonb_build_object('field', v_name, 'create', jsonb_build_object('domain', t.ref_domain, 'label', btrim(o -> 'new' ->> 'label'),
               'kind', v_kind, 'parent', case when v_parent is not null then customer.ref_code(v_parent) end)) end);
      continue;
    end if;
    return null;
  end loop;
  return v_out;
end $$;
revoke all on function customer.std_ai_outputs(text, jsonb) from public, anon, authenticated;

-- Two answers say the same thing.
create function customer.std_outputs_key(p_outputs jsonb) returns text
language sql immutable set search_path = '' as $$
  select string_agg(k, '|' order by k) from (
    select coalesce(o ->> 'field', '') || '=' || coalesce(o ->> 'code', 'new:' || customer.std_key(o -> 'create' ->> 'label') || '@' || coalesce(o -> 'create' ->> 'parent', ''),
                                                  'status:' || (o ->> 'status'), 'text:' || customer.std_key(o ->> 'text')) as k
      from jsonb_array_elements(coalesce(p_outputs, '[]')) o) t;
$$;
revoke all on function customer.std_outputs_key(jsonb) from public, anon, authenticated;

-- Does a value (or a name) appear in what was written?
create function customer.std_written_match(p_input text, p_value uuid, p_label text) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from (select a.alias_key as k from customer.ref_aliases a where a.value_id = p_value
                   union all select customer.std_key(p_label)) t
     where t.k is not null and length(t.k) >= 2
       and (' ' || p_input || ' ' like '% ' || t.k || ' %'
            or (length(t.k) >= 4 and extensions.similarity(t.k, p_input) >= 0.55)));
$$;
revoke all on function customer.std_written_match(text, uuid, text) from public, anon, authenticated;

-- Evidence for applying an answer without a person. The model's confidence
-- alone is never enough.
create function customer.std_ai_evidence(p_field text, p_input text, p_outputs jsonb, p_confidence numeric, p_agree boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare f customer.field_catalog; o jsonb; v_why text[] := '{}'; v_block text; v_value uuid; v_parent uuid;
begin
  f := customer.field_policy(p_field);
  if coalesce(p_confidence, 0) < 0.9 and not (p_agree and coalesce(p_confidence, 0) >= 0.8) then
    return jsonb_build_object('auto', false, 'why', 'The AI was not sure');
  end if;
  for o in select x from jsonb_array_elements(p_outputs) x loop
    if o ? 'code' then
      v_value := customer.ref_by_code(o ->> 'code');
      if customer.std_written_match(p_input, v_value, (select label from customer.ref_values where id = v_value)) then
        v_why := v_why || ('matches ' || (select label from customer.ref_values where id = v_value));
      elsif p_agree then v_why := v_why || 'both AIs agree'::text;
      else v_block := 'no match with what was written'; end if;
    elsif o ? 'create' then
      v_parent := customer.ref_by_code(o -> 'create' ->> 'parent');
      if o -> 'create' ->> 'kind' is not null then
        -- A new place: its name and its parent written, or both AIs agree.
        if p_agree then v_why := v_why || 'both AIs agree on a new place'::text;
        elsif customer.std_written_match(p_input, null, o -> 'create' ->> 'label')
              and v_parent is not null and customer.std_written_match(p_input, v_parent, (select label from customer.ref_values where id = v_parent)) then
          v_why := v_why || ('new place ' || (o -> 'create' ->> 'label') || ' as written');
        else v_block := 'a new place needs a second opinion'; end if;
      elsif customer.std_written_match(p_input, null, o -> 'create' ->> 'label') then
        v_why := v_why || ('new value ' || (o -> 'create' ->> 'label') || ' as written');
      elsif p_agree then v_why := v_why || 'both AIs agree on a new value'::text;
      else v_block := 'new value differs from what was written'; end if;
    elsif o ? 'status' then
      if o ->> 'status' = 'missing' and (customer.std_placeholder(p_input) or p_agree) then v_why := v_why || 'means not given'::text;
      elsif p_agree then v_why := v_why || ('both AIs: ' || (o ->> 'status'));
      else v_block := 'marking a value ' || (o ->> 'status') || ' needs a second opinion'; end if;
    elsif o ? 'text' then
      -- A kept detail: every number in it must be in what was written.
      if not exists (select 1 from regexp_matches(o ->> 'text', '[0-9]+', 'g') m where position(m[1] in p_input) = 0) then
        v_why := v_why || ('keeps ' || (o ->> 'text'));
      else v_block := 'a detail not in what was written'; end if;
    end if;
  end loop;
  if v_block is not null then return jsonb_build_object('auto', false, 'why', v_block); end if;
  return jsonb_build_object('auto', true, 'why', array_to_string(v_why, '; '));
end $$;
revoke all on function customer.std_ai_evidence(text, text, jsonb, numeric, boolean) from public, anon, authenticated;

-- Creates the values a rule needs ("create" outputs) and rewrites the rule.
create function customer.std_materialize(p_rule uuid, p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r customer.std_rules; o jsonb; v_new jsonb := '[]'; v_value uuid; v_parent uuid; v_domain text;
begin
  select * into r from customer.std_rules where id = p_rule for update;
  if not exists (select 1 from jsonb_array_elements(r.outputs) x where x ? 'create') then return; end if;
  for o in select x from jsonb_array_elements(r.outputs) x loop
    if o ? 'create' then
      v_parent := customer.ref_by_code(o -> 'create' ->> 'parent');
      -- Suggestions from 0462 name no domain: the target field's.
      v_domain := coalesce(o -> 'create' ->> 'domain', (customer.std_target(o ->> 'field')).ref_domain,
                           (select f.ref_domain from customer.field_catalog f where f.key = r.field_key));
      v_value := (select x from unnest(customer.ref_lookup(v_domain, customer.std_key(o -> 'create' ->> 'label'))) x
                   where (select kind from customer.ref_values where id = x) is not distinct from nullif(o -> 'create' ->> 'kind', '')
                     and (v_parent is null or (select parent_id from customer.ref_values where id = x) = v_parent) limit 1);
      if v_value is null then
        v_value := customer.create_ref_value(v_domain, o -> 'create' ->> 'label', nullif(o -> 'create' ->> 'kind', ''), v_parent, p_actor);
      end if;
      v_new := v_new || jsonb_build_array(jsonb_build_object('field', o ->> 'field', 'code', customer.ref_code(v_value)));
    else
      v_new := v_new || jsonb_build_array(o);
    end if;
  end loop;
  update customer.std_rules set outputs = v_new where id = r.id;
end $$;
revoke all on function customer.std_materialize(uuid, uuid) from public, anon, authenticated;

-- Applies a rule automatically: recorded as the AI's, not a person's.
create function customer.std_auto_apply(p_rule uuid, p_evidence jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare r customer.std_rules;
begin
  perform customer.std_materialize(p_rule, null);
  select * into r from customer.std_rules where id = p_rule and status = 'draft' for update;
  if r.id is null then return; end if;
  update customer.std_rules set status = 'inactive', ended_at = now(), ended_by = null
   where field_key = r.field_key and source is null and input_key = r.input_key and status = 'approved';
  update customer.std_rules set status = 'approved', approved_by = null, approved_at = now(), auto_applied = true, evidence = p_evidence,
         version = coalesce((select max(version) from customer.std_rules where field_key = r.field_key and input_key = r.input_key and id <> r.id), 0) + 1
   where id = r.id;
  perform customer.enqueue_std_job(r.field_key, r.input_key, 'rule', null);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  select t.id, null, 'customer_std_rule_auto_applied', 'customer', r.id,
         jsonb_build_object('field', r.field_key, 'input_key', r.input_key, 'outputs', (select outputs from customer.std_rules where id = r.id),
                            'evidence', p_evidence, 'run', r.ai_run_id)
    from public.tenants t order by t.created_at limit 1;
end $$;
revoke all on function customer.std_auto_apply(uuid, jsonb) from public, anon, authenticated;

-- 5. The AI queue ----------------------------------------------------------------

create table customer.std_ai_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  daily_calls integer not null default 600 check (daily_calls between 0 and 5000),
  started_by uuid references public.user_profiles(id) on delete set null,
  started_at timestamptz,
  paused_by uuid references public.user_profiles(id) on delete set null,
  paused_at timestamptz
);
insert into customer.std_ai_settings default values;
alter table customer.std_ai_settings enable row level security;
revoke all on customer.std_ai_settings from public, anon, authenticated;
grant all on customer.std_ai_settings to service_role;

create table customer.std_ai_queue (
  field_key text not null references customer.field_catalog(key) on delete cascade,
  input_key text not null,
  state text not null default 'pending' check (state in ('pending', 'asking', 'done', 'review', 'failed')),
  attempts integer not null default 0,
  next_at timestamptz not null default now(),
  recheck_rule uuid references customer.std_rules(id) on delete set null,
  run_id uuid references customer.std_ai_runs(id) on delete set null,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (field_key, input_key)
);
create index std_ai_queue_due_idx on customer.std_ai_queue (next_at) where state in ('pending', 'asking');
alter table customer.std_ai_queue enable row level security;
revoke all on customer.std_ai_queue from public, anon, authenticated;
grant all on customer.std_ai_queue to service_role;

-- A spelling waits for the AI while it is open and no rule covers it.
create function customer.std_ai_enqueue(p_field text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into customer.std_ai_queue (field_key, input_key)
  select s.field_key, s.input_key from customer.std_value_stats s
    join customer.field_catalog f on f.key = s.field_key and f.policy <> 'none'
   where (p_field is null or s.field_key = p_field) and not s.has_rule
     and (s.status in ('unmapped', 'ambiguous', 'other') or (s.status = 'wrong_field' and f.policy <> 'place'))
  on conflict (field_key, input_key) do update set state = 'pending', next_at = now(), updated_at = now()
   where customer.std_ai_queue.state = 'done' and customer.std_ai_queue.recheck_rule is null
     and not exists (select 1 from customer.std_rules r where r.field_key = excluded.field_key and r.input_key = excluded.input_key
                       and r.status in ('approved', 'draft'))
       and not exists (select 1 from customer.std_rules r where r.field_key = excluded.field_key and r.input_key = excluded.input_key
                         and r.status = 'rejected' and r.proposed_by = 'ai' and r.ended_by is not null);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function customer.std_ai_enqueue(text) from public, anon, authenticated;

-- New spellings from imports join the queue as they are counted.
create function customer.on_std_value_stats_open() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.has_rule
     and exists (select 1 from customer.field_catalog f where f.key = new.field_key and f.policy <> 'none'
                   and (new.status in ('unmapped', 'ambiguous', 'other') or (new.status = 'wrong_field' and f.policy <> 'place'))) then
    insert into customer.std_ai_queue (field_key, input_key) values (new.field_key, new.input_key)
    on conflict (field_key, input_key) do update set state = 'pending', next_at = now(), updated_at = now()
     where customer.std_ai_queue.state = 'done' and customer.std_ai_queue.recheck_rule is null
       and not exists (select 1 from customer.std_rules r where r.field_key = excluded.field_key and r.input_key = excluded.input_key
                         and r.status in ('approved', 'draft'))
       and not exists (select 1 from customer.std_rules r where r.field_key = excluded.field_key and r.input_key = excluded.input_key
                         and r.status = 'rejected' and r.proposed_by = 'ai' and r.ended_by is not null);
  end if;
  return null;
end $$;
create trigger std_value_stats_open after insert or update of status, has_rule on customer.std_value_stats
  for each row execute function customer.on_std_value_stats_open();

-- Earlier decisions that may have lost detail are read again:
--   * a value mapped to something with fewer words than were written
--     ("cold coffee" -> Coffee, "south mumbai" -> Mumbai),
--   * an AI decision that marked a value invalid, unclear or "other".
create function customer.std_ai_queue_rechecks() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into customer.std_ai_queue (field_key, input_key, recheck_rule)
  select r.field_key, r.input_key, r.id from customer.std_rules r
   where r.status = 'approved' and r.source is null
     and exists (select 1 from customer.field_catalog f where f.key = r.field_key and f.policy <> 'none')
     and (
       exists (select 1 from jsonb_array_elements(r.outputs) o
                where o ? 'code' and exists (
                  select 1 from regexp_split_to_table(r.input_key, ' ') w
                   where length(w) >= 3 and w !~ '^[0-9]+$'
                     and not exists (select 1 from customer.ref_aliases a where a.value_id = customer.ref_by_code(o ->> 'code')
                                        and ' ' || a.alias_key || ' ' like '% ' || w || ' %'))
                  and not exists (select 1 from customer.ref_aliases a where a.value_id = customer.ref_by_code(o ->> 'code') and a.alias_key = r.input_key))
       or (r.proposed_by = 'ai' and exists (select 1 from jsonb_array_elements(r.outputs) o where o ->> 'status' in ('invalid', 'ambiguous', 'other'))))
  on conflict (field_key, input_key) do update set recheck_rule = excluded.recheck_rule, state = 'pending', next_at = now(), updated_at = now()
   where customer.std_ai_queue.state in ('done', 'failed');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function customer.std_ai_queue_rechecks() from public, anon, authenticated;

-- 6. Worker contracts (service role only, called by customer-std-ai-worker) --------

-- The values of a field the model may choose from (most used first).
create function customer.std_ai_values(p_domain text, p_limit integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(customer.ref_brief(t.id) order by t.n desc, t.label), '[]')
    from (select v.id, v.label, coalesce(c.customers, 0) as n from customer.ref_values v
            left join customer.std_ref_counts c on c.value_id = v.id
           where v.domain = p_domain and v.active
             and (p_domain <> 'place' or v.kind in ('country', 'state') or coalesce(c.customers, 0) > 0)
           order by (v.kind in ('country', 'state')) desc nulls last, coalesce(c.customers, 0) desc, v.label
           limit p_limit) t;
$$;
revoke all on function customer.std_ai_values(text, integer) from public, anon, authenticated;

-- Claim the next batch: the field with most due spellings. A claimed batch is
-- leased for 10 minutes; a worker that dies leaves it to the next one.
create function public.customer_std_ai_claim(p_limit integer default 40) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_set customer.std_ai_settings; v_field text; f customer.field_catalog; v_run uuid; v_items jsonb; v_targets jsonb; v_limit integer := least(greatest(coalesce(p_limit, 40), 1), 60);
begin
  select * into v_set from customer.std_ai_settings;
  if not v_set.enabled then return jsonb_build_object('run_id', null, 'reason', 'paused'); end if;
  if (select count(*) from customer.std_ai_runs where mode = 'auto' and created_at > now() - interval '1 day') >= v_set.daily_calls then
    return jsonb_build_object('run_id', null, 'reason', 'daily_limit');
  end if;
  -- Leases that ran out go back to the queue.
  update customer.std_ai_queue set state = 'pending', updated_at = now()
   where state = 'asking' and next_at <= now();
  select q.field_key into v_field from customer.std_ai_queue q
   where q.state = 'pending' and q.next_at <= now()
   group by q.field_key order by (bool_or(q.recheck_rule is null)) desc, count(*) desc limit 1;
  if v_field is null then return jsonb_build_object('run_id', null, 'reason', 'empty'); end if;
  f := customer.field_policy(v_field);

  insert into customer.std_ai_runs (field_key, mode, items) values (v_field, 'auto', 0) returning id into v_run;
  with picked as (
    select q.field_key, q.input_key from customer.std_ai_queue q
     where q.field_key = v_field and q.state = 'pending' and q.next_at <= now()
     order by (q.recheck_rule is not null), coalesce((select s.customers from customer.std_value_stats s where s.field_key = q.field_key and s.input_key = q.input_key), 0) desc, q.input_key
     limit v_limit for update skip locked)
  update customer.std_ai_queue q set state = 'asking', attempts = q.attempts + 1, next_at = now() + interval '10 minutes', run_id = v_run, updated_at = now()
    from picked p where q.field_key = p.field_key and q.input_key = p.input_key;
  insert into customer.std_ai_items (run_id, field_key, input_key) select v_run, field_key, input_key from customer.std_ai_queue where run_id = v_run and state = 'asking';
  update customer.std_ai_runs set items = (select count(*) from customer.std_ai_items where run_id = v_run) where id = v_run;

  v_items := (select coalesce(jsonb_agg(jsonb_build_object(
      'input_key', q.input_key,
      'customers', coalesce(s.customers, 0),
      'answers', coalesce(s.observations, 0),
      'status', coalesce(s.status, 'unmapped'),
      'examples', coalesce(s.examples, '[]'),
      'sheets', coalesce(s.sources, '[]'),
      'candidates', (select coalesce(jsonb_agg(customer.ref_brief(x)), '[]') from unnest(coalesce(s.candidates, '{}')) x),
      -- Similar values in every list this answer may fill.
      'similar', (select coalesce(jsonb_agg(customer.ref_brief(t.id)), '[]') from (
                    select rv.id from customer.ref_aliases a join customer.ref_values rv on rv.id = a.value_id
                     where rv.active and a.domain in (select distinct x.ref_domain from customer.field_catalog x where x.policy <> 'none' and not (x.sensitive and x.key <> f.key))
                       and a.alias_key operator(extensions.%) q.input_key
                     group by rv.id order by max(extensions.similarity(a.alias_key, q.input_key)) desc limit 6) t),
      'current', case when q.recheck_rule is not null then (
                    select jsonb_build_object('decided_by', case when r.proposed_by = 'ai' then 'ai' else 'person' end,
                      'means', (select jsonb_agg(case when o ? 'code' then customer.ref_brief(customer.ref_by_code(o ->> 'code')) || jsonb_build_object('field', o ->> 'field')
                                                      else o end) from jsonb_array_elements(r.outputs) o))
                      from customer.std_rules r where r.id = q.recheck_rule) end
    ) order by coalesce(s.customers, 0) desc), '[]')
    from customer.std_ai_queue q
    left join customer.std_value_stats s on s.field_key = q.field_key and s.input_key = q.input_key
   where q.run_id = v_run and q.state = 'asking');

  -- Every field an answer of this field may fill, with its values.
  v_targets := (select jsonb_agg(jsonb_build_object(
      'field', coalesce(t.output_field, t.key), 'label', t.label, 'domain', t.ref_domain, 'policy', t.policy, 'multi', t.multi,
      'sensitive', t.sensitive, 'own', t.key = f.key,
      'values', case when t.key = f.key or t.policy = 'place' then customer.std_ai_values(t.ref_domain, case when t.policy = 'place' then 120 else 150 end)
                     else customer.std_ai_values(t.ref_domain, 40) end)
      order by (t.key = f.key) desc, t.sort_order)
    from (select distinct on (coalesce(x.output_field, x.key)) x.* from customer.field_catalog x
           where x.policy <> 'none' and (x.key = f.key or not x.sensitive)
           order by coalesce(x.output_field, x.key), (x.key = f.key) desc, x.key) t);

  return jsonb_build_object('run_id', v_run, 'field', f.key, 'label', f.label, 'policy', f.policy, 'domain', f.ref_domain,
    'sensitive', f.sensitive, 'multi', f.multi, 'items', v_items, 'targets', v_targets);
end $$;
revoke all on function public.customer_std_ai_claim(integer) from public, anon, authenticated;
grant execute on function public.customer_std_ai_claim(integer) to service_role;

-- Which answers have no evidence of their own (they get a second opinion).
create function public.customer_std_ai_check(p_run uuid, p_answers jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare run customer.std_ai_runs; a jsonb; v_out jsonb; v_keys text[] := '{}';
begin
  select * into run from customer.std_ai_runs where id = p_run;
  if run.id is null then raise exception 'Run not found' using errcode = 'P0002'; end if;
  for a in select x from jsonb_array_elements(coalesce(p_answers, '[]')) x loop
    continue when not exists (select 1 from customer.std_ai_items i where i.run_id = run.id and i.input_key = a ->> 'input_key');
    v_out := customer.std_ai_outputs(run.field_key, a);
    if v_out is null or not (customer.std_ai_evidence(run.field_key, a ->> 'input_key', v_out, (a ->> 'confidence')::numeric, false) ->> 'auto')::boolean then
      v_keys := v_keys || (a ->> 'input_key');
    end if;
  end loop;
  -- Spellings with no answer at all also get one from the second AI.
  v_keys := v_keys || array(select i.input_key from customer.std_ai_items i where i.run_id = run.id
                              and not exists (select 1 from jsonb_array_elements(coalesce(p_answers, '[]')) x where x ->> 'input_key' = i.input_key));
  return to_jsonb(v_keys);
end $$;
revoke all on function public.customer_std_ai_check(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.customer_std_ai_check(uuid, jsonb) to service_role;

-- Complete a batch: check every answer, apply what has evidence, keep the
-- rest for a person, and send unanswered spellings back to the queue.
create function public.customer_std_ai_complete(p_run uuid, p_primary jsonb, p_secondary jsonb default '[]', p_usage jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  run customer.std_ai_runs; q customer.std_ai_queue; a jsonb; b jsonb; v_out jsonb; v_out2 jsonb; v_use jsonb; v_agree boolean;
  v_ev jsonb; v_rule uuid; v_old customer.std_rules; v_conf numeric; v_reason text;
  n_applied integer := 0; n_review integer := 0; n_same integer := 0; n_retry integer := 0; n_failed integer := 0;
begin
  select * into run from customer.std_ai_runs where id = p_run for update;
  if run.id is null or run.status <> 'running' then raise exception 'Run not found' using errcode = 'P0002'; end if;

  for q in select * from customer.std_ai_queue where run_id = run.id and state = 'asking' for update loop
    a := null; b := null;
    select x into a from jsonb_array_elements(coalesce(p_primary, '[]')) x where x ->> 'input_key' = q.input_key limit 1;
    select x into b from jsonb_array_elements(coalesce(p_secondary, '[]')) x where x ->> 'input_key' = q.input_key limit 1;
    v_out := case when a is not null then customer.std_ai_outputs(run.field_key, a) end;
    v_out2 := case when b is not null then customer.std_ai_outputs(run.field_key, b) end;
    v_agree := v_out is not null and v_out2 is not null and customer.std_outputs_key(v_out) = customer.std_outputs_key(v_out2);

    -- Which answer to use: the first, else the second's when the first had none.
    if v_out is not null then v_use := v_out; v_conf := (a ->> 'confidence')::numeric; v_reason := a ->> 'reason';
    elsif v_out2 is not null then v_use := v_out2; v_conf := (b ->> 'confidence')::numeric; v_reason := b ->> 'reason';
    else
      -- No usable answer: back to the queue, failed after 5 tries.
      if q.attempts >= 5 then
        update customer.std_ai_queue set state = 'failed', last_error = 'No usable answer after 5 tries', updated_at = now()
         where field_key = q.field_key and input_key = q.input_key;
        n_failed := n_failed + 1;
      else
        update customer.std_ai_queue set state = 'pending', next_at = now() + make_interval(mins => (2 ^ q.attempts)::integer),
               last_error = case when a is null and b is null then 'Not answered' else 'Answer not acceptable' end, updated_at = now()
         where field_key = q.field_key and input_key = q.input_key;
        n_retry := n_retry + 1;
      end if;
      continue;
    end if;
    v_conf := least(greatest(coalesce(v_conf, 0), 0), 1);
    -- With two answers that disagree, the more careful view wins: a person.
    if v_out is not null and v_out2 is not null and not v_agree then
      v_ev := jsonb_build_object('auto', false, 'why', 'The two AIs disagree');
      v_reason := left(coalesce(v_reason, '') || ' | Second AI: ' || coalesce(b ->> 'reason', customer.std_outputs_key(v_out2)), 240);
    else
      v_ev := customer.std_ai_evidence(run.field_key, q.input_key, v_use, v_conf, v_agree);
    end if;

    -- A re-check of an earlier decision.
    select * into v_old from customer.std_rules where id = q.recheck_rule;
    if v_old.id is not null and v_old.status = 'approved' and customer.std_outputs_key(v_old.outputs) = customer.std_outputs_key(v_use) then
      update customer.std_ai_queue set state = 'done', recheck_rule = null, last_error = null, updated_at = now()
       where field_key = q.field_key and input_key = q.input_key;
      n_same := n_same + 1;
      continue;
    end if;
    -- A person's decision is never replaced without a person.
    if v_old.id is not null and v_old.status = 'approved' and (v_old.proposed_by = 'person' and not v_old.auto_applied) then
      v_ev := jsonb_build_object('auto', false, 'why', 'Changes a decision a person made');
    end if;

    -- An older AI draft for the same spelling is replaced by this one.
    update customer.std_rules set status = 'rejected', ended_at = now(), reason = left(coalesce(reason, '') || ' (replaced by a newer AI answer)', 240)
     where field_key = run.field_key and input_key = q.input_key and status = 'draft' and proposed_by = 'ai';
    insert into customer.std_rules (field_key, input_key, outputs, status, reason, proposed_by, confidence, ai_run_id, replaces, evidence)
    values (run.field_key, q.input_key, v_use, 'draft', left(nullif(btrim(coalesce(v_reason, '')), ''), 240), 'ai', v_conf, run.id,
            case when v_old.status = 'approved' then v_old.id end, v_ev || jsonb_build_object('agree', v_agree))
    returning id into v_rule;
    if (v_ev ->> 'auto')::boolean then
      perform customer.std_auto_apply(v_rule, v_ev || jsonb_build_object('agree', v_agree, 'confidence', v_conf));
      n_applied := n_applied + 1;
      update customer.std_ai_queue set state = 'done', recheck_rule = null, last_error = null, updated_at = now()
       where field_key = q.field_key and input_key = q.input_key;
    else
      n_review := n_review + 1;
      update customer.std_ai_queue set state = 'review', last_error = v_ev ->> 'why', updated_at = now()
       where field_key = q.field_key and input_key = q.input_key;
    end if;
  end loop;

  update customer.std_ai_runs set status = 'done', finished_at = now(), proposed = n_applied + n_review, applied = n_applied,
         answered = n_applied + n_review + n_same,
         provider = left(p_usage ->> 'provider', 20), model = left(p_usage ->> 'model', 60),
         input_tokens = (p_usage ->> 'input_tokens')::integer, output_tokens = (p_usage ->> 'output_tokens')::integer,
         secondary_provider = left(p_usage ->> 'secondary_provider', 20), secondary_model = left(p_usage ->> 'secondary_model', 60),
         secondary_items = coalesce(jsonb_array_length(p_secondary), 0)
   where id = run.id;
  return jsonb_build_object('applied', n_applied, 'review', n_review, 'unchanged', n_same, 'retry', n_retry, 'failed', n_failed);
end $$;
revoke all on function public.customer_std_ai_complete(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.customer_std_ai_complete(uuid, jsonb, jsonb, jsonb) to service_role;

-- A batch the worker could not finish (provider down): back to the queue.
create function public.customer_std_ai_abandon(p_run uuid, p_error text) returns void
language sql security definer set search_path = '' as $$
  update customer.std_ai_queue set state = 'pending', next_at = now() + interval '5 minutes', last_error = left(p_error, 200), updated_at = now()
   where run_id = p_run and state = 'asking';
  update customer.std_ai_runs set status = 'failed', error = left(p_error, 300), finished_at = now() where id = p_run and status = 'running';
$$;
revoke all on function public.customer_std_ai_abandon(uuid, text) from public, anon, authenticated;
grant execute on function public.customer_std_ai_abandon(uuid, text) to service_role;

-- 7. People ---------------------------------------------------------------------

-- "Clean up all fields with AI": switch the server clean-up on or off.
create function public.customer_std_ai_auto(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_actor uuid; n integer := 0; m integer := 0;
begin
  perform customer.std_require('customers.approve_mappings');
  v_actor := (select id from public.current_profile());
  if p_on then
    update customer.std_ai_settings set enabled = true, started_by = v_actor, started_at = now(), paused_by = null, paused_at = null;
    n := customer.std_ai_enqueue(null);
    m := customer.std_ai_queue_rechecks();
    -- Failed spellings get another round.
    update customer.std_ai_queue set state = 'pending', attempts = 0, next_at = now(), updated_at = now() where state = 'failed';
  else
    update customer.std_ai_settings set enabled = false, paused_by = v_actor, paused_at = now();
  end if;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, new_value)
  values (public.current_tenant_id(), v_actor, case when p_on then 'customer_std_ai_started' else 'customer_std_ai_paused' end, 'customer',
          jsonb_build_object('queued', n, 'rechecks', m));
  return jsonb_build_object('enabled', p_on, 'queued', n, 'rechecks', m);
end $$;
revoke all on function public.customer_std_ai_auto(boolean) from public, anon;
grant execute on function public.customer_std_ai_auto(boolean) to authenticated;

-- Progress for the page (whole database, or one field).
create function public.customer_std_ai_progress(p_field text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_set customer.std_ai_settings;
begin
  perform customer.std_require('customers.view_data_quality');
  select * into v_set from customer.std_ai_settings;
  return (
    with q as (select * from customer.std_ai_queue where p_field is null or field_key = p_field),
    st as (select * from customer.std_value_stats where p_field is null or field_key = p_field)
    select jsonb_build_object(
      'enabled', v_set.enabled, 'started_at', v_set.started_at, 'paused_at', v_set.paused_at,
      'started_by', (select employee_name from public.user_profiles where id = v_set.started_by),
      'last_run_at', (select max(created_at) from customer.std_ai_runs where mode = 'auto'),
      'last_error', (select error from customer.std_ai_runs where mode = 'auto' and status = 'failed' order by created_at desc limit 1),
      'calls_today', (select count(*) from customer.std_ai_runs where mode = 'auto' and created_at > now() - interval '1 day'),
      'daily_calls', v_set.daily_calls,
      'spellings', (select count(*) from st),
      'spellings_clean', (select count(*) from st where status in ('standardized', 'missing') or has_rule),
      'answers', (select coalesce(sum(observations), 0) from st),
      'answers_clean', (select coalesce(sum(observations), 0) from st where status in ('standardized', 'missing')),
      'waiting', (select count(*) from q where state in ('pending', 'asking')),
      'asking', (select count(*) from q where state = 'asking'),
      'review', (select count(*) from customer.std_rules r where r.status = 'draft' and r.proposed_by = 'ai' and (p_field is null or r.field_key = p_field)),
      'failed', (select count(*) from q where state = 'failed'),
      'rechecks', (select count(*) from q where recheck_rule is not null and state in ('pending', 'asking')),
      'auto_applied', (select count(*) from customer.std_rules r where r.status = 'approved' and r.auto_applied and (p_field is null or r.field_key = p_field)),
      'moved', (select count(distinct i.client_id) from customer.value_interpretations i where i.status = 'cross_field' and i.method = 'rule'),
      'enriched', (select count(distinct v.client_id) from customer.client_field_values v where v.source = 'std_derived'),
      'customers', (select count(*) from customer.clients where merged_into_client_id is null and archived_at is null),
      'customers_waiting', (select count(*) from customer.place_queue)
    ));
end $$;
revoke all on function public.customer_std_ai_progress(text) from public, anon;
grant execute on function public.customer_std_ai_progress(text) to authenticated;

-- Approve or reject (0462/0463), now with several new values per suggestion
-- and the earlier decision it replaces.
create or replace function public.customer_std_ai_review(p_rule_ids uuid[], p_approve boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid; r customer.std_rules; v_actor uuid; done integer := 0; skipped integer := 0; v_reasons jsonb := '{}';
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
        perform customer.std_materialize(r.id, v_actor);
      end if;
      perform public.customer_std_review_draft(r.id, p_approve,
        coalesce(p_reason, case when p_approve then 'AI suggestion approved' else 'AI suggestion rejected' end));
      update customer.std_ai_queue set state = 'done', recheck_rule = null, updated_at = now()
       where field_key = r.field_key and input_key = r.input_key and state = 'review';
      done := done + 1;
    exception when others then
      skipped := skipped + 1;
      v_reasons := v_reasons || jsonb_build_object(sqlerrm, coalesce((v_reasons ->> sqlerrm)::integer, 0) + 1);
    end;
  end loop;
  return jsonb_build_object('done', done, 'skipped', skipped, 'why_skipped', v_reasons);
end $$;

-- Edit: a person says what it means instead (the AI's suggestion is rejected).
create function public.customer_std_ai_edit(p_rule_id uuid, p_decision jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r customer.std_rules; v_result jsonb;
begin
  perform customer.std_require('customers.approve_mappings');
  select * into r from customer.std_rules where id = p_rule_id and status = 'draft' and proposed_by = 'ai';
  if r.id is null then raise exception 'Suggestion not found' using errcode = 'P0002'; end if;
  perform public.customer_std_review_draft(r.id, false, 'Changed by a person');
  v_result := public.customer_std_decide(r.field_key, r.input_key, p_decision, 'Changed from the AI suggestion');
  update customer.std_ai_queue set state = 'done', recheck_rule = null, updated_at = now()
   where field_key = r.field_key and input_key = r.input_key;
  return v_result;
end $$;
revoke all on function public.customer_std_ai_edit(uuid, jsonb) from public, anon;
grant execute on function public.customer_std_ai_edit(uuid, jsonb) to authenticated;

-- The suggestions list also shows the decision a suggestion would replace and
-- whether a rule was applied by the AI.
create function customer._patch_0464(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0464: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;
select customer._patch_0464('public.customer_std_ai_suggestions(text,text,integer)'::regprocedure,
  $o$          'confidence', w.confidence, 'reason', w.reason,$o$,
  $n$          'confidence', w.confidence, 'reason', w.reason, 'why_review', w.evidence ->> 'why',
          'replaces', (select jsonb_agg(case when o ? 'code' then jsonb_build_object('field', o ->> 'field', 'value', customer.ref_brief(customer.ref_by_code(o ->> 'code')))
                                             else o end)
                         from customer.std_rules old, jsonb_array_elements(old.outputs) o where old.id = w.replaces),$n$, 1);
select customer._patch_0464('public.customer_std_ai_suggestions(text,text,integer)'::regprocedure,
  $o$      'applied', (select count(*) from customer.std_rules r where r.status = 'approved' and r.proposed_by = 'ai' and (p_field is null or r.field_key = p_field)),$o$,
  $n$      'applied', (select count(*) from customer.std_rules r where r.status = 'approved' and r.auto_applied and (p_field is null or r.field_key = p_field)),$n$, 1);
-- Outputs with a detail text are shown as such.
select customer._patch_0464('public.customer_std_ai_suggestions(text,text,integer)'::regprocedure,
  $o$                                            else jsonb_build_object('field', o ->> 'field', 'status', o ->> 'status') end)$o$,
  $n$                                            when o ? 'text' then jsonb_build_object('field', o ->> 'field', 'text', o ->> 'text')
                                            else jsonb_build_object('field', o ->> 'field', 'status', o ->> 'status') end)$n$, 1);
-- The browser path (0462/0463) records its sure answers as automatic too.
select customer._patch_0464('public.customer_std_ai_finish(uuid,jsonb,jsonb,text,boolean)'::regprocedure,
  $o$v_actor uuid; v_auto jsonb;$o$, $n$v_actor uuid; v_auto jsonb; v_rule_id uuid;$n$, 1);
select customer._patch_0464('public.customer_std_ai_finish(uuid,jsonb,jsonb,text,boolean)'::regprocedure,
  $o$    v_auto := public.customer_std_ai_review(array(select id from customer.std_rules where ai_run_id = run.id and status = 'draft' and confidence >= 0.9),
                                            true, 'Approved automatically: the AI was sure');$o$,
  $n$    v_auto := jsonb_build_object('done', 0);
    for v_rule_id in select r2.id from customer.std_rules r2 where r2.ai_run_id = run.id and r2.status = 'draft' and r2.confidence >= 0.9
                        and (customer.std_ai_evidence(r2.field_key, r2.input_key, r2.outputs, r2.confidence, false) ->> 'auto')::boolean loop
      perform customer.std_auto_apply(v_rule_id, customer.std_ai_evidence((select field_key from customer.std_rules where id = v_rule_id),
                (select input_key from customer.std_rules where id = v_rule_id), (select outputs from customer.std_rules where id = v_rule_id), 0.9, false));
      v_auto := jsonb_build_object('done', (v_auto ->> 'done')::integer + 1);
    end loop;$n$, 1);
drop function customer._patch_0464(regprocedure, text, text, integer);

-- The worker's schedule: run once by the owner in the SQL editor after the
-- Vault secret customer_std_ai_cron_secret holds the same value as the Edge
-- secret CUSTOMER_STD_AI_CRON_SECRET (see the pull request; like 0296).
create function public.customer_schedule_std_ai_worker(p_function_url text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_secrets integer; v_cron name; v_command text;
begin
  select n.nspname into v_cron from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.oid = to_regclass('cron.job');
  if v_cron is null then raise exception 'pg_cron is not installed' using errcode = '23514'; end if;
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then raise exception 'pg_net is not installed' using errcode = '23514'; end if;
  if to_regclass('vault.secrets') is null then raise exception 'Vault is not available' using errcode = '23514'; end if;
  if p_function_url is null or p_function_url !~ '^https://[a-z0-9.-]+/functions/v1/customer-std-ai-worker$' then raise exception 'Invalid worker URL' using errcode = '22023'; end if;
  execute $q$select count(*)::integer from vault.secrets where name = 'customer_std_ai_cron_secret'$q$ into v_secrets;
  if v_secrets <> 1 then raise exception 'The clean-up worker needs exactly one Vault secret named customer_std_ai_cron_secret' using errcode = '23514'; end if;
  v_command := format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', '
    || '''x-cron-secret'', (select decrypted_secret from vault.decrypted_secrets where name = ''customer_std_ai_cron_secret'')), '
    || 'body := ''{}''::jsonb, timeout_milliseconds := 150000);', p_function_url);
  execute format('select %I.schedule($1, $2, $3)', v_cron) using 'customer-std-ai-worker', '* * * * *', v_command;
  return jsonb_build_object('scheduled', 'customer-std-ai-worker');
end $$;
alter function public.customer_schedule_std_ai_worker(text) owner to postgres;
revoke all on function public.customer_schedule_std_ai_worker(text) from public, anon, authenticated, service_role;

-- 8. Turn the new fields on: read every answer of them (the worker), then the
--    spellings join the AI queue as they are counted.
do $$
declare k text;
begin
  for k in select key from customer.field_catalog
            where key in ('occupation', 'gender', 'marital_status', 'sugar', 'snack', 'communication_preference', 'not_bought_reasons',
                          'seen_categories', 'bought_categories', 'seen_tags', 'bought_tags', 'gift_given', 'wedding_month', 'store',
                          'beverage', 'district') loop
    perform customer.enqueue_std_job(k, null, 'policy', null);
  end loop;
end $$;
select customer.std_ai_enqueue(null);
select customer.std_ai_queue_rechecks();

reset statement_timeout;
