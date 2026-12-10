-- 0525: Review duplicates opens at once, and the customer background work
-- stays out of the way while people use the app (owner, 2026-12-10: timeouts
-- in Table view and Review duplicates; "i want everything to be
-- instantaneous").
--
-- Measured on a copy the size of production (140,000 customers, 59,000 open
-- review items), nobody else on the database:
--   * Review duplicates, One number different names: 4.1 s; Same name: 1.3 s.
--     Every opening worked out the merged-into customer and the name sort key
--     of all 59,000 open items, sorted them all, then showed 25.
-- From production's pg_stat_statements (owner, 2026-12-10): the background
-- keeps the database busy all day. Every minute or two, jobs wake up the
-- moment no request is running at that instant (customer.app_busy looks only
-- at that instant) and then run for seconds to minutes, so the requests that
-- arrive next wait behind them: customer_std_ai_prepare (counts every 10
-- minutes, up to 50 s, even while the AI is paused), customer_table_values_pass
-- (lists every 30 minutes), the clean-up passes.
--
-- 1. Review duplicates: each item keeps its name sort key (sort_key, set when
--    the item is made), an index reads the open items of a list in that order,
--    and a page reads only its 25 items; the total counts the index. The
--    Possibly same person list shows the first 300.
-- 2. customer.app_in_use(): a request is running now, or the app made one in
--    the last 2 minutes. Work that can wait (AI counts, filter lists, name
--    tidy and the leftover one-time passes) waits for it, or for the night
--    (23:00 - 07:00 India time). New answers are still read and cleaned as
--    they come in.
-- 3. Customer table: the answers table only when needed, a page sorts only
--    what it shows, and Next / Previous reuse the count.

-- ---------------------------------------------------------------------------
-- 1. Review duplicates
-- ---------------------------------------------------------------------------
alter table customer.identity_review add column sort_key text;
comment on column customer.identity_review.sort_key is
  'Migration 0525: the name sort key of the first customer when the item was made (the lists are read in this order through an index).';

create function customer.identity_review_sort_key() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.sort_key is null then
    new.sort_key := coalesce((select customer.name_key(c.primary_name) from customer.clients c where c.id = new.client_a), '');
  end if;
  return new;
end $$;
create trigger identity_review_sort_key before insert on customer.identity_review
  for each row execute function customer.identity_review_sort_key();

update customer.identity_review r set sort_key = coalesce(customer.name_key(c.primary_name), '')
  from customer.clients c where c.id = r.client_a and r.status = 'open';
update customer.identity_review set sort_key = '' where sort_key is null and status = 'open';

create index identity_review_open_list_idx on customer.identity_review (tenant_id, reason, sort_key, created_at, id) where status = 'open';

create or replace function public.customer_review_queue(p_kind text, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = 'public' as $$
declare v_tenant uuid; v_reason text; v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('customers.review_duplicates') then
    raise exception 'Section access denied' using errcode = '42501';
  end if;
  v_reason := case p_kind when 'same_name' then 'same_name_check' when 'shared_phone' then 'shared_phone_check' end;
  if v_reason is null then raise exception 'Unknown review kind' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  return (
    with page as (
      -- Read in index order; a same-name pair whose two customers were merged since is skipped as it is met.
      select r.* from customer.identity_review r
       where r.tenant_id = v_tenant and r.status = 'open' and r.reason = v_reason
         and (v_reason = 'shared_phone_check' or customer.current_client(r.client_a) is distinct from customer.current_client(r.client_b))
       order by r.sort_key, r.created_at, r.id
       limit 25 offset v_offset
    )
    select jsonb_build_object(
      'total', (select count(*) from customer.identity_review r where r.tenant_id = v_tenant and r.status = 'open' and r.reason = v_reason),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'id', p.id, 'kind', p_kind, 'note', p.outcome, 'created_at', p.created_at, 'other_name', p.other_name,
          'a', customer.review_side(customer.current_client(p.client_a), null),
          'b', case when p.client_b is not null then customer.review_side(customer.current_client(p.client_b), null) end,
          'other_name_rows', case when v_reason = 'shared_phone_check' then
            (select count(*) from customer.ingest_rows ir where ir.client_id = p.client_a and ir.status <> 'removed'
               and exists (select 1 from jsonb_each_text(ir.payload) e where customer.name_key(e.value) = customer.name_key(p.other_name))) end,
          'linking_rows', null) order by p.sort_key, p.created_at, p.id) from page p), '[]'::jsonb)));
end $$;

do $$
declare body text;
  v_old text := $o$         where r.tenant_id = v_tenant and r.status = 'open' and r.reason in ('possible_same_person', 'joined_check')
           and (r.reason = 'joined_check' or customer.current_client(r.client_a) is distinct from customer.current_client(r.client_b))
      ) t), '[]'::jsonb);$o$;
  v_new text := $n$         where r.tenant_id = v_tenant and r.status = 'open' and r.reason in ('possible_same_person', 'joined_check')
           and (r.reason = 'joined_check' or customer.current_client(r.client_a) is distinct from customer.current_client(r.client_b))
         -- 0525: the first 300 (joined ones first).
         order by case when r.reason = 'joined_check' then 0 else 1 end, r.created_at
         limit 300
      ) t), '[]'::jsonb);$n$;
