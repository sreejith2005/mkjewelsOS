-- 0549: the customer search background jobs do bounded work (production outage, 12 December 2026).
--
-- What happened: the word recount (customer-search-words, every 15 minutes when due) counted every word of
-- the whole search index in one statement. After 0544 asked for a recount, each run sorted more than the
-- free disk could hold; the disk filled, the database went read-only and then shut down, at 5:42, 5:55 and
-- 6:10 pm, each a few minutes after a run. The index job (every minute) built up to 35 seconds of batches
-- in one transaction; a run that hit its time limit threw all of it away and left the work to the next run.
--
-- Now:
--   * The index job builds one batch per run (200 customers, smaller after a slow batch), so every batch
--     is kept as soon as it is done and no run comes near its time limit.
--   * The word recount never counts the whole index at once: each run counts the words of the next 1,000
--     customers into a side table and keeps that; when every customer is counted the counts replace the old
--     ones (only the words whose count changed are written). A recount starts at most once a day.
--   * Both jobs stop by themselves while the database is read-only or recovering, and a switch pauses them:
--       update customer.search_state set paused = true;   -- and false to resume
--   * Nothing here reads or changes customer records; search keeps answering throughout.

alter table customer.search_state
  add column paused boolean not null default false,
  add column batch_size integer not null default 200 check (batch_size between 1 and 500),
  add column recount_cursor uuid,
  add column recount_started_at timestamptz,
  add column recount_clients integer not null default 0;

-- Counts of the recount under way; they replace customer.search_words when it ends.
create table customer.search_words_next (word text primary key, n integer not null);
alter table customer.search_words_next enable row level security;
revoke all on customer.search_words_next from public, anon, authenticated;

-- Whether background search work may run now.
create function customer.search_jobs_may_run() returns boolean
language sql stable security definer set search_path = ''
as $$
  select not pg_is_in_recovery()
     and current_setting('default_transaction_read_only') = 'off'
     and current_setting('transaction_read_only') = 'off'
     and not coalesce((select paused from customer.search_state), false)
$$;
revoke all on function customer.search_jobs_may_run() from public, anon, authenticated;

-- 1. The index job: one batch per run ----------------------------------------------------------
create or replace function public.customer_search_index_pass() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_ids uuid[]; v_started timestamptz := clock_timestamp(); v_left integer; v_size integer; v_took interval;
begin
  if not customer.search_jobs_may_run() then return jsonb_build_object('skipped', 'paused or read-only'); end if;
  if not pg_try_advisory_xact_lock(hashtext('customer_search_index_pass')) then return jsonb_build_object('skipped', 'busy'); end if;
  perform set_config('lock_timeout', '2s', true);
  select batch_size into v_size from customer.search_state;
  select array_agg(client_id) into v_ids
    from (select client_id from customer.search_queue order by queued_at limit v_size for update skip locked) q;
  if v_ids is not null then perform customer.search_build(v_ids); end if;
  v_took := clock_timestamp() - v_started;
  select count(*) into v_left from customer.search_queue;
  -- A slow batch halves the next one; quick ones let it grow back.
  update customer.search_state
     set last_pass_at = now(), last_pass_clients = coalesce(cardinality(v_ids), 0), last_error = null,
         batch_size = case when v_took > interval '15 seconds' then greatest(10, batch_size / 2)
                           when v_took < interval '4 seconds' and v_ids is not null and cardinality(v_ids) = batch_size then least(200, batch_size + 20)
                           else batch_size end,
         backfill_done_at = case when backfill_started_at is not null and backfill_done_at is null and v_left = 0 then now() else backfill_done_at end;
  return jsonb_build_object('done', coalesce(cardinality(v_ids), 0), 'left', v_left, 'seconds', round(extract(epoch from v_took)::numeric, 1));
exception when others then
  update customer.search_state set last_error = left(sqlerrm, 300), last_pass_at = now(), batch_size = greatest(10, batch_size / 2);
  return jsonb_build_object('error', sqlerrm);
end $$;
revoke all on function public.customer_search_index_pass() from public, anon, authenticated;

