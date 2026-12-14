-- 0555: "Probable buyer" everywhere, and every billing account list customer is one (owner 2026-12-14).
--
-- After 0554 the owner still saw "Lead": a person in the billing software's account list counted as
-- marked a buyer only when the list's Group column was filled in (0501). Now:
--   * anyone with a row in the billing software account list is marked "Billing software account list"
--     (clients.buyer_marks), so every one of them who is not a client is a probable buyer;
--   * the wording is "Probable buyer" (the owner: "possible or probable buyer, not lead");
--   * the record summaries used by Review duplicates, Merge and Edit profile say whether a record is a
--     probable buyer, so those screens stop calling them Lead.

-- 1. The account list marks a buyer whatever its Group column says.
do $patch$
declare body text; n integer;
  old_text constant text := $o$    union all
    select 'Purchase recorded in JewelOS'$o$;
  new_text constant text := $n$    union all
    -- 0555: being in the billing software's account list at all.
    select 'Billing software account list'
     where exists (select 1 from customer.ingest_rows r where r.client_id = p_client_id and r.source = 'software_account_list' and r.removed_at is null)
    union all
    select 'Purchase recorded in JewelOS'$n$;
begin
  body := replace(pg_get_functiondef('customer.client_buyer_marks(uuid)'::regprocedure), E'\r', '');
  n := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception '0555: expected 1 match in client_buyer_marks, found %', n; end if;
  execute replace(body, old_text, new_text);
end $patch$;

-- Everyone in the account list, once (the marks are a stored list; tags read it live).
update customer.clients_all c set buyer_marks = customer.client_buyer_marks(c.id)
 where exists (select 1 from customer.ingest_rows r where r.client_id = c.id and r.source = 'software_account_list' and r.removed_at is null)
   and c.buyer_marks is distinct from customer.client_buyer_marks(c.id);

-- 2. The Customer table column.
update customer.field_catalog
   set expr = $e$case when c.segment = 'buyer' then 'Client' when coalesce(cardinality(c.buyer_marks), 0) > 0 then 'Probable buyer' else 'Lead' end$e$
 where key = 'segment';
update customer.table_value_fields set wanted_at = now() where field_key = 'segment';

-- 3. Record summaries say whether the record is a probable buyer.
create function customer.probable_buyer(p_segment text, p_marks text[]) returns boolean
language sql immutable parallel safe set search_path = ''
as $$ select p_segment is distinct from 'buyer' and coalesce(cardinality(p_marks), 0) > 0 $$;

do $patch$
declare f record; body text; n integer;
begin
  for f in select * from (values
      ('customer.rule_review_side(uuid)'::regprocedure, $o$'segment', c.segment,$o$, $n$'segment', c.segment, 'probable_buyer', customer.probable_buyer(c.segment, c.buyer_marks),$n$),
      ('customer.review_side(uuid,uuid)'::regprocedure, $o$'segment', c.segment,$o$, $n$'segment', c.segment, 'probable_buyer', customer.probable_buyer(c.segment, c.buyer_marks),$n$),
      ('customer.merge_side(uuid,boolean)'::regprocedure, $o$'segment', c.segment,$o$, $n$'segment', c.segment, 'probable_buyer', customer.probable_buyer(c.segment, c.buyer_marks),$n$),
      ('public.customer_edit_form(text)'::regprocedure, $o$'segment', c.segment,$o$, $n$'segment', c.segment, 'probable_buyer', customer.probable_buyer(c.segment, c.buyer_marks),$n$)
    ) x(fn, old_text, new_text) loop
    body := replace(pg_get_functiondef(f.fn), E'\r', '');
    n := (length(body) - length(replace(body, f.old_text, ''))) / length(f.old_text);
    if n <> 1 then raise exception '0555: expected 1 match in %, found %', f.fn, n; end if;
    execute replace(body, f.old_text, f.new_text);
  end loop;
end $patch$;
