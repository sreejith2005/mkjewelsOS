-- 0643: the list, the table, the ticks and an export show the same clients for the same request (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(48);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; g1 uuid; g2 uuid; b uuid; d uuid; v_auth uuid; x uuid; i integer; p record;
begin
  insert into tenants(name, slug) values ('0643 test', 'customer-0643') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK641') returning id into g1;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'AH641') returning id into g2;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, '0643 Store', 'S0643', g1) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0643') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', g1), ('ahmedabad', g2);
  for p in select * from (values ('boss', 'super_admin'), ('seller', 'staff'), ('plain', 'admin')) v(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0643@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0643 ' || p.name, 'E0643-' || p.name, p.name || '-0643@test.local', p.role::user_role, 'active', 'active', true) returning id into x;
    insert into fx values (p.name, v_auth), (p.name || '_profile', x);
  end loop;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) values
    ((select id from fx where label = 'plain_profile'), t, 'customers.view_sensitive', 'deny'), ((select id from fx where label = 'seller_profile'), t, 'crm.view', 'grant');
  -- Sixty clients that differ in every way a filter asks about.
  for i in 1..60 loop
    x := customer.find_or_create_client(t, '98200' || (64100 + i), 'Zqr Client ' || lpad(i::text, 2, '0'), 'walkin', now() - make_interval(days => i));
    perform customer.set_field_value(x, 'occupation', case i % 4 when 0 then 'Zqrdoctor' when 1 then 'Zqrdoctors clinic' else 'Zqrbanker' end, 'walkin', now());
    insert into fx values ('c' || i, x);
    update customer.clients set
      franchise_group_id = case when i % 5 = 0 then g2 else g1 end, segment = case when i % 3 = 0 then 'buyer' else 'lead' end, buyer_marks = case when i % 7 = 0 then array['runo'] else '{}' end,
      lifecycle_stage = (array['lead', 'engaged', 'visited'])[1 + i % 3], city = case when i % 2 = 0 then 'Mumbai' else 'Pune' end, community = case when i % 4 = 0 then 'Zqrjain' end,
      first_origin = case when i % 6 = 0 then 'Zqrsource' end, last_contacted_at = case when i % 2 = 1 then now() - make_interval(days => i * 3) end,
      verify_status = case i % 5 when 0 then 'verified' when 1 then 'partial' when 2 then 'wrong_number' end,
      data_problems = case when i % 11 = 0 then array['wrong_number'] when i % 13 = 0 then array['staff'] else '{}' end, data_review = case when i = 26 then 'main' end
     where id = x;
    if i % 8 = 0 then insert into customer.follow_ups (tenant_id, client_id, kind, due_at) values (t, x, 'hot', now() + make_interval(days => i - 30)); end if;
  end loop;
  perform customer.search_index_now(id) from fx where label ~ '^c\d';
end $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- The same request to the list, the table and an export: total and clients of each, in order.
create function pg_temp.by_list(r jsonb) returns text language sql as $$
  select (l ->> 'total') || ':' || coalesce((select string_agg(x ->> 'client_code', ',' order by n) from jsonb_array_elements(l -> 'rows') with ordinality u(x, n)), '') from public.customer_list(r, 200, 0) l $$;
create function pg_temp.by_table(r jsonb) returns text language sql as $$
  select (l ->> 'total') || ':' || coalesce((select string_agg(x ->> 'client_code', ',' order by n) from jsonb_array_elements(l -> 'rows') with ordinality u(x, n)), '')
    from public.customer_table('{"sort": "recent"}'::jsonb || r || '{"columns": ["name"], "limit": 200}') l $$;
create function pg_temp.by_export(r jsonb) returns text language plpgsql as $$
declare v jsonb := public.customer_export_start(jsonb_build_object('table', '{"sort": "recent"}'::jsonb || r, 'columns', '["name"]'::jsonb, 'file_type', 'csv', 'reason', 'Test 0643')); v_id uuid := (v ->> 'id')::uuid;
begin
  loop exit when (public.customer_export_prepare(v_id) ->> 'done')::boolean; end loop;
  return (v ->> 'total') || ':' || coalesce((select string_agg(x ->> 'client_code', ',' order by (x ->> 'n')::int) from jsonb_array_elements(public.customer_export_rows(v_id, 0, 2000) -> 'rows') x), '');
