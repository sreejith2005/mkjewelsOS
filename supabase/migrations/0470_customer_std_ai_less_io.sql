-- 0470: the clean-up's minute job recounts at most every 10 minutes.
--
-- Owner, 2026-11-30 17:32: Supabase warned the project was about to use up
-- its Disk IO budget. The first full pass (every answer of the newly cleaned
-- fields, every customer's PIN code and address) is one-off; on top of it,
-- customer.std_ai_prepare recounted the whole database for the progress page
-- every minute and re-checked every waiting suggestion. It now does that at
-- most every 10 minutes, or at once after "Clean up all fields with AI";
-- in between it only checks whether a refresh was asked for.

create function customer._patch_0470(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0470: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;
select customer._patch_0470('customer.std_ai_prepare()'::regprocedure,
  $o$  -- Suggestions that lose words, or whose spelling no longer exists: back to the AI.$o$,
  $n$  -- The rest (re-checks and the counts) at most every 10 minutes (0470).
  if not v_set.enqueue_requested and v_set.counted_at is not null and v_set.counted_at > now() - interval '10 minutes' then
    return jsonb_build_object('queued', n, 'rechecks', m, 'reread', v, 'counted', false);
  end if;

  -- Suggestions that lose words, or whose spelling no longer exists: back to the AI.$n$, 1);
drop function customer._patch_0470(regprocedure, text, text, integer);
