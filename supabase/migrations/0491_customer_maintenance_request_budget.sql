-- The reading and recount jobs were spending most of each minute in disk I/O
-- and rolling back on timeout. Give each its own turn and commit small batches.
create or replace function customer.process_std_jobs(p_seconds integer default 25)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_until timestamptz := clock_timestamp() + make_interval(secs => greatest(coalesce(p_seconds, 25), 1));
  v_job uuid;
  v_done integer := 0;
  v_retried integer;
begin
  v_retried := customer.run_std_retries(25);
  loop
    exit when clock_timestamp() >= v_until;
    select id into v_job from customer.std_jobs
     where status in ('pending', 'running')
     order by priority desc, created_at, id limit 1 for update skip locked;
    exit when v_job is null;
    update customer.std_jobs set status = 'running' where id = v_job and status = 'pending';
    v_done := v_done + customer.run_std_job_batch(v_job, 25);
  end loop;
  return jsonb_build_object('processed', v_done, 'retried', v_retried,
    'open', (select count(*) from customer.std_jobs where status in ('pending', 'running')),
    'waiting_retry', (select count(*) from customer.std_retry where tries < 20));
end $$;

-- Recount after the job commits. An expensive recount can no longer roll back
-- an otherwise complete batch. Use the existing durable recount queue.
do $$
declare
  v_body text := pg_get_functiondef('customer.run_std_job_batch(uuid,integer)'::regprocedure);
  v_old text := 'perform customer.recount_std_value(j.field_key, j.input_key);';
begin
  if (length(v_body) - length(replace(v_body, v_old, ''))) <> length(v_old) then
    raise exception 'Expected one inline job recount';
  end if;
  execute replace(v_body, v_old, $new$insert into customer.std_dirty (field_key, input_key)
      values (j.field_key, j.input_key) on conflict do nothing;$new$);
end $$;

-- The minimum is the same first status without sorting and building an array
-- of every observation for common spellings.
do $$
declare
  v_body text := pg_get_functiondef('customer.recount_std_value(text,text)'::regprocedure);
  v_old text := '(array_agg(o.status order by o.status))[1]';
begin
  if (length(v_body) - length(replace(v_body, v_old, ''))) <> length(v_old) then
    raise exception 'Expected one status aggregation in the recount';
  end if;
  execute replace(v_body, v_old, 'min(o.status)');
end $$;

create or replace function public.customer_process_std_jobs()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if customer.app_busy(1) then return jsonb_build_object('skipped', 'app_busy'); end if;
  if not pg_try_advisory_xact_lock(491, 1) then
    return jsonb_build_object('skipped', 'maintenance_busy');
  end if;
  return customer.process_std_jobs(4);
end $$;

create or replace function public.customer_recount_dirty_std_values()
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if customer.app_busy(1) then return 0; end if;
  if not pg_try_advisory_xact_lock(491, 1) then return 0; end if;
  return customer.recount_dirty_std_values(5);
end $$;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('customer-standards-jobs', '*/2 * * * *',
      'set statement_timeout = ''40s''; select public.customer_process_std_jobs();');
    perform cron.schedule('customer-standards-recount', '1-59/2 * * * *',
      'set statement_timeout = ''60s''; select public.customer_recount_dirty_std_values();');
  end if;
end $$;
