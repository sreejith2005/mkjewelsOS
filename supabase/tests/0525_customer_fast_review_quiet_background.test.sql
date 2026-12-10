-- 0525: Review duplicates reads one page through an index; the Customer table reuses its count; background waits while the app is in use (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0525 test', 'customer-0525') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK525') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0525 Store', 'S0525') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0525') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0525@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0525 ' || p.name, 'E0525-' || p.name, p.name || '-0525@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

do $$
declare t uuid := (select id from fx where label = 'tenant'); a uuid; b uuid; c uuid;
begin
  a := customer.find_or_create_client(t, '9820052501', 'Zzq Bina Rao', 'walkin', now());
  b := customer.find_or_create_client(t, '9820052502', 'Zzq Asha Rao', 'walkin', now());
  c := customer.find_or_create_client(t, '9820052503', 'Zzq Asha Rao', 'walkin', now());
  insert into customer.identity_review (tenant_id, reason, client_a, other_name) values (t, 'shared_phone_check', a, 'Zzq Kamla'), (t, 'shared_phone_check', b, 'Zzq Meena');
  insert into customer.identity_review (tenant_id, reason, client_a, client_b) values (t, 'same_name_check', b, c);
  insert into fx values ('a', a), ('b', b), ('c', c);
end $$;

select is((select sort_key from customer.identity_review where client_a = (select id from fx where label = 'a') and reason = 'shared_phone_check'),
  customer.name_key('Zzq Bina Rao'), 'a new review item keeps its name sort key');
select pg_temp.sign_in('boss');
select is((public.customer_review_queue('shared_phone', 0) ->> 'total')::int, 2, 'One number, different names: the total');
select is(public.customer_review_queue('shared_phone', 0) -> 'items' -> 0 ->> 'other_name', 'Zzq Meena', '... in name order (Asha before Bina)');
select is(jsonb_array_length(public.customer_review_queue('shared_phone', 1) -> 'items'), 1, '... a page at a time');
-- A same-name pair whose customers were merged since is not shown.
reset role;
update customer.clients set merged_into_client_id = (select id from fx where label = 'b') where id = (select id from fx where label = 'c');
select pg_temp.sign_in('boss');
select is(jsonb_array_length(public.customer_review_queue('same_name', 0) -> 'items'), 0, 'a pair already merged is skipped');

-- The Customer table: the next page reuses the count of the same filters.
select is((public.customer_table('{"columns": ["name"], "q": "zzq", "limit": 1, "offset": 0}') ->> 'total')::int, 2, 'page 1 counts');
reset role;
update customer.table_count_cache set total = 99;
select pg_temp.sign_in('boss');
select is((public.customer_table('{"columns": ["name"], "q": "zzq", "limit": 1, "offset": 1}') ->> 'total')::int, 99, 'the next page reuses that count');
reset role;
select ok(customer.app_in_use() is not null, 'the app-in-use check answers');

select * from finish();
rollback;
