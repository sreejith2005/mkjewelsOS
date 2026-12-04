-- 0509: A value written in the wrong field moves to its own field, by rule
-- (owner, 2026-12-04: Beverage "CATHOLIC" was "Not a real value, suggested
-- by the AI". "if any data was found ... in a different or wrong field/column,
-- even that data should have been put in the right column so that there was
-- no loss of data").
--
-- Why it happened: the AI is never shown sensitive fields (community, gender)
-- as places to put a value, so it could only call "CATHOLIC" not a value; the
-- rules moved only places written in a sensitive field.
--
-- 1. Rule engine version 5, a new step for every cleaned field: an answer that
--    is exactly a known value of one other field (its name or a saved
--    spelling, four letters or more, not a short form) is that field's value:
--    "CATHOLIC" in Beverage -> Community Catholic, "Software Engineer" in
--    Community -> Occupation, "Married" in Occupation -> Marital status,
--    "Mumbai" in Snack -> City. This is what was written, moved; nothing is
--    guessed from a name. Several fields could take it ("Ring" is both a seen
--    and a bought category): a person decides, never the AI. Fields whose list
--    is what the sheets write (statuses, stores, salespeople) are not targets.
-- 2. Earlier AI decisions that only said "not a real value", "can't tell" or
--    "other" are looked at again by the rules; when the rules find the
--    value's own field, the rule replaces the AI's decision (a person's
--    decision is never replaced). The AI suggestions waiting for you are
--    replaced the same way (0502).
-- 3. The AI is told again: never call a value invalid when it is a value of
--    another field (worker prompt in packages/core).
-- 4. and 5. (below) The real loss: a value moved into a field that takes
--    several values was never shown there; fixed, and earlier ones shown.

create or replace function customer.std_engine_version() returns integer language sql immutable as $$ select 5 $$;

-- The values of other cleaned fields this exact spelling names: [{field, code, id}].
create function customer.std_other_field_values(f customer.field_catalog, p_key text) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(distinct jsonb_build_object(
           'field', case when t.policy = 'place' then customer.place_output(v.kind) else coalesce(t.output_field, t.key) end,
           'code', v.domain || ':' || v.code)), '[]')
    from customer.ref_aliases a
    join customer.ref_values v0 on v0.id = a.value_id
    join customer.ref_values v on v.id = coalesce(v0.superseded_by, v0.id) and v.active
    join customer.field_catalog t on t.ref_domain = a.domain and t.policy <> 'none' and not t.std_own_words and t.key <> f.key
   where a.alias_key = p_key and a.kind <> 'abbreviation' and length(replace(p_key, ' ', '')) >= 4
     and a.domain is distinct from f.ref_domain
     and (t.policy <> 'place' or customer.place_output(v.kind) is not null);
$$;
revoke all on function customer.std_other_field_values(customer.field_catalog, text) from public, anon, authenticated;

do $$
declare body text;
  v_old text := $o$  -- Sensitive fields (community, gender): a place written there moves to its place field$o$;
  v_new text := $n$  -- Version 5: a known value of one other field written here moves there ("CATHOLIC" in Beverage -> Community).
  declare v_other jsonb := customer.std_other_field_values(f, v_key);
  begin
    if jsonb_array_length(v_other) = 1 then
      return jsonb_build_object('outcome', 'resolved', 'method', 'other_field',
        'outputs', jsonb_build_array(jsonb_build_object('field', v_other -> 0 ->> 'field', 'code', v_other -> 0 ->> 'code')),
        'evidence', jsonb_build_object('rule', 'a_value_of_another_field', 'matched', customer.ref_brief(customer.ref_by_code(v_other -> 0 ->> 'code')),
                                       'moved_to', v_other -> 0 ->> 'field'));
    elsif jsonb_array_length(v_other) > 1 then
      return jsonb_build_object('outcome', 'review', 'method', 'other_field',
        'candidates', (select jsonb_agg(customer.ref_brief(customer.ref_by_code(o ->> 'code'))) from jsonb_array_elements(v_other) o),
        'evidence', jsonb_build_object('rule', 'a_value_of_several_other_fields'));
    end if;
  end;

  -- Sensitive fields (community, gender): a place written there moves to its place field$n$;
