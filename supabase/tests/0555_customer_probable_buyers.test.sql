-- 0555: everyone in the billing software account list who is not a client is a probable buyer (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; x uuid; y uuid;
begin
  insert into tenants(name, slug) values ('0555 test', 'customer-0555') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK555');
  x := customer.find_or_create_client(t, '9820055501', 'Probo Account', 'walkin', now() - interval '2 days');
  y := customer.find_or_create_client(t, '9820055502', 'Probo Plain', 'walkin', now() - interval '2 days');
  -- An account list row without a Group column.
  insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id)
  values (t, 'software_account_list', '0555-1', '{"NAME": "Probo Account"}', 'p', 'applied', x);
  perform customer.refresh_client_stats(x);
  perform customer.refresh_client_stats(y);
  insert into fx values ('account', x), ('plain', y);
end $$;

select ok((select 'Billing software account list' = any (buyer_marks) from customer.clients_all where id = (select id from fx where label = 'account')), 'an account list row marks a buyer without a Group column');
select ok((select 'marked_buyer' = any (customer.client_tags(id)) from fx where label = 'account'), '... so the customer is a probable buyer');
select is((select segment from customer.clients_all where id = (select id from fx where label = 'account')), 'lead', '... and not a client');
select is(customer.rule_review_side((select id from fx where label = 'account')) ->> 'probable_buyer', 'true', 'record summaries say so');
select is(customer.rule_review_side((select id from fx where label = 'plain')) ->> 'probable_buyer', 'false', '... and not for a plain lead');

select * from finish();
rollback;
