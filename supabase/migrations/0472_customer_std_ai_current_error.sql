-- 0472: the clean-up page shows a failure only while it is current.
--
-- Owner, 2026-11-30 17:56: after the fixes of 0471 the page still said "The
-- last batch failed (complete 57014)" and "(No usable answer from the AI)".
-- The warning showed any failed batch of the last hour, even when every batch
-- after it succeeded. It now shows the error only when the most recent batch
-- failed, with how many of the last 20 batches failed.

create function customer._patch_0472(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0472: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;
select customer._patch_0472('public.customer_std_ai_progress(text)'::regprocedure,
  $o$    'last_error', (select error from customer.std_ai_runs where mode = 'auto' and status = 'failed' and created_at > now() - interval '1 hour' order by created_at desc limit 1),$o$,
  $n$    'last_error', (select case when r.status = 'failed' then r.error end
                     from customer.std_ai_runs r where r.mode = 'auto' and r.status in ('done', 'failed') order by r.created_at desc limit 1),
    'recent_failed', (select count(*) filter (where t.status = 'failed') from (
                        select status from customer.std_ai_runs where mode = 'auto' and status in ('done', 'failed') order by created_at desc limit 20) t),$n$, 1);
drop function customer._patch_0472(regprocedure, text, text, integer);
