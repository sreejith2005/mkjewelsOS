-- 0585: records with no usable number are deleted (now also archived ones and invalid-only numbers), exact
-- duplicates (same franchise, same name, same number) are merged into the older record, and Review duplicates
-- closes pairs with an unusable side. Synthetic data only.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; v uuid; k record; fam uuid;
begin
  insert into tenants(name, slug) values ('0585 test', 'customer-0585') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t) on conflict do nothing;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK585');
  for k in select * from (values ('archived_none', '9820058501'), ('invalid_only', '9820058502'), ('valid', '9820058503'),
                                 ('archived_family', '9820058504'), ('family_other', '9820058505'), ('dup_old', '9820058506'),
                                 ('dup_new', '9820058507'), ('other_name', '9820058508'), ('archived_buyer', '9820058509')) x(l, p) loop
    v := customer.find_or_create_client(t, k.p, 'Cleano ' || k.l, 'walkin', now() - interval '10 days');
    insert into fx values (k.l, v);
  end loop;
  update customer.clients_all set segment = 'lead' where id in (select id from fx);
  -- No number at all, archived (0552 left these).
  delete from customer.client_phones_all where client_id in (select id from fx where label in ('archived_none', 'archived_family', 'archived_buyer'));
  update customer.clients_all set archived_at = now(), archive_reason = 'Removed From Sheet' where id in (select id from fx where label in ('archived_none', 'archived_family', 'archived_buyer'));
  update customer.clients_all set segment = 'buyer' where id = (select id from fx where label = 'archived_buyer');
  -- Only an invalid number.
  update customer.client_phones_all set is_valid = false where client_id = (select id from fx where label = 'invalid_only');
  -- Family keeps a record.
  select household_id into fam from customer.clients_all where id = (select id from fx where label = 'family_other');
  update customer.clients_all set household_id = fam where id = (select id from fx where label = 'archived_family');
  -- Exact duplicate: same name, the newer one holds the older one's number as a family billing number.
  update customer.clients_all set primary_name = 'Priya  Shah', first_seen_at = now() - interval '30 days' where id = (select id from fx where label = 'dup_old');
  update customer.clients_all set primary_name = 'priya shah', first_seen_at = now() - interval '2 days' where id = (select id from fx where label = 'dup_new');
  insert into customer.person_phones (tenant_id, client_id, phone, role)
  select t, (select id from fx where label = 'dup_new'), phone, 'billing' from customer.client_phones_all where client_id = (select id from fx where label = 'dup_old');
  -- Same number, another name: not a duplicate.
  insert into customer.person_phones (tenant_id, client_id, phone, role)
  select t, (select id from fx where label = 'other_name'), phone, 'used' from customer.client_phones_all where client_id = (select id from fx where label = 'dup_old');
  insert into customer.identity_review_all (tenant_id, reason, client_a, client_b, book, status)
  values (t, 'possible_same_person', (select id from fx where label = 'archived_none'), (select id from fx where label = 'valid'), 'main', 'open'),
         (t, 'possible_same_person', (select id from fx where label = 'valid'), (select id from fx where label = 'other_name'), 'main', 'open');
end $$;

create function pg_temp.alive(p text) returns boolean language sql as $$ select exists (select 1 from customer.clients_all where id = (select id from fx where label = p)) $$;
create function pg_temp.purge_has(p text) returns boolean language sql as $$ select exists (select 1 from customer.purge_no_phone_ids() x where x = (select id from fx where label = p)) $$;

select ok(pg_temp.purge_has('archived_none'), 'an archived record with no number is now removed');
select ok(pg_temp.purge_has('invalid_only'), 'a record whose only number is invalid is now removed');
select ok(not pg_temp.purge_has('valid'), 'a record with a valid number stays');
select ok(not pg_temp.purge_has('archived_family'), 'a family member stays, archived or not');
select ok(not pg_temp.purge_has('archived_buyer'), 'a buyer stays');
select ok(not pg_temp.purge_has('dup_new'), 'a family billing number counts as a usable number');

select is((select count(*)::int from customer.exact_duplicate_pairs() p where p.remove_id in (select id from fx)), 1, 'one exact duplicate');
select is((select keep_id from customer.exact_duplicate_pairs() p where p.remove_id = (select id from fx where label = 'dup_new')),
          (select id from fx where label = 'dup_old'), 'the record seen first stays');

select is(customer.close_unusable_reviews() >= 1, true, 'pairs with an unusable side are closed');
select is((select status from customer.identity_review_all where client_a = (select id from fx where label = 'archived_none')), 'dismissed', 'archived pair closed');
select is((select status from customer.identity_review_all where client_b = (select id from fx where label = 'other_name')), 'open', 'a pair of usable records stays open');

select throws_ok($$select customer.exact_duplicates_start(-1)$$, '22023', null, 'start needs the previewed number');
select ok((customer.exact_duplicates_start((customer.exact_duplicates_preview() ->> 'copies_to_merge')::int) ->> 'started')::boolean, 'merge starts with the previewed number');
select customer.exact_duplicates_batch(500);
select is((select merged_into_client_id from customer.clients_all where id = (select id from fx where label = 'dup_new')),
          (select id from fx where label = 'dup_old'), 'the copy is merged into the older record');
select ok(pg_temp.alive('other_name') and (select merged_into_client_id from customer.clients_all where id = (select id from fx where label = 'other_name')) is null, 'another name on the same number is left alone');
select ok(not has_function_privilege('authenticated', 'customer.exact_duplicates_start(integer)', 'execute'), 'the app cannot start the merge');

select * from finish();
rollback;
