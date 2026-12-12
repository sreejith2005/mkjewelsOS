-- 0546: two customers merged from a customer's page, with chosen values, and undone (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; d uuid; v_auth uuid; p record; x uuid; y uuid; z uuid; f2 uuid;
begin
  insert into tenants(name, slug) values ('0546 test', 'customer-0546') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK546');
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'MK546A') returning id into f2;
  insert into branches(tenant_id, name, code) values (t, '0546 Store', 'S0546') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0546') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('crm', 'crm')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0546@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0546 ' || p.name, 'E0546-' || p.name, p.name || '-0546@test.local', p.role::user_role, 'active', 'active', true);
    insert into fx values (p.name, v_auth);
  end loop;
  x := customer.find_or_create_client(t, '9820054601', 'Meera Mergetest', 'walkin', now() - interval '20 days');
  y := customer.find_or_create_client(t, '9820054602', 'Meera M', 'runo', now() - interval '5 days');
  z := customer.find_or_create_client(t, '9820054603', 'Far Away', 'walkin', now() - interval '5 days');
  update customer.clients_all set franchise_group_id = f2 where id = z;
  insert into fx values ('a', x), ('b', y), ('far', z);
  perform customer.set_field_value(x, 'address', 'Old flat, Thane', 'walkin', now() - interval '19 days');
  perform customer.set_field_value(y, 'address', 'New flat, Kalyan', 'runo', now() - interval '30 days');
  perform customer.set_field_value(y, 'feedback', 'Wants a necklace', 'runo', now() - interval '4 days');
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.code(p text) returns text language sql as $$ select client_code from customer.clients_all where id = (select id from fx where label = p) $$;
create function pg_temp.c(p text) returns customer.clients_all language sql as $$ select * from customer.clients_all where id = (select id from fx where label = p) $$;
create function pg_temp.row(p jsonb, k text) returns jsonb language sql as $$ select x from jsonb_array_elements(p -> 'fields') x where x ->> 'key' = k $$;

-- Who may merge.
select pg_temp.sign_in('crm');
select throws_ok($$ select public.customer_merge_candidates(pg_temp.code('a'), 'Meera') $$, '42501', null, 'without Merge customers nobody can look for a customer to merge');
select throws_ok($$ select public.customer_merge(pg_temp.code('a'), pg_temp.code('b')) $$, '42501', null, '... nor merge');

select pg_temp.sign_in('boss');
-- Finding the other customer.
select ok(public.customer_merge_candidates(pg_temp.code('a'), 'Meera') @> jsonb_build_array(jsonb_build_object('client_code', pg_temp.code('b'))), 'the other customer is found by name');
select ok(public.customer_merge_candidates(pg_temp.code('a'), '9820054602') @> jsonb_build_array(jsonb_build_object('client_code', pg_temp.code('b'))), '... and by number');
select ok(not public.customer_merge_candidates(pg_temp.code('a'), 'Meera') @> jsonb_build_array(jsonb_build_object('client_code', pg_temp.code('a'))), 'the customer itself is not offered');
select is(jsonb_array_length(public.customer_merge_candidates(pg_temp.code('a'), 'Far Away')), 0, 'a customer of another franchise is not offered');

-- Side by side.
create temp table cmp as select public.customer_merge_compare(pg_temp.code('a'), pg_temp.code('b')) j;
select is(pg_temp.row((select j from cmp), 'address') ->> 'match', 'different', 'differing addresses are marked different');
select is(pg_temp.row((select j from cmp), 'feedback') ->> 'match', 'only_b', 'a value only one has is marked so');
select is((select j ->> 'stays' from cmp), pg_temp.code('a'), 'the older record is suggested to stay');
select is((select j -> 'b' -> 'phones' -> 0 ->> 'phone' from cmp), '919820054602', 'the numbers of each are shown');

-- Refused merges.
select throws_ok($$ select public.customer_merge(pg_temp.code('a'), pg_temp.code('a')) $$, '22023', null, 'a customer cannot be merged with itself');
select throws_ok($$ select public.customer_merge(pg_temp.code('a'), pg_temp.code('far')) $$, '22023', null, 'customers of different franchises are kept apart');
select throws_ok($$ select public.customer_merge(pg_temp.code('a'), pg_temp.code('b'), '{nope}') $$, '22023', null, 'an unknown field to take is refused');

-- Merge, taking the address of the record that goes.
create temp table res as select public.customer_merge(pg_temp.code('a'), pg_temp.code('b'), '{address}', 'Same lady, two numbers') j;
select is((pg_temp.c('b')).merged_into_client_id, (select id from fx where label = 'a'), 'the other record is merged into the one that stays');
select ok(exists (select 1 from customer.client_phones where client_id = (select id from fx where label = 'a') and phone = '919820054602'), 'its number moved');
select is((pg_temp.c('a')).address, 'New flat, Kalyan', 'the chosen address is the value, though it was older');
select is((select answers ->> 'feedback' from customer.client_answers where client_id = (select id from fx where label = 'a')), 'Wants a necklace', 'a value only the other had is kept');
select ok(exists (select 1 from customer.manual_corrections where merge_change = (select (j ->> 'change')::uuid from res) and active), 'the choice is kept as a correction of the merge');
select ok(exists (select 1 from audit_logs where action = 'customer_merged_by_hand' and new_value ->> 'reason' = 'Same lady, two numbers'), 'the merge is recorded with its reason');
select is((public.customer_merges(pg_temp.code('a')) -> 0 ->> 'can_undo')::boolean, true, 'the merge is listed on the customer and can be undone');
select throws_ok($$ select public.customer_merge(pg_temp.code('a'), pg_temp.code('b')) $$, '22023', null, 'a merged record cannot be merged again');

-- Undo.
select public.customer_merge_undo((select (j ->> 'change')::uuid from res));
select is((pg_temp.c('b')).merged_into_client_id, null, 'undo brings the other record back');
select is((pg_temp.c('a')).address, 'Old flat, Thane', '... and the address it had');
select ok(not exists (select 1 from customer.manual_corrections where merge_change = (select (j ->> 'change')::uuid from res) and active), '... and ends the corrections chosen in the merge');

select * from finish();
rollback;
