-- 0550: customer background jobs stay within the database's disk budget (14 December 2026).
--
-- After the 12 December outage (0549) the database still ran out of its disk-speed budget ("Disk IO
-- Budget": a Medium database reads and writes about 43 MB/s steadily and more only in short bursts).
-- Measured on a production-size copy (140,000 customers), the job counting the values of the Customers
-- table filters (customer-table-values) read up to about 40 GB a minute: every one of the 63 filter lists
-- was counted again every 10 minutes whenever nobody had used the app for two minutes, and each count reads
-- every answer of the field (about 2 GB). Every other customer job read little or finished and stopped.
--
-- Now:
--   * Daytime (7 am to 11 pm IST) a filter list is counted only when someone opens it and its counts are
--     more than 6 hours old (2 lists a minute at most). At night the lists not counted for 3 days are counted
--     again, a few a minute. The numbers beside a filter choice can be up to 6 hours old in the day; filtering
--     itself always reads the customers as they are now.
--   * The two one-off cleanup jobs (customer-std-cross-reproject, customer-std-remarks-off), which stop by
--     themselves when done, run every 10 minutes instead of every minute.
--   * The history of background job runs (cron.job_run_details) keeps 7 days, trimmed every hour.
--   * The customer jobs switched off during the 14 December incident are switched on again by name
--     (not the AI worker, which calls a paid provider).

-- 1. Filter lists ------------------------------------------------------------------------------------
create or replace function public.customer_table_values_pass() returns jsonb
language plpgsql security definer set search_path = ''
as $function$
declare v_quiet boolean := customer.quiet_hours(); v_until timestamptz := clock_timestamp() + interval '30 seconds';
  v_max integer; r record; n integer := 0;
begin
  if not pg_try_advisory_xact_lock(520, 1) then return jsonb_build_object('skipped', 'running'); end if;
  if pg_is_in_recovery() or current_setting('default_transaction_read_only') = 'on' then return jsonb_build_object('skipped', 'read-only'); end if;
  -- Someone waiting for a list comes first; at night lists not counted for 3 days are counted too.
  v_max := case when v_quiet then 6 else 2 end;
  for r in
    select t.id as tenant_id, fc.key
      from public.tenants t
      cross join customer.field_catalog fc
      left join customer.table_value_fields s on s.tenant_id = t.id and s.field_key = fc.key
     where fc.data_type in ('text', 'list') and fc.filterable
       and exists (select 1 from customer.clients c where c.tenant_id = t.id)
       and (s.refreshed_at is null
            or (s.wanted_at > s.refreshed_at)
            or (v_quiet and s.refreshed_at < now() - interval '3 days'))
     order by (s.wanted_at is not null and (s.refreshed_at is null or s.wanted_at > s.refreshed_at)) desc,
              s.refreshed_at nulls first, fc.key
     limit v_max
  loop
    exit when clock_timestamp() > v_until or (not v_quiet and customer.app_busy(3));
    perform customer.refresh_table_values(r.tenant_id, r.key);
    n := n + 1;
  end loop;
  return jsonb_build_object('fields', n);
end $function$;
revoke all on function public.customer_table_values_pass() from public, anon, authenticated;
grant execute on function public.customer_table_values_pass() to service_role;

-- Opening a filter list asks for fresh counts only when they are more than 6 hours old.
do $patch$
declare body text; n integer;
  old_text constant text := $o$if s.refreshed_at < now() - interval '60 minutes' then$o$;
  new_text constant text := $n$if s.refreshed_at < now() - interval '6 hours' then$n$;
begin
  body := replace(pg_get_functiondef('public.customer_table_values(text,text,text)'::regprocedure), E'\r', '');
  n := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception '0550: expected 1 match in customer_table_values, found %', n; end if;
  execute replace(body, old_text, new_text);
end $patch$;

-- 2. Job run history: 7 days, trimmed in small pieces --------------------------------------------------
create function public.customer_trim_job_history() returns integer
language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  if to_regclass('cron.job_run_details') is null then return 0; end if;
  delete from cron.job_run_details where runid in (
    select runid from cron.job_run_details where end_time < now() - interval '7 days' order by runid limit 50000);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.customer_trim_job_history() from public, anon, authenticated;

-- 3. Schedules ----------------------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.alter_job(jobid, schedule := '*/10 * * * *') from cron.job
     where jobname in ('customer-std-cross-reproject', 'customer-std-remarks-off');
    perform cron.unschedule(jobid) from cron.job where jobname = 'customer-job-history-trim';
    perform cron.schedule('customer-job-history-trim', '23 * * * *', $j$set statement_timeout = '50s'; select public.customer_trim_job_history();$j$);
    -- Switched off by the owner during the 14 December incident; safe again from here.
    -- (The AI worker, customer-std-ai-worker, is not switched here: it calls a paid provider.)
    perform cron.alter_job(jobid, active := true) from cron.job
     where not active and jobname in ('customer-export-members-purge', 'customer-history-retention', 'customer-name-tidy',
       'customer-place-enrich', 'customer-review-checks', 'customer-rule-review', 'customer-search-index', 'customer-search-words',
       'customer-standards-jobs', 'customer-standards-recount', 'customer-standards-rules', 'customer-standards-stats',
       'customer-standards-stats-nightly', 'customer-std-ai-prepare', 'customer-std-cross-reproject', 'customer-std-remarks-off',
       'customer-table-rebuild', 'customer-table-values', 'customer-verify');
  end if;
end $$;
