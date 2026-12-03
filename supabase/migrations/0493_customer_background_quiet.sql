-- 0493: Background clean-up never slows the Client database: the parts 0491/0492 did not cover.
--
-- Owner, 2026-12-03: "canceling statement due to statement timeout ... in the
-- main client database itself. i dont want any such error anywhere in the crm
-- section." pg_stat_statements the same day: customer_refresh_std_stats 55 s
-- on average (up to 396 s) every 15 minutes, besides the per-minute jobs that
-- 0491 (short passes, yield to any request, one maintenance job at a time) and
-- 0492 (faster single-value recount) already fixed.
--
-- 1. The 15-minute full recount of a field (std_field_stats and every spelling
--    of the field) ran for every field that had any fix applied since the
--    last count; with rule fixes applied all day that was nearly every field,
--    every time. Outside 23:00-07:00 India time it now runs only for a field
--    never counted (per-spelling counts stay current all day through the
--    small recount, std_dirty); at night it catches up, up to 4 minutes a
--    round. It yields to any request between fields and shares 0491's
--    one-maintenance-job-at-a-time lock.
-- 2. Applying fixes and the small recount also stop between steps, not only
--    at their start, as soon as a request is running.
-- 3. One index on the parts of comma-separated answers holding a comma (Beverage, categories,
--    Occupation ...): finding the answers of one spelling no longer reads the
--    whole field, when applying a fix or recounting a spelling (0492 covered
--    single-value fields only).

create function customer.quiet_hours() returns boolean
language sql stable set search_path = '' as $$
  select extract(hour from now() at time zone 'Asia/Kolkata') >= 23 or extract(hour from now() at time zone 'Asia/Kolkata') < 7;
$$;

-- The spellings of every comma-separated part of an answer, and of the whole answer, tagged with the field.
create function customer.std_part_keys(p_field text, p_value text) returns text[]
language sql immutable parallel safe set search_path = '' as $$
  select array(select distinct p_field || ':' || k from (
    select customer.std_key(p) as k from unnest(string_to_array(p_value, ',')) p
    union all select customer.std_key(p_value)) x where k is not null);
$$;
-- Only answers holding a comma: an answer without one is found by the existing
-- index on (field_key, std_key(value)). The first push of this file (owner,
-- 2026-12-03) indexed every answer and ran past the push's time limit; it
-- rolled back, nothing was applied. This index reads the table once too, so
-- the push may take a few minutes and briefly holds back new answers.
set local statement_timeout = '15min';
set local lock_timeout = '30s';
create index client_field_values_part_keys_idx on customer.client_field_values using gin (customer.std_part_keys(field_key, value))
  where value like '%,%';

create function customer._patch_0493(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0493: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;

-- 2. The index, used when applying a fix to a comma-separated field ...
select customer._patch_0493('customer.run_std_job_batch(uuid,integer)'::regprocedure,
  $o$       where v.field_key = j.field_key
         and exists (select 1 from unnest(string_to_array(v.value, ',')) p where customer.std_key(p) = j.input_key)$o$,
  $n$       where v.field_key = j.field_key
         and (customer.std_key(v.value) = j.input_key
              or (v.value like '%,%' and customer.std_part_keys(v.field_key, v.value) @> array[j.field_key || ':' || j.input_key]))
         and exists (select 1 from unnest(string_to_array(v.value, ',')) p where customer.std_key(p) = j.input_key)$n$, 1);
-- ... and when recounting one of its spellings.
select customer._patch_0493('customer.recount_std_value(text,text)'::regprocedure,
  $o$     where v.field_key = p_field and customer.std_key(coalesce(i.part, v.value)) = p_key;$o$,
  $n$     where v.field_key = p_field
       and (customer.std_key(v.value) = p_key
            or (v.value like '%,%' and customer.std_part_keys(v.field_key, v.value) @> array[p_field || ':' || p_key]))
       and customer.std_key(coalesce(i.part, v.value)) = p_key;$n$, 1);

-- 1. Every step checks whether people are using the app.
select customer._patch_0493('customer.process_std_jobs(integer)'::regprocedure,
  $o$    exit when clock_timestamp() >= v_until;
    select id into v_job$o$,
  $n$    exit when clock_timestamp() >= v_until or customer.app_busy(1);
    select id into v_job$n$, 1);
select customer._patch_0493('customer.recount_dirty_std_values(integer)'::regprocedure,
  $o$    exit when clock_timestamp() >= v_until;$o$,
  $n$    exit when clock_timestamp() >= v_until or customer.app_busy(1);$n$, 1);
drop function customer._patch_0493(regprocedure, text, text, integer);

-- Full recounts: by day only a field never counted; at night every changed field, for up to 4 minutes a round.
create or replace function customer.refresh_changed_std_stats() returns integer
language plpgsql security definer set search_path = '' as $$
declare f text; n integer := 0; v_quiet boolean := customer.quiet_hours(); v_until timestamptz := clock_timestamp() + interval '4 minutes';
begin
  for f in
    select c.key from customer.field_catalog c
      left join customer.std_field_stats s on s.field_key = c.key
     where c.policy <> 'none'
       and (s.refreshed_at is null
            or (v_quiet and exists (select 1 from customer.std_jobs j where j.field_key = c.key and j.finished_at > s.refreshed_at)))
     order by s.refreshed_at nulls first
  loop
    exit when clock_timestamp() >= v_until or customer.app_busy(1);
    perform customer.refresh_std_stats(f);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.customer_refresh_std_stats() returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if customer.app_busy(1) then return 0; end if;
  -- One maintenance job at a time (0491).
  if not pg_try_advisory_xact_lock(491, 1) then return 0; end if;
  return customer.refresh_changed_std_stats();
end $$;

revoke all on function customer.quiet_hours(), customer.std_part_keys(text, text) from public, anon, authenticated;
