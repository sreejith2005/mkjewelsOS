-- 0542: universal search reads every sheet column (owner 2026-12-12: "search anything across the entire data").
--
-- 0541 left sheet columns holding names, numbers, ids, dates and amounts out of the
-- sheet-row words. Now every column of every original sheet row is searched, except
-- the purely technical ones (call recordings, links, internal row and call ids).
-- Numbers stay searchable as written, and a value that reads as a phone number also
-- carries its normalised form, so a spouse's or other contact's number written in a
-- sheet is found: when a typed number is no customer's own number, the search looks
-- for it in every fact. Customers with sheet rows are rebuilt by the minute job.

create or replace function customer.search_sheet_text(p jsonb) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select left(string_agg(btrim(e.value) || coalesce(' ' || customer.normalize_phone(e.value), ''), ' | ' order by e.key), 4000)
    from jsonb_each_text(coalesce(p, '{}'::jsonb)) e
   where nullif(btrim(e.value), '') is not null
     and e.key !~* '(recording|url|link|call ?id|unique id|^id$|row key|fingerprint)'
     and btrim(e.value) !~* '^https?://';
$$;

do $$
declare v_def text; v_old text; v_new text;
begin
  select pg_get_functiondef('customer.search_client_ids(text, text[], boolean)'::regprocedure) into v_def;
  v_old := $o$  if cardinality(v_ids) > 0 or customer.search_is_lookup(v_q) then return v_ids; end if;$o$;
  v_new := $n$  if cardinality(v_ids) > 0 then return v_ids; end if;
  -- 0542: a number that is no customer's own number is looked for in every fact (a spouse's or other contact's number in a sheet).
  if v_phone is not null then
    select coalesce(array_agg(distinct f.client_id), '{}') into v_ids from customer.search_facts f
     where f.words @@ to_tsquery('simple', v_phone) and (p_scopes is null or f.scope = any (p_scopes));
    return v_ids;
  end if;
  if customer.search_is_lookup(v_q) then return v_ids; end if;$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0542: search_client_ids lookup block not found once'; end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- Rebuild every customer who has a sheet row.
insert into customer.search_queue (client_id)
select distinct r.client_id from customer.ingest_rows r
  join customer.clients_all c on c.id = r.client_id and c.archived_at is null and c.merged_into_client_id is null
 where r.client_id is not null and r.removed_at is null
on conflict (client_id) do nothing;

-- "Why it matched" shows the matching column of a sheet row whatever its name (technical columns aside).
do $$
declare v_def text; v_old text; v_new text;
begin
  select pg_get_functiondef('public.customer_search_why(text, text[], jsonb, boolean)'::regprocedure) into v_def;
  v_old := $o$e.key !~* '(phone|mobile|number|whatsapp|e-?mail|name|id$)'$o$;
  v_new := $n$e.key !~* '(recording|url|link|call ?id|unique id|^id$)'$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '0542: customer_search_why column filter not found once'; end if;
  execute replace(v_def, v_old, v_new);
end $$;
