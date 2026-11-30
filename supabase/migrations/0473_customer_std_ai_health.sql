-- 0473: the AI clean-up watches its providers and explains every problem.
--
-- Owner, 2026-11-30 18:18: batches kept failing with "anthropic: 400
-- invalid_request_error; openai 429" - "i dont want to keep on getting new
-- errors and keep on pushing new prs to fix them". A provider that refuses
-- (out of credit, a refused key or model) refused again every minute, and a
-- rate limit was retried at once, so each minute claimed a batch that failed.
--
-- Now:
--   * customer.std_ai_errors keeps every provider problem of the last 7 days
--     (when, which provider, what kind, the provider's own short message).
--   * customer.std_ai_settings.providers holds each provider's state:
--       credit / key / model -> set aside until the owner presses Resume
--         ("Clean up all fields with AI" again), after adding credit or
--         fixing the key or the model name;
--       rate / busy -> waits, 2 minutes, doubling up to an hour while it
--         keeps happening;
--       three unreadable or other failures in 15 minutes -> waits 10 minutes.
--     A later success clears it. The worker asks only usable providers and
--     claims nothing when none is usable, so no batch fails for that.
--   * Progress returns both, for the page's "AI providers" and "Recent
--     problems" with plain explanations.

create table customer.std_ai_errors (
  id bigserial primary key,
  at timestamptz not null default now(),
  provider text not null,
  kind text not null,
  status integer,
  message text,
  run_id uuid
);
create index std_ai_errors_at_idx on customer.std_ai_errors (at desc);
alter table customer.std_ai_errors enable row level security;
revoke all on customer.std_ai_errors from public, anon, authenticated;
grant all on customer.std_ai_errors to service_role;

alter table customer.std_ai_settings add column providers jsonb not null default '{}';

-- The worker reports every failure (and a success after one).
create function public.customer_std_ai_report(p_provider text, p_kind text, p_status integer default null, p_message text default null, p_run uuid default null)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '30s' as $$
declare v_old jsonb; v_state jsonb; v_wait integer; v_recent integer; v_provider text := left(coalesce(p_provider, 'unknown'), 20);
begin
  select providers -> v_provider into v_old from customer.std_ai_settings where id;
  if p_kind = 'ok' then
    update customer.std_ai_settings set providers = providers - v_provider where id;
    return jsonb_build_object('provider', v_provider, 'state', null);
  end if;
  insert into customer.std_ai_errors (provider, kind, status, message, run_id)
  values (v_provider, left(coalesce(p_kind, 'other'), 20), p_status, left(p_message, 300), p_run);
  delete from customer.std_ai_errors where at < now() - interval '7 days';

  if p_kind in ('credit', 'key', 'model') then
    v_state := jsonb_build_object('kind', p_kind, 'message', left(p_message, 300), 'since', now(), 'until', null);
  elsif p_kind in ('rate', 'busy') then
    v_wait := case when v_old ->> 'kind' in ('rate', 'busy') and (v_old ->> 'until')::timestamptz > now() - interval '30 minutes'
                   then least(coalesce((v_old ->> 'wait_minutes')::integer, 2) * 2, 60) else 2 end;
    v_state := jsonb_build_object('kind', p_kind, 'message', left(p_message, 300), 'since', coalesce(v_old ->> 'since', now()::text),
                                  'until', now() + make_interval(mins => v_wait), 'wait_minutes', v_wait);
  else
    v_recent := (select count(*) from customer.std_ai_errors e where e.provider = v_provider and e.kind = p_kind and e.at > now() - interval '15 minutes');
    if v_recent >= 3 then
      v_state := jsonb_build_object('kind', p_kind, 'message', left(p_message, 300), 'since', now(), 'until', now() + interval '10 minutes', 'wait_minutes', 10);
    end if;
  end if;
  if v_state is not null then
    update customer.std_ai_settings set providers = providers || jsonb_build_object(v_provider, v_state) where id;
  end if;
  return jsonb_build_object('provider', v_provider, 'state', v_state);
end $$;
revoke all on function public.customer_std_ai_report(text, text, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.customer_std_ai_report(text, text, integer, text, uuid) to service_role;

create function public.customer_std_ai_health() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('enabled', enabled, 'providers', providers) from customer.std_ai_settings where id;
$$;
revoke all on function public.customer_std_ai_health() from public, anon, authenticated;
grant execute on function public.customer_std_ai_health() to service_role;

create function customer._patch_0473(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0473: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;
-- Resume: providers set aside get another chance.
select customer._patch_0473('public.customer_std_ai_auto(boolean)'::regprocedure,
  $o$started_at = now(), paused_by = null, paused_at = null where id;$o$,
  $n$started_at = now(), paused_by = null, paused_at = null, providers = '{}' where id;$n$, 1);
-- Progress: providers and recent problems.
select customer._patch_0473('public.customer_std_ai_progress(text)'::regprocedure,
  $o$    'recent_failed', ($o$,
  $n$    'providers', v_set.providers,
    'problems', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'provider', e.provider, 'kind', e.kind, 'status', e.status, 'message', e.message)
                                          order by e.at desc), '[]')
                   from (select * from customer.std_ai_errors where at > now() - interval '24 hours' order by at desc limit 10) e),
    'recent_failed', ($n$, 1);
drop function customer._patch_0473(regprocedure, text, text, integer);
