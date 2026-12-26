-- 0646: an export can say where the search was found (owner 2026-12-26): the same proof line as on screen, for every
-- client in the file. One function finds the proof; the screen asks for a page, an export for each batch of rows.
-- The history also gives a person their own reasons back, so a repeated export takes one press.
do $patch$
declare v text; w text;
begin
  v := pg_get_functiondef('public.customer_search_data_why__unmasked(jsonb, text[], jsonb)'::regprocedure);
  w := replace(v, 'FUNCTION public.customer_search_data_why__unmasked(p_terms jsonb, p_codes text[], p_scopes jsonb DEFAULT NULL::jsonb)',
                  'FUNCTION customer.search_data_proof(p_terms jsonb, p_codes text[], p_scopes jsonb, p_lines integer)');
  w := replace(w, $a$  if coalesce(cardinality(p_codes), 0) > 100 then raise exception 'Ask for up to 100 customers' using errcode = '22023'; end if;
$a$, '');
  w := replace(w, $a$v_limit := case when cardinality(p_codes) = 1 then 60 else 3 end;$a$, $b$v_limit := p_lines;$b$);
  if w !~ 'customer\.search_data_proof' or w ~ 'Ask for up to|cardinality\(p_codes\) = 1' then raise exception '0646: customer_search_data_why has changed; review the patch'; end if;
  execute w;

  v := pg_get_functiondef('public.customer_export_rows__unmasked(uuid, integer, integer)'::regprocedure);
  w := replace(v, $a$  return jsonb_build_object('rows', v_rows,$a$, $b$  return case when e.options ->> 'proof' = 'true' and customer.search_has_terms(e.request -> 'data') then jsonb_build_object('proof',
      customer.search_data_proof(e.request -> 'data', array(select x ->> 'client_code' from jsonb_array_elements(v_rows) x), e.request -> 'search_scopes', 1)) else '{}'::jsonb end
    || jsonb_build_object('rows', v_rows,$b$);
  if w = v then raise exception '0646: customer_export_rows has changed; review the patch'; end if;
  execute w;

  v := pg_get_functiondef('public.customer_export_history__unmasked(integer)'::regprocedure);
  w := replace(v, $a$'options', e.options) as x$a$, $b$'options', e.options,
             'reason', case when e.requested_by = (public.current_profile()).id then e.reason end) as x$b$);
  if w = v then raise exception '0646: customer_export_history has changed; review the patch'; end if;
  execute w;
end $patch$;

/** Why clients of a page (or one client) matched a data search: three lines each on a page, up to sixty for one. */
create or replace function public.customer_search_data_why__unmasked(p_terms jsonb, p_codes text[], p_scopes jsonb default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(cardinality(p_codes), 0) > 100 then raise exception 'Ask for up to 100 customers' using errcode = '22023'; end if;
  return customer.search_data_proof(p_terms, p_codes, p_scopes, case when cardinality(p_codes) = 1 then 60 else 3 end);
end $$;
revoke all on function customer.search_data_proof(jsonb, text[], jsonb, integer) from public, anon, authenticated;
