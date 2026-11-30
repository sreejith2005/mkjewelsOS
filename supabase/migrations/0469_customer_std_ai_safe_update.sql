-- 0469: "Clean up all fields with AI" and Pause work again.
--
-- Owner, 2026-11-30 17:14: pressing the button showed "UPDATE requires a
-- WHERE clause". The API's safe-update guard refuses an UPDATE without a
-- WHERE, and the one-row settings table was updated without one (0467).
-- Every update of customer.std_ai_settings now names its row.

create function customer._patch_0469(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0469: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;
select customer._patch_0469('public.customer_std_ai_auto(boolean)'::regprocedure,
  $o$started_at = now(), paused_by = null, paused_at = null;$o$,
  $n$started_at = now(), paused_by = null, paused_at = null where id;$n$, 1);
select customer._patch_0469('public.customer_std_ai_auto(boolean)'::regprocedure,
  $o$set enabled = false, paused_by = v_actor, paused_at = now();$o$,
  $n$set enabled = false, paused_by = v_actor, paused_at = now() where id;$n$, 1);
select customer._patch_0469('customer.std_ai_prepare()'::regprocedure,
  $o$    update customer.std_ai_settings set enqueue_requested = false;$o$,
  $n$    update customer.std_ai_settings set enqueue_requested = false where id;$n$, 1);
select customer._patch_0469('customer.std_ai_prepare()'::regprocedure,
  $o$    'customers_waiting', (select count(*) from customer.place_queue));$o$,
  $n$    'customers_waiting', (select count(*) from customer.place_queue))
   where id;$n$, 1);
drop function customer._patch_0469(regprocedure, text, text, integer);
