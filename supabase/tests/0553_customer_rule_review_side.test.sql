-- 0553: a By rule case carries franchise, first origin, last contact and sheet rows per record (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);

create temp table fx(id uuid);
do $$
declare t uuid; x uuid;
begin
  insert into tenants(name, slug) values ('0553 test', 'customer-0553') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK553');
  x := customer.find_or_create_client(t, '9820055301', 'Side Test', 'walkin', now() - interval '3 days');
  insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id) values (t, 'runo', '0553-1', '{}', 'z', 'applied', x);
  insert into fx values (x);
end $$;

select ok(customer.rule_review_side((select id from fx)) ? 'franchise', 'the franchise is there');
select is((customer.rule_review_side((select id from fx)) ->> 'sheet_rows')::int, 1, 'the sheet rows are counted');
select ok(customer.rule_review_side((select id from fx)) ? 'last_contacted_at' and customer.rule_review_side((select id from fx)) ? 'first_origin', 'last contact and first origin are there');
select is(customer.rule_review_side((select id from fx)) ->> 'name', 'Side Test', 'the earlier facts stay');

select * from finish();
rollback;
