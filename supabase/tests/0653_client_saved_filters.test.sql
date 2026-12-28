-- 0653: saved filters of the Client database: private and shared, keeping clients out, by hand, access (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(114);

create temp table fx(label text primary key, id uuid);
grant select on fx to authenticated;
do $$
declare t uuid; t2 uuid; fg uuid; fg2 uuid; b uuid; b2 uuid; b3 uuid; d uuid; d2 uuid; v_auth uuid; p record;
begin
  insert into tenants(name, slug) values ('0653 Example', 'customer-0653') returning id into t;
  insert into tenants(name, slug) values ('0653 other', 'customer-0653-b') returning id into t2;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK653') returning id into fg;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'AH653') returning id into fg2;
  insert into franchise_groups (tenant_id, name, code) values (t2, 'Mumbai', 'MK653');
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, '0653 Store', 'S0653', fg) returning id into b;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, '0653 Store 2', 'S0653B', fg2) returning id into b2;
  insert into branches(tenant_id, name, code) values (t2, '0653 Other', 'S0653C') returning id into b3;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0653') returning id into d;
  insert into departments(tenant_id, branch_id, name, code) values (t2, b3, 'Sales', 'D0653B') returning id into d2;
  insert into fx values ('tenant', t), ('fg', fg), ('fg2', fg2);
  for p in select * from (values ('boss', 'super_admin', t, b), ('second', 'admin', t, b), ('staff', 'staff', t, b), ('ahd', 'staff', t, b2), ('nocrm', 'staff', t, b), ('outsider', 'super_admin', t2, b3)) x(name, role, tenant, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0653@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (p.tenant, v_auth, p.branch, case when p.tenant = t then d else d2 end, '0653 ' || p.name, 'E0653-' || p.name, p.name || '-0653@test.local', p.role::user_role, 'active', 'active', true);
    insert into fx values (p.name, v_auth);
  end loop;
end $$;
create function pg_temp.id(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', case when p_who is null then '' else jsonb_build_object('sub', pg_temp.id(p_who), 'role', 'authenticated')::text end, true),
         set_config('request.jwt.claim.sub', coalesce(pg_temp.id(p_who)::text, ''), true), set_config('request.jwt.claim.role', case when p_who is null then '' else 'authenticated' end, true) $$;
insert into user_permission_overrides (tenant_id, user_profile_id, permission_key, effect)
select pg_temp.id('tenant'), up.id, k.key, k.effect from user_profiles up, (values ('crm.view', 'grant'), ('customers.view_sensitive', 'deny'), ('customers.view_full_phone', 'deny')) k(key, effect) where up.auth_user_id in (pg_temp.id('staff'), pg_temp.id('ahd'))
union all select pg_temp.id('tenant'), up.id, 'crm.view', 'deny' from user_profiles up where up.auth_user_id = pg_temp.id('nocrm') on conflict do nothing;

do $$
declare t uuid := pg_temp.id('tenant'); x uuid; i integer; v_at integer;
begin
  v_at := coalesce((select max(position) from customer.source_columns), 0);
  insert into customer.source_columns (source, header, column_name, position) select 'runo', h, 'c0653_' || row_number() over (), v_at + row_number() over () from unnest(array['Which Exhibhition', 'Name', 'CITY', 'EMAIL']) h on conflict do nothing;
  for i in 1..40 loop
    x := customer.find_or_create_client(t, (9820065300 + i)::text, 'Client ' || i, 'walkin', now() - interval '9 days');
    insert into fx values ('c' || i, x);
  end loop;
  -- 1 to 10: an exhibition; 5 and 6 bought.
  for i in 1..10 loop
    insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id) values (t, 'runo', '0653-' || i, '{"Which Exhibhition": "Zqstall"}', 'e' || i, 'applied', pg_temp.id('c' || i));
  end loop;
  update customer.clients set segment = 'buyer' where id in (pg_temp.id('c5'), pg_temp.id('c6'));
  for i in 9..12 loop perform customer.set_field_value(pg_temp.id('c' || i), 'email', 'zqstallion' || i || '@example.test', 'walkin', now()); end loop;
  update customer.clients set country = 'India' where id = pg_temp.id('c20'); update customer.clients set country = 'Zqland' where id in (pg_temp.id('c21'), pg_temp.id('c22'));
  -- Numbers: Dubai with no country, an Indian mobile with a digit missing that looks like Iran, one with a digit too many, Iran.
  update customer.client_phones set phone = '971501230653' where client_id = pg_temp.id('c23'); update customer.client_phones set phone = '98200653241' where client_id = pg_temp.id('c24');
  update customer.client_phones set phone = '9198200653251' where client_id = pg_temp.id('c25'); update customer.client_phones set phone = '989121230653' where client_id = pg_temp.id('c26');
  update customer.clients set country = 'India' where id = pg_temp.id('c26');
  update customer.clients set community = 'Zqcommunity' where id = pg_temp.id('c27');
  update customer.clients set dob = make_date(1980, extract(month from (now() at time zone 'Asia/Kolkata') + interval '1 month')::int, 10) where id = pg_temp.id('c28');
  update customer.clients set last_contacted_at = now() - interval '200 days' where id = pg_temp.id('c29');
  update customer.clients set last_contacted_at = now() where tenant_id = t and id <> pg_temp.id('c29');
  update customer.clients set franchise_group_id = pg_temp.id('fg') where tenant_id = t; update customer.clients set franchise_group_id = pg_temp.id('fg2') where id in (pg_temp.id('c1'), pg_temp.id('c30'));
  update customer.search_state set batch_size = 200, paused = false, reindex_paused = false;
end $$;
delete from customer.search_queue where client_id not in (select id from fx);
select ok((public.customer_search_index_pass() ->> 'done')::int >= 40, 'the clients are indexed');
do $$ begin
  update customer.search_state set words_built_at = null, recount_started_at = null, recount_cursor = null, backfill_done_at = now();
  for i in 1..1000 loop exit when (public.customer_search_words_refresh() ? 'finished'); end loop;
end $$;

create function pg_temp.labels(p_request jsonb) returns text[] language sql as $$
  select coalesce(array_agg(f.label order by length(f.label), f.label), '{}') from jsonb_array_elements(public.customer_list('{"franchise": "all"}' || p_request, 200, 0) -> 'rows') x join customer.clients_all c on c.client_code = x ->> 'client_code' join fx f on f.id = c.id $$;
create function pg_temp.total(p_request jsonb) returns int language sql as $$ select (public.customer_list('{"franchise": "all"}' || p_request, 1, 0) ->> 'total')::int $$;
create function pg_temp.code(p text) returns text language sql as $$ select client_code from customer.clients_all where id = pg_temp.id(p) $$;
create function pg_temp.save(p jsonb) returns jsonb language sql as $$ select public.customer_saved_filter_save(p) $$;
create function pg_temp.keep(p_label text, p jsonb) returns void language plpgsql as $$ declare v jsonb; begin v := public.customer_saved_filter_save(p); delete from fx where label = p_label; insert into fx values (p_label, (v ->> 'id')::uuid); end $$;
create function pg_temp.saved(p text) returns jsonb language sql as $$ select jsonb_build_object('saved', jsonb_build_array(pg_temp.id(p))) $$;
create function pg_temp.ver(p text) returns int language sql as $$ select version from customer.saved_filters_all where id = pg_temp.id(p) $$;
create function pg_temp.minutes(p_n int default 2) returns void language plpgsql as $$ declare v text := current_setting('request.jwt.claims', true); w text := current_setting('request.jwt.claim.sub', true); begin
  perform pg_temp.sign_in(null);
  for i in 1..p_n loop perform public.customer_search_index_pass(); perform public.customer_saved_filters_pass(); end loop;
  perform set_config('request.jwt.claims', v, true), set_config('request.jwt.claim.sub', w, true); end $$;
create temp table rules(n text primary key, r jsonb);
insert into rules values
  ('stall', '{"franchise": "all", "data": [{"q": "zqstall", "match": "exact"}]}'),
  ('stall_off', '{"franchise": "all", "data": [{"q": "zqstall", "match": "broad", "off": [{"place": "exhibition_called"}]}]}');
select pg_temp.sign_in('boss');

-- A. Saving and using one's own.
select pg_temp.keep('mine', jsonb_build_object('name', '  Stall   people ', 'request', (select r || '{"sort": "best", "columns": ["city"], "codes": ["X"], "limit": 5}' from rules where n = 'stall')));
select is((select array[name, rule::text] from customer.saved_filters where id = pg_temp.id('mine')), array['Stall people', (select r::text from rules where n = 'stall')], 'the question is saved, not the order, the columns or the ticks');
select is(pg_temp.labels(pg_temp.saved('mine')), pg_temp.labels((select r from rules where n = 'stall')), 'using it gives the clients the search gives');
select is(pg_temp.total(pg_temp.saved('mine')), 10, '... ten of them');
select is(pg_temp.labels(pg_temp.saved('mine') || '{"segment": "buyer"}'), array['c5', 'c6'], 'other filters work on top of it');
select is(pg_temp.labels(pg_temp.saved('mine') || '{"data": [{"q": "zqstall", "match": "broad", "topic": null, "off": [{"place": "exhibition_called"}]}]}'), array['c9', 'c10'], '... and another search narrows it');
select is(pg_temp.total(jsonb_build_object('saved_not', jsonb_build_array(pg_temp.id('mine')))), 30, 'Leave out: everyone except them');
select is(public.customer_saved_filter_counts(array[pg_temp.id('mine')], 'all') ->> pg_temp.id('mine')::text, '10', 'its count is what opening it shows');
select is((public.customer_search_places(pg_temp.saved('mine') || '{"franchise": "all", "data": [{"q": "zqstall"}]}') ->> 'total')::int, 10, '"Found in" works on top of it');
select throws_ok($$ select pg_temp.save('{"name": "Nothing", "request": {"franchise": "all", "sort": "name"}}') $$, '22023', null, 'everyone is not a filter');
select throws_ok(format($$ select pg_temp.save('{"name": "stall PEOPLE", "request": %s}') $$, (select r from rules where n = 'stall')), '22023', null, 'two of one''s own with one name are refused');
select pg_temp.keep('two', jsonb_build_object('name', 'Abroad', 'request', '{"franchise": "all", "filter": {"match": "any", "items": [{"field": "country", "op": "is_none_of", "value": ["India"]}, {"field": "phone_country", "op": "is_none_of", "value": ["India"]}]}}'::jsonb));

-- B. Country, and country of the number.
select is(pg_temp.labels(pg_temp.saved('two')), array['c21', 'c22', 'c23', 'c26'], 'another country, or a number of another country; never an empty country, a digit missing or a digit too many');
select is((select array_agg(customer.phone_country(x) order by n) from unnest(array['919820012345', '971501234567', '98200123451', '989121234567', '9198200123451', '14155550123', '447700900123', '9198200', '', null]) with ordinality u(x, n)),
  array['India', 'United Arab Emirates', null, 'Iran', null, 'United States or Canada', 'United Kingdom', null, null, null], 'a number has a country only when it fits that country');
select is(pg_temp.total('{"filter": {"match": "all", "items": [{"field": "phone_country", "op": "is_empty"}]}}'), 2, 'mistyped numbers have none');
select is(pg_temp.labels(jsonb_build_object('saved', jsonb_build_array(pg_temp.id('mine'), pg_temp.id('two')))), array['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c21', 'c22', 'c23', 'c26'], 'two chosen: clients in any of them');
select is(pg_temp.labels('{"filter": {"match": "all", "items": [{"field": "dob", "op": "in_next_month"}]}}'), array['c28'], 'a birthday next month, whatever the year');
select is(pg_temp.labels('{"filter": {"match": "all", "items": [{"field": "dob", "op": "comes_in_days", "value": "70"}]}}'), array['c28'], '... or in the next days');
select is(array[customer.next_occurrence('1980-02-29', '2026-03-01'), customer.next_occurrence('1980-02-29', '2027-02-01'), customer.next_occurrence('1980-12-28', '2026-12-28')], array['2027-02-28', '2027-02-28', '2026-12-28']::date[], '29 February and today');

-- C. For everyone, kept out of All clients.
create temp table before as select pg_temp.total('{}') as n, pg_temp.total('{"show_kept_out": true}') as everyone;
select is((select jsonb_build_array(p -> 'clients', p -> 'bought', p -> 'all_clients', p -> 'after', p -> 'after_keeping_buyers') from public.customer_saved_filter_preview((select r from rules where n = 'stall')) p), '[10, 2, 40, 30, 32]', 'before saving it says what will happen');
select pg_temp.keep('out', jsonb_build_object('name', 'Stall', 'request', (select r from rules where n = 'stall'), 'shared', true, 'keep_out', true, 'expect', 10));
select is(pg_temp.total('{}'), 30, 'All clients goes down by exactly the number promised');
select is(pg_temp.total('{"show_kept_out": true}'), (select everyone::int from before), 'Show everyone is unchanged');
select is(pg_temp.total(pg_temp.saved('out')), 10, 'choosing it shows them');
select is(pg_temp.total(pg_temp.saved('mine')), 10, '... and so does another filter they are in');
select is((select jsonb_build_array(k -> 'clients', k -> 'filters' -> 0 ->> 'name', k -> 'hidden') from (select public.customer_list_filters('all') -> 'kept_out' as k) z), '[10, "Stall", 0]', 'what is not shown is said');
select is((public.customer_list_filters('all') ->> 'total')::int, 30, 'the counts of the list follow'); select is((public.customer_list_filters('all', true) ->> 'total')::int, 40, '... and Show everyone counts everyone');
select is(public.customer_kept_out_matches('{"franchise": "all", "data": [{"q": "zqstall"}]}') -> 0 ->> 'clients', '10', 'a search in All clients says how many more are in the filter');
select is(pg_temp.labels('{"data": [{"q": "zqstall"}]}'), array['c11', 'c12'], '... while it shows the others');
select is((public.customer_search_data_counts('[{"q": "zqstall"}]', 'all') ->> 'total')::int, 2, 'the strength counts agree with the list');
select is((public.customer_search_data_counts('[{"q": "zqstall"}]', 'all', false, pg_temp.saved('out') || '{"franchise": "all"}') ->> 'total')::int, 10, '... also inside a saved filter');
select is((public.customer_search_places('{"franchise": "all", "data": [{"q": "zqstall"}]}') ->> 'total')::int, 2, '... and "Found in"');
select is((public.customer_table('{"franchise": "all", "columns": ["name"]}') ->> 'total')::int, 30, 'the table'); select is((public.customer_field_counts('{"franchise": "all"}') ->> 'total')::int, 30, 'the column counts');
select is((public.customer_export_start(jsonb_build_object('table', '{"franchise": "all"}'::jsonb, 'columns', '["name"]'::jsonb, 'file_type', 'csv', 'reason', 'a synthetic check')) ->> 'total')::int, 30, 'and the export');
select is((public.customer_export_start(jsonb_build_object('table', pg_temp.saved('out') || '{"franchise": "all"}', 'columns', '["name"]'::jsonb, 'file_type', 'csv', 'reason', 'a synthetic check')) ->> 'total')::int, 10, 'an export of the filter holds its clients');

-- D. Kept out never means lost.
select is(pg_temp.labels('{"q": "9820065303"}'), array['c3'], 'found by phone number'); select is(pg_temp.labels(jsonb_build_object('q', pg_temp.code('c3'))), array['c3'], 'by client ID');
select is(public.customer_client_profile(pg_temp.code('c3')) is null, false, 'by link'); select ok(public.customer_form_lookup('9820065303')::text like '%Client 3%', 'by a form');
select ok(public.crm_v1_form_lookup('9820065303')::text like '%Client 3%', 'by a CRM form'); select ok(public.crm_v1_walkin_lookup('9820065303')::text like '%Client 3%', 'in walk-in');
select ok(public.crm_v1_find_by_phone('9820065303')::text like '%Client 3%', 'by phone in CRM'); select ok(public.customer_search('Client 3', 10)::text like '%Client 3%', 'by name in the client picker');
select is(public.customer_kept_out_tags(array[pg_temp.code('c3'), pg_temp.code('c30')]), jsonb_build_object(pg_temp.code('c3'), '["Stall"]'::jsonb), 'with the name of the filter as a tag');

-- E. Buyers may stay.
select is((pg_temp.save(jsonb_build_object('id', pg_temp.id('out'), 'version', 1, 'keep_buyers', true, 'expect', 10)) ->> 'keep_buyers')::boolean, true, 'buyers are kept in All clients too');
select is(pg_temp.total('{}'), 32, '... as promised'); select is(pg_temp.total(pg_temp.saved('out')), 10, '... and they are still in the filter');
select throws_ok(format($$ select pg_temp.save('{"id": "%s", "version": 1, "name": "Late"}') $$, pg_temp.id('out')), 'PT409', null, 'a change on top of someone else''s is refused');
select is((select public.customer_saved_filter_revert(pg_temp.id('out'), 2, 1) ->> 'version'), '3', 'an earlier version is put back');
select is(pg_temp.total('{}'), 32, 'the old members stay in force until the new count is complete');
select isnt((select f -> 'counting' from jsonb_array_elements(public.customer_saved_filters() -> 'filters') f where f ->> 'id' = pg_temp.id('out')::text), 'null'::jsonb, '... which is shown');
select pg_temp.minutes(1);
select is(pg_temp.total('{}'), 30, '... and then the new ones');

-- F. By hand.
select is(public.customer_saved_filter_choose(pg_temp.id('out'), array[pg_temp.code('c2')], false) ->> 'changed', '1', 'removed by hand');
select is(public.customer_saved_filter_choose(pg_temp.id('out'), array[pg_temp.code('c31')], true) ->> 'changed', '1', 'added by hand');
select is(pg_temp.labels(pg_temp.saved('out')), array['c1', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c31'], 'the filter follows'); select ok('c2' = any (pg_temp.labels('{}')) and not 'c31' = any (pg_temp.labels('{}')), '... and All clients');
do $$ begin perform set_config('request.jwt.claims', '', true); update customer.ingest_rows set payload = payload || '{"Name": "Client 2"}' where client_id = pg_temp.id('c2'); perform customer.set_field_value(pg_temp.id('c31'), 'email', 'nothing@example.test', 'walkin', now()); end $$;
select pg_temp.sign_in('boss'); select pg_temp.minutes();
select ok('c2' = any (pg_temp.labels('{}')) and not 'c31' = any (pg_temp.labels('{}')), 'it holds when the sheet is read again');
select lives_ok($$ select pg_temp.save(jsonb_build_object('id', pg_temp.id('out'), 'version', pg_temp.ver('out'), 'request', '{"franchise": "all", "data": [{"q": "zqstall", "match": "broad"}]}'::jsonb)) $$, 'the rule is changed'); select pg_temp.minutes();
select is(pg_temp.labels(pg_temp.saved('out')), array['c1', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c31'], '... a change of the rule');
create temp table m1 as select public.customer_merge(pg_temp.code('c32'), pg_temp.code('c2'), '{}', 'one person') as j; select pg_temp.minutes();
select ok(not 'c32' = any (pg_temp.labels(pg_temp.saved('out'))), 'a merge: the client who stays has the word now, and stays out of the filter as decided');
select lives_ok($$ select public.customer_merge_undo((select coalesce(j ->> 'change_id', j ->> 'change', j ->> 'id')::uuid from m1)) $$, 'the merge is undone'); select pg_temp.minutes();
select ok(not 'c2' = any (pg_temp.labels(pg_temp.saved('out'))) and not 'c32' = any (pg_temp.labels(pg_temp.saved('out'))) and 'c2' = any (pg_temp.labels('{}')), '... and the decision is back with its client');
create temp table m2 as select public.customer_merge(pg_temp.code('c33'), pg_temp.code('c31'), '{}', 'one person') as j; select pg_temp.minutes();
select ok('c33' = any (pg_temp.labels(pg_temp.saved('out'))) and not 'c33' = any (pg_temp.labels('{}')), 'the other way: an added client merged into another takes the decision along');
select lives_ok($$ select public.customer_merge_undo((select coalesce(j ->> 'change_id', j ->> 'change', j ->> 'id')::uuid from m2)) $$, '... undone'); select pg_temp.minutes();
select ok('c31' = any (pg_temp.labels(pg_temp.saved('out'))) and 'c33' = any (pg_temp.labels('{}')), '... each as before');
select lives_ok($$ select public.customer_saved_filter_choose(pg_temp.id('out'), array[pg_temp.code('c2'), pg_temp.code('c31')], null) $$, 'the decisions are taken back');
select ok('c2' = any (pg_temp.labels(pg_temp.saved('out'))) and not 'c31' = any (pg_temp.labels(pg_temp.saved('out'))), '... and the rule decides again');

-- G. New clients, for ten different filters, through a sheet, a form and an edit; and leaving when it is corrected.
create temp table ten(n int primary key, name text, r jsonb, field text, value text, header text);
insert into ten values
  (1, 'place', '{"data": [{"q": "zqpur", "topic": "place", "match": "close"}]}', 'address', '4 Zqpur Road', 'ADDRESS'), (2, 'occupation', '{"data": [{"q": "architect", "topic": "occupation", "match": "close"}]}', 'occupation', 'Architect', 'OCCUPATION'),
  (3, 'name', '{"data": [{"q": "zqnamely", "topic": "name", "match": "exact"}]}', null, 'Zqnamely Person', 'Name'), (4, 'exhibition', '{"data": [{"q": "zqexpo"}]}', 'exhibition_name', 'Zqexpo', 'Which Exhibhition'),
  (5, 'country', '{"filter": {"match": "all", "items": [{"field": "country", "op": "is_any_of", "value": ["Zqonia"]}]}}', 'country', 'Zqonia', null), (6, 'date', '{"filter": {"match": "all", "items": [{"field": "anniversary", "op": "in_next_month"}]}}', 'anniversary', 'next', null),
  (7, 'buyer type', '{"segment": "buyer", "data": [{"q": "zqbuy"}]}', 'address', 'Zqbuy lane', 'ADDRESS'), (8, 'several terms', '{"data": [{"q": "zqfirst"}, {"q": "zqsecond", "match": "exact"}]}', 'address', 'Zqsecond lane', 'ADDRESS'),
  (9, 'sources off', '{"data": [{"q": "zqoff", "off": [{"place": "name"}, {"place": "exhibition_called"}]}]}', 'address', 'Zqoff lane', 'EMAIL'), (10, 'conditions', '{"city": null, "filter": {"match": "all", "items": [{"field": "address", "op": "contains", "value": "zqcond"}, {"match": "any", "items": [{"field": "segment", "op": "is_any_of", "value": ["lead"]}]}]}}', 'address', 'Zqcond house', null);
insert into customer.source_columns (source, header, column_name, position) select 'runo', h, 'c0653b_' || row_number() over (), 95000 + row_number() over () from unnest(array['ADDRESS', 'OCCUPATION']) h on conflict do nothing;
create temp table seen(what text);
do $$
declare k record; v_way text; v_id uuid; v_code text; v_filter uuid; v_all int; t uuid := pg_temp.id('tenant'); i int := 0; v_req jsonb; v_month text := to_char((now() at time zone 'Asia/Kolkata') + interval '1 month', 'YYYY-MM') || '-12'; v_value text; v jsonb; v_label text;
begin
  for k in select * from ten order by n loop
    v_req := k.r || '{"franchise": "all"}';
    perform pg_temp.sign_in('boss');
    v_filter := (public.customer_saved_filter_save(jsonb_build_object('name', 'Ten ' || k.name, 'request', v_req, 'shared', true, 'keep_out', true, 'expect', 1)) ->> 'id')::uuid;
    foreach v_way in array array['sheet', 'form', 'edit'] loop
      continue when (v_way = 'sheet' and k.header is null) or (v_way = 'edit' and k.n = 4); i := i + 1; v_label := 'n' || i;
      perform pg_temp.sign_in(null);
      v_id := customer.find_or_create_client(t, (9820065400 + i)::text, 'New ' || i, 'walkin', now()); insert into fx values (v_label, v_id);
      update customer.clients set franchise_group_id = pg_temp.id('fg'), segment = case when k.n = 7 then 'buyer' else segment end where id = v_id; v_code := pg_temp.code(v_label);
      perform pg_temp.minutes(1); perform pg_temp.sign_in('boss'); v_all := pg_temp.total('{}');
      if not v_label = any (pg_temp.labels('{}')) then insert into seen values (k.name || ' ' || v_way || ': not in All clients at first'); end if;
      v_value := case when k.value = 'next' then v_month else k.value end;
      perform pg_temp.sign_in(null);
      if v_way = 'sheet' then insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id) values (t, 'runo', '0653-t' || i, jsonb_build_object(k.header, v_value), 't', 'applied', v_id);
      elsif k.field is null then perform customer.add_client_name(v_id, v_value, case v_way when 'form' then 'app_form' else 'manual' end, now());
      elsif v_way = 'form' or k.field = 'anniversary' then perform customer.set_field_value(v_id, k.field, v_value, 'app_form', now()); if k.field = 'anniversary' then update customer.clients set anniversary = v_value::date where id = v_id; end if;
      else perform pg_temp.sign_in('boss'); perform public.customer_save_edits(v_code, customer.edit_version(v_id), jsonb_build_array(jsonb_build_object('type', 'field', 'key', k.field) || case when k.n = 2 then jsonb_build_object('values', jsonb_build_array(jsonb_build_object('value', v_value))) else jsonb_build_object('value', v_value, 'written', k.n = 5) end)); end if;
      perform pg_temp.minutes(1); perform pg_temp.sign_in('boss');
      v := jsonb_build_object('saved', jsonb_build_array(v_filter));
      if not v_label = any (pg_temp.labels(v)) then insert into seen values (k.name || ' ' || v_way || ': did not join'); end if;
      if pg_temp.total('{}') <> v_all - 1 then insert into seen values (k.name || ' ' || v_way || ': still in All clients'); end if;
      if pg_temp.labels(v) <> pg_temp.labels(v_req || '{"show_kept_out": true}') then insert into seen values (k.name || ' ' || v_way || ': the filter and the same search differ'); end if;
      -- Corrected away.
      perform pg_temp.sign_in(null);
      if v_way = 'sheet' then update customer.ingest_rows set payload = '{"CITY": "Elsewhere"}' where row_key = '0653-t' || i;
      elsif k.field is null then delete from customer.client_names_all where client_id = v_id and name = v_value; update customer.clients set primary_name = 'New ' || i where id = v_id;
      elsif v_way = 'form' or k.field = 'anniversary' then delete from customer.client_field_values_all where client_id = v_id and field_key = k.field; execute format('update customer.clients set %1$s = null where id = %2$L', case when k.field = 'exhibition_name' then 'email' else k.field end, v_id); update customer.client_answers_all set answers = answers - k.field where client_id = v_id;
      else perform pg_temp.sign_in('boss'); perform public.customer_undo_save(v_code, (select max(version) from customer.edit_saves_all where client_id = v_id), customer.edit_version(v_id)); end if;
      perform pg_temp.minutes(1); perform pg_temp.sign_in('boss');
      if v_label = any (pg_temp.labels(v)) then insert into seen values (k.name || ' ' || v_way || ': did not leave'); end if;
      if pg_temp.total('{}') <> v_all then insert into seen values (k.name || ' ' || v_way || ': All clients is not as before'); end if;
    end loop;
    perform public.customer_saved_filter_revert(v_filter, 1);
  end loop;
end $$;
select is((select string_agg(what, E'\n') from seen), null, 'ten filters: a client joins and leaves by itself, through a sheet, a form and an edit');
select ok((select count(*) from fx where label like 'n%') >= 26, '... each of them tried');

-- H. The same as the search by hand, for fifteen more, and the export.
create temp table fifteen(n int, r jsonb);
insert into fifteen select row_number() over (), v.r::jsonb from (values ('{"segment": "buyer"}'), ('{"segment": "lead", "data": [{"q": "zqstall"}]}'), ('{"q": "client 3"}'), ('{"lifecycle_stage": "lead"}'), ('{"not_contacted_days": 90}'), ('{"contacted_within_days": 30}'),
  ('{"data": [{"q": "zqstall", "off": [{"place": "email"}]}]}'), ('{"data": [{"q": "zqstall"}], "search_strengths": ["exact"]}'), ('{"include_data_problems": true, "segment": "lead"}'), ('{"verification": "not_checked"}'), ('{"first_sources": ["walkin"]}'), ('{"communities": ["Zqcommunity"]}'),
  ('{"filter": {"match": "any", "items": [{"field": "country", "op": "is_not_empty"}, {"field": "dob", "op": "is_not_empty"}]}}'), ('{"cities": ["Nowhere"]}'), ('{"filter": {"match": "all", "items": [{"field": "phone_country", "op": "is_any_of", "value": ["India"]}]}, "data": [{"q": "client", "topic": "name", "match": "exact"}]}')) v(r);
do $$ declare k record; v uuid; e jsonb; a text[]; begin
  delete from seen;
  for k in select * from fifteen loop
    v := (public.customer_saved_filter_save(jsonb_build_object('name', 'Fifteen ' || k.n, 'request', k.r || '{"franchise": "all"}'::jsonb)) ->> 'id')::uuid;
    a := pg_temp.labels(k.r || '{"show_kept_out": true}');
    if a <> pg_temp.labels(jsonb_build_object('saved', jsonb_build_array(v))) then insert into seen values (k.n || ' differs'); end if;
    if (public.customer_saved_filter_counts(array[v], 'all') ->> v::text)::int <> cardinality(a) then insert into seen values (k.n || ' count'); end if;
    e := public.customer_export_start(jsonb_build_object('table', jsonb_build_object('franchise', 'all', 'saved', jsonb_build_array(v)), 'columns', '["name"]'::jsonb, 'file_type', 'csv', 'reason', 'a synthetic check'));
    if (e ->> 'total')::int <> cardinality(a) then insert into seen values (k.n || ' export'); end if;
  end loop;
end $$;
select is((select string_agg(what, ', ') from seen), null, 'fifteen saved filters: the same clients as the search by hand, in the list, the count and the export');

-- I. Something new, a field that is gone, dates.
do $$ begin perform pg_temp.sign_in(null); insert into customer.source_columns (source, header, column_name, position) values ('zoho', 'REMARK', 'c0653z', 96000) on conflict do nothing;
  insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id) values (pg_temp.id('tenant'), 'zoho', '0653-new', '{"REMARK": "met at zqstall"}', 'n', 'applied', pg_temp.id('c35')); end $$;
select pg_temp.minutes(); select pg_temp.sign_in('boss');
select is((select jsonb_agg(jsonb_build_array(j ->> 'what', j ->> 'source', j -> 'clients')) from jsonb_array_elements(public.customer_saved_filter_page(pg_temp.id('out')) -> 'joined') j where j ->> 'kind' = 'place'), '[["Remark", "Zoho CRM (old)", 1]]', 'clients who join through a new place are pointed out');
select lives_ok($$ select public.customer_saved_filter_accept(pg_temp.id('out')) $$, 'accepted'); select is(public.customer_saved_filter_page(pg_temp.id('out')) -> 'joined', '[]', '... and no longer');
insert into customer.field_catalog (key, label, card, data_type, kind, expr) values ('zq_gone', 'Zq gone', 'Other details', 'text', 'answer', '(a.answers ->> ''zq_gone'')');
select pg_temp.keep('gone', '{"name": "Gone", "shared": true, "keep_out": true, "expect": 1, "request": {"franchise": "all", "filter": {"match": "any", "items": [{"field": "zq_gone", "op": "is_not_empty"}, {"field": "email", "op": "contains", "value": "zqstallion11"}]}}}');
delete from customer.field_catalog where key = 'zq_gone';
select throws_like($$ select pg_temp.total(pg_temp.saved('gone')) $$, '%does not work any more%', 'a filter whose field is gone says so, it does not show everyone or nobody');
create temp table t1 as select pg_temp.total('{}') as n; select pg_temp.minutes(1);
select is((select problem from customer.saved_filters where id = pg_temp.id('gone')), 'The field "zq gone" no longer exists.', '... is switched off');
select is((select count(*)::int from notifications n join user_profiles p on p.id = n.user_profile_id where p.auth_user_id = pg_temp.id('boss') and n.event_type = 'customer_saved_filter_off'), 1, '... its owner is told');
do $$ begin perform pg_temp.sign_in(null); update customer.saved_filters_all set counted_at = now() - interval '2 days' where id = pg_temp.id('out'); end $$;
select is((select customer.saved_rule_dated(r) from ten where name = 'date'), true, 'a rule about dates is known as one');
select pg_temp.sign_in('boss');
select pg_temp.keep('birthday', '{"name": "Birthdays", "shared": true, "keep_out": true, "expect": 1, "request": {"franchise": "all", "filter": {"match": "all", "items": [{"field": "dob", "op": "in_next_month"}]}}}');
do $$ begin update customer.saved_filters_all set counted_at = now() - interval '2 days', gen = null where id = pg_temp.id('birthday'); end $$; select pg_temp.minutes(1);
select ok((select gen is not null and counted_at > now() - interval '1 hour' from customer.saved_filters where id = pg_temp.id('birthday')), '... and counted again once a day');

-- J. Delete and undo.
create temp table t2 as select pg_temp.total('{}') as n; select is((public.customer_saved_filter_revert(pg_temp.id('birthday'), 1) ->> 'deleted')::boolean, true, 'deleted');
select is(pg_temp.total('{}'), (select n + 1 from t2), 'its client is back in All clients, none is deleted');
select is(public.customer_saved_filters() -> 'deleted' -> 0 ->> 'name' is not null, true, 'a deleted one is kept for 30 days'); select lives_ok($$ select public.customer_saved_filter_revert(pg_temp.id('birthday'), 2, 1) $$, '... and can be brought back'); select pg_temp.minutes(1);
select is(pg_temp.total('{}'), (select n from t2), '... with its clients');

-- K. Who may do what.
select pg_temp.keep('secret', '{"name": "Zq people", "shared": true, "keep_out": true, "expect": 1, "request": {"franchise": "all", "filter": {"match": "all", "items": [{"field": "community", "op": "has_any_of", "value": ["Zqcommunity"]}]}}}');
select pg_temp.sign_in('staff');
select is((select array_agg(f ->> 'name' order by f ->> 'name') from jsonb_array_elements(public.customer_saved_filters() -> 'filters') f where not (f ->> 'shared')::boolean), null, 'other people''s own filters are not listed');
select is(public.customer_list(pg_temp.saved('mine'), 1, 0) ? 'total', false, '... nor usable by their id') from (select 1) z where false union all select throws_ok($$ select public.customer_list__unmasked(pg_temp.saved('mine'), 1, 0) $$, '22023', null, 'other people''s own filters cannot be used by their id');
select is('c1' = any (pg_temp.labels(pg_temp.saved('out') || '{"franchise": ""}')), false, 'a shared filter shows a person only their franchise');
select throws_ok($$ select public.customer_list__unmasked(pg_temp.saved('secret'), 1, 0) $$, '42501', null, 'one that uses a sensitive field cannot be opened without that permission');
select is((select f from jsonb_array_elements(public.customer_saved_filters() -> 'filters') f where f ->> 'id' = pg_temp.id('secret')::text) ? 'rule', false, '... its rule is not sent'); select is(public.customer_saved_filter_counts(array[pg_temp.id('secret')], 'all') ->> pg_temp.id('secret')::text, null, '... nor its count');
select is(public.customer_kept_out_tags(array[pg_temp.code('c27')]) -> pg_temp.code('c27'), '[null]', '... nor its name on a client');
select is((public.customer_list_filters('all') -> 'kept_out' ->> 'hidden')::int, 1, '... only that there is one');
select throws_ok($$ select public.customer_saved_filter_save__unmasked('{"name": "All of us", "shared": true, "request": {"segment": "buyer"}}') $$, '42501', null, 'sharing needs the permission');
select throws_ok(format($$ select public.customer_saved_filter_save__unmasked('{"id": "%s", "version": %s, "name": "Mine now"}') $$, pg_temp.id('out'), pg_temp.ver('out')), '42501', null, '... and so does changing a shared one'); select throws_ok(format($$ select public.customer_saved_filter_revert__unmasked('%s', %s) $$, pg_temp.id('out'), pg_temp.ver('out')), '42501', null, '... deleting it');
select throws_ok($$ select public.customer_saved_filter_choose__unmasked(pg_temp.id('out'), array['MKC-1'], true) $$, '42501', null, '... and adding clients by hand');
select ok((pg_temp.save('{"name": "Own", "request": {"segment": "buyer"}}') ->> 'mine')::boolean, 'anyone who opens the Client database saves their own');
select pg_temp.sign_in('nocrm'); select throws_ok($$ select public.customer_saved_filters__unmasked() $$, '42501', null, 'without the CRM: refused');
select pg_temp.sign_in('outsider'); select is(public.customer_saved_filters() -> 'filters', '[]', 'another company sees none'); select throws_ok($$ select public.customer_list__unmasked(pg_temp.saved('out'), 1, 0) $$, '22023', null, '... and can use none');
select pg_temp.sign_in(null); select throws_ok($$ select public.customer_saved_filters__unmasked() $$, '42501', null, 'signed out: refused');
do $$ begin perform set_config('customer.company_run', pg_temp.id('tenant') || ':' || gen_random_uuid(), true); end $$;
select is(customer.company_run(), null, 'company rights cannot be claimed without the key'); do $$ begin perform set_config('customer.company_run', '', true); end $$;

-- L. Limits, history, CRM V2.
select pg_temp.sign_in('boss');
do $$ begin for i in 1..20 loop begin perform public.customer_saved_filter_save__unmasked(jsonb_build_object('name', 'Limit ' || i, 'shared', true, 'keep_out', true, 'expect', 1, 'request', jsonb_build_object('cities', jsonb_build_array('Zq' || i)))); exception when sqlstate '22023' then insert into seen values (sqlerrm); exit; end; end loop; end $$;
select ok((select what like 'At most 20 saved filters%' from seen limit 1) and (select count(*) from customer.saved_filters where keep_out and deleted_at is null and tenant_id = pg_temp.id('tenant')) = 20, 'at most 20 keep clients out, said in plain words');
select is((select array_agg(h ->> 'change' order by (h ->> 'version')::int) from jsonb_array_elements(public.customer_saved_filter_page(pg_temp.id('out')) -> 'history') h), array['created', 'buyers', 'restored', 'changed'], 'every change is kept, with who and when');
select ok((select count(*) from audit_logs where action like 'customer_saved_filter%' and tenant_id = pg_temp.id('tenant')) > 40, '... and recorded');
do $$ begin perform set_config('customer.book', 'v2', true); end $$;
select is(array[cardinality(customer.kept_out_gens()), (select count(*)::int from customer.saved_filters)], array[0, 0], 'CRM V2 has none of them'); do $$ begin perform set_config('customer.book', 'main', true); end $$;
select * from finish();
rollback;
