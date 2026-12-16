-- 0537: staff checks and trusted sheets verify customers number by number; staff decisions win; nothing else changes (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0537 test', 'customer-0537') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK537') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0537 Store', 'S0537') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0537') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('crm', 'crm'), ('crm2', 'crm'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0537@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0537 ' || p.name, 'E0537-' || p.name, p.name || '-0537@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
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

do $$
declare t uuid := pg_temp.id('tenant'); a uuid; x uuid; y uuid; k record;
begin
  a := customer.find_or_create_client(t, '9820053701', 'Asha Mehta', 'walkin', now() - interval '3 days');
  insert into fx values ('a', a);
  for k in select * from (values ('r1', 'asha  mehta'), ('r2', 'Asha Mehtaa'), ('r3', 'Asha'), ('r5', 'Rakesh Mehta'), ('n1', 'Vikram Joshi')) v(l, n) loop
    insert into customer.identity_review (tenant_id, reason, client_a, other_name, source, outcome)
    values (t, 'shared_phone_check', a, k.n, 'review_checks', 'One number, different names') returning id into x;
    insert into fx values (k.l, x);
  end loop;
  -- Same name, different numbers: s3 shares date of birth and email; s2 has different dates of birth; s1 nothing; s4 the same pincode.
  for k in select * from (values ('s3', '9820053711', '9820053712'), ('s2', '9820053721', '9820053722'), ('s1', '9820053731', '9820053732'), ('s4', '9820053741', '9820053742')) v(l, p1, p2) loop
    x := customer.find_or_create_client(t, k.p1, 'Zzq Kiran Rao ' || k.l, 'walkin', now() - interval '3 days');
    y := customer.find_or_create_client(t, k.p2, 'Zzq Kiran Rao ' || k.l, 'walkin', now() - interval '2 days');
    insert into fx values (k.l || 'a', x), (k.l || 'b', y);
    insert into customer.identity_review (tenant_id, reason, client_a, client_b, source, outcome)
    values (t, 'same_name_check', x, y, 'review_checks', 'Same name, different numbers') returning id into x;
    insert into fx values (k.l, x);
  end loop;
  update customer.clients set dob = '1980-01-01', email = 'zzq@example.invalid' where id in (pg_temp.id('s3a'), pg_temp.id('s3b'));
  update customer.clients set dob = '1980-01-01' where id = pg_temp.id('s2a');
  update customer.clients set dob = '1981-02-02' where id = pg_temp.id('s2b');
  update customer.clients set pincode = '400001' where id in (pg_temp.id('s4a'), pg_temp.id('s4b'));
end $$;

create temp table before as select (select count(*) from customer.client_names) as names, (select count(*) from customer.merge_records) as merges,
  (select count(*) from customer.clients where merged_into_client_id is null) as live;

select ok(customer.classify_review_batch(100) >= 9, 'the background sorts open cases into rules');
select is(array[(pg_temp.item('r1')).rule, (pg_temp.item('r2')).rule, (pg_temp.item('r3')).rule, (pg_temp.item('r5')).rule, (pg_temp.item('n1')).rule],
  array['R1', 'R2', 'R3', 'R5', 'N1'], 'one number: tidied, written differently, part of, family, no rule');
select is(array[(pg_temp.item('s1')).rule, (pg_temp.item('s2')).rule, (pg_temp.item('s3')).rule, (pg_temp.item('s4')).rule],
  array['S1', 'S2', 'S3', 'S4'], 'same name: nothing shared, a conflict, two strong matches, weak only');
select is(array[(pg_temp.item('r1')).rule_proposal, (pg_temp.item('r5')).rule_proposal, (pg_temp.item('s3')).rule_proposal, (pg_temp.item('s1')).rule_proposal],
  array['same', 'family', 'same', 'different'], '... each with its proposal');
select ok((pg_temp.item('n1')).rule_proposal is null, 'no rule, no proposal');

select pg_temp.sign_in('staff');
select throws_ok($$ select public.customer_rule_review_overview() $$, '42501', null, 'someone without Review duplicates cannot see the rules');
select throws_ok($$ select public.customer_rule_review_decide(array[pg_temp.id('r1')], 'approve') $$, '42501', null, '... nor decide');
select pg_temp.sign_in('boss');
select is((public.customer_rule_review_overview() -> 'rules' -> 'R1' ->> 'open')::int, 1, 'the overview counts each rule');
select is((public.customer_rule_review_items('R1') -> 'items' -> 0 ->> 'id')::uuid, pg_temp.id('r1'), 'a rule lists its cases');

create temp table b1 as select (public.customer_rule_review_decide(array[pg_temp.id('r1'), pg_temp.id('r2'), pg_temp.id('n1')], 'approve') ->> 'batch')::uuid as batch;
select ok((pg_temp.item('r1')).status = 'confirmed' and (pg_temp.item('r1')).decision = 'same' and (pg_temp.item('r2')).status = 'confirmed',
  'approving ticked cases confirms what the rule proposed');
select is((pg_temp.item('n1')).status, 'open', 'a case without a rule cannot be approved, only decided by hand');
select is(public.customer_rule_review_decide(array[pg_temp.id('r5')], 'reject') ->> 'done', '1', 'a suggestion can be rejected');
select ok((pg_temp.item('r5')).status = 'open' and (pg_temp.item('r5')).rule_rejected_at is not null, '... it stays open for a person');
select is((public.customer_rule_review_items('R5', 'rejected') ->> 'total')::int, 1, '... under Rejected suggestions');
select public.customer_rule_review_decide(array[pg_temp.id('r5')], 'family');
select is((pg_temp.item('r5')).decision, 'family', 'then decided by hand');
-- Since 0571 family is an answer in every list; not a person stays an answer about one number only.
select is((public.customer_rule_review_decide(array[pg_temp.id('s4')], 'not_a_person') ->> 'done')::int, 0, 'not a person is not an answer to same name: nothing is decided');
create temp table b2 as select (public.customer_rule_review_decide_rule('S1', 'approve') ->> 'batch')::uuid as batch;
select is((pg_temp.item('s1')).decision, 'different', 'approve all of a rule');
select public.customer_rule_review_decide_rule('S3', 'approve');
select ok((select names from before) = (select count(*) from customer.client_names)
          and (select merges from before) = (select count(*) from customer.merge_records)
          and (select live from before) = (select count(*) from customer.clients where merged_into_client_id is null),
  'nothing is merged, separated or split: names, merges and customers unchanged');
select is((public.customer_rule_review_undo((select batch from b2)) ->> 'remaining')::int, 0, 'a batch can be undone');
select ok((pg_temp.item('s1')).status = 'open' and (pg_temp.item('s1')).decision is null, '... its cases open again');
reset role;
select customer.refresh_review_checks(pg_temp.id('tenant'));
select is((select count(*)::int from customer.identity_review where reason = 'same_name_check'
            and least(client_a, client_b) = least(pg_temp.id('s3a'), pg_temp.id('s3b')) and greatest(client_a, client_b) = greatest(pg_temp.id('s3a'), pg_temp.id('s3b'))),
  1, 'the nightly check does not ask a confirmed pair again');
select throws_ok($$ set local role anon; select public.customer_rule_review_items('R1') $$, '42501', null, 'not callable without signing in');

select * from finish();
rollback;
