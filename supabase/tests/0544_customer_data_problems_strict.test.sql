-- 0544: customers with data problems stay out of every list, search, count and export unless asked for (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; x uuid; k record;
begin
  insert into tenants(name, slug) values ('0544 test', 'customer-0544') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK544');
  insert into branches(tenant_id, name, code) values (t, '0544 Store', 'S0544') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0544') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss-0544@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0544 boss', 'E0544-boss', 'boss-0544@test.local', 'super_admin', 'active', 'active', true);
  insert into fx values ('tenant', t), ('boss', v_auth);
  -- One clean customer, one per data problem kind, and one with a problem a reviewer moved to the main list. All live in Vexburg.
  for k in select * from (values ('clean', '9820054401', null), ('wrong_number', '9820054402', 'wrong_number'), ('number_not_exist', '9820054403', 'number_not_exist'),
                                 ('invalid_number', '9820054404', 'invalid_number'), ('wrong_data', '9820054405', 'wrong_data'), ('not_customer', '9820054406', 'not_customer'),
                                 ('staff', '9820054407', 'staff'), ('employee', '9820054408', 'employee'), ('moved', '9820054409', 'wrong_data')) v(l, p, problem) loop
    x := customer.find_or_create_client(t, k.p, 'Vexa Probtest ' || k.l, 'walkin', now() - interval '3 days');
    update customer.clients set city = 'Vexburg', data_problems = case when k.problem is null then '{}' else array[k.problem] end,
           data_review = case when k.l = 'moved' then 'main' end where id = x;
    insert into fx values (k.l, x);
  end loop;
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = 'boss'), 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', (select id from fx where label = 'boss')::text, true);
select public.customer_search_index_pass();

create function pg_temp.list(p jsonb) returns int language sql as $$ select (public.customer_list(p, 50, 0) ->> 'total')::int $$;
create function pg_temp.code(p_label text) returns text language sql as $$ select client_code from customer.clients where id = (select id from fx where label = p_label) $$;

select is(pg_temp.list('{}'), 2, 'the list shows the clean customer and the one moved to the main list');
-- 0551 (owner 2026-12-14): the people search finds everyone; browsing, filters and "Search all data" still leave them out.
select is(pg_temp.list('{"q": "vexa probtest"}'), 2, 'a name search leaves data problems out (0661)');
select is(pg_temp.list('{"q": "9820054402"}'), 1, 'and so does a phone number search');
select is(pg_temp.list(jsonb_build_object('q', pg_temp.code('staff'))), 1, 'and a customer code');
select is(pg_temp.list(jsonb_build_object('q', (select h.household_code from customer.households h join customer.clients c on c.household_id = h.id where c.id = (select id from fx where label = 'employee')))), 1, 'and a family code');
select is(pg_temp.list('{"data": [{"q": "vexburg"}]}'), 2, '"Search all data" does not bring them in');
select is(pg_temp.list('{"q": "vexa probtest", "include_data_problems": true}'), 9, 'Include data problems shows every one of them');
select is((public.customer_list('{"q": "vexa probtest", "include_data_problems": true}', 50, 0) ->> 'data_problem_total')::int, 7, '... and says how many shown have one');
select is((public.customer_list('{"q": "vexa probtest"}', 50, 0) ->> 'set_aside')::int, 7, 'a search says how many are set aside');
select is(pg_temp.list('{"data_problems": ["staff"]}'), 1, 'the Data problems filter still shows its kind');

select is((public.customer_table('{"q": "vexa probtest", "columns": ["name"]}') ->> 'total')::int, 2, 'the table search leaves them out too');
select is((public.customer_table('{"data": [{"q": "vexburg"}], "columns": ["name"]}') ->> 'total')::int, 2, '... and with "Search all data"');
select is((public.customer_table('{"q": "vexa probtest", "include_data_problems": true, "columns": ["name"]}') ->> 'total')::int, 9, '... and includes them when asked');
select is((public.customer_export_start('{"reason": "Test export 0544", "columns": ["name"], "file_type": "csv", "table": {"q": "vexa probtest"}}') ->> 'total')::int, 2, 'an export of a search exports what the search shows');
select is((public.customer_export_start(jsonb_build_object('reason', 'Test export 0544', 'columns', jsonb_build_array('name'), 'file_type', 'csv',
  'table', jsonb_build_object('codes', jsonb_build_array(pg_temp.code('clean'), pg_temp.code('staff'))))) ->> 'total')::int, 1, '... and so does an export of ticked rows');
select is((public.customer_export_start('{"reason": "Test export 0544", "columns": ["name"], "file_type": "csv", "table": {"q": "vexa probtest", "include_data_problems": true}}') ->> 'total')::int, 9, '... unless included');
select is(public.customer_search_data_counts('[{"q": "vexburg"}]') ->> 'total', '2', '"Search all data" counts leave them out');
select is((public.customer_search_data_counts('[{"q": "vexburg"}]', null, true) ->> 'total')::int, 9, '... and count them when included');

select * from finish();
rollback;