end $$;
create temp table combos(n serial, r jsonb);
insert into combos (r) select ('{"franchise": "all"}'::jsonb || x::jsonb) from unnest(array[
  '{}', '{"segment": "buyer"}', '{"segment": "buyer", "clients_only": true, "cities": ["Mumbai"]}', '{"segment": "possible"}', '{"segment": "lead", "verification": "checked"}',
  '{"lifecycle_stage": "visited", "sort": "name"}', '{"communities": ["Zqrjain"]}', '{"first_sources": ["Zqrsource"], "sort": "newest"}', '{"not_contacted_days": 90, "sort": "least_recent"}', '{"contacted_within_days": 30}',
  '{"follow_up_due": true}', '{"data_problems": ["any"]}', '{"data_problems": ["staff"], "segment": "lead"}', '{"include_data_problems": true, "cities": ["Pune"]}', '{"verification": "not_checked"}',
  '{"q": "Zqr Client 1"}', '{"q": "Zqr Client", "segment": "buyer"}',
  '{"data": [{"q": "zqrdoctor"}], "sort": "best"}', '{"data": [{"q": "zqrdoctor"}], "search_strengths": ["exact"], "sort": "best"}', '{"data": [{"q": "zqrdoctor"}], "search_strengths": ["close"], "sort": "best"}',
  '{"data": [{"q": "zqrdoctor", "match": "broad"}], "sort": "best", "include_data_problems": true}', '{"data": [{"q": "zqrdoctor", "match": "exact"}], "sort": "name"}', '{"data": [{"q": "zqrbanker", "topic": "occupation"}], "cities": ["Mumbai"], "segment": "lead"}',
  '{"filter": {"match": "all", "items": [{"field": "city", "op": "is_any_of", "value": ["Pune"]}, {"field": "occupation", "op": "contains", "value": "doctor"}]}, "segment": "buyer"}',
  '{"filter": {"match": "any", "items": [{"field": "data_problems", "op": "has_any_of", "value": ["staff"]}, {"field": "phone", "op": "contains", "value": "64105"}]}, "sort": [{"field": "city", "dir": "asc"}, {"field": "name", "dir": "desc"}]}'
]) x;
select pg_temp.sign_in('boss');
select is(pg_temp.by_table(c.r) || '|' || pg_temp.by_export(c.r), pg_temp.by_list(c.r) || '|' || pg_temp.by_list(c.r), 'list = table = export: ' || (c.r - 'franchise')::text) from combos c order by c.n;

-- The list is right, not only the same everywhere.
select is(public.customer_list('{"franchise": "all"}') ->> 'total', '52', 'data problems stay out (5 wrong numbers, 3 staff), the reviewed one stays in');
select is(public.customer_list('{"franchise": "all", "segment": "buyer"}') ->> 'total', (select count(*)::text from customer.clients where tenant_id = (select id from fx where label = 'tenant') and (segment = 'buyer' or buyer_marks <> '{}') and (data_problems = '{}' or data_review = 'main')), 'Clients: buyers and probable buyers');
select is(public.customer_list(jsonb_build_object('franchise', (select id from fx where label = 'ahmedabad'))) ->> 'total', '11', 'one franchise');
select is(public.customer_list('{"franchise": "all", "data": [{"q": "zqrdoctor"}], "sort": "best"}') -> 'rows' -> 0 ->> 'match_strength', 'exact', 'the strongest match is first');

-- Ticks: only these, or all but these, on top of the same rule.
select is(split_part(pg_temp.by_export(jsonb_build_object('franchise', 'all', 'codes', (select jsonb_agg(client_code) from customer.clients where primary_name in ('Zqr Client 01', 'Zqr Client 02', 'Zqr Client 11')))), ':', 1), '2', 'ticked rows still follow the filter');
select is(split_part(pg_temp.by_export(jsonb_build_object('franchise', 'all', 'except_codes', (select jsonb_agg(client_code) from customer.clients where primary_name in ('Zqr Client 01', 'Zqr Client 02')))), ':', 1), '50', 'every match but the unticked ones');
select is(pg_temp.by_list('{"franchise": "all", "codes": ["MKC-1"], "skip_do_not_call": true}'), pg_temp.by_list('{"franchise": "all"}'), 'ticks and export options never change the list');

