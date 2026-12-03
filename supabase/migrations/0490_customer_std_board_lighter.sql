-- 0490: The one-page Clean up table asks the database less (owner, 2026-12-03:
-- "canceling statement due to statement timeout" in the app).
--
-- The page loaded three things every 20 seconds: the table, the AI progress
-- and the whole rules overview of 0482 (per-field examples), only to read
-- whether rule fixes apply by themselves. The table now carries that switch
-- itself, so the page drops the overview call; it also refreshes once a
-- minute, not while the browser tab is hidden, and approves in smaller groups.

do $$
declare body text;
  v_old text := $o$      'total', (select count(*) from shown),$o$;
  v_new text := $n$      'rules_auto', (select rules_auto from customer.std_ai_settings),
      'total', (select count(*) from shown),$n$;
begin
  body := replace(pg_get_functiondef('public.customer_std_board(text,text,text,integer)'::regprocedure), E'\r', '');
  if position(v_old in body) = 0 then raise exception '0490: customer_std_board has changed'; end if;
  execute replace(body, v_old, v_new);
end $$;
