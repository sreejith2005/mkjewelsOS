-- 0573: the New Walk-in dialer finds clients from the first digit (owner brief 2026-12-15, sent again 2026-12-16).
--
-- The shared customer search answers part of a number only from five digits, and the 91 in front counts as two, so
-- the dialer could show matches only from the third digit typed. No other read answers fewer.
--   * "+91" and one to nine digits, as the dialer asks, is the start of a mobile: one of the customer's numbers must
--     start with it. Before, the digits could also be in the middle of a number, which the dialer had to drop again.
--   * The client list then also says which of the customer's numbers matched (masked like every number).
-- Two functions; no table, index, permission or data changes. Any other search is read as before.
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  -- A Windows checkout may have CRLF line ends.
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0573: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

select pg_temp.swap('customer.search_client_ids(text,text[],boolean)', $a$  if v_q = '' then return null; end if;
$a$, $b$  if v_q = '' then return null; end if;
  -- 0573: the start of a mobile, as the New Walk-in dialer asks it.
  if v_q ~ '^\+91[0-9]{1,9}$' then
    select coalesce(array_agg(distinct p.client_id), '{}') into v_ids from customer.client_phones p
     where p.tenant_id = v_tenant and p.phone like substr(v_q, 2) || '%';
    return v_ids;
  end if;
$b$);
select pg_temp.swap('public.customer_list__unmasked(jsonb,integer,integer)', $a$           'segment', p.segment, 'lifecycle_stage', p.lifecycle_stage,$a$,
  $b$           'matched_phone', case when v_q ~ '^\+91[0-9]{1,9}$' then (select ph.phone from customer.client_phones ph where ph.client_id = p.id and ph.phone like substr(v_q, 2) || '%' order by ph.kind = 'primary' desc, ph.phone limit 1) end,
           'segment', p.segment, 'lifecycle_stage', p.lifecycle_stage,$b$);

notify pgrst, 'reload schema';
