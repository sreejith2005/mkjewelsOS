-- 0461: sheet syncs within their time limit again; wrong numbers stay out of
-- the list; Clean up data shows every spelling at once and places with their
-- full path.
--
-- Owner, 2026-11-28:
--   * Five sheets failed with store_failed_57014 / apply_failed_57014 ("took
--     too long") while the first standards reading ran, and the count of
--     "sheets need attention" kept changing (3, 6, 4).
--     Cause: every sheet row with a city, community, beverage or source answer
--     updated one shared count row per spelling ("mumbai") and held it until
--     its batch ended, so parallel batches queued behind each other; the
--     standards worker also used 40 seconds of every minute. The count row
--     is no longer touched by imports (a spelling is only marked to be
--     recounted, which never waits), and the worker uses 25 seconds a minute.
--   * "I am able to see wrong numbers still in my master customer database":
--     a wrong number was kept in the list when the customer was a buyer or had
--     any reached call, even one before the number was reported wrong. Now
--     only a purchase or a reached call or visit after the latest wrong-number
--     report brings the customer back.
--   * "New ones keep popping up": spellings were offered only after the slow
--     per-customer update. Every answer is now read at once here, so the
--     whole list is there; customers still update in the background.
--   * Reference values return their full path (Borivali · Mumbai ·
--     Maharashtra · India) so a place is recognisable.

set statement_timeout = '30min';

-- 1. Imports mark a spelling to recount instead of updating its count row.
create table customer.std_dirty (
  field_key text not null,
  input_key text not null,
  primary key (field_key, input_key)
);
alter table customer.std_dirty enable row level security;
revoke all on customer.std_dirty from public, anon, authenticated;
grant all on customer.std_dirty to service_role;

create or replace function customer.on_field_value_added() returns trigger language plpgsql security definer set search_path = '' as $$
declare f customer.field_catalog;
begin
  select * into f from customer.field_catalog c where c.key = new.field_key and c.policy <> 'none';
  if f.key is null then return null; end if;
  perform customer.interpret_observation(new.id);
  insert into customer.std_dirty (field_key, input_key)
  select distinct f.key, k from (
    select customer.std_key(case when f.multi then coalesce(x.part, new.value) else new.value end) as k
      from customer.value_interpretations x where x.field_value_id = new.id and x.output_field = coalesce(f.output_field, f.key)) t
   where k is not null
  on conflict do nothing;
  return null;
end $$;

-- Recount one spelling exactly. Single-value fields use the (field, key)
-- index; a field with several values per answer (community, beverage) is
-- matched on each part.
create function customer.recount_std_value(p_field text, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare f customer.field_catalog;
begin
  select * into f from customer.field_catalog where key = p_field and policy <> 'none';
  if f.key is null then return; end if;
  create temp table if not exists std_one (client_id uuid, raw text, source text, status text, candidates uuid[]) on commit drop;
  truncate std_one;
  if f.multi then
    insert into std_one
    select v.client_id, coalesce(i.part, v.value), v.source, coalesce(i.status, 'pending'), i.candidates
      from customer.client_field_values v
      join customer.value_interpretations i on i.field_value_id = v.id and i.output_field = coalesce(f.output_field, f.key)
     where v.field_key = p_field and customer.std_key(coalesce(i.part, v.value)) = p_key;
  else
    insert into std_one
    select v.client_id, v.value, v.source, coalesce(i.status, 'pending'), i.candidates
      from customer.client_field_values v
      left join customer.value_interpretations i on i.field_value_id = v.id and i.output_field = coalesce(f.output_field, f.key)
     where v.field_key = p_field and customer.std_key(v.value) = p_key;
  end if;
  delete from customer.std_value_stats where field_key = p_field and input_key = p_key;
  insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources, candidates)
  select p_field, p_key, count(*), count(distinct o.client_id), (array_agg(o.status order by o.status))[1],
         exists (select 1 from customer.std_rules r where r.field_key = p_field and r.input_key = p_key and r.status in ('approved', 'draft')),
         coalesce((select jsonb_agg(e.raw) from (select raw from std_one group by raw order by count(*) desc limit 3) e), '[]'),
         coalesce((select jsonb_agg(e.label) from (select coalesce(so.label, x.source) as label from std_one x left join customer.sources so on so.source = x.source
                                                     group by 1 order by count(*) desc limit 3) e), '[]'),
         (select x.candidates from std_one x where x.candidates is not null limit 1)
    from std_one o
  having count(*) > 0;
end $$;

-- At most p_seconds a run; what is left waits for the next run.
create function customer.recount_dirty_std_values(p_seconds integer default 60) returns integer
language plpgsql security definer set search_path = '' as $$
declare d record; n integer := 0; v_until timestamptz := clock_timestamp() + make_interval(secs => greatest(coalesce(p_seconds, 60), 1));
begin
  for d in select * from customer.std_dirty limit 5000 for update skip locked loop
    exit when clock_timestamp() >= v_until;
    perform customer.recount_std_value(d.field_key, d.input_key);
    delete from customer.std_dirty where field_key = d.field_key and input_key = d.input_key;
    n := n + 1;
  end loop;
  return n;
end $$;
create function public.customer_recount_dirty_std_values() returns integer
language sql security definer set search_path = '' as $$ select customer.recount_dirty_std_values(60); $$;
revoke all on function public.customer_recount_dirty_std_values() from public, anon, authenticated;
grant execute on function public.customer_recount_dirty_std_values() to service_role;
revoke all on function customer.recount_std_value(text, text) from public, anon, authenticated;
revoke all on function customer.recount_dirty_std_values(integer) from public, anon, authenticated;

-- 2. The worker: 25 seconds a minute; the customer table's answers are only
--    refreshed for fields kept there (not for city, state, country...).
create or replace function customer.process_std_jobs(p_seconds integer default 25) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz := clock_timestamp() + make_interval(secs => greatest(coalesce(p_seconds, 25), 1)); v_job uuid; v_done integer := 0; n integer; v_retried integer;
begin
  v_retried := customer.run_std_retries(300);
  loop
    exit when clock_timestamp() >= v_until;
    select id into v_job from customer.std_jobs where status in ('pending', 'running')
     order by priority desc, created_at, id limit 1 for update skip locked;
    exit when v_job is null;
    update customer.std_jobs set status = 'running' where id = v_job and status = 'pending';
    n := customer.run_std_job_batch(v_job, 500);
    v_done := v_done + n;
  end loop;
  return jsonb_build_object('processed', v_done, 'retried', v_retried,
    'open', (select count(*) from customer.std_jobs where status in ('pending', 'running')),
    'waiting_retry', (select count(*) from customer.std_retry where tries < 20));
end $$;
create or replace function public.customer_process_std_jobs() returns jsonb
language sql security definer set search_path = '' as $$ select customer.process_std_jobs(25); $$;

create function customer._patch_0461(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0461: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;
select customer._patch_0461('customer.run_std_job_batch(uuid,integer)'::regprocedure,
  $o$      perform customer.refresh_client_answers(v_id);$o$,
  $n$      if (select kind from customer.field_catalog where key = j.field_key) = 'answer' then
        perform customer.refresh_client_answers(v_id);
      end if;$n$, 1);
select customer._patch_0461('customer.run_std_job_batch(uuid,integer)'::regprocedure,
  $o$  if v_done and j.input_key is not null then
    update customer.std_value_stats s set status = coalesce((
             select (array_agg(coalesce(i.status, 'pending') order by i.status))[1] from customer.client_field_values v
               left join customer.value_interpretations i on i.field_value_id = v.id
              where v.field_key = j.field_key and customer.std_key(v.value) = j.input_key), s.status), refreshed_at = now()
     where s.field_key = j.field_key and s.input_key = j.input_key;
  end if;$o$,
  $n$  if v_done and j.input_key is not null then
    perform customer.recount_std_value(j.field_key, j.input_key);
  end if;$n$, 1);
drop function customer._patch_0461(regprocedure, text, text, integer);

-- 3. Wrong numbers: only a purchase or a reached call/visit after the latest
--    report brings the customer back to the list.
create or replace function customer.client_data_problems(p_client_id uuid) returns text[]
language sql stable set search_path = '' as $$
  with c as (select * from customer.clients where id = p_client_id),
  reasons as (select value, observed_at from customer.client_field_values where client_id = p_client_id and field_key = 'wrong_number_reason'),
  calls as (select outcome, non_contact_reason, successful, occurred_at from customer.interactions where client_id = p_client_id and archived_at is null),
  a as (select upper(btrim(customer.current_answer(p_client_id, 'data_status'))) as data_status,
               upper(customer.current_answer(p_client_id, 'contact_type')) as contact_type),
  marked as (select greatest(
               (select max(observed_at) from reasons),
               (select max(occurred_at) from calls where non_contact_reason ~* '(incorrect|wrong)\s+(number|no)' or outcome ~* 'wrong\s+(number|no)')) as at),
  ok as (select (c.last_purchase_at is not null and c.last_purchase_at > coalesce(m.at, '-infinity'))
             or exists (select 1 from calls where successful and occurred_at > coalesce(m.at, '-infinity')
                          and coalesce(outcome, '') !~* '(wrong|incorrect|invalid|not exist|galat)'
                          and coalesce(non_contact_reason, '') !~* '(wrong|incorrect|invalid|not exist)') as reached
           from c, marked m),
  n as (select
          exists (select 1 from reasons where value ~* '^invalid number \(\d+ digits\)')
            or (not exists (select 1 from customer.client_phones p where p.client_id = p_client_id)
                and exists (select 1 from customer.client_identifiers i where i.client_id = p_client_id and i.id_type = 'unverified_phone')) as invalid,
          exists (select 1 from reasons where value !~* '^invalid number \(\d+ digits\)'
                    and value ~* '((not|n''t)\s+exists?|invalid)') as not_exist,
          exists (select 1 from reasons where value ~* '(wrong|incorrect|galat)'
                    or (value !~* '^invalid number \(\d+ digits\)' and value !~* '((not|n''t)\s+exists?|invalid)'))
            or exists (select 1 from calls where non_contact_reason ~* '^\s*(incorrect|wrong)\s+(number|no)' or outcome ~* '^\s*wrong\s+(number|no)\.?\s*$') as wrong)
  select array_remove(array[
    case when n.invalid and not ok.reached then 'invalid_number' end,
    case when n.not_exist and not ok.reached then 'number_not_exist' end,
    case when n.wrong and not ok.reached then 'wrong_number' end,
    case when a.data_status = 'WRONG DATA' then 'wrong_data' end,
    case when a.data_status = 'STAFF' then 'staff' end,
    case when a.contact_type like 'NON-CLIENT%' then 'not_customer' end
  ], null)
  from n, ok, a;
$$;
update customer.clients c set data_problems = x.problems
  from (select k.client_id, customer.client_data_problems(k.client_id) as problems
          from (select distinct client_id from customer.client_field_values where field_key = 'wrong_number_reason'
                union select distinct client_id from customer.interactions
                       where non_contact_reason ~* '(incorrect|wrong)\s+(number|no)' or outcome ~* 'wrong\s+(number|no)') k
          join customer.clients cl on cl.id = k.client_id and cl.merged_into_client_id is null) x
 where c.id = x.client_id and c.data_problems is distinct from x.problems;

-- 4. Read the answers still waiting for their first reading now (reading
--    only, at most 10 minutes; anything left is read by the worker), so the
--    spellings are all in Clean up data at once. The trigger marks each
--    spelling, and the recount below and every two minutes counts them.
do $$
declare v uuid; v_until timestamptz := clock_timestamp() + interval '10 minutes';
begin
  for v in select o.id from customer.client_field_values o
             join customer.field_catalog f on f.key = o.field_key and f.policy <> 'none'
            where not exists (select 1 from customer.value_interpretations i where i.field_value_id = o.id) loop
    exit when clock_timestamp() >= v_until;
    perform customer.interpret_observation(v);
    insert into customer.std_dirty (field_key, input_key)
    select distinct o.field_key, customer.std_key(case when f.multi then coalesce(x.part, o.value) else o.value end)
      from customer.client_field_values o join customer.field_catalog f on f.key = o.field_key
      join customer.value_interpretations x on x.field_value_id = o.id
     where o.id = v and customer.std_key(case when f.multi then coalesce(x.part, o.value) else o.value end) is not null
    on conflict do nothing;
  end loop;
end $$;
select customer.recount_dirty_std_values(300);

-- 5. Search the spellings; reference values with their path.
drop function public.customer_std_queue(text, text, integer);
create function public.customer_std_queue(p_field text, p_show text default 'open', p_offset integer default 0, p_q text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f customer.field_catalog; v_offset integer := greatest(coalesce(p_offset, 0), 0); v_q text := customer.std_key(p_q);
begin
  perform customer.std_require('customers.view_data_quality');
  f := customer.std_field(p_field);
  if f.policy = 'none' then raise exception 'This field is not standardized yet' using errcode = '22023'; end if;
  return (
    with shown as (
      select * from customer.std_value_stats s
       where s.field_key = f.key
         and (v_q is null or s.input_key like '%' || v_q || '%')
         and case p_show when 'open' then s.status in ('unmapped', 'ambiguous', 'wrong_field') and not s.has_rule
                         when 'all' then true else s.status = p_show end
    ), page as (
      select * from shown order by customers desc, input_key limit 25 offset v_offset
    )
    select jsonb_build_object(
      'field', f.key, 'label', f.label, 'domain', f.ref_domain, 'policy', f.policy, 'total', (select count(*) from shown),
      'still_reading', (select count(*) from customer.std_value_stats s where s.field_key = f.key and s.status = 'pending'),
      'counted_at', (select refreshed_at from customer.std_field_stats where field_key = f.key),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'input_key', s.input_key, 'observations', s.observations, 'customers', s.customers, 'status', s.status,
          'examples', s.examples, 'sources', s.sources,
          'rule', (select jsonb_build_object('id', r.id, 'version', r.version, 'outputs', r.outputs, 'status', r.status)
                     from customer.std_rules r where r.field_key = f.key and r.input_key = s.input_key and r.status in ('approved', 'draft') order by r.status limit 1),
          'candidates', (select coalesce(jsonb_agg(jsonb_build_object('code', customer.ref_code(rv.id), 'label', rv.label, 'kind', rv.kind,
                            'parent', customer.ref_path(rv.parent_id))), '[]'::jsonb)
                           from customer.ref_values rv where rv.id = any (coalesce(s.candidates, '{}'))),
          'suggestions', (select coalesce(jsonb_agg(jsonb_build_object('code', customer.ref_code(t.id), 'label', t.label, 'kind', t.kind,
                             'parent', t.parent, 'score', round(t.score::numeric, 2))), '[]'::jsonb)
                            from (select rv.id, rv.label, rv.kind, customer.ref_path(rv.parent_id) as parent,
                                         max(extensions.similarity(a.alias_key, s.input_key)) as score
                                    from customer.ref_aliases a join customer.ref_values rv on rv.id = a.value_id
                                   where a.domain = coalesce(f.ref_domain, '') and rv.active and a.alias_key operator(extensions.%) s.input_key
                                   group by rv.id, rv.label, rv.kind, rv.parent_id order by max(extensions.similarity(a.alias_key, s.input_key)) desc limit 3) t))
        order by s.customers desc, s.input_key) from page s), '[]'::jsonb)));
