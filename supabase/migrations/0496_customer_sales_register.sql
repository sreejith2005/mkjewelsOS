-- 0496: the sales register and SCOT tabs of "DATA FOR SREEJIT S DATA".
--
-- Owner, 2026-12-03: "all this data is very important. so you need to properly
-- import it." Each sales row is one item sold: TAG NO. is the item's tag,
-- PARTICULARS the product, SALE DATE the purchase date, SALS MAN the
-- salesperson. Live tabs: 01-04-2026 TO 31-03-2027, SCOT, A-01-04-2026 TO
-- 31-03-2027, A-SCOT; the others are read once. The A- tabs are Ahmedabad's,
-- the others Mumbai's.
--
-- Read-only probes, 2026-12-03 (01-12-2020 TO 14-01-2024 and SCOT):
--   sales: TAG NO. 40,264 filled, 31,818 distinct (a tag is not unique: read by
--   row number); PARTICULARS 116 distinct; SALE DATE always dd/mm/yyyy;
--   MOBILE 37,884 ten-digit, 139 twelve-digit, 390 a single digit (no number);
--   SALS MAN 49 distinct.
--   SCOT: TYPE OF CLIENT SILVER 6,645 / GOLD 1,789 / DIAMOND 236 / LEAD 218 /
--   ROCKET 123; CONTACT NUMBER 8,452 filled, all distinct; SALES PERSON 50.
--
-- Sales rows:
-- * The customer is found or created by MOBILE, as everywhere (one number is
--   one client within the franchise). A row with no usable number joins the
--   other rows of the same tab and name, never a customer elsewhere.
-- * One purchase per customer and sale date (a visit with several items):
--   an interaction "purchase" (channel software, in person, successful), with
--   each item as a product bought (product_code = TAG NO., product_category =
--   PARTICULARS). The customer becomes a buyer, with first and latest
--   purchase dates from these sales.
-- * SALS MAN fills Salesperson and PARTICULARS fills Bought categories, both
--   cleaned by the rules (salespeople are linked to Users, 0487).
-- * Edited or deleted rows of a live tab: the item moves with the row, a
--   purchase left without items is archived, a removed row takes its item.
-- * The real source shown is "Sales register" (ranked with the billing
--   software, above every other sheet).
-- SCOT rows: the existing SCOT importer, which also reads this layout:
--   SALES PERSON fills Salesperson; TYPE OF CLIENT fills the ticket size,
--   except LEAD (not a ticket size; such a row does not make a buyer).

