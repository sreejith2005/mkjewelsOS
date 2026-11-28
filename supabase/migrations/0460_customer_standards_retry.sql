-- 0460: answers skipped because a sheet import was writing the same customer
-- are tried again.
--
-- Owner's job list, 2026-11-28: the city and state readings noted "deadlock
-- detected" for some customers. A sheet import was updating the same customer
-- at that moment; the worker skipped that customer (correctly, without
-- stopping the batch), but nothing came back to it, so its answers kept the
-- old reading.
--
-- * A skipped answer or customer goes to customer.std_retry.
-- * Each run of the worker first tries up to 300 of those again, oldest first;
--   one that fails again stays for the next run (up to 20 tries).
-- * Customers in a batch are updated in a fixed order, so two workers touching
--   the same customers wait for each other instead of deadlocking.

create table customer.std_retry (
  kind text not null check (kind in ('answer', 'customer')),
  item_id uuid not null,
  field_key text not null,
  tries integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  primary key (kind, item_id, field_key)
);
alter table customer.std_retry enable row level security;
revoke all on customer.std_retry from public, anon, authenticated;
grant all on customer.std_retry to service_role;

-- The customers that earlier batches skipped (noted in the jobs' error text).
insert into customer.std_retry (kind, item_id, field_key)
select 'customer', c.id, j.field_key
  from customer.std_jobs j
  cross join lateral regexp_matches(coalesce(j.error, ''), '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):', 'g') m
  join customer.clients c on c.id = m[1]::uuid
on conflict do nothing;
insert into customer.std_retry (kind, item_id, field_key)
select 'answer', v.id, j.field_key
  from customer.std_jobs j
  cross join lateral regexp_matches(coalesce(j.error, ''), '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):', 'g') m
  join customer.client_field_values v on v.id = m[1]::uuid
on conflict do nothing;

create or replace function customer.run_std_job_batch(p_job uuid, p_size integer) returns integer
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
      insert into customer.std_retry (kind, item_id, field_key, last_error) values ('answer', v_id, j.field_key, left(v_msg, 300))
      on conflict (kind, item_id, field_key) do update set last_error = excluded.last_error;
    end;
  end loop;
  -- Customers in id order, so concurrent writers lock them in the same order.
  select coalesce(array_agg(distinct client_id order by client_id), '{}') into v_clients from customer.client_field_values where id = any (v_ids);
  foreach v_id in array v_clients loop
    begin
      perform customer.project_client_field(v_id, j.field_key);
      perform customer.refresh_client_answers(v_id);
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
    update customer.std_value_stats s set status = coalesce((
             select (array_agg(coalesce(i.status, 'pending') order by i.status))[1] from customer.client_field_values v
               left join customer.value_interpretations i on i.field_value_id = v.id
              where v.field_key = j.field_key and customer.std_key(v.value) = j.input_key), s.status), refreshed_at = now()
     where s.field_key = j.field_key and s.input_key = j.input_key;
  end if;
  return cardinality(v_ids);
end $$;

-- Try skipped answers and customers again.
create function customer.run_std_retries(p_limit integer default 300) returns integer
language plpgsql security definer set search_path = '' as $$
declare r customer.std_retry; v_client uuid; n integer := 0; v_msg text;
begin
  for r in select * from customer.std_retry where tries < 20 order by created_at, kind, item_id limit greatest(coalesce(p_limit, 300), 1)
           for update skip locked loop
    begin
      if r.kind = 'answer' then
        perform customer.interpret_observation(r.item_id);
        v_client := (select client_id from customer.client_field_values where id = r.item_id);
      else
        v_client := r.item_id;
      end if;
      if v_client is not null and exists (select 1 from customer.clients where id = v_client) then
        perform customer.project_client_field(v_client, r.field_key);
        perform customer.refresh_client_answers(v_client);
      end if;
      delete from customer.std_retry where kind = r.kind and item_id = r.item_id and field_key = r.field_key;
      n := n + 1;
    exception when others then
      get stacked diagnostics v_msg = message_text;
      update customer.std_retry set tries = tries + 1, last_error = left(v_msg, 300)
       where kind = r.kind and item_id = r.item_id and field_key = r.field_key;
    end;
  end loop;
  return n;
end $$;
revoke all on function customer.run_std_retries(integer) from public, anon, authenticated;

create or replace function customer.process_std_jobs(p_seconds integer default 40) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz := clock_timestamp() + make_interval(secs => greatest(coalesce(p_seconds, 40), 1)); v_job uuid; v_done integer := 0; n integer; v_retried integer;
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
revoke all on function customer.process_std_jobs(integer) from public, anon, authenticated;
