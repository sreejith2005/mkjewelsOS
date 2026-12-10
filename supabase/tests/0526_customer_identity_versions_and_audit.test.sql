-- 0526: identity changes are recorded and reverse exactly; no automatic joins; the audit returns counts only (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0526 test', 'customer-0526') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK526') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0526 Store', 'S0526') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0526') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0526@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0526 ' || p.name, 'E0526-' || p.name, p.name || '-0526@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

create function pg_temp.snapshot(p_ids uuid[]) returns jsonb language sql as $$
  select jsonb_build_object(
    'clients', (select jsonb_agg(jsonb_build_object('id', id, 'merged', merged_into_client_id, 'archived', archived_at is not null, 'name', primary_name, 'household', household_id) order by id)
                  from customer.clients where id = any (p_ids)),
    'phones', (select jsonb_agg(jsonb_build_object('c', client_id, 'p', phone, 'k', kind) order by phone) from customer.client_phones where client_id = any (p_ids)),
    'names', (select jsonb_agg(jsonb_build_object('c', client_id, 'n', name) order by name, client_id) from customer.client_names where client_id = any (p_ids)),
    'answers', (select jsonb_agg(jsonb_build_object('c', client_id, 'f', field_key, 'v', value) order by field_key, value) from customer.client_field_values where client_id = any (p_ids)),
    'interactions', (select jsonb_agg(jsonb_build_object('c', client_id, 'id', id) order by id) from customer.interactions where client_id = any (p_ids))) $$;

do $$
declare t uuid := (select id from fx where label = 'tenant'); a uuid; b uuid;
begin
  a := customer.find_or_create_client(t, '9820052601', 'Zzq Kamal Lal Singhani', 'walkin', now() - interval '2 days');
  b := customer.find_or_create_client(t, '9820052602', 'Zzq Kamal Anand Lal Singhani', 'walkin', now() - interval '1 day');
  perform customer.set_field_value(a, 'city', 'Mumbai', 'walkin', now() - interval '2 days');
  perform customer.set_field_value(b, 'occupation', 'Doctor', 'walkin', now() - interval '1 day');
  -- An interaction made in the app (no sheet row): a separation used to leave it with the kept customer.
  perform customer.record_interaction(b, jsonb_build_object('occurred_at', now(), 'channel', 'call', 'direction', 'outbound', 'purpose', 'follow_up', 'source', 'runo', 'successful', true));
  insert into fx values ('a', a), ('b', b);
end $$;
create temp table before as select pg_temp.snapshot(array[(select id from fx where label = 'a'), (select id from fx where label = 'b')]) as s;

-- No change is open: nothing is recorded.
select is((select count(*)::int from customer.identity_change_rows), 0, 'ordinary work records nothing');
select customer.merge_clients((select id from fx where label = 'a'), (select id from fx where label = 'b'), 'test merge', null);
select is((select kind from customer.identity_changes order by started_at desc limit 1), 'merge', 'a merge is one recorded change');
select ok((select count(*) from customer.identity_change_rows) > 5, '... with every row it touched');
select is((select merged_into_client_id from customer.clients where id = (select id from fx where label = 'b')), (select id from fx where label = 'a'), 'the merge happened');
select customer.identity_change_end();

-- Later business activity on the kept customer.
select customer.set_field_value((select id from fx where label = 'a'), 'beverage', 'Tea', 'walkin', now());
create temp table rev as select customer.reverse_identity_change((select id from customer.identity_changes where kind = 'merge' order by started_at desc limit 1)) as r;
select is((select r ->> 'reversed' from rev), 'true', 'the merge is reversed');
select is((select jsonb_array_length(r -> 'conflicts') from rev), 0, '... with nothing in the way');
select is(pg_temp.snapshot(array[(select id from fx where label = 'a'), (select id from fx where label = 'b')]) - 'answers',
          (select s - 'answers' from before), 'customers, numbers, names and interactions are exactly as before');
select is((select count(*)::int from customer.client_field_values where client_id = (select id from fx where label = 'b') and field_key = 'occupation'), 1,
  'the answers of the separated customer are back with it');
select is((select count(*)::int from customer.client_field_values where client_id = (select id from fx where label = 'a') and field_key = 'beverage'), 1,
  'activity after the merge stays');
select ok((select reversed_at is not null from customer.identity_changes where kind = 'merge' order by started_at desc limit 1), 'the change is marked reversed');

-- Versions.
select ok((customer.record_data_version('Version 1 test', 'baseline') -> 'counts' ->> 'customers')::int >= 2, 'a version records its counts');

-- No automatic joins: two rows with both numbers and the same main name make a proposal, not a merge.
do $$
declare t uuid := (select id from fx where label = 'tenant'); a uuid; b uuid; r uuid;
begin
  a := customer.find_or_create_client(t, '9820052611', 'Zzq Rina Shah', 'walkin', now());
  b := customer.find_or_create_client(t, '9820052612', 'Zzq Rina Shah', 'walkin', now());
  insert into customer.identity_review (tenant_id, reason, client_a, client_b, phone) values (t, 'two_phones_two_clients', a, b, '9820052612') returning id into r;
  insert into fx values ('ra', a), ('rb', b), ('rr', r);
end $$;
-- (pair_evidence counts the rows holding both numbers; this pair has none here, so the proposal path is checked through the outcome)
select customer.reconcile_pair((select id from fx where label = 'rr'));
select is((select merged_into_client_id from customer.clients where id = (select id from fx where label = 'rb')), null, 'never joined automatically');
select ok(pg_get_functiondef('customer.reconcile_pair(uuid)'::regprocedure) !~ 'merge_clients', '... the automatic join is gone from the code');

-- The audit returns counts, never names or numbers.
select ok(customer.identity_audit() ? 'backlog', 'the audit runs');
select ok(customer.identity_audit()::text !~ 'Zzq|98200526', '... and contains no names or numbers');

select * from finish();
rollback;
