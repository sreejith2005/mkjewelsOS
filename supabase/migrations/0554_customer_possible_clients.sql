-- 0554: possible clients (owner 2026-12-14).
--
-- About 13,900 people are in the billing software's account list without an invoice on file. The owner:
-- they are not leads, "if it was written as buyer they are probably buyers", but the director has not
-- accepted them as clients. So:
--   * A possible client is someone not a client (no purchase in the sales register, 0501) who was marked
--     a buyer somewhere else: the billing software account list, BUYER / NON BUYER SOFT, the master
--     database's buyer column, buyer lists or a purchase recorded in JewelOS (clients.buyer_marks, 0501).
--     The app shows them as "Possible client" instead of "Lead"; nothing about the customer changes.
--   * The Clients filter of the customer list shows clients and possible clients; with "Billing clients
--     only" (clients_only) it shows clients alone. The Leads filter leaves possible clients out, and now
--     also includes customers marked "non-buyer" (it counted them but did not show them).
--   * The list's counts say how many possible clients there are.

do $patch$
declare body text; n integer;
  old_text constant text := $o$       and (not (f ? 'segment') or c.segment = f ->> 'segment')$o$;
  new_text constant text := $n$       and (not (f ? 'segment') or case
             -- 0554: Clients include possible clients unless only billing clients are asked for.
             when f ->> 'segment' = 'buyer' then c.segment = 'buyer'
                  or (not coalesce((f ->> 'clients_only')::boolean, false) and coalesce(cardinality(c.buyer_marks), 0) > 0)
             when f ->> 'segment' = 'possible' then c.segment is distinct from 'buyer' and coalesce(cardinality(c.buyer_marks), 0) > 0
             -- Leads: every non-client without a buyer mark ("lead" and "non-buyer" alike).
             when f ->> 'segment' in ('lead', 'non-buyer') then c.segment is distinct from 'buyer' and coalesce(cardinality(c.buyer_marks), 0) = 0
             else c.segment = f ->> 'segment' end)$n$;
begin
  body := replace(pg_get_functiondef('public.customer_list(jsonb,integer,integer)'::regprocedure), E'\r', '');
  n := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception '0554: expected 1 match in customer_list, found %', n; end if;
  execute replace(body, old_text, new_text);
end $patch$;

do $patch$
declare body text; n integer;
  old1 constant text := $o$    select city, community, coalesce(first_origin, first_source) as first_source, segment, data_problems as problems, data_review as review, verify_status as verify
      from customer.clients$o$;
  new1 constant text := $n$    select city, community, coalesce(first_origin, first_source) as first_source, segment, data_problems as problems, data_review as review, verify_status as verify,
           (segment is distinct from 'buyer' and coalesce(cardinality(buyer_marks), 0) > 0) as possible
      from customer.clients$n$;
  old2 constant text := $o$    'total', (select count(*) from customer_list_base),$o$;
  new2 constant text := $n$    'total', (select count(*) from customer_list_base),
    -- 0554: non-clients marked a buyer elsewhere (in the Lead count of 'segments' too).
    'possible_clients', (select count(*) from customer_list_base where possible and (problems = '{}' or review = 'main')),$n$;
begin
  body := replace(pg_get_functiondef('public.customer_list_filters(text)'::regprocedure), E'\r', '');
  n := (length(body) - length(replace(body, old1, ''))) / length(old1);
  if n <> 1 then raise exception '0554: expected 1 base select in customer_list_filters, found %', n; end if;
  n := (length(body) - length(replace(body, old2, ''))) / length(old2);
  if n <> 1 then raise exception '0554: expected 1 total in customer_list_filters, found %', n; end if;
  execute replace(replace(body, old1, new1), old2, new2);
end $patch$;

-- The Customer table's "Client or lead" column (and its filter values) says "Possible client" too.
update customer.field_catalog
   set expr = $e$case when c.segment = 'buyer' then 'Client' when coalesce(cardinality(c.buyer_marks), 0) > 0 then 'Possible client' else 'Lead' end$e$
 where key = 'segment' and expr = $e$case when c.segment = 'buyer' then 'Client' else 'Lead' end$e$;
-- Its value counts are counted again at the next run of the filter-list job.
update customer.table_value_fields set wanted_at = now() where field_key = 'segment';
