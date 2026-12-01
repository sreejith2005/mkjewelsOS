-- 0475: background clean-up work gives way to people using the app.
--
-- Owner, 2026-12-01 12:42: the Client database showed "canceling statement
-- due to statement timeout". pg_stat_statements: customer_process_std_jobs
-- (first reading of the newly cleaned fields, 12 jobs still open) took 24 s
-- every minute, customer_recount_dirty_std_values 28 s every 2 minutes and
-- customer_refresh_std_stats 21 s every 15 minutes, while the project's disk
-- IO budget was used up; the page's own calls (0.6-1.5 s on average) were
-- pushed past the 8 s limit.
--
-- Now each background job first asks customer.app_busy(): when 3 or more
-- other API requests are running it skips this round. Each also works for a
-- shorter time per round (reading 12 s, recount 20 s, places 15 s), and the
-- AI worker claims nothing while the app is busy. They run every minute
-- again (the owner had slowed three of them to every 5 minutes): together
-- they use at most about a third of a minute, and none while people are busy.

-- Is the app busy? Other API requests running right now (PostgREST's
-- connections log in as "authenticator"; cron and migrations do not).
create function customer.app_busy(p_threshold integer default 3) returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) >= p_threshold from pg_catalog.pg_stat_activity a
   where a.usename = 'authenticator' and a.state = 'active' and a.pid <> pg_catalog.pg_backend_pid()
     and a.query not ilike '%customer_std_ai_%';
$$;
revoke all on function customer.app_busy(integer) from public, anon, authenticated;

create or replace function public.customer_process_std_jobs() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if customer.app_busy() then return jsonb_build_object('skipped', 'app_busy'); end if;
  return customer.process_std_jobs(12);
end $$;

create or replace function public.customer_recount_dirty_std_values() returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if customer.app_busy() then return 0; end if;
  return customer.recount_dirty_std_values(20);
end $$;

create or replace function public.customer_refresh_std_stats() returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if customer.app_busy() then return 0; end if;
  return customer.refresh_changed_std_stats();
end $$;

create function customer._patch_0475(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0475: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;
select customer._patch_0475('public.customer_process_place_queue()'::regprocedure,
  $o$declare v_until timestamptz := clock_timestamp() + interval '30 seconds'; v_id uuid; n integer := 0; v_msg text;
begin$o$,
  $n$declare v_until timestamptz := clock_timestamp() + interval '15 seconds'; v_id uuid; n integer := 0; v_msg text;
begin
  if customer.app_busy() then return 0; end if;$n$, 1);
select customer._patch_0475('public.customer_std_ai_claim(integer)'::regprocedure,
  $o$  if not v_set.enabled then return jsonb_build_object('run_id', null, 'reason', 'paused'); end if;$o$,
  $n$  if not v_set.enabled then return jsonb_build_object('run_id', null, 'reason', 'paused'); end if;
  if customer.app_busy() then return jsonb_build_object('run_id', null, 'reason', 'app_busy'); end if;$n$, 1);
select customer._patch_0475('customer.std_ai_prepare()'::regprocedure,
  $o$  if not v_set.enqueue_requested and v_set.counted_at is not null and v_set.counted_at > now() - interval '10 minutes' then$o$,
  $n$  if not v_set.enqueue_requested and v_set.counted_at is not null
     and (v_set.counted_at > now() - interval '10 minutes' or customer.app_busy()) then$n$, 1);
drop function customer._patch_0475(regprocedure, text, text, integer);

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('customer-standards-jobs', '* * * * *', 'set statement_timeout = ''40s''; select public.customer_process_std_jobs();');
    perform cron.schedule('customer-standards-recount', '*/2 * * * *', 'set statement_timeout = ''60s''; select public.customer_recount_dirty_std_values();');
    perform cron.schedule('customer-place-enrich', '* * * * *', 'set statement_timeout = ''40s''; select public.customer_process_place_queue();');
    if exists (select 1 from cron.job where jobname = 'customer-std-ai-worker') then
      perform cron.alter_job((select jobid from cron.job where jobname = 'customer-std-ai-worker'), schedule := '* * * * *');
    end if;
  end if;
end $$;