create function customer._patch_0496(p_function regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql as $$
declare body text; found integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> p_expected then
    raise exception '0496: expected % match(es) of "%" in %, found %', p_expected, left(p_old, 80), p_function, found;
  end if;
  execute replace(body, p_old, p_new);
end $$;

-- ---------------------------------------------------------------------------
-- Sources and tabs
-- ---------------------------------------------------------------------------
insert into customer.sources (source, source_rank, label) values
  ('sales_mumbai_2020_2024', 5, 'Sales register'), ('sales_mumbai_2024_2025', 5, 'Sales register'),
  ('sales_mumbai_2025_2026', 5, 'Sales register'), ('sales_mumbai_2026_2027', 5, 'Sales register'),
  ('sales_ahd_2023_2024', 5, 'Sales register'), ('sales_ahd_2024_2025', 5, 'Sales register'),
  ('sales_ahd_2025_2026', 5, 'Sales register'), ('sales_ahd_2026_2027', 5, 'Sales register'),
  ('scot_mumbai', 4, 'SCOT client list'), ('scot_ahd', 4, 'SCOT client list')
on conflict (source) do nothing;

alter table customer.source_tables drop constraint source_tables_importer_check;
alter table customer.source_tables add constraint source_tables_importer_check
  check (importer in ('runo', 'runo_call_log', 'enquiry_fms', 'walkin', 'walkin_family', 'referral', 'not_bought_fms', 'references_calling',
                      'order_fms', 'repair_fms', 'zoho', 'exhibition', 'exhibition_old', 'customer_data', 'master_sheet',
                      'wrong_number', 'dont_contact', 'buyer_list', 'scot', 'chirayu_app', 'account_list', 'referral_list', 'contact_list',
                      'buyer_soft', 'sales_register'));

insert into customer.source_tables (source, table_name, label, importer, one_time, scheduled, franchise_code)
select x.source, 'sheet_' || x.source, x.label, x.importer, x.one_time, true,
       (select code from public.franchise_groups where lower(btrim(name)) = x.franchise order by created_at limit 1)
  from (values
    ('sales_mumbai_2020_2024', 'Sales register: 01-12-2020 TO 14-01-2024', 'sales_register', true, 'mumbai'),
    ('sales_mumbai_2024_2025', 'Sales register: 15-01-2024 TO 31-03-2025', 'sales_register', true, 'mumbai'),
    ('sales_mumbai_2025_2026', 'Sales register: 01-04-2025 TO 31-03-2026', 'sales_register', true, 'mumbai'),
    ('sales_mumbai_2026_2027', 'Sales register: 01-04-2026 TO 31-03-2027', 'sales_register', false, 'mumbai'),
    ('scot_mumbai', 'SCOT client list', 'scot', false, 'mumbai'),
    ('sales_ahd_2023_2024', 'Sales register: A-01-04-2023 TO 31-03-2024', 'sales_register', true, 'ahmedabad'),
    ('sales_ahd_2024_2025', 'Sales register: A-01-04-2024 TO 31-03-2025', 'sales_register', true, 'ahmedabad'),
    ('sales_ahd_2025_2026', 'Sales register: A-01-04-2025 TO 31-03-2026', 'sales_register', true, 'ahmedabad'),
    ('sales_ahd_2026_2027', 'Sales register: A-01-04-2026 TO 31-03-2027', 'sales_register', false, 'ahmedabad'),
    ('scot_ahd', 'SCOT client list (Ahmedabad)', 'scot', false, 'ahmedabad')) as x(source, label, importer, one_time, franchise);

-- Each tab must land in its franchise: stop rather than file it nowhere.
do $$
begin
  if exists (select 1 from public.franchise_groups)
     and exists (select 1 from customer.source_tables where source in ('sales_mumbai_2020_2024', 'sales_ahd_2023_2024', 'scot_mumbai', 'scot_ahd') and franchise_code is null) then
    raise exception '0496: the Mumbai or Ahmedabad franchise was not found by name';
  end if;
end $$;

-- An item belongs to the sheet row it came from, so an edited or removed row takes it along.
alter table customer.interaction_products add column source_row uuid references customer.ingest_rows(id) on delete set null;
create index interaction_products_source_row_idx on customer.interaction_products (source_row) where source_row is not null;

-- ---------------------------------------------------------------------------
-- Sales rows
-- ---------------------------------------------------------------------------
create function customer.apply_sales_register_row(p_ingest_row_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_row customer.ingest_rows; p jsonb; v_tenant uuid; v_changed timestamptz; v_at timestamptz; v_client uuid; v_interaction uuid;
  v_phone text; v_name text; v_tag text; v_product text; v_salesman text; v_ref text; v_day date; v_old uuid;
begin
  select * into v_row from customer.ingest_rows where id = p_ingest_row_id for update;
  if v_row.id is null or not exists (select 1 from customer.source_tables where source = v_row.source and importer = 'sales_register') then
    raise exception 'Sales register row not found' using errcode = '22023';
  end if;
  v_tenant := v_row.tenant_id;
  if v_row.attempts > 0 then v_changed := v_row.updated_at; end if;
  p := customer.row_values(v_row.payload);
  v_tag := customer.sheet_value(coalesce(p ->> 'TAG NO.', p ->> 'TAG NO'));
  v_product := customer.sheet_value(p ->> 'PARTICULARS');
  v_name := customer.sheet_value(p ->> 'CUSTOMER');
  v_salesman := customer.sheet_value(coalesce(p ->> 'SALS MAN', p ->> 'SALES MAN', p ->> 'SALESMAN'));
  if upper(coalesce(v_tag, '')) in ('TAG NO.', 'TAG NO') then raise exception 'Header row inside the data' using errcode = '22023'; end if;
  v_phone := customer.sheet_value(p ->> 'MOBILE');
  if regexp_replace(coalesce(v_phone, ''), '\D', '', 'g') !~ '\d{10}' then v_phone := null; end if;
  -- The purchase date (dd/mm/yyyy). A sale without one is not guessed.
  v_at := customer.parse_date_ordered(p ->> 'SALE DATE', 'dmy');
  if v_at is null then raise exception 'No sale date' using errcode = '22023'; end if;
  v_day := (v_at at time zone 'Asia/Kolkata')::date;
  -- Shown at midday of the sale date, so the day never shifts.
  v_at := (v_day + time '12:00') at time zone 'Asia/Kolkata';
  if v_phone is null and v_name is null then raise exception 'No customer name or mobile' using errcode = '22023'; end if;

  -- With no usable number, rows of the same tab and name are one customer.
  v_ref := case when v_phone is null then v_row.source || ':name:' || customer.name_key(v_name) end;
  perform set_config('customer.current_origin', 'Sales register', true);
  v_client := customer.resolve_client(v_tenant, v_phone, v_name, v_row.source, v_at, null, null, v_ref, v_row.id);

  -- One purchase per customer and day from this tab.
  select id into v_interaction from customer.interactions
   where client_id = v_client and source = v_row.source and external_ref = v_row.source || ':' || v_day and archived_at is null
   order by created_at limit 1;
  if v_interaction is null then
    insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, outcome, result, successful,
                                       staff_name, source, external_ref, source_row, origin)
    values (v_tenant, v_client, v_at, 'software', 'in_person', 'purchase', 'Bought', 'positive', true,
            v_salesman, v_row.source, v_row.source || ':' || v_day, v_row.id, 'Sales register')
    returning id into v_interaction;
  else
    update customer.interactions set staff_name = coalesce(staff_name, v_salesman) where id = v_interaction;
  end if;

  -- The item, once: an edited row replaces what it brought before.
  delete from customer.interaction_products where source_row = v_row.id;
  if v_tag is not null or v_product is not null then
    insert into customer.interaction_products (tenant_id, interaction_id, client_id, product_code, product_category, interest, source_row)
    values (v_tenant, v_interaction, v_client, v_tag, v_product, 'bought', v_row.id);
  end if;

  -- A row that moved to another customer or day leaves an empty purchase behind: archived.
  v_old := v_row.interaction_id;
  if v_old is not null and v_old <> v_interaction
     and not exists (select 1 from customer.interaction_products where interaction_id = v_old)
     and not exists (select 1 from customer.ingest_rows where interaction_id = v_old and id <> v_row.id and status <> 'removed') then
    update customer.interactions set archived_at = now(), archive_reason = 'removed_from_sheet' where id = v_old and archived_at is null;
  end if;

  perform customer.set_source_field(v_client, 'salesperson', v_salesman, v_row.source, v_at, v_changed, v_interaction);
  perform customer.set_source_field(v_client, 'bought_categories', v_product, v_row.source, v_at, v_changed, v_interaction);

  perform customer.refresh_client_stats(v_client);
  if v_old is not null and v_old <> v_interaction then
    perform customer.refresh_client_stats(c) from customer.interactions i, lateral (select i.client_id as c) x where i.id = v_old and i.client_id <> v_client;
  end if;
  perform set_config('customer.current_origin', '', true);
  update customer.ingest_rows
     set status = 'applied', reject_reason = null, removed_at = null, client_id = v_client, interaction_id = v_interaction,
         applied_at = now(), updated_at = now(), attempts = attempts + 1
   where id = v_row.id;
  return v_interaction;
end $$;
revoke all on function customer.apply_sales_register_row(uuid) from public, anon, authenticated;

select customer._patch_0496('public.customer_ingest_apply(text,integer)'::regprocedure,
  $o$        when 'account_list' then perform customer.apply_account_list_row(r.id);$o$,
  $n$        when 'account_list' then perform customer.apply_account_list_row(r.id);
        when 'sales_register' then perform customer.apply_sales_register_row(r.id);$n$, 1);

-- A row removed from a live tab takes its item; its purchase is archived once it has no items left.
select customer._patch_0496('customer.remove_source_row(uuid)'::regprocedure,
  $o$  update customer.ingest_rows set status = 'removed', removed_at = now(), updated_at = now() where id = v_row.id;$o$,
  $n$  update customer.ingest_rows set status = 'removed', removed_at = now(), updated_at = now() where id = v_row.id;
  delete from customer.interaction_products where source_row = v_row.id;$n$, 1);

-- ---------------------------------------------------------------------------
-- SCOT: this layout's columns
-- ---------------------------------------------------------------------------
select customer._patch_0496('customer.apply_centralized_list_row(uuid)'::regprocedure,
  $o$      ('scot', 'Sales Person', 'salesperson'),$o$,
  $n$      ('scot', 'Sales Person', 'salesperson'), ('scot', 'SALES PERSON', 'salesperson'), ('scot', 'TYPE OF CLIENT', 'client_category'),$n$, 1);
select customer._patch_0496('customer.apply_centralized_list_row(uuid)'::regprocedure,
  $o$    if v_importer = 'buyer_soft' and f.field_key = 'client_category' and upper(coalesce(v_value, '')) = 'LEAD' then v_value := null; end if;$o$,
  $n$    if v_importer in ('buyer_soft', 'scot') and f.field_key = 'client_category' and upper(coalesce(v_value, '')) = 'LEAD' then v_value := null; end if;$n$, 1);

drop function customer._patch_0496(regprocedure, text, text, integer);
