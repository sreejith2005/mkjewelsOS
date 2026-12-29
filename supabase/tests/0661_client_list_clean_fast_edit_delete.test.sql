-- 0661: wrong data stays out of a search, a person sets status and stage, clients are deleted and put back (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(54);
create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; x uuid; p record; i integer;
begin
  insert into tenants(name, slug) values ('0661 test', 'customer-0661') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK661');
  insert into branches(tenant_id, name, code) values (t, '0661 Store', 'S0661') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0661') returning id into d;
  for p in select * from (values ('boss', 'super_admin'), ('admin', 'admin'), ('gone', 'super_admin')) v(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0661@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0661 ' || p.name, 'E0661-' || p.name, p.name || '-0661@test.local', p.role::user_role, 'active', (case when p.name = 'gone' then 'inactive' else 'active' end)::user_account_status, p.name <> 'gone') returning id into x;
    insert into fx values (p.name, v_auth);
  end loop;
  insert into fx values ('tenant', t);
  for i in 1..6 loop
    x := customer.find_or_create_client(t, '982006610' || i, case i when 1 then 'Zqcity Asha' when 2 then 'Zqcity Wrong' when 3 then 'Zqpipe Repair' when 4 then 'Zqpipe Watchman' when 5 then 'Zqpipe Buyer' else 'Zqother Person' end, 'walkin', '2026-01-05T06:00:00Z');
    insert into fx values ('c' || i, x);
    perform customer.refresh_client_stats(x); perform customer.search_index_now(x);
  end loop;
  perform customer.set_source_field((select id from fx where label = 'c2'), 'data_status', 'WRONG DATA', 'walkin', now(), now(), null);
  perform customer.refresh_client_stats((select id from fx where label = 'c2'));
  insert into customer.manual_corrections (tenant_id, client_id, kind, field_key, value, version) values (t, (select id from fx where label = 'c5'), 'classification', 'segment', 'buyer', 0);
  perform customer.refresh_client_stats((select id from fx where label = 'c5'));
end $$;
create function pg_temp.id(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.code(p text) returns text language sql as $$ select client_code from customer.clients where id = pg_temp.id(p) $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', coalesce(jsonb_build_object('sub', pg_temp.id(p_who), 'role', 'authenticated')::text, ''), true),
         set_config('request.jwt.claim.sub', coalesce(pg_temp.id(p_who)::text, ''), true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.found(p jsonb) returns text[] language sql as $$
  select coalesce(array_agg(f.label order by f.label), '{}') from jsonb_array_elements(public.customer_list('{"franchise": "all"}'::jsonb || p, 50, 0) -> 'rows') r join fx f on f.id = (r ->> 'client_id')::uuid $$;
create function pg_temp.ver(p text) returns integer language sql as $$ select customer.edit_version(pg_temp.id(p)) $$;
create function pg_temp.classify(p text, k text, v text) returns jsonb language sql as $$
  select public.customer_save_edits__unmasked(pg_temp.code(p), pg_temp.ver(p), jsonb_build_array(jsonb_build_object('type', 'classify', 'key', k, 'value', v))) $$;
create function pg_temp.kind(p text) returns text language sql as $$ select array_to_string(data_problems, ',') from customer.clients where id = pg_temp.id(p) $$;

-- A. Wrong data stays out.
select pg_temp.sign_in('boss');
select is(pg_temp.kind('c2'), 'wrong_data', 'the fixture is wrong data');
select is(pg_temp.found('{}'), array['c1', 'c3', 'c4', 'c5', 'c6'], 'not in All clients');
select is(pg_temp.found('{"q": "zqcity"}'), array['c1'], 'nor in a search of the first box');
select is((public.customer_list('{"franchise": "all", "q": "zqcity"}', 50, 0) ->> 'set_aside')::int, 1, '... which says that one is set aside');
select is(pg_temp.found('{"data": [{"q": "zqcity"}]}'), array['c1'], 'nor in a search of all data');
select is(pg_temp.found('{"q": "zqcity", "include_data_problems": true}'), array['c1', 'c2'], 'shown when asked for');
select is(pg_temp.found('{"q": "9820066102"}'), array['c2'], 'the exact number finds it');
select is(pg_temp.found(jsonb_build_object('q', pg_temp.code('c2'))), array['c2'], '... and the exact client ID');
select is(customer.saved_rule_with_problems('{"q": "zqcity"}'), false, 'a saved name search leaves it out too');
do $$ declare r jsonb; begin r := public.customer_saved_filter_save('{"name": "Zq city", "request": {"franchise": "all", "data": [{"q": "zqcity"}]}}'); insert into fx values ('saved', (r ->> 'id')::uuid); end $$;
select isnt(pg_temp.id('saved'), null, 'a saved filter'); select is(pg_temp.found(jsonb_build_object('saved', jsonb_build_array(pg_temp.id('saved')))), array['c1'], '... lists no wrong data when it is chosen');
select is((select count(*)::int from pg_indexes where schemaname = 'customer' and indexname = 'search_facts_names_idx'), 1, 'names have their own index');
select ok(customer.matching_sql('{"q": "x"}') !~ 'not exists \(select 1 from customer.saved_filter_members', 'kept-out clients are looked up in one list');

-- B. Status and stage by a person.
select lives_ok($$ select pg_temp.classify('c6', 'status', 'wrong_number') $$, 'marked as a wrong number');
select is(pg_temp.kind('c6'), 'wrong_number', '... it is one'); select is('c6' = any (pg_temp.found('{}')), false, '... and leaves All clients');
select ok('wrong_number' = any (customer.client_tags(pg_temp.id('c6'))), '... with its tag'); select is(customer.callable(pg_temp.id('c6')), false, '... and is not called');
do $$ begin perform customer.refresh_client_stats(pg_temp.id('c6')); end $$; select is(pg_temp.kind('c6'), 'wrong_number', 'a sheet that syncs does not change it');
select lives_ok($$ select public.customer_undo_save__unmasked(pg_temp.code('c6'), 1, 1) $$, 'undone'); select is(pg_temp.kind('c6'), '', '... it is as before');
select lives_ok($$ select pg_temp.classify('c2', 'status', 'ok') $$, 'wrong data said to be correct');
select is(pg_temp.found('{"q": "zqcity"}'), array['c1', 'c2'], '... is found again'); select is('wrong_data' = any (customer.client_tags(pg_temp.id('c2'))), false, '... without the tag');
select lives_ok($$ select pg_temp.classify('c2', 'status', null) $$, 'given back to the records'); select is(pg_temp.kind('c2'), 'wrong_data', '... which say wrong data');
select lives_ok($$ select pg_temp.classify('c6', 'lifecycle_stage', 'visited') $$, 'a stage'); select is((select lifecycle_stage from customer.clients where id = pg_temp.id('c6')), 'visited', '... is kept');
select lives_ok($$ select pg_temp.classify('c6', 'lifecycle_stage', null) $$, '... and given back'); select is((select lifecycle_stage from customer.clients where id = pg_temp.id('c6')), 'lead', '... to the contacts');
select throws_ok($$ select pg_temp.classify('c6', 'status', 'nonsense') $$, '22023', null, 'only a status of the list'); select throws_ok($$ select pg_temp.classify('c6', 'client_code', 'x') $$, '22023', null, '... and only these fields');
select is(public.customer_edit_form(pg_temp.code('c2')) -> 'problems_found', '["wrong_data"]', 'the form says what the records found');

-- C. Delete and put back.
select throws_ok($$ select public.customer_delete_preview__unmasked('{"franchise": "all"}') $$, '22023', null, 'never everybody at once');
select is(public.customer_delete_preview('{"franchise": "all", "q": "zqpipe"}') - 'names' - 'limit', '{"clients": 3, "buyers": 1, "visited": 0, "follow_ups": 0, "too_many": false}', 'what a delete would do');
select throws_ok($$ select public.customer_delete_clients__unmasked('{"franchise": "all", "q": "zqpipe"}', 3) $$, 'PT409', null, 'a different number than agreed: refused');
create temp table del as select public.customer_delete_clients('{"franchise": "all", "q": "zqpipe"}', 2, true, 'not clients') as r;
select is((select (r ->> 'deleted')::int from del), 2, 'two deleted, the buyer stays'); select is(pg_temp.found('{"q": "zqpipe"}'), array['c5'], '... gone from the list');
select is(pg_temp.found('{"data": [{"q": "zqpipe"}]}'), array['c5'], '... and from the search of all data');
select is((select count(*)::int from customer.clients where id in (pg_temp.id('c3'), pg_temp.id('c4'))), 2, 'the records stay');
select is(customer.find_or_create_client(pg_temp.id('tenant'), '9820066103', 'Zqpipe Repair', 'runo', now()), pg_temp.id('c3'), 'a sheet that sends them again makes no new client');
do $$ begin perform customer.refresh_client_stats(pg_temp.id('c3')); end $$; select is(pg_temp.found('{"q": "zqpipe"}'), array['c5'], '... and they stay deleted');
select is(jsonb_array_length(public.customer_deletions() -> 0 -> 'people'), 2, 'the deletion is listed');
select is((public.customer_restore_clients((select (r ->> 'id')::uuid from del), array[pg_temp.code('c3')]) ->> 'restored')::int, 1, 'one put back'); select is(pg_temp.found('{"q": "zqpipe"}'), array['c3', 'c5'], '... is in the list');
do $$ begin insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, external_ref) values (pg_temp.id('tenant'), pg_temp.id('c4'), now() + interval '1 minute', 'walk_in', 'inbound', 'other', 'walkin', 'zq-0661'); end $$;
select is(pg_temp.found('{"q": "zqpipe"}'), array['c3', 'c4', 'c5'], 'someone who comes to the store is a client again'); select is(public.customer_deletions(), '[]', '... and no longer listed as deleted');
select is((select count(*)::int from audit_logs where tenant_id = pg_temp.id('tenant') and action in ('customers_deleted', 'customers_put_back')), 2, 'both are recorded');

-- D. Who may.
select pg_temp.sign_in('admin');
select throws_ok($$ select public.customer_delete_clients__unmasked('{"codes": ["MKC-1"]}', 1) $$, '42501', null, 'not without the permission'); select throws_ok($$ select public.customer_deletions__unmasked() $$, '42501', null, '... nor the list');
select throws_ok($$ select public.customer_restore_clients__unmasked(null, array['MKC-1']) $$, '42501', null, '... nor putting back');
select pg_temp.sign_in('gone'); select throws_ok($$ select public.customer_delete_preview__unmasked('{"codes": ["MKC-1"]}') $$, '42501', null, 'an inactive person: refused');
select pg_temp.sign_in(null); select throws_ok($$ select public.customer_delete_preview__unmasked('{"codes": ["MKC-1"]}') $$, '42501', null, 'signed out: refused');
select is(has_function_privilege('anon', 'public.customer_delete_clients(jsonb, integer, boolean, text)', 'execute') or has_function_privilege('authenticated', 'public.customer_delete_clients__unmasked(jsonb, integer, boolean, text)', 'execute'), false, 'only the masked function may be called');
select * from finish();
rollback;
