-- 0554: possible clients are in the Clients filter unless only billing clients are asked for, and out of Leads (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; k record; x uuid;
begin
  insert into tenants(name, slug) values ('0554 test', 'customer-0554') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK554');
  insert into branches(tenant_id, name, code) values (t, '0554 Store', 'S0554') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0554') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss-0554@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0554 boss', 'E0554-boss', 'boss-0554@test.local', 'super_admin', 'active', 'active', true);
  insert into fx values ('boss', v_auth);
  for k in select * from (values ('client', '9820055401', 'buyer', null), ('possible', '9820055402', 'lead', 'Billing software account list'),
                                 ('lead', '9820055403', 'lead', null), ('nonbuyer', '9820055404', 'non-buyer', null)) v(l, p, seg, mark) loop
    x := customer.find_or_create_client(t, k.p, 'Possy ' || k.l, 'walkin', now() - interval '2 days');
    update customer.clients_all set segment = k.seg, buyer_marks = case when k.mark is null then null else array[k.mark] end where id = x;
    insert into fx values (k.l, x);
  end loop;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = 'boss'), 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', (select id from fx where label = 'boss')::text, true);
select public.customer_search_index_pass();
create function pg_temp.codes(p jsonb) returns text[] language sql as $$
  select coalesce(array_agg(r ->> 'client_code' order by r ->> 'client_code'), '{}') from jsonb_array_elements(public.customer_list(p || '{"q": "possy"}', 50, 0) -> 'rows') r $$;
create function pg_temp.code(p text) returns text language sql as $$ select client_code from customer.clients_all where id = (select id from fx where label = p) $$;

select ok(pg_temp.code('possible') = any (pg_temp.codes('{"segment": "buyer"}')), 'Clients shows the possible client');
select ok(pg_temp.code('client') = any (pg_temp.codes('{"segment": "buyer"}')), '... and the client');
select is(cardinality(pg_temp.codes('{"segment": "buyer"}')), 2, '... and no one else');
select is(pg_temp.codes('{"segment": "buyer", "clients_only": true}'), array[pg_temp.code('client')], 'Billing clients only shows the client alone');
select is(pg_temp.codes('{"segment": "possible"}'), array[pg_temp.code('possible')], 'Possible clients can be listed alone');
select ok(not pg_temp.code('possible') = any (pg_temp.codes('{"segment": "lead"}')), 'Leads leave the possible client out');
select is(cardinality(pg_temp.codes('{"segment": "lead"}')), 2, 'Leads include lead and non-buyer customers');
select ok((public.customer_list_filters(null) ->> 'possible_clients')::int >= 1, 'the counts say how many possible clients there are');

select is((public.customer_table(jsonb_build_object('q', 'possy', 'columns', jsonb_build_array('segment'), 'sort', 'name')) -> 'rows') @> '[{"values": {"segment": "Probable buyer"}}]', true, 'the table shows Probable buyer (0555)');

select * from finish();
rollback;
