-- 0542: every sheet column is searched, and a contact number written in a sheet is found (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; x uuid;
begin
  insert into tenants(name, slug) values ('0542 test', 'customer-0542') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK542');
  insert into branches(tenant_id, name, code) values (t, '0542 Store', 'S0542') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0542') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss-0542@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0542 boss', 'E0542-boss', 'boss-0542@test.local', 'super_admin', 'active', 'active', true);
  insert into fx values ('tenant', t), ('boss', v_auth);
  x := customer.find_or_create_client(t, '9820054201', 'Kiran Test Sheet', 'walkin', now() - interval '5 days');
  insert into fx values ('f', x);
  insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id)
  values (t, 'runo_old', '0542-f', jsonb_build_object('Spouse Name', 'Meeravati Qzl', 'Spouse Phone', '98200 99876', 'Recording URL', 'https://example.invalid/qzlrec',
          'Mobile Number', '9820054201'), 'x', 'applied', x);
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = 'boss'), 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', (select id from fx where label = 'boss')::text, true);
select public.customer_search_index_pass();

select ok((select id from fx where label = 'f') = any (customer.search_data_client_ids('[{"q": "meeravati"}]')), 'a name written in any sheet column is found');
select ok((select id from fx where label = 'f') = any (customer.search_data_client_ids('[{"q": "9820099876"}]')), 'a contact number written in a sheet is found when it is no customer''s own');
select ok((select id from fx where label = 'f') = any (customer.search_data_client_ids('[{"q": "+91 98200 99876"}]')), '... however the number is typed');
select is(cardinality(customer.search_data_client_ids('[{"q": "qzlrec"}]')), 0, 'technical columns (recording links) are not searched');
select is((select (l ->> 'field') || ': ' || (l ->> 'value') from (select public.customer_search_data_why('[{"q": "meeravati"}]', array[(select client_code from customer.clients where id = (select id from fx where label = 'f'))])
  -> (select client_code from customer.clients where id = (select id from fx where label = 'f')) -> 'lines' -> 0 as l) x), 'Spouse Name: Meeravati Qzl',
  'why it matched names the sheet column');

select * from finish();
rollback;