begin
  body := replace(pg_get_functiondef('public.customer_review_list()'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0525: customer_review_list has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- ---------------------------------------------------------------------------
-- 2. Background work waits while the app is in use
-- ---------------------------------------------------------------------------
-- A request is running now, or the app (PostgREST's "authenticator" sessions) made one in the last 2 minutes.
create function customer.app_in_use() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from pg_catalog.pg_stat_activity a
                  where a.usename = 'authenticator' and a.pid <> pg_catalog.pg_backend_pid()
                    and (a.state = 'active' or a.state_change > now() - interval '2 minutes'));
$$;
revoke all on function customer.app_in_use() from public, anon, authenticated;

-- Counts for the clean-up page: only at night, when asked for, or while the AI is running.
do $$
declare body text;
  v_old text := $o$     and (v_set.counted_at > now() - interval '10 minutes' or customer.app_busy()) then$o$;
  v_new text := $n$     and (v_set.counted_at > now() - interval '10 minutes' or customer.app_busy()
          -- 0525: by day, while the app is in use and no AI run is going, the counts wait (at most 6 hours).
          or (not customer.quiet_hours() and customer.app_in_use() and v_set.counted_at > now() - interval '6 hours'
              and not exists (select 1 from customer.std_ai_runs x where x.finished_at is null))) then$n$;
begin
  body := replace(pg_get_functiondef('customer.std_ai_prepare()'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0525: std_ai_prepare has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- Filter lists: by day only a list never counted or opened when old; the rest at night or when the app is idle.
do $$
declare body text;
  v_old text := $o$  v_busy := customer.app_busy(3);$o$;
  v_new text := $n$  v_busy := customer.app_busy(3) or (not customer.quiet_hours() and customer.app_in_use());$n$;
begin
  body := replace(pg_get_functiondef('public.customer_table_values_pass()'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0525: customer_table_values_pass has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;

-- The name tidy and the leftover one-time passes wait while the app is in use (by day).
do $$
declare f text; body text;
begin
  foreach f in array array['public.customer_name_tidy_pass()', 'public.customer_std_remarks_off_pass()', 'public.customer_std_cross_reproject_pass()'] loop
    continue when to_regprocedure(f) is null;
    body := replace(pg_get_functiondef(f::regprocedure), E'\r', '');
    if body !~ 'customer\.app_busy\(1?\)' then raise exception '0525: % has changed', f; end if;
    execute regexp_replace(body, 'customer\.app_busy\((1?)\)', '(customer.app_busy(\1) or (not customer.quiet_hours() and customer.app_in_use()))');
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Customer table: less work per page
--    * the answers table is joined only when a filter or the sort uses it;
--    * a page sorts only what it shows (the row number is given after the
--      limit, so the database keeps the top rows instead of sorting all);
--    * Next / Previous reuse the count of the same filters from the last 10
--      minutes instead of counting every customer again
--      (customer.table_count_cache).
-- ---------------------------------------------------------------------------
create table customer.table_count_cache (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  where_key text not null,
  total bigint not null,
  counted_at timestamptz not null default now(),
  primary key (tenant_id, where_key)
);
comment on table customer.table_count_cache is 'Migration 0525: the count of the Customer table for one set of filters, reused by the next pages for 10 minutes.';
alter table customer.table_count_cache enable row level security;
revoke all on customer.table_count_cache from public, anon, authenticated;
grant all on customer.table_count_cache to service_role;

do $$
declare body text; k integer;
  v_patches text[][] := array[
    [$o$ STABLE SECURITY DEFINER$o$, $n$ VOLATILE SECURITY DEFINER$n$],
    [$o$  execute format('select count(*) from customer.clients c left join customer.client_answers a on a.client_id = c.id where %s', v_where) into v_total;$o$,
     $n$  -- 0525: the next pages reuse the count of the same filters (10 minutes); the answers are joined only when needed.
  if v_offset > 0 then
    select x.total into v_total from customer.table_count_cache x
     where x.tenant_id = public.current_tenant_id() and x.where_key = md5(v_where) and x.counted_at > now() - interval '10 minutes';
  end if;
  if v_total is null then
    execute format('select count(*) from customer.clients c %s where %s',
                   case when v_where ~ '\ma\.' then 'left join customer.client_answers a on a.client_id = c.id' else '' end, v_where) into v_total;
    insert into customer.table_count_cache (tenant_id, where_key, total) values (public.current_tenant_id(), md5(v_where), v_total)
    on conflict (tenant_id, where_key) do update set total = excluded.total, counted_at = now();
    delete from customer.table_count_cache where counted_at < now() - interval '1 day';
  end if;$n$],
    [$o$    || ' from (select c.id, row_number() over (order by %s) as n from customer.clients c left join customer.client_answers a on a.client_id = c.id'
    || '        where %s order by %s limit %s offset %s) p'$o$,
     $n$    || ' from (select s.id, row_number() over () as n from (select c.id from customer.clients c %s'
    || '        where %s order by %s limit %s offset %s) s) p'$n$],
    [$o$    left(v_select, length(v_select) - 2), v_order, v_where, v_order, v_limit, v_offset) into v_rows;$o$,
     $n$    left(v_select, length(v_select) - 2),
    case when v_where ~ '\ma\.' or v_order ~ '\ma\.' then 'left join customer.client_answers a on a.client_id = c.id' else '' end,
    v_where, v_order, v_limit, v_offset) into v_rows;$n$]];
begin
  body := replace(pg_get_functiondef('public.customer_table(jsonb)'::regprocedure), E'\r', '');
  for k in 1 .. array_length(v_patches, 1) loop
    if (length(body) - length(replace(body, v_patches[k][1], ''))) / length(v_patches[k][1]) <> 1 then
      raise exception '0525: customer_table has changed (patch %)', k;
    end if;
    body := replace(body, v_patches[k][1], v_patches[k][2]);
  end loop;
  execute body;
end $$;
