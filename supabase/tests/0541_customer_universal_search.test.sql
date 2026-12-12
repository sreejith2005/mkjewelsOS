-- 0541: universal search finds a word in every kind of customer fact, at the right level, exactly and within permissions (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record; town uuid; camp uuid;
begin
  insert into tenants(name, slug) values ('0541 test', 'customer-0541') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK541') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0541 Store', 'S0541') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0541') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0541@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0541 ' || p.name, 'E0541-' || p.name, p.name || '-0541@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
  -- A synthetic town with a spelling and an area under it.
  insert into customer.ref_values (domain, code, label, kind) values ('place', 'zedtown', 'Zedtown', 'city') returning id into town;
  insert into customer.ref_values (domain, code, label, kind, parent_id) values ('place', 'zedtown-camp-2', 'Zedtown Camp 2', 'locality', town) returning id into camp;
  insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind) values (town, 'place', 'Zedtwn', 'zedtwn', 'spelling');
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.id(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.found(p_q text, p_scopes text[] default null, p_possible boolean default false) returns text[] language sql as $$
  select coalesce(array_agg(f.label || ':' || m.level order by f.label), '{}')
    from customer.search_match(p_q, p_scopes, p_possible) m join fx f on f.id = m.client_id $$;

do $$
declare t uuid := pg_temp.id('tenant'); x uuid; k record; i uuid; v_row uuid;
begin
  for k in select * from (values ('a', '9820054101'), ('b', '9820054102'), ('c', '9820054103'), ('d', '9820054104'), ('e', '9820054105'),
                                 ('f', '9820054106'), ('g', '9820054107'), ('h', '9820054108'), ('i', '9820054109'), ('j', '9820054110'),
                                 ('n', '9820054111')) v(l, p) loop
    x := customer.find_or_create_client(t, k.p, 'Kiran Test ' || upper(k.l), 'walkin', now() - interval '5 days');
    insert into fx values (k.l, x);
  end loop;
  -- a: current city cleaned to the town. b: Mumbai now, the town earlier. c: the town stuck to a number in the address.
  update customer.clients set city = 'Zedtown', std_codes = jsonb_build_object('city', jsonb_build_array('place:zedtown')) where id = pg_temp.id('a');
  perform customer.set_field_value(pg_temp.id('b'), 'city', 'ZEDTOWN', 'walkin', now() - interval '4 days');
  update customer.clients set city = 'Mumbai' where id = pg_temp.id('b');
  update customer.clients set address = 'Flat 2, ZEDTOWN3 near station' where id = pg_temp.id('c');
  -- d: an exhibition visit there. e: a call note naming it. f: an unread sheet column naming it.
  perform customer.record_interaction(pg_temp.id('d'), jsonb_build_object('occurred_at', now() - interval '3 days', 'channel', 'exhibition',
    'direction', 'in_person', 'purpose', 'exhibition', 'source', 'exhibition', 'store_name', 'ZEDTOWN EXHIBITION'));
  perform customer.record_interaction(pg_temp.id('e'), jsonb_build_object('occurred_at', now() - interval '2 days', 'channel', 'call',
    'direction', 'outbound', 'purpose', 'other', 'source', 'runo', 'notes', 'customer travelling to zedtown, call later'));
  insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id)
  values (t, 'runo_old', '0541-f', jsonb_build_object('Which Exhibhition', 'Zedtown', 'Mobile Number', '9820054106', 'Name', 'Kiran Test F'), 'x', 'applied', pg_temp.id('f'));
  -- g: the spelling "Zedtwn" in an earlier address. h: an area under the town. i: a misspelling (possible only).
  perform customer.set_field_value(pg_temp.id('g'), 'address', 'Shop 4, Zedtwn market', 'walkin', now() - interval '4 days');
  update customer.clients set address = 'Andheri West' where id = pg_temp.id('g');
  update customer.clients set locality = 'Camp 2', std_codes = jsonb_build_object('locality', jsonb_build_array('place:zedtown-camp-2')) where id = pg_temp.id('h');
  update customer.clients set city = 'Zedtowm' where id = pg_temp.id('i');
  -- j: the word only in a sensitive field. n: nothing about the town.
  update customer.clients set community = 'Zedtown Samaj' where id = pg_temp.id('j');
end $$;

