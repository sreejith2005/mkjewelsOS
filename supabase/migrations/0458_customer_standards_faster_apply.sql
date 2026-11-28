-- 0458: a decision in Data standards shows within a minute or two.
--
-- Owner, 2026-11-28: "i set some values, like i clicked on some cities, and i
-- still see multiple options in city dropdown". A decision's job waited
-- behind the first reading of every answer (hours), and the worker did only
-- 1,000 answers a minute.
--
-- * Jobs have a priority: a decision on one value (or a change to a
--   reference value) runs before the first reading of a whole field.
-- * The worker keeps going in batches of 500 until 40 seconds have passed,
--   instead of stopping at 1,000 answers.
-- * "To review" lists only values already read; values still waiting for the
--   first reading are counted separately ("still being read"), so nobody
--   decides on something the rules would have settled anyway.

alter table customer.std_jobs add column priority integer not null default 0;
update customer.std_jobs set priority = 10 where input_key is not null and status in ('pending', 'running');
drop index if exists customer.std_jobs_open_idx;
create index std_jobs_open_idx on customer.std_jobs (priority desc, created_at) where status in ('pending', 'running');

create or replace function customer.enqueue_std_job(p_field text, p_input_key text, p_reason text, p_actor uuid) returns uuid
language sql security definer set search_path = '' as $$
  insert into customer.std_jobs (field_key, input_key, reason, created_by, priority)
  values (p_field, p_input_key, p_reason, p_actor, case when p_input_key is null then 0 else 10 end) returning id;
$$;
create or replace function customer.enqueue_value_jobs(p_value uuid, p_reason text, p_actor uuid) returns void
language sql security definer set search_path = '' as $$
  insert into customer.std_jobs (field_key, input_key, reason, created_by, priority)
  select distinct f.key, a.alias_key, p_reason, p_actor, 10
    from customer.ref_aliases a join customer.ref_values v on v.id = a.value_id
    join customer.field_catalog f on f.ref_domain = v.domain and f.policy <> 'none'
   where a.value_id = p_value;
$$;

