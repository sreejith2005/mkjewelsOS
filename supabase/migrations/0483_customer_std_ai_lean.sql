-- 0483: The AI clean-up uses as little AI as possible.
--
-- Owner, 2026-12-02: "my ai limits are not in numbers. it is to keep it as low as
-- possible and only use it when necessary." Claude credit ran out on
-- standardisation alone. 0482 made rules do the work first; this makes what is
-- left cheap:
--
-- 1. Short requests. Every batch used to carry the value lists of every field
--    (150 of the field being cleaned, 120 places for each of the four place
--    fields, 40 for every other field: about 1,500 lines, sent again with every
--    batch). Now only the field being cleaned (up to 80 values) and its paired
--    fields (Beverage and Sugar, up to 25) send their list; places, long lists
--    and every other field are sent by name only. Each spelling instead carries "hints": the values its own words
--    name in any list it may fill (so "sion koliwada" brings Mumbai as the
--    parent) and, for a long list, the 8 nearest values of its own list.
-- 2. At most two tries per spelling (was five; a lost-words retry also counts),
--    then it waits for a person. A person pressing the button again gives
--    failed spellings one more round (as before, 0464).
-- 3. Answers are kept before they are applied (customer.std_ai_answers): if
--    saving fails, the next batch uses the kept answer instead of asking again.
-- 4. The AI stops by itself when nothing is left for it. It no longer keeps
--    running on new sheet answers: those go to rules (0482) and wait, and a
--    person starts the AI again when it is needed.
-- 5. The page shows what the AI used: batches and tokens today and this month.
-- The worker (same change) no longer asks a second AI for an opinion on every
-- unsure answer: an unsure answer waits for a person under "Needs you". The
-- second AI is used only when the first could not answer at all.

alter table customer.std_ai_settings add column finished_at timestamptz;
comment on column customer.std_ai_settings.finished_at is 'Migration 0483: when the AI clean-up stopped by itself because nothing was left for it.';

-- 3. Answers kept before they are applied.
create table customer.std_ai_answers (
  field_key text not null,
  input_key text not null,
  answer jsonb not null,
  provider text,
  model text,
  run_id uuid references customer.std_ai_runs(id) on delete set null,
  saved_at timestamptz not null default now(),
  primary key (field_key, input_key)
);
comment on table customer.std_ai_answers is 'Migration 0483: AI answers kept until they are applied, so an answer already paid for is never asked again after a failed save.';
alter table customer.std_ai_answers enable row level security;
revoke all on customer.std_ai_answers from public, anon, authenticated;
grant all on customer.std_ai_answers to service_role;