select ok((select count(*) from customer.search_queue where client_id in (select id from fx)) >= 10, 'changes put customers in the search queue');
select ok((public.customer_search_index_pass() ->> 'done')::int >= 10, 'the minute job builds their facts');
select is((select count(*) from customer.search_queue where client_id in (select id from fx))::int, 0, '... and empties the queue');

select is(pg_temp.found('zedtown'),
  array['a:confirmed', 'b:confirmed', 'c:confirmed', 'd:confirmed', 'e:confirmed', 'f:confirmed', 'g:confirmed', 'h:related'],
  'a word finds current, earlier, event, remark, sheet and spelling matches as confirmed, and an area under it as related');
select ok(not ('i:possible' = any (pg_temp.found('zedtown'))), 'a close misspelling is left out unless asked for');
select ok(not ('j:confirmed' = any (pg_temp.found('zedtown'))), 'a sensitive field is not searched without its permission');
select is(pg_temp.found('Zedtown', array['current']), array['a:confirmed', 'c:confirmed', 'h:related'], 'scope current: only values on the profile now');
select is(pg_temp.found('zedtown', array['earlier']), array['b:confirmed', 'g:confirmed'], 'scope earlier: values recorded before');
select is(pg_temp.found('zedtown', array['event', 'remark', 'sheet']), array['d:confirmed', 'e:confirmed', 'f:confirmed'], 'calls, notes and sheet columns');
select is(pg_temp.found('Zedtwn'), pg_temp.found('zedtown'), 'a known spelling finds the same customers');

select ok(public.customer_search_words_rebuild() > 0, 'the word list is built from the index');
select is((select level from customer.search_match('zedtown', null, true) where client_id = pg_temp.id('i')), 'possible', 'asked for, the misspelling is a possible match');

-- The shared search: list, table and exports count the same customers.
select pg_temp.sign_in('boss');
select is((public.customer_list(jsonb_build_object('q', 'zedtown'), 50, 0) ->> 'total')::int, 9, 'the list finds every confirmed and related customer (the sensitive one too for an allowed user)');
select is((public.customer_table(jsonb_build_object('q', 'zedtown', 'columns', jsonb_build_array('name'))) ->> 'total')::int, 9, 'the table counts the same');
select is((public.customer_list(jsonb_build_object('q', 'zedtown', 'search_possible', true), 50, 0) ->> 'total')::int, 10, 'possible matches are added only when asked');
select is((public.customer_list(jsonb_build_object('q', 'zedtown', 'search_scopes', jsonb_build_array('event')), 50, 0) ->> 'total')::int, 1, 'the list takes a scope');
select is((public.customer_search_suggest('zedtown') ->> 'possible')::int, 1, 'the suggestions count possible matches apart');
select is((public.customer_search_suggest('zedtown') -> 'by_scope' ->> 'earlier')::int, 2, '... and customers per kind of fact');
select is((public.customer_search_why('zedtown', array[(select client_code from customer.clients where id = pg_temp.id('b'))]) -> (select client_code from customer.clients where id = pg_temp.id('b')) -> 'lines' -> 0 ->> 'scope'),
  'earlier', 'why it matched: the earlier city');
select is((public.customer_list(jsonb_build_object('q', (select client_code from customer.clients where id = pg_temp.id('n'))), 50, 0) ->> 'total')::int, 1,
  'a customer code is still an exact lookup');

-- Merges and archiving follow at once after the next pass.
select customer.merge_clients(pg_temp.id('n'), pg_temp.id('b'), '0541 test', null);
update customer.clients set archived_at = now(), archive_reason = 'test' where id = pg_temp.id('a');
select public.customer_search_index_pass();
select ok('n:confirmed' = any (pg_temp.found('zedtown', array['earlier'])) and not ('b:confirmed' = any (pg_temp.found('zedtown'))), 'after a merge the kept customer carries the facts');
select ok(not ('a:confirmed' = any (pg_temp.found('zedtown'))), 'an archived customer is no longer found');

select pg_temp.sign_in('staff');
select throws_ok($$ select public.customer_search_suggest('zedtown') $$, '42501', null, 'someone without the CRM cannot search');

-- The CRM V2 store is kept apart.
reset role;
select is((select count(*) from customer.search_facts_all where book = 'v2' and client_id in (select id from fx))::int, 0, 'main customers are not in the CRM V2 store');

select * from finish();
rollback;