begin
  body := replace(pg_get_functiondef('customer.std_engine_eval(text,text)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0509: std_engine_eval has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- 2. An approved AI decision that only gave a status (not a real value, can't tell, other).
create function customer.std_ai_status_rule(p_field text, p_key text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from customer.std_rules r
                  where r.field_key = p_field and r.input_key = p_key and r.status = 'approved' and r.source is null and r.proposed_by = 'ai'
                    and jsonb_typeof(r.outputs) = 'array' and jsonb_array_length(r.outputs) > 0
                    and not exists (select 1 from jsonb_array_elements(r.outputs) o where not (o ? 'status')));
$$;
revoke all on function customer.std_ai_status_rule(text, text) from public, anon, authenticated;

do $$
declare body text;
  v_old text := $o$where (not s.has_rule or customer.std_engine_ai_draft_only(s.field_key, s.input_key)) and s.status in ('unmapped', 'ambiguous', 'other', 'wrong_field', 'pending')$o$;
  v_new text := $n$where (((not s.has_rule or customer.std_engine_ai_draft_only(s.field_key, s.input_key)) and s.status in ('unmapped', 'ambiguous', 'other', 'wrong_field', 'pending'))
              -- 0509: an AI decision that only said "not a real value" or "can't tell" is looked at again by the rules.
              or (s.has_rule and s.status in ('invalid', 'ambiguous', 'other') and customer.std_ai_status_rule(s.field_key, s.input_key)))$n$;
begin
  body := replace(pg_get_functiondef('public.customer_std_rules_pass()'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0509: customer_std_rules_pass has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- 4. The loss itself: a value moved into a field that takes several values
--    (Community, Occupation, Beverage, Snack, categories ...) was never shown
--    there. The projector of such fields read only the field's own readings and
--    skipped the ones moved in from another field (status cross_field), so the
--    customer's Community stayed empty although the rule had moved "CATHOLIC"
--    to it. Single-value fields already used them.
do $$
declare body text; k integer;
  v_patches text[][] := array[
    [$o$           case when bool_and(i.status = 'standardized') then 'standardized' else 'unmapped' end$o$,
     $n$           case when bool_and(i.status = 'standardized') then 'standardized'
                when bool_and(i.status in ('standardized', 'cross_field')) then 'cross_field' else 'unmapped' end$n$],
    [$o$     where i.field_value_id = w.field_value_id and i.output_field = p_field and i.status in ('standardized', 'unmapped', 'other');$o$,
     $n$     where i.field_value_id = w.field_value_id and i.output_field = p_field and i.status in ('standardized', 'unmapped', 'other', 'cross_field');$n$]];
begin
  body := replace(pg_get_functiondef('customer.project_reference_field(uuid,text)'::regprocedure), E'\r', '');
  for k in 1 .. array_length(v_patches, 1) loop
    if (length(body) - length(replace(body, v_patches[k][1], ''))) / length(v_patches[k][1]) <> 1 then
      raise exception '0509: project_reference_field has changed (patch %)', k;
    end if;
    body := replace(body, v_patches[k][1], v_patches[k][2]);
  end loop;
  execute body;
end $$;

-- 5. Customers who already had a value moved into such a field are shown again:
--    a background job (customer-std-cross-reproject, every minute, about 35
--    seconds at a time, waits while the app is busy, removes itself when done).
create table customer.std_cross_reproject (
  id boolean primary key default true check (id),
  last_client uuid,
  done_at timestamptz
);
insert into customer.std_cross_reproject default values;
alter table customer.std_cross_reproject enable row level security;
revoke all on customer.std_cross_reproject from public, anon, authenticated;
grant all on customer.std_cross_reproject to service_role;

create function public.customer_std_cross_reproject_pass() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz := clock_timestamp() + interval '35 seconds'; v_last uuid; v uuid; f text; n integer := 0; v_any boolean := false;
begin
  if customer.app_busy(1) then return jsonb_build_object('skipped', 'app_busy'); end if;
  select last_client into v_last from customer.std_cross_reproject;
  for v in select distinct i.client_id from customer.value_interpretations i
            where i.status = 'cross_field' and (v_last is null or i.client_id > v_last)
              and i.output_field in (select coalesce(output_field, key) from customer.field_catalog where policy = 'reference' and multi)
            order by i.client_id limit 2000 loop
    v_any := true;
    exit when clock_timestamp() > v_until;
    begin
      for f in select distinct i.output_field from customer.value_interpretations i
                where i.client_id = v and i.status = 'cross_field'
                  and i.output_field in (select coalesce(output_field, key) from customer.field_catalog where policy = 'reference' and multi) loop
        perform customer.project_reference_field(v, f);
      end loop;
      perform customer.refresh_client_answers(v);
    exception when deadlock_detected or lock_not_available then null;
    end;
    v_last := v; n := n + 1;
  end loop;
  if not v_any then
    update customer.std_cross_reproject set done_at = now();
    if to_regnamespace('cron') is not null and exists (select 1 from cron.job where jobname = 'customer-std-cross-reproject') then
      perform cron.unschedule('customer-std-cross-reproject');
    end if;
    return jsonb_build_object('customers', 0, 'done', true);
  end if;
  update customer.std_cross_reproject set last_client = v_last;
  return jsonb_build_object('customers', n, 'done', false);
end $$;
revoke all on function public.customer_std_cross_reproject_pass() from public, anon, authenticated;
grant execute on function public.customer_std_cross_reproject_pass() to service_role;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('customer-std-cross-reproject', '* * * * *', $j$set statement_timeout = '50s'; select public.customer_std_cross_reproject_pass();$j$);
  end if;
end $$;
