-- 0645: counts per field for choosing columns, and a person's own column sets (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(21);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; x uuid; i integer; p record;
begin
  insert into tenants(name, slug) values ('0645 test', 'customer-0645') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK643');
  insert into branches(tenant_id, name, code) values (t, '0645 Store', 'S0645') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0645') returning id into d;
  for p in select * from (values ('boss', 'super_admin'), ('plain', 'admin')) v(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0645@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0645 ' || p.name, 'E0645-' || p.name, p.name || '-0645@test.local', p.role::user_role, 'active', 'active', true) returning id into x;
    insert into fx values (p.name, v_auth), (p.name || '_profile', x);
  end loop;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  select (select id from fx where label = 'plain_profile'), t, k, 'deny' from unnest(array['customers.view_sensitive']) k;
  for i in 1..12 loop
    x := customer.find_or_create_client(t, '98200' || (64300 + i), 'Zqs Client ' || lpad(i::text, 2, '0'), 'walkin', now());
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
select pg_temp.sign_in('boss');
create temp table got as select public.customer_field_counts('{"franchise": "all"}') j;
select is((select j ->> 'total' from got), '12', 'everyone in the current result');
select is((select j -> 'counts' ->> 'occupation' from got), '4', 'a field of the client');
select is((select j -> 'counts' ->> 'store' from got), '3', 'an answer from the sheets');
select is((select j -> 'counts' ->> 'first_purchase_date' from got), '3', 'a date answer');
select ok(not (select j -> 'counts' from got) ?| array['salesperson', 'lead_source'], 'blank answers are not data');
select is((select j -> 'counts' ->> 'phone' from got), '12', 'a field read from the numbers');
select is((select j -> 'counts' ->> 'do_not_call' from got), '1', 'yes/no fields count the yes answers');
select is((select j -> 'counts' ->> 'interaction_count' from got), '1', 'numbers count the ones above zero');
select is(public.customer_field_counts('{"franchise": "all", "cities": ["Pune"]}') ->> 'total', public.customer_list('{"franchise": "all", "cities": ["Pune"]}') ->> 'total', 'the same clients as the list');
select is(public.customer_field_counts('{"franchise": "all", "data": [{"q": "zqsdoctor"}]}') -> 'counts' ->> 'occupation', '4', '... with a data search');
select is(public.customer_field_counts('{"franchise": "all", "cities": ["Nowhere"]}'), '{"total": 0, "counts": {}}', 'nobody, nothing');
select is((select j -> 'counts' ->> 'community' from got), '1', 'a sensitive field for who may see it');
select is(public.customer_column_sets_save('[{"name": " Diwali ", "columns": ["city", "occupation", "city"]}]'), '[{"name": "Diwali", "columns": ["city", "occupation"]}]', 'a set is saved, tidy');
select is(public.customer_view_prefs_save('{"default_tab": "activity"}') ->> 'default_tab', 'activity', 'another preference is saved');
select is(public.customer_view_prefs() -> 'column_sets' -> 0 ->> 'name', 'Diwali', '... and the sets are still there');
select is(public.customer_column_sets_save('[{"name": "Two", "columns": ["store"]}]') -> 0 ->> 'name' || (public.customer_view_prefs() ->> 'default_tab'), 'Twoactivity', '... and the other way round');
select throws_ok($$ select public.customer_column_sets_save('[{"name": "A", "columns": ["city"]}, {"name": "a", "columns": ["city"]}]') $$, '22023', 'You already have a set called a', 'names are told apart');
select throws_ok($$ select public.customer_column_sets_save('[{"name": "", "columns": ["city"]}]') $$, '22023', null, 'a set needs a name');
select pg_temp.sign_in('plain');
select ok(not (public.customer_field_counts('{"franchise": "all"}') -> 'counts') ? 'community', 'a sensitive field is not counted for who may not see it');
select is(public.customer_view_prefs() -> 'column_sets', null, 'sets are the person''s own');
select ok(not has_function_privilege('anon', 'public.customer_field_counts(jsonb)', 'execute') and not has_function_privilege('authenticated', 'public.customer_field_counts__unmasked(jsonb)', 'execute')
      and not has_function_privilege('authenticated', 'public.customer_column_sets_save__unmasked(jsonb)', 'execute'), 'only through the wrappers, only signed in');

select * from finish();
rollback;