end $$;
revoke all on function public.customer_std_queue(text, text, integer, text) from public, anon;
grant execute on function public.customer_std_queue(text, text, integer, text) to authenticated;

-- "Mumbai, Maharashtra, India": a value's ancestors, nearest first.
create function customer.ref_path(p_id uuid) returns text
language sql stable set search_path = '' as $$
  with recursive up(id, parent_id, label, depth) as (
    select v.id, v.parent_id, v.label, 0 from customer.ref_values v where v.id = p_id
    union all
    select v.id, v.parent_id, v.label, up.depth + 1 from customer.ref_values v join up on v.id = up.parent_id where up.depth < 8)
  select string_agg(label, ', ' order by depth) from up;
$$;
revoke all on function customer.ref_path(uuid) from public, anon, authenticated;

-- customer_ref_values: the parent carries its full path.
create function customer._patch_0461(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0461: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;
select customer._patch_0461('public.customer_ref_values(text,text,integer)'::regprocedure,
  $o$jsonb_build_object('code', p.domain || ':' || p.code, 'label', p.label)$o$,
  $n$jsonb_build_object('code', p.domain || ':' || p.code, 'label', customer.ref_path(p.id))$n$, 1);
-- A decision's progress on its rule row.
select customer._patch_0461('public.customer_std_rules(text,integer)'::regprocedure,
  $o$              'ended_by', (select u.employee_name from public.user_profiles u where u.id = r.ended_by), 'ended_at', r.ended_at)$o$,
  $n$              'ended_by', (select u.employee_name from public.user_profiles u where u.id = r.ended_by), 'ended_at', r.ended_at,
              'applying', (select jsonb_build_object('status', j.status, 'processed', j.processed,
                              'total', (select s.observations from customer.std_value_stats s where s.field_key = r.field_key and s.input_key = r.input_key))
                             from customer.std_jobs j where j.field_key = r.field_key and j.input_key = r.input_key and j.status in ('pending', 'running')
                             order by j.created_at desc limit 1))$n$, 1);
drop function customer._patch_0461(regprocedure, text, text, integer);

do $$
begin
  if to_regnamespace('cron') is not null then
    if exists (select 1 from cron.job where jobname = 'customer-standards-recount') then perform cron.unschedule('customer-standards-recount'); end if;
    perform cron.schedule('customer-standards-recount', '*/2 * * * *', 'set statement_timeout = ''100s''; select public.customer_recount_dirty_std_values();');
    if exists (select 1 from cron.job where jobname = 'customer-standards-jobs') then perform cron.unschedule('customer-standards-jobs'); end if;
    perform cron.schedule('customer-standards-jobs', '* * * * *', 'set statement_timeout = ''45s''; select public.customer_process_std_jobs();');
  end if;
end $$;
reset statement_timeout;
