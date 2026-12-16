-- 0571: family members with their relation in every Review duplicates list; merges carry everything over,
-- also for earlier merges, and undo brings it all back (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(38);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0571 test', 'customer-0571') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK570') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0571 Store', 'S0571') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0571') returning id into d;
  insert into fx values ('tenant', t), ('branch', b);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0571@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0571 ' || p.name, 'E0571-' || p.name, p.name || '-0571@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.id(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.item(p_label text) returns customer.identity_review language sql as $$
  select * from customer.identity_review where id = pg_temp.id(p_label) $$;
create function pg_temp.hh(p_label text) returns uuid language sql as $$ select household_id from customer.clients_all where id = pg_temp.id(p_label) $$;
create function pg_temp.code(p_label text) returns text language sql as $$ select client_code from customer.clients_all where id = pg_temp.id(p_label) $$;

do $$
declare t uuid := pg_temp.id('tenant'); a uuid; x uuid; y uuid; k record;
begin
  a := customer.find_or_create_client(t, '9820057101', 'Rakesh Mehta', 'walkin', now() - interval '3 days');
  insert into fx values ('a', a);
  for k in select * from (values ('r5', 'Seema Mehta'), ('r5b', 'Nisha Mehta'), ('n1', 'Vikram Joshi')) v(l, n) loop
    insert into customer.identity_review (tenant_id, reason, client_a, other_name, source, outcome)
    values (t, 'shared_phone_check', a, k.n, 'review_checks', 'One number, different names') returning id into x;
    insert into fx values (k.l, x);
  end loop;
  for k in select * from (values ('s1', '9820057111', '9820057112'), ('s3', '9820057131', '9820057132')) v(l, p1, p2) loop
    x := customer.find_or_create_client(t, k.p1, 'Zzq Kiran Rao ' || k.l, 'walkin', now() - interval '3 days');
    y := customer.find_or_create_client(t, k.p2, 'Zzq Kiran Rao ' || k.l, 'walkin', now() - interval '2 days');
    insert into fx values (k.l || 'a', x), (k.l || 'b', y);
    insert into customer.identity_review (tenant_id, reason, client_a, client_b, source, outcome)
    values (t, 'same_name_check', x, y, 'review_checks', 'Same name, different numbers') returning id into x;
    insert into fx values (k.l, x);
  end loop;
  x := customer.find_or_create_client(t, '9820057141', 'Pooja Shah', 'walkin', now() - interval '3 days');
  y := customer.find_or_create_client(t, '9820057142', 'Pooja S', 'walkin', now() - interval '2 days');
  insert into fx values ('pa', x), ('pb', y);
  insert into customer.identity_review (tenant_id, reason, client_a, client_b, source, outcome)
  values (t, 'possible_same_person', x, y, 'test', 'Possibly same person') returning id into x;
  insert into fx values ('p', x);
  update customer.clients set dob = '1980-01-01', email = 'zzq@example.invalid' where id in (pg_temp.id('s3a'), pg_temp.id('s3b'));
end $$;
select customer.classify_review_batch(100);

-- 1. Family with its relation, in every list.
select pg_temp.sign_in('staff');
select throws_ok($$ select public.customer_rule_review_decide(array[pg_temp.id('n1')], 'family', null, '{"relation": "wife"}') $$, '42501', null,
  'someone without Review duplicates cannot decide');
select pg_temp.sign_in('boss');
select throws_ok($$ select public.customer_rule_review_decide(array[pg_temp.id('n1')], 'family', null, '{"relation": "pet"}') $$, '22023', null,
  'a relation outside the list is refused');
create temp table b1 as select public.customer_rule_review_decide(array[pg_temp.id('n1')], 'family', null, '{"relation": "wife", "sure": true}') as j;
select ok((pg_temp.item('n1')).decision = 'family' and (pg_temp.item('n1')).family_relation = 'wife' and (pg_temp.item('n1')).family_sure,
  'One number, different names: family, wife, sure');
select is((select relation || '|' || other_name || '|' || sure::text from customer.family_links where review_id = pg_temp.id('n1')), 'wife|Vikram Joshi|true',
  '... stored on the customer as the name on their number');
select public.customer_rule_review_decide(array[pg_temp.id('r5b')], 'family', null, '{"relation": "daughter", "sure": false}');
select is((select relation || '|' || sure::text from customer.family_links where review_id = pg_temp.id('r5b')), 'daughter|false',
  'not sure: kept as a best guess');

create temp table b2 as select public.customer_rule_review_decide(array[pg_temp.id('s1')], 'family', null, '{"relation": "father", "sure": false}') as j;
select ok((pg_temp.item('s1')).decision = 'family' and (pg_temp.item('s1')).family_relation = 'father' and not (pg_temp.item('s1')).family_sure,
  'Same name, different numbers: family is a decision there too, with relation and certainty');
select is(pg_temp.hh('s1a'), pg_temp.hh('s1b'), '... and the two records are in one family');
select is((select other_client_id from customer.family_links where review_id = pg_temp.id('s1')), pg_temp.id('s1b'), '... linked record to record');
select ok((select count(*) from customer.clients where id in (pg_temp.id('s1a'), pg_temp.id('s1b')) and merged_into_client_id is null) = 2,
  '... nothing merged');

select is((public.customer_rule_review_decide(array[pg_temp.id('p')], 'family') ->> 'done')::int, 1, 'Possibly same person: family can be chosen');
select is((select relation from customer.family_links where review_id = pg_temp.id('p')), 'unknown', '... with the relation not known');
select ok((select sure is null from customer.family_links where review_id = pg_temp.id('p')), '... and no certainty claimed');
select is((public.customer_rule_review_decide(array[pg_temp.id('s3')], 'not_a_person') ->> 'done')::int, 0, 'Not a person stays an answer for one number only');

-- Approving R5 records family on the number, relation unknown.
select is((pg_temp.item('r5')).rule, 'R5', 'R5 proposes family');
select public.customer_rule_review_decide(array[pg_temp.id('r5')], 'approve');
select is((select relation || '|' || other_name from customer.family_links where review_id = pg_temp.id('r5')), 'unknown|Seema Mehta', 'approving R5 stores family, relation unknown');

-- 2. Seen and corrected on the customer page.
select is(jsonb_array_length(public.customer_family_links(pg_temp.code('a')) -> 'links'), 3, 'the customer page lists the family decided on their number');
select is((select l ->> 'other_name' from jsonb_array_elements(public.customer_family_links(pg_temp.code('s1b')) -> 'links') l), 'Zzq Kiran Rao s1',
  'a two-record link shows on both customers');
select ok((select not (l ->> 'of_this')::boolean from jsonb_array_elements(public.customer_family_links(pg_temp.code('s1b')) -> 'links') l),
  '... saying which way the relation reads');
select public.customer_family_link_update((select id from customer.family_links where review_id = pg_temp.id('p')), 'brother', true);
select is((select relation || '|' || sure::text from customer.family_links where review_id = pg_temp.id('p')), 'brother|true', 'the relation can be set once known');
select is((pg_temp.item('p')).family_relation, 'brother', '... the decision follows');
select pg_temp.sign_in('staff');
select throws_ok($$ select public.customer_family_link_update((select id from customer.family_links where review_id = pg_temp.id('p')), 'son') $$, '42501', null,
  'someone without the permission cannot change it');
select pg_temp.sign_in('boss');

-- 3. Undo a family decision: the link goes and the families are as before.
select public.customer_rule_review_undo((select (j ->> 'batch')::uuid from b2));
select ok((pg_temp.item('s1')).status = 'open' and (pg_temp.item('s1')).decision is null and (pg_temp.item('s1')).family_relation is null, 'undo opens the case again, relation cleared');
select ok(pg_temp.hh('s1a') <> pg_temp.hh('s1b'), '... the two are in their own families again');
select is((select count(*)::int from customer.family_links where review_id = pg_temp.id('s1') and undone_at is null), 0, '... and the link is taken back');

-- 4. A merge carries everything over; undo brings it back.
do $$
declare t uuid := pg_temp.id('tenant'); ka uuid := pg_temp.id('s3a'); kb uuid := pg_temp.id('s3b'); rel uuid; rel2 uuid;
begin
  insert into customer.client_remarks_all (tenant_id, client_id, body) values (t, kb, 'Prefers evening calls');
  insert into customer.person_phones (tenant_id, client_id, phone, role) values (t, kb, '919820057199', 'used');
  insert into customer.referrals (tenant_id, giver_client_id, referral_client_id, referral_name_captured, referral_name_key, referral_phone)
  values (t, kb, ka, 'Self', 'self', '919820057131');
  insert into customer.manual_corrections (tenant_id, client_id, kind, field_key, value, version) values (t, kb, 'field', 'occupation', 'Doctor', 1);
  -- kb has a family of its own: a relative only it is linked to.
  rel := customer.find_or_create_client(t, '9820057150', 'Anil Rao', 'walkin', now());
  update customer.clients_all set household_id = (select household_id from customer.clients_all where id = kb) where id = rel;
  rel2 := customer.find_or_create_client(t, '9820057151', 'Sunita Rao', 'walkin', now());
  update customer.clients_all set household_id = (select household_id from customer.clients_all where id = ka) where id = rel2;
  insert into fx values ('rel', rel), ('rel2', rel2);
end $$;
select public.customer_rule_review_decide(array[pg_temp.id('s3')], 'approve');
select is((public.customer_rule_merge(array[pg_temp.id('s3')]) ->> 'merged')::int, 1, 'the confirmed pair is merged');
select is((select count(*)::int from customer.client_phones where client_id = pg_temp.id('s3a')), 2, 'both numbers on the kept record');
select is((select count(*)::int from customer.client_names where client_id = pg_temp.id('s3a')), 1, 'the name is kept (one spelling)');
select is((select client_id from customer.client_remarks_all where body = 'Prefers evening calls'), pg_temp.id('s3a'), 'remarks move');
select is((select client_id from customer.person_phones where phone = '919820057199'), pg_temp.id('s3a'), 'numbers the person used move');
select is((select giver_client_id from customer.referrals where referral_phone = '919820057131'), pg_temp.id('s3a'), 'referrals given move');
select is((select client_id from customer.manual_corrections where value = 'Doctor'), pg_temp.id('s3a'), 'corrections made on the profile move');
select is(pg_temp.hh('rel'), pg_temp.hh('s3a'), 'the merged record''s family joins the kept record''s family');
select is((public.customer_rule_unmerge(array[pg_temp.id('s3')]) ->> 'undone')::int, 1, 'the merge is undone');
select ok((select client_id from customer.client_remarks_all where body = 'Prefers evening calls') = pg_temp.id('s3b')
      and (select client_id from customer.person_phones where phone = '919820057199') = pg_temp.id('s3b')
      and pg_temp.hh('rel') = pg_temp.hh('s3b') and pg_temp.hh('rel') <> pg_temp.hh('s3a'),
  'undo brings remarks, numbers used and the family back exactly');

-- 5. An earlier merge that left things behind is completed, as its own change, undone with the merge.
do $$
declare t uuid := pg_temp.id('tenant'); x uuid; y uuid; v_change uuid;
begin
  x := customer.find_or_create_client(t, '9820057161', 'Old Merge Keep', 'walkin', now() - interval '5 days');
  y := customer.find_or_create_client(t, '9820057162', 'Old Merge Gone', 'walkin', now() - interval '4 days');
  insert into fx values ('ox', x), ('oy', y);
  -- What an earlier merge did: the record joined, numbers and names moved, the remark left behind.
  v_change := customer.identity_change_begin('merge', 'test', null, 'old merge', t);
  insert into fx values ('old_change', v_change);
  insert into customer.merge_records (tenant_id, keep_id, removed_id, reason) values (t, x, y, 'approved_same_person');
  update customer.client_phones_all set client_id = x, kind = 'other' where client_id = y;
  update customer.clients_all set merged_into_client_id = x, archived_at = now(), archive_reason = 'approved_same_person' where id = y;
  perform customer.identity_change_end();
  insert into customer.client_remarks_all (tenant_id, client_id, body) values (t, y, 'Left behind by an old merge');
end $$;
select ok((customer.complete_earlier_merges() ->> 'merges_completed')::int >= 1, 'earlier merges are completed');
select is((select client_id from customer.client_remarks_all where body = 'Left behind by an old merge'), pg_temp.id('ox'), '... what was left behind moves');
select is((select completes from customer.identity_changes where note like 'Completes the merge of%' and completes = pg_temp.id('old_change')), pg_temp.id('old_change'),
  '... as a change linked to the merge it completes');
select customer.reverse_identity_change(pg_temp.id('old_change'), null);
select is((select client_id from customer.client_remarks_all where body = 'Left behind by an old merge'), pg_temp.id('oy'), 'undoing that merge also undoes its completion');

select * from finish();
rollback;