-- Chosen columns come with the rows, and any field sorts.
select is(public.customer_list('{"franchise": "all", "columns": ["occupation", "city"], "sort": "name"}') -> 'rows' -> 0 -> 'values', '{"occupation": "Zqrdoctors clinic", "city": "Pune"}', 'chosen columns');
select ok(not (public.customer_list('{"franchise": "all"}') -> 'rows' -> 0) ? 'values', 'none asked, none sent');
select is((public.customer_list('{"franchise": "all", "sort": [{"field": "city", "dir": "desc"}]}') -> 'rows' -> 0 ->> 'city'), 'Pune', 'sorted by a field');
select throws_ok($$ select public.customer_list('{"sort": [{"field": "phone", "dir": "asc"}]}') $$, '22023', 'Cannot sort by phone', 'a field that cannot sort is refused');
select throws_ok($$ select public.customer_list('{"filter": {"match": "all", "items": [{"field": "nothing", "op": "is_empty"}]}}') $$, '22023', 'Unknown field nothing', 'an unknown field is refused');
select is(public.customer_list('{}') ->> 'rules', '1', 'the app can tell this version');

select is(public.customer_export_start('{"columns": ["name"], "file_type": "csv", "reason": "Test 0643"}') ->> 'rules', '1', '... on an export too');

-- Who may see what.
select pg_temp.sign_in('plain');
select is(pg_temp.by_list('{"franchise": "all", "communities": ["Zqrjain"]}'), '0:', 'without sensitive fields, the community filter finds nobody');
select is(pg_temp.by_table('{"franchise": "all", "communities": ["Zqrjain"]}'), '0:', '... in the table too');
select ok(not (public.customer_list('{"franchise": "all", "columns": ["community", "city"]}') -> 'rows' -> 0 -> 'values') ? 'community', '... and the column is not sent');
select pg_temp.sign_in('seller');
select is(pg_temp.by_table('{"franchise": "all"}'), pg_temp.by_list('{"franchise": "all"}'), 'a salesperson: the list and the table agree');
select throws_ok($$ select pg_temp.by_export('{"franchise": "all"}') $$, '42501', null, '... and may not export');
-- Every franchise is open to all today (0437); if the one place that says so is narrowed, everything follows.
create or replace function customer.readable_franchise_ids() returns uuid[] language sql stable security definer set search_path = '' as $$ select array[(select id from public.franchise_groups where code = 'MK641')] $$;
select pg_temp.sign_in('boss');
select is((select count(*)::int from unnest(array[pg_temp.by_list('{"franchise": "all"}'), pg_temp.by_table('{"franchise": "all"}'), pg_temp.by_export('{"franchise": "all"}'),
                                                  pg_temp.by_list(jsonb_build_object('franchise', (select id from fx where label = 'ahmedabad')))]) x where x !~ '^41:' or exists (
             select 1 from customer.clients c where c.franchise_group_id = (select id from fx where label = 'ahmedabad') and strpos(x, c.client_code) > 0)), 0, 'another franchise is in none of them, even when asked for');
select ok(not has_function_privilege('authenticated', 'customer.matching_sql(jsonb, text)', 'execute') and not has_function_privilege('authenticated', 'customer.order_parts(jsonb)', 'execute'), 'the rule is not callable from the app');
select is((select string_agg(proname, ', ') from pg_proc where prosrc ~ 'table_where'), null, 'the old rule is gone');
select ok((select count(*) from pg_proc where prosrc ~ 'customer.matching_sql\(' and proname in ('customer_list__unmasked', 'customer_table__unmasked', 'customer_export_start__unmasked', 'customer_export_prepare__unmasked')) = 4, 'the list, the table and both export steps read the one rule');

select * from finish();
rollback;
