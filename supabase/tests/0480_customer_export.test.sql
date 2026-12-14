-- 0480: export the customer master with the Customer table's filters.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0480 test', 'customer-0480') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK980') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0480 Store', 'S0480') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0480') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m);
  for p in select * from (values ('boss', 'super_admin'), ('boss2', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0480@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0480 ' || p.name, 'E0480-' || p.name, p.name || '-0480@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- Five named customers: one with two numbers, one do-not-call, one set aside for a wrong number.
do $$
declare i integer;
begin
  for i in 1..5 loop
    perform customer.find_or_create_client((select id from fx where label = 'tenant'), '98200780' || lpad(i::text, 2, '0'), 'Zzq Export ' || i, 'walkin',
                                           now() - make_interval(days => i), case when i = 1 then array['9820078099'] else '{}'::text[] end);
  end loop;
end $$;
update customer.clients set city = 'Mumbai', franchise_group_id = (select id from fx where label = 'mumbai'),
       last_contacted_at = now() - make_interval(days => (right(primary_name, 1))::integer)
 where tenant_id = (select id from fx where label = 'tenant');
update customer.clients set city = 'Pune' where primary_name = 'Zzq Export 4';
update customer.clients set do_not_call = true where primary_name = 'Zzq Export 3';
update customer.clients set data_problems = '{wrong_number}' where primary_name = 'Zzq Export 5';

create function pg_temp.codes(p_id uuid) returns text language sql as $$
  select string_agg(x ->> 'name', ', ' order by (x ->> 'n')::integer) from jsonb_array_elements(public.customer_export_rows(p_id, 0, 100) -> 'rows') x $$;
create function pg_temp.run(p_request text) returns uuid language plpgsql as $$
declare v_id uuid; v jsonb;
begin
  v_id := (public.customer_export_start(p_request::jsonb || '{"reason": "Test export 0480"}') ->> 'id')::uuid;
  loop v := public.customer_export_prepare(v_id); exit when (v ->> 'done')::boolean; end loop;
  return v_id;
end $$;

-- Who may export.
select pg_temp.sign_in('staff');
select throws_ok($$select public.customer_export_start('{"columns": ["name"], "file_type": "csv"}')$$, '42501', null, 'staff may not export');
select throws_ok($$select public.customer_export_history(10)$$, '42501', null, 'nor see the export history');
select pg_temp.sign_in('boss');

-- Checks on the request.
select throws_ok($$select public.customer_export_start('{"columns": [], "file_type": "csv"}')$$, '22023', 'Choose at least one column', 'a column is needed');
select throws_ok($$select public.customer_export_start('{"columns": ["name", "nope"], "file_type": "csv"}')$$, '22023', 'Unknown column nope', 'columns come from the catalogue');
select throws_ok($$select public.customer_export_start('{"columns": ["name", "name"], "file_type": "csv"}')$$, '22023', 'A column is chosen twice', 'no column twice');
select throws_ok($$select public.customer_export_start('{"columns": ["name"], "file_type": "pdf"}')$$, '22023', null, 'only the four file types');

-- The table's own filter: Mumbai, in the table's sort.
create temp table s as select public.customer_export_start('{"reason": "Test export 0480", "table": {"franchise": "all", "filter": {"match": "all", "items": [{"field": "city", "op": "contains", "value": "mumbai"}]},
  "sort": [{"field": "last_contacted_at", "dir": "desc"}]}, "columns": ["name", "phone", "city"], "file_type": "xlsx", "name": "Mumbai list"}') as r;
select is((select (r ->> 'total')::integer from s), 3, 'the count follows the filter and leaves set-aside customers out');
select is((select r -> 'columns' -> 2 ->> 'label' from s), 'City', 'the chosen columns come back with their labels, in order');
select is((select (public.customer_export_prepare((r ->> 'id')::uuid) ->> 'done')::boolean from s), true, 'a small export is prepared in one step');
select is(pg_temp.codes((select (r ->> 'id')::uuid from s)), 'Zzq Export 1, Zzq Export 2, Zzq Export 3', 'rows come in the table''s order');
select is((select public.customer_export_rows((r ->> 'id')::uuid, 0, 1) -> 'rows' -> 0 -> 'phones' from s), '["919820078001", "919820078099"]'::jsonb,
  'every number comes with the row, the main one first');
select is((select public.customer_export_rows((r ->> 'id')::uuid, 0, 1) -> 'rows' -> 0 -> 'values' ->> 'city' from s), 'Mumbai', 'and the chosen columns');
select is((select (public.customer_export_rows((r ->> 'id')::uuid, 0, 2) ->> 'next')::integer from s), 2, 'a full batch says where to continue');
select is((select public.customer_export_rows((r ->> 'id')::uuid, 2, 2) ->> 'next' from s), null, 'the last batch says it is the last');

-- Options and picks.
select is(pg_temp.codes(pg_temp.run('{"table": {"franchise": "all", "skip_do_not_call": true}, "columns": ["name"], "file_type": "whatsapp"}')),
  'Zzq Export 1, Zzq Export 2, Zzq Export 4', 'do-not-call customers can be left out');
select is(pg_temp.codes(pg_temp.run('{"table": {"franchise": "all", "include_data_problems": true, "except_codes": [],
  "codes": ["' || (select client_code from customer.clients where primary_name = 'Zzq Export 5') || '"]}, "columns": ["name"], "file_type": "csv"}')),
  'Zzq Export 5', 'only the ticked rows');
select is(pg_temp.codes(pg_temp.run(('{"table": {"franchise": "all", "sort": [{"field": "name"}], "except_codes": ["'
  || (select client_code from customer.clients where primary_name = 'Zzq Export 2') || '"]}, "columns": ["name"], "file_type": "csv"}'))),
  'Zzq Export 1, Zzq Export 3, Zzq Export 4', 'every match except the unticked rows');
select is((public.customer_table('{"franchise": "all", "skip_do_not_call": true, "columns": ["name"]}') ->> 'total')::integer, 4,
  'export options never change the table');

-- Finishing, history and ownership.
select is((select public.customer_export_finish((r ->> 'id')::uuid, 3) ->> 'status' from s), 'downloaded', 'finishing marks it downloaded');
select is((select count(*)::integer from audit_logs where record_id = (select (r ->> 'id')::uuid from s)
             and action in ('customer_export_started', 'customer_export_downloaded')), 2, 'start and download are audited');
select ok((select public.customer_export_history(10) @> '[{"name": "Mumbai list", "customers": 3, "file_rows": 3, "mine": true}]'::jsonb), 'the history lists it');
select pg_temp.sign_in('boss2');
select throws_ok(format('select public.customer_export_rows(%L, 0, 10)', (select r ->> 'id' from s)), 'P0002', null, 'another person cannot read someone''s export');
select pg_temp.sign_in('boss');

-- A large export is prepared 20,000 at a time, nothing twice.
insert into customer.households (id, tenant_id) values ('00000000-0000-0000-0000-000000000480', (select id from fx where label = 'tenant'));
insert into customer.clients (tenant_id, household_id, primary_name, franchise_group_id)
select (select id from fx where label = 'tenant'), '00000000-0000-0000-0000-000000000480', 'Zzq Bulk ' || g, (select id from fx where label = 'mumbai')
  from generate_series(1, 20050) g;
create temp table big as select (public.customer_export_start('{"reason": "Test export 0480", "table": {"franchise": "all"}, "columns": ["name"], "file_type": "csv"}') ->> 'id')::uuid as id;
select is((select public.customer_export_prepare(id) from big), jsonb_build_object('prepared', 20000, 'total', 20054, 'done', false), 'the first step saves 20,000');
select is((select public.customer_export_prepare(id) ->> 'done' from big), 'true', 'the second step finishes');
select is((select count(distinct client_id)::integer from customer.export_members where export_id = (select id from big)), 20054, 'everyone once');

select * from finish();
rollback;