-- One batch of a job: read the answers again, then refresh their customers.
create function customer.run_std_job_batch(p_job uuid, p_size integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare j customer.std_jobs; v_ids uuid[]; v_clients uuid[]; v_id uuid; v_msg text; v_failed text; v_done boolean;
begin
  select * into j from customer.std_jobs where id = p_job;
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
    end;
  end loop;
  select coalesce(array_agg(distinct client_id), '{}') into v_clients from customer.client_field_values where id = any (v_ids);
  foreach v_id in array v_clients loop
    begin
      perform customer.project_client_field(v_id, j.field_key);
      perform customer.refresh_client_answers(v_id);
    exception when others then
      get stacked diagnostics v_msg = message_text;
      v_failed := left(coalesce(v_failed || '; ', '') || v_id || ': ' || v_msg, 1000);
    end;
  end loop;
  v_done := cardinality(v_ids) < p_size;
  update customer.std_jobs
     set status = case when v_done then 'done' else 'running' end, finished_at = case when v_done then now() end,
         processed = processed + cardinality(v_ids), clients = clients + cardinality(v_clients),
         cursor_id = coalesce(v_ids[cardinality(v_ids)], cursor_id), error = coalesce(v_failed, error)
   where id = j.id;
  if v_done and j.input_key is not null then
    update customer.std_value_stats s set status = coalesce((
             select (array_agg(coalesce(i.status, 'pending') order by i.status))[1] from customer.client_field_values v
               left join customer.value_interpretations i on i.field_value_id = v.id
              where v.field_key = j.field_key and customer.std_key(v.value) = j.input_key), s.status), refreshed_at = now()
     where s.field_key = j.field_key and s.input_key = j.input_key;
  end if;
  return cardinality(v_ids);
end $$;
revoke all on function customer.run_std_job_batch(uuid, integer) from public, anon, authenticated;

-- The worker: highest priority first, batches of 500, until about 40 seconds have passed.
drop function customer.process_std_jobs(integer);
create function customer.process_std_jobs(p_seconds integer default 40) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz := clock_timestamp() + make_interval(secs => greatest(coalesce(p_seconds, 40), 1)); v_job uuid; v_done integer := 0; n integer;
begin
  loop
    exit when clock_timestamp() >= v_until;
    select id into v_job from customer.std_jobs where status in ('pending', 'running')
     order by priority desc, created_at, id limit 1 for update skip locked;
    exit when v_job is null;
    update customer.std_jobs set status = 'running' where id = v_job and status = 'pending';
    n := customer.run_std_job_batch(v_job, 500);
    v_done := v_done + n;
  end loop;
  return jsonb_build_object('processed', v_done, 'open', (select count(*) from customer.std_jobs where status in ('pending', 'running')));
end $$;
create or replace function public.customer_process_std_jobs() returns jsonb
language sql security definer set search_path = '' as $$ select customer.process_std_jobs(40); $$;
revoke all on function customer.process_std_jobs(integer) from public, anon, authenticated;

-- "To review": only values that have been read; the rest are counted.
create or replace function public.customer_std_queue(p_field text, p_show text default 'open', p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f customer.field_catalog; v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  perform customer.std_require('customers.view_data_quality');
  f := customer.std_field(p_field);
  if f.policy = 'none' then raise exception 'This field is not standardized yet' using errcode = '22023'; end if;
  return (
    with shown as (
      select * from customer.std_value_stats s
       where s.field_key = f.key
         and case p_show when 'open' then s.status in ('unmapped', 'ambiguous', 'wrong_field') and not s.has_rule
                         when 'all' then true else s.status = p_show end
    ), page as (
      select * from shown order by customers desc, input_key limit 25 offset v_offset
    )
    select jsonb_build_object(
      'field', f.key, 'label', f.label, 'domain', f.ref_domain, 'policy', f.policy, 'total', (select count(*) from shown),
      'still_reading', (select count(*) from customer.std_value_stats s where s.field_key = f.key and s.status = 'pending'),
      'reading_job', exists (select 1 from customer.std_jobs j where j.field_key = f.key and j.input_key is null and j.status in ('pending', 'running')),
      'counted_at', (select refreshed_at from customer.std_field_stats where field_key = f.key),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'input_key', s.input_key, 'observations', s.observations, 'customers', s.customers, 'status', s.status,
          'examples', s.examples, 'sources', s.sources,
          'rule', (select jsonb_build_object('id', r.id, 'version', r.version, 'outputs', r.outputs, 'status', r.status)
                     from customer.std_rules r where r.field_key = f.key and r.input_key = s.input_key and r.status in ('approved', 'draft') order by r.status limit 1),
          'candidates', (select coalesce(jsonb_agg(jsonb_build_object('code', customer.ref_code(rv.id), 'label', rv.label, 'kind', rv.kind,
                            'parent', (select p.label from customer.ref_values p where p.id = rv.parent_id))), '[]'::jsonb)
                           from customer.ref_values rv where rv.id = any (coalesce(s.candidates, '{}'))),
          'suggestions', (select coalesce(jsonb_agg(jsonb_build_object('code', customer.ref_code(t.id), 'label', t.label, 'kind', t.kind,
                             'parent', t.parent, 'score', round(t.score::numeric, 2))), '[]'::jsonb)
                            from (select rv.id, rv.label, rv.kind, (select p.label from customer.ref_values p where p.id = rv.parent_id) as parent,
                                         max(extensions.similarity(a.alias_key, s.input_key)) as score
                                    from customer.ref_aliases a join customer.ref_values rv on rv.id = a.value_id
                                   where a.domain = coalesce(f.ref_domain, '') and rv.active and a.alias_key operator(extensions.%) s.input_key
                                   group by rv.id, rv.label, rv.kind, rv.parent_id order by max(extensions.similarity(a.alias_key, s.input_key)) desc limit 3) t))
        order by s.customers desc, s.input_key) from page s), '[]'::jsonb)));
end $$;

-- Live counts of a value already read keep its reading (not "waiting").
create or replace function customer.on_field_value_added() returns trigger language plpgsql security definer set search_path = '' as $$
declare f customer.field_catalog; i record; v_label text;
begin
  select * into f from customer.field_catalog c where c.key = new.field_key and c.policy <> 'none';
  if f.key is null then return null; end if;
  perform customer.interpret_observation(new.id);
  v_label := (select coalesce(s.label, new.source) from customer.sources s where s.source = new.source);
  for i in select distinct on (k) k, status from (
             select customer.std_key(case when f.multi then coalesce(x.part, new.value) else new.value end) as k, x.status
               from customer.value_interpretations x where x.field_value_id = new.id and x.output_field = coalesce(f.output_field, f.key)) t
            where k is not null
  loop
    insert into customer.std_value_stats (field_key, input_key, observations, customers, status, examples, sources)
    values (f.key, i.k, 1, 1, i.status, jsonb_build_array(new.value), jsonb_build_array(v_label))
    on conflict (field_key, input_key) do update
      set observations = customer.std_value_stats.observations + 1,
          customers = customer.std_value_stats.customers + case when exists (
              select 1 from customer.client_field_values o where o.client_id = new.client_id and o.field_key = new.field_key and o.id <> new.id
                 and customer.std_key(o.value) = i.k) then 0 else 1 end,
          status = case when customer.std_value_stats.status = 'pending' then excluded.status else customer.std_value_stats.status end,
          refreshed_at = now();
  end loop;
  return null;
end $$;
