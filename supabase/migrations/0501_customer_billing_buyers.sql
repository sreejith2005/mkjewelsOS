-- 0501: a buyer is someone in the billing data. Every other "buyer" mark is kept and shown, second.
--
-- Owner, 2026-12-03: "we were considering the people inside this [BUYER / NON
-- BUYER SOFT, and MASTER DATABASE's BUYER / NON BUYER] as buyers. now i want to
-- remove this and only keep it as second priority ... i should still be able to
-- see clearly that it was marked as buyer in the sheet. instead ... the new
-- tabs ... are the real main software or billing data ... the people in this
-- list will be considered as the BUYERS ... most of these are billing phone
-- numbers so ideally map them." Answers the same day: SCOT counts too except
-- LEAD; purchases recorded in JewelOS (walk-in, video call, order) are second
-- priority like the sheet marks.
--
-- 1. A customer is a buyer when they have a purchase from the sales register
--    tabs (0496: Mumbai and Ahmedabad, every year), or a SCOT / A-SCOT row
--    whose TYPE OF CLIENT is not LEAD. First and latest purchase come from the
--    sales register only.
-- 2. Every other mark is kept and shown, not counted: clients.buyer_marks lists
--    where else the person was marked a buyer (BUYER / NON BUYER SOFT, the
--    centralized MASTER DATABASE's BUYER / NON BUYER, buyer lists, ticket sizes
--    of other sheets, the billing software account list, purchases recorded in
--    JewelOS). A lead with such marks gets the tag "Marked buyer elsewhere".
--    The sheets' own values (Buyer status, first and latest purchase as
--    written) stay on the customer page as before.
-- 3. Billing numbers are matched to customers by number, as every number is
--    (0496): a number already known joins its customer; a new one is a new
--    customer, first seen in the sales register.
-- 4. Every customer is worked out again once, here.

create function customer._patch_0501(p_function regprocedure, p_old text[], p_new text[]) returns void
language plpgsql as $$
declare body text; i integer;
begin
  body := replace(pg_get_functiondef(p_function), E'\r', '');
  for i in 1 .. cardinality(p_old) loop
    if (length(body) - length(replace(body, p_old[i], ''))) / length(p_old[i]) <> 1 then
      raise exception '0501: expected one match of "%" in %', left(p_old[i], 80), p_function;
    end if;
    body := replace(body, p_old[i], p_new[i]);
  end loop;
  -- All changes of one function at once: it is checked as a whole.
  execute body;
end $$;

alter table customer.clients add column buyer_marks text[];
comment on column customer.clients.buyer_marks is 'Migration 0501: where else (not the billing data) this person was marked a buyer. Shown, never counted.';

-- The tabs that decide (0496).
create function customer.is_billing_source(p_source text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from customer.source_tables where source = p_source and importer = 'sales_register');
$$;
create function customer.is_buyer_list_source(p_source text) returns boolean
language sql immutable set search_path = '' as $$ select p_source in ('scot_mumbai', 'scot_ahd') $$;

-- Where else a person was marked a buyer, in words.
create function customer.client_buyer_marks(p_client_id uuid) returns text[]
language sql stable set search_path = '' as $$
  select array_agg(distinct m order by m) from (
    select case v.source
             when 'master_buyer_soft' then 'BUYER / NON BUYER SOFT'
             when 'master_sheet' then 'MASTER DATABASE (BUYER / NON BUYER)'
             when 'master_old_final' then 'ALL OLD FINAL DATA (BUYER / NON BUYER)'
             when 'master_no_name' then 'NO NAME (BUYER / NON BUYER)'
             when 'master_no_number' then 'NO NUMBER (BUYER / NON BUYER)'
             when 'master_bangalore_buyers' then 'BANGALORE BUYER LIST'
             else coalesce(s.label, v.source) || ' (buyer status)' end as m
      from customer.client_field_values v left join customer.sources s on s.source = v.source
     where v.client_id = p_client_id and v.field_key = 'buyer_status' and upper(btrim(v.value)) in ('BOUGHT', 'BUYER')
    union all
    select case when v.field_key = 'software_group' then 'Billing software account list'
                else 'Ticket size in ' || coalesce(s.label, v.source) end
      from customer.client_field_values v left join customer.sources s on s.source = v.source
     where v.client_id = p_client_id and v.field_key in ('client_category', 'software_group')
       and not customer.is_buyer_list_source(v.source)
    union all
    select 'Purchase recorded in JewelOS'
      from customer.interactions i
     where i.client_id = p_client_id and i.archived_at is null and not customer.is_billing_source(i.source)
       and (i.purpose = 'purchase' or lower(coalesce(i.outcome, '')) in ('visited - bought', 'video call - bought'))
  ) x;
$$;