create function public.customer_std_ai_keep(p_run uuid, p_answers jsonb, p_usage jsonb default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into customer.std_ai_answers (field_key, input_key, answer, provider, model, run_id)
  select i.field_key, i.input_key, x, left(p_usage ->> 'provider', 20), left(p_usage ->> 'model', 60), p_run
    from jsonb_array_elements(case when jsonb_typeof(p_answers) = 'array' then p_answers else '[]' end) x
    join customer.std_ai_items i on i.run_id = p_run and i.input_key = x ->> 'input_key'
  on conflict (field_key, input_key) do update set answer = excluded.answer, provider = excluded.provider, model = excluded.model,
    run_id = excluded.run_id, saved_at = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.customer_std_ai_keep(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.customer_std_ai_keep(uuid, jsonb, jsonb) to service_role;

-- 1. Hints: values named by the spelling's own words, and the nearest values of a long list.
create function customer.std_ai_hints(p_field text, p_key text) returns jsonb
language sql stable set search_path = '' as $$
  with f as (select * from customer.field_policy(p_field)),
  words as (select string_to_array(p_key, ' ') as w),
  grams as (
    select array_to_string(w[i:i + l - 1], ' ') as g from words, generate_subscripts(w, 1) i, generate_series(1, 3) l
     where i + l - 1 <= cardinality(w)),
  domains as (
    select distinct x.ref_domain as d from customer.field_catalog x, f
     where x.policy <> 'none' and (x.key = f.key or not x.sensitive)),
  named as (
    select distinct coalesce(v.superseded_by, v.id) as id, 0 as rank
      from grams join customer.ref_aliases a on a.alias_key = grams.g and a.domain in (select d from domains)
      join customer.ref_values v on v.id = a.value_id
     where length(grams.g) >= 3 and not customer.std_word_skip(grams.g)),
  near as (
    select t.id, 1 as rank from (
      select v.id from f, customer.ref_aliases a join customer.ref_values v on v.id = a.value_id
       where a.domain = f.ref_domain and v.active and a.alias_key operator(extensions.%) p_key
       group by v.id order by max(extensions.similarity(a.alias_key, p_key)) desc limit 8) t
     where (select count(*) from customer.ref_values v, f where v.domain = f.ref_domain and v.active) > 80)
  select coalesce(jsonb_agg(customer.ref_brief(h.id) order by h.rank), '[]')
    from (select id, min(rank) as rank from (select * from named union all select * from near) u group by id order by min(rank) limit 12) h;
$$;
revoke all on function customer.std_ai_hints(text, text) from public, anon, authenticated;

-- Is a field's list short enough to send whole, and worth sending (the field itself, or one its answers often fill)?
create function customer.std_ai_lists_sent(p_field text, p_target text, p_domain text, p_policy text) returns boolean
language sql stable set search_path = '' as $$
  select p_policy <> 'place'
     and (p_target = p_field or exists (select 1 from customer.std_cross_fields x where x.source_field = p_field and x.target_field = p_target))
     and (select count(*) from customer.ref_values v where v.domain = p_domain and v.active) <= case when p_target = p_field then 80 else 25 end;
$$;
revoke all on function customer.std_ai_lists_sent(text, text, text, text) from public, anon, authenticated;

do $$
declare body text; v_old text; v_new text;
begin
  -- The claim: short lists, hints, kept answers, and stopping when nothing is left.
  body := replace(pg_get_functiondef('public.customer_std_ai_claim(integer)'::regprocedure), E'\r', '');

  v_old := $o$  if v_field is null then return jsonb_build_object('run_id', null, 'reason', 'empty'); end if;$o$;
  v_new := $n$  if v_field is null then
    -- Nothing left for the AI: it stops by itself (0483); a person starts it again when needed.
    if not v_set.enqueue_requested and coalesce(v_set.started_at, '-infinity') < now() - interval '5 minutes'
       and not exists (select 1 from customer.std_ai_queue where state = 'asking') then
      update customer.std_ai_settings set enabled = false, finished_at = now() where id and enabled;
      return jsonb_build_object('run_id', null, 'reason', 'finished');
    end if;
    return jsonb_build_object('run_id', null, 'reason', 'empty');
  end if;$n$;
  if position(v_old in body) = 0 then raise exception '0483: claim (empty) has changed'; end if;
  body := replace(body, v_old, v_new);

  v_old := $o$      'earlier_problem', case$o$;
  v_new := $n$      'hints', customer.std_ai_hints(f.key, q.input_key),
      'earlier_problem', case$n$;
  if position(v_old in body) = 0 then raise exception '0483: claim (items) has changed'; end if;
  body := replace(body, v_old, v_new);

  -- Spellings with a kept answer are not asked again: the worker applies the kept answer.
  v_old := $o$   where q.run_id = v_run and q.state = 'asking');

  -- Every field$o$;
  v_new := $n$   where q.run_id = v_run and q.state = 'asking'
     and not exists (select 1 from customer.std_ai_answers k where k.field_key = q.field_key and k.input_key = q.input_key
                       and k.saved_at > now() - interval '30 days'));

  -- Every field$n$;
  if position(v_old in body) = 0 then raise exception '0483: claim (kept) has changed'; end if;
  body := replace(body, v_old, v_new);

  v_old := $o$      'values', case when t.key = f.key or t.policy = 'place' then customer.std_ai_values(t.ref_domain, case when t.policy = 'place' then 120 else 150 end)
                     else customer.std_ai_values(t.ref_domain, 40) end)$o$;
  v_new := $n$      -- Only short lists of the field itself and its paired fields are sent (0483); the rest come as each spelling's hints.
      'long', not customer.std_ai_lists_sent(f.key, t.key, t.ref_domain, t.policy),
      'values', case when customer.std_ai_lists_sent(f.key, t.key, t.ref_domain, t.policy)
                     then customer.std_ai_values(t.ref_domain, case when t.key = f.key then 80 else 25 end) else '[]'::jsonb end)$n$;
  if position(v_old in body) = 0 then raise exception '0483: claim (targets) has changed'; end if;
  body := replace(body, v_old, v_new);

  v_old := $o$    'sensitive', f.sensitive, 'multi', f.multi, 'items', v_items, 'targets', v_targets);$o$;
  v_new := $n$    'sensitive', f.sensitive, 'multi', f.multi, 'items', v_items, 'targets', v_targets,
    'cached', (select coalesce(jsonb_agg(k.answer), '[]') from customer.std_ai_answers k join customer.std_ai_queue q
                  on q.field_key = k.field_key and q.input_key = k.input_key
                where q.run_id = v_run and q.state = 'asking' and k.saved_at > now() - interval '30 days'));$n$;
  if position(v_old in body) = 0 then raise exception '0483: claim (return) has changed'; end if;
  body := replace(body, v_old, v_new);
  execute body;

  -- Saving: at most two tries per spelling, and kept answers are let go once used.
  body := replace(pg_get_functiondef('public.customer_std_ai_complete(uuid,jsonb,jsonb,jsonb)'::regprocedure), E'\r', '');
  foreach v_old in array array[$o$      -- No usable answer: back to the queue, failed after 5 tries.
      if q.attempts >= 5 then
        update customer.std_ai_queue set state = 'failed', last_error = 'No usable answer after 5 tries', updated_at = now()$o$,
                              $o$      elsif q.attempts < 3 then$o$,
                              $o$  update customer.std_ai_runs set status = 'done', finished_at = now(),$o$] loop
    if position(v_old in body) = 0 then raise exception '0483: complete has changed'; end if;
  end loop;
  body := replace(body, $o$      -- No usable answer: back to the queue, failed after 5 tries.
      if q.attempts >= 5 then
        update customer.std_ai_queue set state = 'failed', last_error = 'No usable answer after 5 tries', updated_at = now()$o$,
                        $n$      -- No usable answer: back to the queue, waiting for a person after 2 tries (0483).
      if q.attempts >= 2 then
        update customer.std_ai_queue set state = 'failed', last_error = 'No usable answer after 2 tries', updated_at = now()$n$);
  body := replace(body, $o$      elsif q.attempts < 3 then$o$, $n$      elsif q.attempts < 2 then$n$);
  body := replace(body, $o$  update customer.std_ai_runs set status = 'done', finished_at = now(),$o$,
                        $n$  delete from customer.std_ai_answers k using customer.std_ai_items i
   where i.run_id = run.id and k.field_key = i.field_key and k.input_key = i.input_key;
  update customer.std_ai_runs set status = 'done', finished_at = now(),$n$);
  execute body;

  -- Progress: what the AI used, and whether it stopped by itself.
  body := replace(pg_get_functiondef('public.customer_std_ai_progress(text)'::regprocedure), E'\r', '');
  v_old := $o$    'daily_calls', v_set.daily_calls,$o$;
  v_new := $n$    'daily_calls', v_set.daily_calls,
    'finished_at', v_set.finished_at,
    'usage', (select jsonb_build_object(
                'today_batches', count(*) filter (where r.created_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'),
                'today_tokens', coalesce(sum(coalesce(r.input_tokens, 0) + coalesce(r.output_tokens, 0))
                                  filter (where r.created_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'), 0),
                'month_batches', count(*),
                'month_tokens', coalesce(sum(coalesce(r.input_tokens, 0) + coalesce(r.output_tokens, 0)), 0))
                from customer.std_ai_runs r
               where r.mode = 'auto' and r.created_at >= date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'),$n$;
  if position(v_old in body) = 0 then raise exception '0483: progress has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- Starting again clears "stopped by itself".
do $$
declare body text; v_old text := $o$perform customer.std_require('customers.approve_mappings');$o$;
begin
  body := replace(pg_get_functiondef('public.customer_std_ai_auto(boolean)'::regprocedure), E'\r', '');
  if position(v_old in body) = 0 then raise exception '0483: customer_std_ai_auto has changed'; end if;
  execute replace(body, v_old, v_old || $n$
  if p_on then update customer.std_ai_settings set finished_at = null where id; end if;$n$);
end $$;
