-- 0538: staff checks and trusted sheets verify customers number by number; staff decisions win; nothing else changes (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(19);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0538 test', 'customer-0538') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK538') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0538 Store', 'S0538') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0538') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('crm', 'crm'), ('crm2', 'crm'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0538@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0538 ' || p.name, 'E0538-' || p.name, p.name || '-0538@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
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
  a := customer.find_or_create_client(t, '9820053801', 'Asha Mehta', 'walkin', now() - interval '3 days');
  insert into fx values ('a', a);
  for k in select * from (values ('r1', 'asha  mehta'), ('r2', 'Asha Mehtaa'), ('r3', 'Asha'), ('r5', 'Rakesh Mehta'), ('n1', 'Vikram Joshi')) v(l, n) loop
    insert into customer.identity_review (tenant_id, reason, client_a, other_name, source, outcome)
    values (t, 'shared_phone_check', a, k.n, 'review_checks', 'One number, different names') returning id into x;
    insert into fx values (k.l, x);
  end loop;
  -- Same name, different numbers: s3 shares date of birth and email; s2 has different dates of birth; s1 nothing; s4 the same pincode.
  for k in select * from (values ('s3', '9820053811', '9820053812'), ('s2', '9820053821', '9820053822'), ('s1', '9820053831', '9820053832'), ('s4', '9820053841', '9820053842')) v(l, p1, p2) loop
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

select customer.classify_review_batch(100);

-- AI: only on request, only N1 and rejected cases, nothing decided by it.
select pg_temp.sign_in('staff');
select throws_ok($$ select public.customer_dup_ai_start(array[pg_temp.id('n1')]) $$, '42501', null, 'someone without Review duplicates cannot ask the AI');
select pg_temp.sign_in('boss');
select public.customer_rule_review_decide(array[pg_temp.id('s4')], 'reject');
create temp table run as select public.customer_dup_ai_start(array[pg_temp.id('n1'), pg_temp.id('s4'), pg_temp.id('r1')]) as j;
select is((select jsonb_array_length(j -> 'items') from run), 2, 'only N1 and rejected cases are sent, not cases a rule decides');
select ok((select (j -> 'items')::text from run) !~ '98200537' and (select (j -> 'items')::text from run) !~ 'MK[CFV]-', 'no phone number or customer code is sent');
select is((select j -> 'items' -> 0 ->> 'kind' from run where (j -> 'items' -> 0 ->> 'id')::uuid = pg_temp.id('n1')
           union all select j -> 'items' -> 1 ->> 'kind' from run where (j -> 'items' -> 1 ->> 'id')::uuid = pg_temp.id('n1')), 'one_number', '... only names, how they relate and flags');
select is((public.customer_dup_ai_finish((select (j ->> 'run_id')::uuid from run),
  jsonb_build_array(jsonb_build_object('id', pg_temp.id('n1'), 'suggestion', 'family', 'confidence', 'high', 'reason', 'Wife on husband''s number'),
                    jsonb_build_object('id', pg_temp.id('s4'), 'suggestion', 'family', 'confidence', 'high', 'reason', 'x'),
                    jsonb_build_object('id', pg_temp.id('r1'), 'suggestion', 'same', 'confidence', 'high', 'reason', 'not in the run')),
  '{"provider": "test", "model": "test", "input_tokens": 100, "output_tokens": 50}') ->> 'suggested')::int, 1,
  'answers are checked again: only cases of the run, and only answers that fit the list');
select ok((pg_temp.item('n1')).status = 'open' and (pg_temp.item('n1')).ai_suggestion = 'family', 'the AI only suggests: the case stays open');
select is((public.customer_rule_review_items('N1') -> 'items' -> 0 -> 'ai' ->> 'suggestion'), 'family', 'the list shows the suggestion');
select public.customer_rule_review_decide(array[pg_temp.id('n1')], 'accept_ai');
select ok((pg_temp.item('n1')).decision = 'family' and (pg_temp.item('n1')).decided_via = 'ai', 'a person accepts it');
select throws_ok($$ select public.customer_dup_ai_finish((select (j ->> 'run_id')::uuid from run), '[]') $$, 'P0002', null, 'a run is finished once');
select is((public.customer_rule_review_overview() -> 'ai' ->> 'used_today')::int, 2, 'today''s use is counted');
reset role;
insert into customer.dup_ai_runs (tenant_id, case_ids) select pg_temp.id('tenant'), array_fill(gen_random_uuid(), array[1000]);
select pg_temp.sign_in('boss');
select throws_ok($$ select public.customer_dup_ai_start(array[pg_temp.id('r5')]) $$, 'P0001', 'dup_ai_daily_limit_reached', 'the daily limit stops it');

-- Merge step.
select public.customer_rule_review_decide(array[pg_temp.id('s3')], 'approve');
select is((public.customer_rule_review_overview() ->> 'ready_to_merge')::int, 1, 'a confirmed same-name pair is ready to merge');
select is((public.customer_rule_merge_items('ready') -> 'items' -> 0 ->> 'id')::uuid, pg_temp.id('s3'), '... listed');
select is((public.customer_rule_merge(array[pg_temp.id('s3'), pg_temp.id('s1')]) ->> 'merged')::int, 1, 'merging joins only confirmed same-person pairs');
select ok((select count(*) from customer.clients where id in (pg_temp.id('s3a'), pg_temp.id('s3b')) and merged_into_client_id is not null) = 1,
  'the newer record is joined into the older');
select is((pg_temp.item('s3')).status, 'merged', '... and the case says merged');
select ok((select count(*) from customer.identity_changes where id = (pg_temp.item('s3')).merge_change) = 1, 'the merge is a recorded change');
select is((public.customer_rule_unmerge(array[pg_temp.id('s3')]) ->> 'undone')::int, 1, 'a merge can be undone');
select ok((select count(*) from customer.clients where id in (pg_temp.id('s3a'), pg_temp.id('s3b')) and merged_into_client_id is null) = 2
          and (pg_temp.item('s3')).status = 'confirmed', 'both records are back and the pair is ready to merge again');

select * from finish();
rollback;