-- 2. The word recount, a slice per run ---------------------------------------------------------------
create or replace function public.customer_search_words_refresh() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare s customer.search_state; v_ids uuid[]; v_n integer;
begin
  if not customer.search_jobs_may_run() then return jsonb_build_object('skipped', 'paused or read-only'); end if;
  if not pg_try_advisory_xact_lock(hashtext('customer_search_words_refresh')) then return jsonb_build_object('skipped', 'busy'); end if;
  select * into s from customer.search_state for update;

  if s.recount_started_at is null then
    -- A recount is due once a day, or when none was ever finished; not while the first build is under way.
    if (s.backfill_started_at is not null and s.backfill_done_at is null)
       or (s.words_built_at is not null and s.words_built_at > now() - interval '1 day') then
      return jsonb_build_object('skipped', 'fresh');
    end if;
    truncate customer.search_words_next;
    update customer.search_state set recount_started_at = now(), recount_cursor = '00000000-0000-0000-0000-000000000000', recount_clients = 0;
    return jsonb_build_object('started', true);
  end if;

  -- The next slice of customers shown by default (the counts the suggestions show).
  select array_agg(id order by id) into v_ids from (
    select c.id from customer.clients_all c
     where c.id > s.recount_cursor and c.book = 'main' and c.archived_at is null and c.merged_into_client_id is null
     order by c.id limit 1000) x;

  if v_ids is not null then
    insert into customer.search_words_next (word, n)
    select w, count(distinct f.client_id)
      from customer.search_facts_all f
      join customer.clients_all c on c.id = f.client_id and customer.data_problem_shown(c.data_problems, c.data_review, false),
           unnest(tsvector_to_array(f.words)) w
     where f.client_id = any (v_ids) and f.book = 'main' and f.field_key is distinct from 'name'
       and length(w) between 2 and 40 and w !~ '^[0-9]{6,}$'
     group by w
    on conflict (word) do update set n = customer.search_words_next.n + excluded.n;
    update customer.search_state set recount_cursor = v_ids[cardinality(v_ids)], recount_clients = recount_clients + cardinality(v_ids);
    return jsonb_build_object('counted', cardinality(v_ids), 'so_far', s.recount_clients + cardinality(v_ids));
  end if;

  -- Every customer counted: the new counts take over; only changed words are written.
  update customer.search_words w set n = coalesce(x.n, 0)
    from (select sw.word, nx.n from customer.search_words sw left join customer.search_words_next nx on nx.word = sw.word) x
   where w.word = x.word and w.n is distinct from coalesce(x.n, 0);
  insert into customer.search_words (word, n) select word, n from customer.search_words_next on conflict (word) do nothing;
  get diagnostics v_n = row_count;
  truncate customer.search_words_next;
  -- A PIN code belongs to the town at least half of its customers (5 or more) live in (a small table).
  delete from customer.search_pin_places;
  insert into customer.search_pin_places (pincode, value_id, customers, share)
  select pincode, value_id, n, share from (
    select x.pincode, customer.ref_by_code(x.code) as value_id, x.n, x.n::numeric / sum(x.n) over (partition by x.pincode) as share,
           row_number() over (partition by x.pincode order by x.n desc) as rk
      from (select btrim(c.pincode) as pincode, code, count(*) as n
              from customer.clients_all c, unnest(customer.search_codes(c.std_codes -> 'city')) code
             where c.book = 'main' and c.archived_at is null and c.merged_into_client_id is null and btrim(c.pincode) ~ '^[1-9][0-9]{5}$'
             group by 1, 2) x) t
   where rk = 1 and n >= 5 and share >= 0.5 and value_id is not null;
  update customer.search_state set words_built_at = now(), recount_started_at = null, recount_cursor = null;
  return jsonb_build_object('finished', true, 'new_words', v_n, 'clients', s.recount_clients);
end $$;
revoke all on function public.customer_search_words_refresh() from public, anon, authenticated;

-- The old all-at-once recount now only asks for a recount; the slices do the work.
create or replace function public.customer_search_words_rebuild() returns integer
language plpgsql security definer set search_path = ''
as $$
begin
  update customer.search_state set words_built_at = null where recount_started_at is null;
  return 0;
end $$;
revoke all on function public.customer_search_words_rebuild() from public, anon, authenticated;

-- 3. Schedules: a slice every minute, each kept on its own; short time limits.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('customer-search-index', 'customer-search-words');
    perform cron.schedule('customer-search-index', '* * * * *', $j$set statement_timeout = '40s'; select public.customer_search_index_pass();$j$);
    perform cron.schedule('customer-search-words', '* * * * *', $j$set statement_timeout = '40s'; select public.customer_search_words_refresh();$j$);
  end if;
end $$;
