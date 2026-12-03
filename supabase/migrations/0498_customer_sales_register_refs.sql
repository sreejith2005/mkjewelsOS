-- 0498: sales register fixes after the first production run of 0496 (owner, 2026-12-03).
--
-- The first run set aside 14,575 rows of the two live sales tabs with
-- "duplicate key value violates unique constraint interactions_source_ref_idx":
-- a purchase was identified by tab and sale date only, so every other customer
-- buying on a day that already had a purchase in that tab collided with it
-- (interactions are unique per tenant, source and external_ref, 0406). And 134
-- rows with "interaction_products_once_idx": the same item (TAG NO. and
-- PARTICULARS) listed twice for one customer and day.
--
-- 1. A purchase is identified by tab, customer and sale date. Purchases made
--    by the first run are renamed to that form (they belong to the right
--    customer already).
-- 2. An item listed twice for the same purchase is one item; the second row
--    still applies (its customer, salesperson and product answers are kept).
-- 3. The set-aside rows go back to the queue and apply on the next sync run.

create function customer._patch_0498(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0498: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;

-- 1. Tab, customer and day.
select customer._patch_0498('customer.apply_sales_register_row(uuid)'::regprocedure,
  $o$external_ref = v_row.source || ':' || v_day and archived_at is null$o$,
  $n$external_ref = v_row.source || ':' || v_client || ':' || v_day and archived_at is null$n$, 1);
select customer._patch_0498('customer.apply_sales_register_row(uuid)'::regprocedure,
  $o$            v_salesman, v_row.source, v_row.source || ':' || v_day, v_row.id, 'Sales register')$o$,
  $n$            v_salesman, v_row.source, v_row.source || ':' || v_client || ':' || v_day, v_row.id, 'Sales register')$n$, 1);

-- 2. The same item twice is one item.
select customer._patch_0498('customer.apply_sales_register_row(uuid)'::regprocedure,
  $o$    values (v_tenant, v_interaction, v_client, v_tag, v_product, 'bought', v_row.id);$o$,
  $n$    values (v_tenant, v_interaction, v_client, v_tag, v_product, 'bought', v_row.id)
    on conflict (interaction_id, coalesce(product_code, ''), coalesce(product_category, '')) do nothing;$n$, 1);
drop function customer._patch_0498(regprocedure, text, text, integer);

-- Purchases of the first run: renamed to tab, customer and day.
update customer.interactions i
   set external_ref = i.source || ':' || i.client_id || ':' || substring(i.external_ref from '(\d{4}-\d{2}-\d{2})$')
  from customer.source_tables st
 where st.source = i.source and st.importer = 'sales_register'
   and i.external_ref ~ ('^' || i.source || ':\d{4}-\d{2}-\d{2}$');

-- 3. Back to the queue.
update customer.ingest_rows r
   set status = 'pending', reject_reason = null, updated_at = now()
  from customer.source_tables st
 where st.source = r.source and st.importer = 'sales_register' and r.status = 'rejected'
   and (r.reject_reason like '%interactions_source_ref_idx%' or r.reject_reason like '%interaction_products_once_idx%');
