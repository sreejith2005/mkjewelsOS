-- 0543: "Search customers" finds people; "Search all data" finds anything from two letters, with every spelling (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(23);

-- 0549: the word recount runs one slice per call; run it to the end.
create function pg_temp.recount() returns integer language plpgsql as $$
begin
  update customer.search_state set words_built_at = null, recount_started_at = null, recount_cursor = null,
         backfill_done_at = coalesce(backfill_done_at, now()), paused = false;
  for i in 1..1000 loop exit when (public.customer_search_words_refresh() ? 'finished'); end loop;
  return (select count(*)::int from customer.search_words where n > 0);
end $$;

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record; town uuid; camp uuid;
begin
  insert into tenants(name, slug) values ('0543 test', 'customer-0543') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK543');
  insert into branches(tenant_id, name, code) values (t, '0543 Store', 'S0543') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0543') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0543@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0543 ' || p.name, 'E0543-' || p.name, p.name || '-0543@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
  insert into customer.ref_values (domain, code, label, kind) values ('place', 'qorvatown', 'Qorvatown', 'city') returning id into town;
  insert into customer.ref_values (domain, code, label, kind, parent_id) values ('place', 'qorvatown-camp-4', 'Qorvatown Camp 4', 'locality', town) returning id into camp;
  insert into fx values ('town', town);
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.id(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.data(p_terms jsonb, p_scopes text[] default null) returns text[] language sql as $$
  select coalesce(array_agg(f.label || ':' || m.level order by f.label), '{}')
    from customer.search_data_match(p_terms, p_scopes) m join fx f on f.id = m.client_id $$;
create function pg_temp.people(p_q text) returns text[] language sql as $$
  select coalesce(array_agg(f.label order by f.label), '{}') from unnest(customer.search_client_ids(p_q)) x join fx f on f.id = x $$;

do $$
declare t uuid := pg_temp.id('tenant'); x uuid; k record;
begin
  for k in select * from (values ('a', '9820054301', 'Asha Qelmehta'), ('b', '9820054302', 'Ravi Qorvan'), ('c', '9820054303', 'Meena Shah'),
                                 ('d', '9820054304', 'Kiran Rao'), ('e', '9820054305', 'Neha Patel'), ('g', '9820054306', 'Sunil Joshi'),
                                 ('p1', '9820054311', 'Pin One'), ('p2', '9820054312', 'Pin Two'), ('p3', '9820054313', 'Pin Three'), ('p4', '9820054314', 'Pin Four'),
                                 ('p5', '9820054315', 'Pin Five'), ('q', '9820054316', 'Pin Elsewhere')) v(l, p, n) loop
    x := customer.find_or_create_client(t, k.p, k.n, 'walkin', now() - interval '5 days');
    insert into fx values (k.l, x);
  end loop;
  -- a: the cleaned town. b: a misspelling in the address. c: the town and a number stuck together. d: an area under it.
  update customer.clients set city = 'Qorvatown', std_codes = jsonb_build_object('city', jsonb_build_array('place:qorvatown')) where id = pg_temp.id('a');
  update customer.clients set address = 'Plot 9, Qorvatwn road' where id = pg_temp.id('b');
  update customer.clients set address = 'Block 2 QORVATOWN4' where id = pg_temp.id('c');
  update customer.clients set locality = 'Camp 4', std_codes = jsonb_build_object('locality', jsonb_build_array('place:qorvatown-camp-4')) where id = pg_temp.id('d');
  -- e: a call note. g: a word that only starts the same ("Qorvi").
  perform customer.record_interaction(pg_temp.id('e'), jsonb_build_object('occurred_at', now() - interval '2 days', 'channel', 'call',
    'direction', 'outbound', 'purpose', 'other', 'source', 'runo', 'notes', 'shifted to qorvatown last year'));
  update customer.clients set occupation = 'Qorvi trader' where id = pg_temp.id('g');
  -- Five customers of the town share PIN 499001; q has the same PIN and nothing else about the town.
  update customer.clients set pincode = '499001', city = 'Qorvatown', std_codes = jsonb_build_object('city', jsonb_build_array('place:qorvatown'))
   where id in (pg_temp.id('p1'), pg_temp.id('p2'), pg_temp.id('p3'), pg_temp.id('p4'), pg_temp.id('p5'));
  update customer.clients set pincode = '499001' where id = pg_temp.id('q');
end $$;

select ok((public.customer_search_index_pass() ->> 'done')::int >= 12, 'the customers are indexed');
select ok(pg_temp.recount() > 0, 'the word list is counted');
select is((select value_id from customer.search_pin_places where pincode = '499001'), pg_temp.id('town'), 'a PIN code belongs to the town most of its customers live in');

-- People search.
select pg_temp.sign_in('boss');
select is(pg_temp.people('qelme'), array['a'], 'a name is found from any word, as typed so far');
select is(pg_temp.people('asha qel'), array['a'], '... several words too');
select is(pg_temp.people('54302'), array['b'], 'five digits of a phone number find the customer');
select is(pg_temp.people('qorvatown'), '{}'::text[], 'a place is not a person: the people search ignores it');

-- Data search.
select is(pg_temp.data('[{"q": "qorvatown"}]'),
  array['a:confirmed', 'b:similar', 'c:confirmed', 'd:related', 'e:confirmed', 'p1:confirmed', 'p2:confirmed', 'p3:confirmed', 'p4:confirmed', 'p5:confirmed', 'q:related'],
  'a whole word finds the value, similar spellings, joined numbers, notes, the area named after it and its PIN code');
select ok(pg_temp.data('[{"q": "qo"}]') @> array['a:confirmed', 'g:confirmed', 'b:confirmed'], 'two letters start the search: every word that starts with them');
select ok(pg_temp.data('[{"q": "qorv"}]') @> array['g:confirmed', 'a:confirmed'], '... and more letters narrow it');
select is(pg_temp.data('[{"q": "qorvatown", "exclude": ["qorvatwn"]}]'), array['a:confirmed', 'c:confirmed', 'd:related', 'e:confirmed', 'p1:confirmed', 'p2:confirmed', 'p3:confirmed', 'p4:confirmed', 'p5:confirmed', 'q:related'], 'a spelling can be left out');
select ok(not (pg_temp.data('[{"q": "qorvatown", "similar": false}]') @> array['b:similar']), 'similar spellings can be switched off');
select is(pg_temp.data('[{"q": "qorvatown"}]', array['remark']), array['e:confirmed'], 'a scope narrows to one kind of fact');
select is(pg_temp.data('[{"mode": "value", "value": "place:qorvatown-camp-4"}]'), array['d:confirmed'], 'a chosen value finds its customers');
select is(pg_temp.data('[{"q": "shifted"}, {"q": "trader"}]'), array['e:confirmed', 'g:confirmed'], 'several terms: a customer matching any of them');
select is(pg_temp.data('[{"q": "qelmehta"}]') || pg_temp.data('[{"q": "qelmeh"}]'), array['a:confirmed'], 'a name counts when the whole word is typed (0636); the start of a name is left to the people search');

select pg_temp.sign_in('boss');
select is((public.customer_list(jsonb_build_object('data', jsonb_build_array(jsonb_build_object('q', 'qorvatown'))), 50, 0) ->> 'total')::int, 11, 'the list shows every customer of the data search');
select is((public.customer_table(jsonb_build_object('data', jsonb_build_array(jsonb_build_object('q', 'qorvatown')), 'columns', jsonb_build_array('name'))) ->> 'total')::int, 11, 'the table counts the same');
select is((public.customer_list(jsonb_build_object('q', 'pin', 'data', jsonb_build_array(jsonb_build_object('q', 'qorvatown'))), 50, 0) ->> 'total')::int, 6, 'the people search narrows the data search');
select is((public.customer_search_data_counts('[{"q": "qorvatown"}]') -> 'by_level' ->> 'similar')::int, 1, 'the counts say how many come from similar spellings');
select ok(public.customer_search_data_suggest('qorva') -> 'words' @> '[{"word": "qorvatown"}]' and public.customer_search_data_suggest('qorva') -> 'values' @> '[{"label": "Qorvatown"}]',
  'typing suggests the words and the cleaned values that start with it');
select ok(public.customer_search_data_words('qorvatown') @> '[{"word": "qorvatwn", "how": "similar"}]', 'every spelling reached is listed');

select pg_temp.sign_in('staff');
select throws_ok($$ select public.customer_search_data_suggest('qo') $$, '42501', null, 'someone without the CRM cannot search');

select * from finish();
rollback;
