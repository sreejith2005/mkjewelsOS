-- 0531 Trusted sheets: the preview never waits, and choosing several tabs
-- (owner, 2026-12-10: "i am getting the request took too long error and also
-- i am not able to click on trust sheet").
--
-- Cause: the background job (customer-verify) holds the preview row it is
-- counting for the whole minute it runs, and the page asked for the preview
-- again every 5 seconds with an UPDATE of that row, so the request waited
-- behind the job until the 8-second limit ("The request took too long"); the
-- page then stopped asking, so the preview never showed as ready and
-- "Trust this sheet" stayed disabled.
--
--   * customer_trusted_source_preview only writes when no count is running or
--     waiting for that tab; otherwise it just reads (reads never wait). The
--     page now asks once and then re-reads the list.
--   * customer_trusted_source_set / _remove give up after 5 seconds of waiting
--     with "The sheet is being worked on in the background; try again in a
--     minute." instead of the general timeout.
--   * The background job counts previews someone is waiting for first, with up
--     to 25 seconds of its own (MASTER DATABASE, 61k rows: about 5 seconds), then
--     applies and withdraws as before.

create or replace function public.customer_trusted_source_preview(p_source text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_tenant uuid; p customer.trusted_source_previews;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.trusted_sources')) then
    raise exception 'Only a Super Admin can choose trusted sheets' using errcode = '42501';
  end if;
  if not exists (select 1 from customer.source_tables where source = p_source) then raise exception 'Sheet not found' using errcode = 'P0002'; end if;
  v_tenant := public.current_tenant_id();
  select * into p from customer.trusted_source_previews where tenant_id = v_tenant and source = p_source;
  if p.source is null then
    insert into customer.trusted_source_previews (tenant_id, source, wanted_at) values (v_tenant, p_source, now()) on conflict do nothing;
  elsif p.counted_at is not null and p.counted_at >= p.wanted_at and p.counted_at < now() - interval '10 minutes' then
    -- Counted, but more than 10 minutes ago: count again. Never waits for the background job.
    perform set_config('lock_timeout', '2s', true);
    begin
      update customer.trusted_source_previews set wanted_at = now() where tenant_id = v_tenant and source = p_source;
    exception when lock_not_available then null;
    end;
  end if;
  -- Counting or waiting: nothing to write.
  return (select jsonb_build_object('wanted_at', x.wanted_at, 'counted_at', x.counted_at, 'rows_seen', x.rows_seen,
                                    'ready', x.counted_at is not null and x.counted_at >= x.wanted_at, 'result', x.result)
            from customer.trusted_source_previews x where x.tenant_id = v_tenant and x.source = p_source);
end $$;

-- Changing a designation waits at most 5 seconds for the background job.
do $$
declare body text; f text;
  v_old text := $o$  v_tenant := public.current_tenant_id();
  select * into v_me from public.current_profile();$o$;
  v_new text := $n$  v_tenant := public.current_tenant_id();
  select * into v_me from public.current_profile();
  -- 0531: never wait long behind the background job.
  perform set_config('lock_timeout', '5s', true);$n$;
begin
  foreach f in array array['public.customer_trusted_source_set(text,text[],text,text)', 'public.customer_trusted_source_remove(text,text)'] loop
    body := replace(pg_get_functiondef(f::regprocedure), E'\r', '');
    if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then raise exception '0531: % has changed', f; end if;
    body := replace(body, v_old, v_new);
    -- A lock wait that runs out says what is happening.
    body := regexp_replace(body, E'\nend \\$function\\$\\s*$',
      E'\nexception when lock_not_available then\n  raise exception ''The sheet is being worked on in the background; try again in a minute.'' using errcode = ''55P03'';\nend $function$');
    if body !~ 'lock_not_available' then raise exception '0531: could not add the wait message to %', f; end if;
    execute body;
  end loop;
end $$;

create or replace function public.customer_verify_pass() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_until timestamptz;
  v_busy boolean; v_batch integer; r record; n integer; v_done jsonb := '{}'::jsonb; v_finished boolean;
begin
  if not pg_try_advisory_xact_lock(527, 0) then return jsonb_build_object('skipped', 'running'); end if;
  v_busy := customer.app_busy(3) or (not customer.quiet_hours() and customer.app_in_use());
  v_batch := case when v_busy then 1000 else 5000 end;

  -- Changed rows of trusted sheets first: they are few.
  n := customer.trust_queue_batch(2000);
  v_done := v_done || jsonb_build_object('changed_rows', n);

  -- Previews someone is waiting for: up to 25 seconds, whether the app is in use or not (a person is waiting).
  v_until := clock_timestamp() + interval '25 seconds';
  for r in select tenant_id, source from customer.trusted_source_previews
            where counted_at is null or counted_at < wanted_at order by wanted_at loop
    loop
      exit when clock_timestamp() > v_until;
      v_finished := customer.trust_preview_batch(r.tenant_id, r.source, 5000);
      exit when v_finished;
    end loop;
  end loop;

  -- Withdrawals, then applying, oldest designation first. While the app is in use: small batches, about 10 seconds.
  v_until := clock_timestamp() + case when v_busy then interval '10 seconds' else interval '25 seconds' end;
  for r in select id from customer.trusted_sources where removed_at is not null and withdrawn_done_at is null order by removed_at loop
    loop
      exit when clock_timestamp() > v_until;
      n := customer.trust_withdraw_batch(r.id, v_batch);
      v_done := v_done || jsonb_build_object('withdrawn', coalesce((v_done ->> 'withdrawn')::integer, 0) + n);
      exit when n < v_batch;
    end loop;
  end loop;
  for r in select id from customer.trusted_sources where removed_at is null and applied_done_at is null order by marked_at loop
    loop
      exit when clock_timestamp() > v_until;
      n := customer.trust_apply_batch(r.id, v_batch);
      v_done := v_done || jsonb_build_object('applied_rows', coalesce((v_done ->> 'applied_rows')::integer, 0) + n);
      exit when n < v_batch;
    end loop;
  end loop;

  -- Rows per sheet: never counted first; the rest daily, only while the app is quiet.
  for r in select t.id as tenant_id, st.source
             from public.tenants t cross join customer.source_tables st
             left join customer.source_row_stats s on s.tenant_id = t.id and s.source = st.source
            where exists (select 1 from customer.clients c where c.tenant_id = t.id)
              and (s.counted_at is null or (not v_busy and s.counted_at < now() - interval '1 day'))
            order by s.counted_at nulls first loop
    exit when clock_timestamp() > v_until;
    perform customer.count_source_rows(r.tenant_id, r.source);
  end loop;
  return v_done;
end $$;
revoke all on function public.customer_verify_pass() from public, anon, authenticated;
grant execute on function public.customer_verify_pass() to service_role;
