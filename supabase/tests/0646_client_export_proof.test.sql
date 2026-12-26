-- 0646: an export with where the search was found (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; x uuid; i integer; p record;
begin
  insert into tenants(name, slug) values ('0646 test', 'customer-0646') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK644');
  insert into branches(tenant_id, name, code) values (t, '0646 Store', 'S0646') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0646') returning id into d;
  for p in select * from (values ('boss', 'super_admin'), ('plain', 'admin')) v(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0646@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0646 ' || p.name, 'E0646-' || p.name, p.name || '-0646@test.local', p.role::user_role, 'active', 'active', true) returning id into x;
    insert into fx values (p.name, v_auth), (p.name || '_profile', x);
  end loop;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  select (select id from fx where label = 'plain_profile'), t, k, 'deny' from unnest(array['customers.view_sensitive']) k;
  for i in 1..12 loop
    x := customer.find_or_create_client(t, '98200' || (64400 + i), 'Zqs Client ' || lpad(i::text, 2, '0'), 'walkin', now());
    if i <= 4 then perform customer.set_field_value(x, 'occupation', 'Zqsdoctor', 'walkin', now()); end if;
    if i = 5 then perform customer.set_field_value(x, 'community', 'Zqscommunity', 'walkin', now()); end if;
    insert into customer.client_answers (client_id, tenant_id, answers, updated_at, book)
      values (x, t, case when i <= 3 then '{"store": "Zqs store", "first_purchase_date": "2026-01-05", "salesperson": " "}'::jsonb else '{"lead_source": ""}'::jsonb end, now(), 'main')
      on conflict (client_id) do update set answers = excluded.answers;
    update customer.clients set city = case when i <= 6 then 'Pune' end, do_not_call = (i = 1), interaction_count = case when i = 2 then 3 else 0 end where id = x;
    perform customer.search_index_now(x);
  end loop;
end $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.start(p text, p_options text default '{"proof": true}') returns uuid language plpgsql as $$
declare v uuid := (public.customer_export_start(jsonb_build_object('columns', '["name", "phone"]'::jsonb, 'file_type', 'xlsx', 'table', p::jsonb, 'options', p_options::jsonb, 'reason', 'Zqs reason')) ->> 'id')::uuid;
begin perform public.customer_export_prepare(v); return v; end $$;
select pg_temp.sign_in('boss');
create temp table ex as select public.customer_export_rows(pg_temp.start('{"franchise": "all", "data": [{"q": "zqsdoctor"}], "sort": "best"}'), 0, 500) j;
select is((select jsonb_array_length(j -> 'rows') from ex), 4, 'the clients of the search');
select is((select count(*)::int from ex, jsonb_array_elements(j -> 'rows') x where coalesce(j -> 'proof' -> (x ->> 'client_code') -> 'lines' -> 0 ->> 'value', '') <> ''), 4, 'every client has its proof');
select is((select j -> 'proof' -> (j -> 'rows' -> 0 ->> 'client_code') -> 'lines' -> 0 from ex),
          (select public.customer_search_data_why('[{"q": "zqsdoctor"}]', array[(j -> 'rows' -> 0 ->> 'client_code'), 'MKC-0'], null) -> (j -> 'rows' -> 0 ->> 'client_code') -> 'lines' -> 0 from ex), 'the same line as on screen');
select is((select j -> 'proof' -> (j -> 'rows' -> 0 ->> 'client_code') -> 'lines' -> 0 ->> 'field' from ex), 'Occupation', '... with where it was found');
select is((select count(*)::int from ex, jsonb_each(j -> 'proof') p where jsonb_array_length(p.value -> 'lines') <> 1), 0, 'one line for each client');
select ok(not public.customer_export_rows(pg_temp.start('{"franchise": "all", "data": [{"q": "zqsdoctor"}]}', '{}'), 0, 500) ? 'proof', 'only when asked for');
select ok(not public.customer_export_rows(pg_temp.start('{"franchise": "all"}'), 0, 500) ? 'proof', '... and only with a data search');
select is(public.customer_export_history(1) -> 0 ->> 'reason', 'Zqs reason', 'a person gets their own reason back');
select throws_ok($$ select public.customer_search_data_why('[{"q": "a b"}]', array(select 'c' || i from generate_series(1, 101) i)) $$, '22023', 'Ask for up to 100 customers', 'the screen still asks for a page at most');
select throws_ok($$ select customer.search_data_proof('[{"q": "zqsdoctor"}]', '{}', null, 1) from (select set_config('role', 'authenticated', true)) x $$, '42501', null, 'the proof itself is not callable from the app');
reset role;
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) select id, (select tenant_id from user_profiles p where p.id = fx.id), 'customers.export', 'grant' from fx where label = 'plain_profile';
select pg_temp.sign_in('plain');
select is(public.customer_export_history(1) -> 0 -> 'reason', 'null'::jsonb, 'someone else''s reason is not shown');
-- Without full numbers, a number in the proof is masked as everywhere.
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) select id, (select tenant_id from user_profiles p where p.id = fx.id), 'customers.view_full_phone', 'deny' from fx where label = 'plain_profile';
select ok(public.customer_export_rows(pg_temp.start('{"franchise": "all", "data": [{"q": "zqsdoctor"}]}'), 0, 500)::text !~ '98200644', 'masked numbers stay masked in every row');
select is((select count(*)::int from jsonb_array_elements(public.customer_export_rows(pg_temp.start('{"franchise": "all", "data": [{"q": "zqsdoctor"}]}'), 0, 500) -> 'rows') x where x ->> 'client_code' is null or x ->> 'name' is null), 0, '... and the rest is there');

select * from finish();
rollback;