-- 1. Who is a buyer, and the purchase dates.
select customer._patch_0501('customer.refresh_client_stats(uuid)'::regprocedure,
  array[
    $o$declare s record; f record; v_marked boolean; v_soft text; v_soft_first date; v_soft_last date;$o$,
    $o$  -- A sheet that says in so many words that the person bought.
  v_marked := exists (select 1 from customer.client_field_values
                       where client_id = p_client_id and ((field_key = 'buyer_status' and upper(btrim(value)) in ('BOUGHT', 'BUYER')) or field_key in ('client_category', 'software_group')));
  -- BUYER / NON BUYER SOFT is the main word on buyer or not (migration 0450).
  select upper(btrim(value)) into v_soft from customer.client_field_values
   where client_id = p_client_id and source = 'master_buyer_soft' and field_key = 'buyer_status'
   order by observed_at desc, created_at desc limit 1;
  if v_soft in ('BUYER', 'NON BUYER') then v_marked := v_soft = 'BUYER'; end if;
  select min(value::date) filter (where field_key = 'first_purchase_date'), max(value::date) filter (where field_key = 'recent_purchase_date')
    into v_soft_first, v_soft_last
    from customer.client_field_values
   where client_id = p_client_id and source = 'master_buyer_soft' and field_key in ('first_purchase_date', 'recent_purchase_date')
     and value ~ '^\d{4}-\d{2}-\d{2}$';$o$,
    $o$         first_purchase_at = case when v_marked or s.first_purchase is not null
                                  then least(s.first_purchase, v_soft_first::timestamptz) end,
         last_purchase_at = case when v_marked or s.last_purchase is not null
                                 then greatest(s.last_purchase, v_soft_last::timestamptz) end,
         segment = case when s.last_purchase is not null or v_marked then 'buyer' else 'lead' end$o$],
  array[
    $n$declare s record; f record; v_marked boolean; b record;$n$,
    $n$  -- The billing data decides (migration 0501): a sales register purchase, or a SCOT row that is not LEAD.
  select min(occurred_at) as first_purchase, max(occurred_at) as last_purchase into b
    from customer.interactions
   where client_id = p_client_id and archived_at is null and purpose = 'purchase' and customer.is_billing_source(source);
  v_marked := b.last_purchase is not null
           or exists (select 1 from customer.client_field_values
                       where client_id = p_client_id and field_key = 'client_category' and customer.is_buyer_list_source(source));$n$,
    $n$         first_purchase_at = b.first_purchase,
         last_purchase_at = b.last_purchase,
         segment = case when v_marked then 'buyer' else 'lead' end,
         buyer_marks = customer.client_buyer_marks(p_client_id)$n$]);

-- 2. The tag for a lead marked a buyer elsewhere.
select customer._patch_0501('customer.client_tags(uuid)'::regprocedure,
  array[
    $o$    case when c.archive_reason = 'do_not_contact' then 'do_not_contact' end,$o$],
  array[
    $n$    case when c.archive_reason = 'do_not_contact' then 'do_not_contact' end,
    case when c.segment is distinct from 'buyer' and cardinality(c.buyer_marks) > 0 then 'marked_buyer' end,$n$]);


drop function customer._patch_0501(regprocedure, text[], text[]);

-- The table: purchase dates say they are the billing data's, and "Marked as buyer in" can be shown and filtered.
update customer.field_catalog set label = 'First purchase (billing)' where key = 'first_purchase_at';
update customer.field_catalog set label = 'Last purchase (billing)' where key = 'last_purchase_at';
insert into customer.field_catalog (key, label, card, data_type, kind, expr, sort_order, filterable, sortable) values
  ('buyer_marks', 'Marked as buyer in', 'Visits and purchases', 'text', 'computed', 'array_to_string(c.buyer_marks, '', '')', 42, true, true)
on conflict (key) do nothing;

-- 4. Everyone, once.
set local statement_timeout = '30min';
create temp table b0501 on commit drop as
select c.id,
       p.first_purchase, p.last_purchase,
       (p.last_purchase is not null or l.client_id is not null) as buyer
  from customer.clients c
  left join (select client_id, min(occurred_at) as first_purchase, max(occurred_at) as last_purchase
               from customer.interactions
              where archived_at is null and purpose = 'purchase' and customer.is_billing_source(source)
              group by client_id) p on p.client_id = c.id
  left join (select distinct client_id from customer.client_field_values
              where field_key = 'client_category' and customer.is_buyer_list_source(source)) l on l.client_id = c.id
 where c.merged_into_client_id is null;
create temp table changed0501 on commit drop as
with u as (
  update customer.clients c
     set first_purchase_at = b.first_purchase,
         last_purchase_at = b.last_purchase,
         segment = case when b.buyer then 'buyer' else 'lead' end,
         buyer_marks = customer.client_buyer_marks(c.id)
    from b0501 b
   where c.id = b.id
     and (c.first_purchase_at is distinct from b.first_purchase or c.last_purchase_at is distinct from b.last_purchase
          or c.segment is distinct from case when b.buyer then 'buyer' else 'lead' end
          or c.buyer_marks is distinct from customer.client_buyer_marks(c.id))
  returning c.id)
select id from u;
-- Data problems depend on buyer or not (0451): worked out again where that changed.
update customer.clients c set data_problems = x.problems
  from (select ch.id, customer.client_data_problems(ch.id) as problems from changed0501 ch) x
 where c.id = x.id and c.data_problems is distinct from x.problems;

revoke all on function customer.is_billing_source(text), customer.is_buyer_list_source(text), customer.client_buyer_marks(uuid) from public, anon, authenticated;
