-- 0637-0639: every result carries its proof, near words are spellings only, "Looking for" and "Match" (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(76);

create temp table fx(label text primary key, id uuid);
grant select on fx to authenticated;
do $$
declare t uuid; t2 uuid; fg uuid; fg2 uuid; b uuid; b2 uuid; b3 uuid; d uuid; d2 uuid; v_auth uuid; p record;
begin
  insert into tenants(name, slug) values ('MK Jewels', 'customer-0638') returning id into t;
  insert into tenants(name, slug) values ('0638 other', 'customer-0638-b') returning id into t2;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK636') returning id into fg;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'AH636') returning id into fg2;
  insert into franchise_groups (tenant_id, name, code) values (t2, 'Mumbai', 'MK636') ;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, '0638 Store', 'S0638', fg) returning id into b;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, '0638 Store 2', 'S0638B', fg2) returning id into b2;
  insert into branches(tenant_id, name, code) values (t2, '0638 Other', 'S0638C') returning id into b3;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0638') returning id into d;
  insert into departments(tenant_id, branch_id, name, code) values (t2, b3, 'Sales', 'D0638B') returning id into d2;
  insert into fx values ('tenant', t), ('tenant2', t2), ('fg', fg), ('fg2', fg2);
  for p in select * from (values ('boss', 'super_admin', t, b), ('second', 'admin', t, b), ('staff', 'staff', t, b), ('crm', 'staff', t, b), ('outsider', 'super_admin', t2, b3)) x(name, role, tenant, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0638@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (p.tenant, v_auth, p.branch, case when p.tenant = t then d else d2 end, '0638 ' || p.name, 'E0638-' || p.name, p.name || '-0638@test.local', p.role::user_role, 'active', 'active', true);
    insert into fx values (p.name, v_auth);
  end loop;
end $$;
create function pg_temp.id(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', case when p_who is null then '' else jsonb_build_object('sub', pg_temp.id(p_who), 'role', 'authenticated')::text end, true),
         set_config('request.jwt.claim.sub', coalesce(pg_temp.id(p_who)::text, ''), true), set_config('request.jwt.claim.role', case when p_who is null then '' else 'authenticated' end, true) $$;

-- The clients. One per way a match can be shown.
do $$
declare t uuid := pg_temp.id('tenant'); x uuid; k record; n integer := 0; i integer;
begin
  for k in select * from (values
    ('exact', 'Client Exact'), ('spelling', 'Client Spelling'), ('othername', 'Client Othername'), ('within', 'Client Within'), ('pin', 'Client Pin'), ('derived', 'Client Derived'),
    ('remark', 'Client Remark'), ('inname', 'ABC AHMEDNAGAR'), ('sheet', 'Client Sheet'), ('azad', 'Client Azad'), ('ahs', 'Client Ahs'), ('aha', 'Client Aha'), ('apart', 'Client Apart'), ('late', 'Client Late'),
    ('jwname', 'ABC Jewellers'), ('jwocc', 'Client Jwocc'), ('jwaddr', 'Client Jwaddr'), ('jwdata', 'Client Jwdata'), ('jwsource', 'Client Jwsource'), ('jwown', 'MK Jewellers Staff'), ('jwremark', 'Client Jwremark'),
    ('caname', 'CA Raj Example'), ('caocc', 'Client Caocc'), ('caid', 'Client Caid'), ('caaddr', 'Client Caaddr'), ('cfa', 'CFA Meena Example'), ('camid', 'Raj CA Example'), ('caremark', 'Client Caremark'), ('casheet', 'Client Casheet'),
    ('jewelista', 'Client Jewelista'), ('jewellery', 'Client Jwery'), ('thane', 'Client Thane'), ('thank', 'Client Thank'), ('sens', 'Client Sens'), ('phone', 'Client Phone'), ('otherfr', 'Client Otherfr'), ('problem', 'Client Problem')) v(l, name) loop
    n := n + 1;
    x := customer.find_or_create_client(t, (9820063800 + n)::text, k.name, 'walkin', now() - interval '9 days');
    insert into fx values (k.l, x);
  end loop;
  perform customer.set_field_value(pg_temp.id('exact'), 'city', 'AHMEDNAGAR', 'walkin', now() - interval '3 days');
  perform customer.set_field_value(pg_temp.id('spelling'), 'address', '12 Savedi Road AHEMADNAGAR', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('othername'), 'city', 'AHILYANAGAR', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('within'), 'city', 'Zqshirdi', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('derived'), 'pincode', '414001', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('remark'), 'feedback', 'A long note about many things. She lives in Ahmednagar with her family', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('late'), 'address', repeat('Plot number seven behind the old market yard, ', 14) || 'near Ahmednagar station', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('azad'), 'address', 'Azadnagar', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('ahs'), 'address', 'Ahsnagar', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('aha'), 'address', 'Ahanagar', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('apart'), 'address', 'Ahmed Nagar chowk', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('jwocc'), 'occupation', 'jeweller', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('jwaddr'), 'address', 'Opp XYZ Jewellers, Station Road', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('jwdata'), 'data_status', 'Jewels Data', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('jwsource'), 'lead_source', 'MK Jewels', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('jwremark'), 'feedback', 'Asked about jewellers making charge', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('caocc'), 'occupation', 'Chartered Accountant', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('caaddr'), 'address', '5 CA Road', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('caremark'), 'feedback', 'Spoke to the wife, he is a CA in Pune', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('jewelista'), 'exhibition_name', 'Jewelista', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('jewellery'), 'feedback', 'likes jewellery', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('thane'), 'city', 'Thane', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('thank'), 'feedback', 'said thank you', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('sens'), 'community', 'Zqcommunity', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('phone'), 'feedback', 'call back on 98200 77665 ahmednagar branch', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('otherfr'), 'city', 'Ahmednagar', 'walkin', now());
  perform customer.set_field_value(pg_temp.id('problem'), 'city', 'Ahmednagar', 'walkin', now());
  update customer.clients set franchise_group_id = pg_temp.id('fg') where tenant_id = t;
  update customer.clients set franchise_group_id = pg_temp.id('fg2') where id = pg_temp.id('otherfr');
  -- A place under the district.
  insert into customer.ref_values (domain, code, label, kind, parent_id) select 'place', 'zqshirdi', 'Zqshirdi', 'city', id from customer.ref_values where domain = 'place' and code = 'maharashtra-ahmednagar-district';
  update customer.clients set std_codes = '{"city": ["place:zqshirdi"]}' where id = pg_temp.id('within');
  -- PIN 414099: at least five customers of Ahmednagar have it, and "pin" has only that.
  insert into customer.search_pin_places (pincode, value_id, customers, share) select '414099', id, 5, 1 from customer.ref_values where domain = 'place' and code = 'ahmednagar';
  update customer.clients set pincode = '414099' where id = pg_temp.id('pin');
  update customer.clients set data_problems = '{bad_name}' where id = pg_temp.id('problem');
  -- Sheet rows: the place in a column, a random id with "ca", an occupation column, a phone in a technical column.
  i := coalesce((select max(position) from customer.source_columns where source = 'runo_old'), 0);
  insert into customer.source_columns (source, header, column_name, position) values ('runo_old', 'CITY (OTHER)', 'c0638_1', i + 1), ('runo_old', 'Customer Id', 'c0638_2', i + 2), ('runo_old', 'OCCUPATION (OTHER)', 'c0638_3', i + 3), ('runo_old', 'Zq New Column', 'c0638_4', i + 4)
    on conflict do nothing;
  insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id) values
    (t, 'runo_old', '0638-1', '{"CITY (OTHER)": "Ahmednagar camp", "Zq New Column": "zqnewword"}', 'x1', 'applied', pg_temp.id('sheet')),
    (t, 'runo_old', '0638-2', '{"Customer Id": "77f5ca9b1", "callId": "98200 88123"}', 'x2', 'applied', pg_temp.id('caid')),
    (t, 'runo_old', '0638-3', '{"OCCUPATION (OTHER)": "C.A."}', 'x3', 'applied', pg_temp.id('casheet'));
end $$;
do $$ begin for i in 1..20 loop perform public.customer_process_place_queue(); end loop; end $$;
select customer.occupation_words_apply();
delete from customer.search_queue where client_id not in (select id from fx);
do $$ begin perform set_config('customer.x', '', true); update customer.search_state set batch_size = 200, paused = false, reindex_paused = false; end $$;
select ok((public.customer_search_index_pass() ->> 'done')::int >= 37, 'the clients are indexed');
do $$ begin
  update customer.search_state set words_built_at = null, recount_started_at = null, recount_cursor = null, backfill_done_at = coalesce(backfill_done_at, now());
  for i in 1..1000 loop exit when (public.customer_search_words_refresh() ? 'finished'); end loop;
  insert into customer.search_pin_places (pincode, value_id, customers, share) select '414099', id, 5, 1 from customer.ref_values where domain = 'place' and code = 'ahmednagar' on conflict do nothing;
end $$;

create function pg_temp.found(p_terms jsonb, p_scopes text[] default null) returns text[] language sql as $$
  select coalesce(array_agg(f.label || ':' || customer.search_strength_key(m.strength) order by f.label), '{}') from customer.search_data_match(p_terms, p_scopes) m join fx f on f.id = m.client_id $$;
create function pg_temp.labels(p_terms jsonb) returns text[] language sql as $$ select coalesce(array_agg(f.label order by f.label), '{}') from customer.search_data_match(p_terms) m join fx f on f.id = m.client_id $$;
create function pg_temp.code(p text) returns text language sql as $$ select client_code from customer.clients_all where id = pg_temp.id(p) $$;
create function pg_temp.line(p text, p_terms jsonb) returns jsonb language sql as $$
  select public.customer_search_data_why(p_terms, array[pg_temp.code(p)]) -> pg_temp.code(p) -> 'lines' -> 0 $$;
select pg_temp.sign_in('boss');

-- A. The table of the brief, row by row.
create temp table found_a as select unnest(pg_temp.found('[{"q": "ahmednagar"}]')) as x;
select ok('exact:exact' in (select x from found_a), 'written exactly');
select is(pg_temp.line('exact', '[{"q": "ahmednagar"}]') ->> 'value', 'AHMEDNAGAR', '... shows what was written');
select is(pg_temp.line('exact', '[{"q": "ahmednagar"}]') ->> 'field', 'City', '... with the field');
select is(pg_temp.line('exact', '[{"q": "ahmednagar"}]') ->> 'source', 'Store walk-in form', '... and the source');
select ok('spelling:spelling' in (select x from found_a) and pg_temp.line('spelling', '[{"q": "ahmednagar"}]') ->> 'value' like '%AHEMADNAGAR%' and pg_temp.line('spelling', '[{"q": "ahmednagar"}]') ->> 'how' = 'spelling', 'a spelling says so');
select ok('othername:other_name' in (select x from found_a), 'another name of the place is found');
select is((select array[l ->> 'value', l ->> 'how', l ->> 'of'] from pg_temp.line('othername', '[{"q": "ahmednagar"}]') l), array['AHILYANAGAR', 'another_name', 'Ahmednagar'], '... shows AHILYANAGAR, another name of Ahmednagar, never the cleaned value');
select ok('within:within' in (select x from found_a), 'a place under it is found');
select is((select array[l ->> 'value', l ->> 'of', l ->> 'of_kind'] from pg_temp.line('within', '[{"q": "ahmednagar"}]') l), array['Zqshirdi', 'Ahmednagar', 'district'], '... in Ahmednagar district');
select ok('pin:within' in (select x from found_a), 'a PIN code is found');
select is((select array[l ->> 'field', l ->> 'value', l ->> 'how', l ->> 'of'] from pg_temp.line('pin', '[{"q": "ahmednagar"}]') l), array['Pincode', '414099', 'pin', 'Ahmednagar'], '... with the PIN code and its place');
select ok('derived:worked_out' in (select x from found_a), 'a worked-out district is found, and is not called exact');
select is((select array[l ->> 'field', l ->> 'value', l ->> 'worked_out', l -> 'via' ->> 'field', l -> 'via' ->> 'value', l ->> 'source'] from pg_temp.line('derived', '[{"q": "ahmednagar"}]') l),
  array['District', 'Ahmednagar', 'true', 'Pincode', '414001', 'Store walk-in form'], '... worked out from pincode 414001');
select ok('remark:exact' in (select x from found_a) and pg_temp.line('remark', '[{"q": "ahmednagar"}]') ->> 'value' like '%lives in Ahmednagar%', 'in a remark');
select ok('inname:exact' in (select x from found_a) and pg_temp.line('inname', '[{"q": "ahmednagar"}]') ->> 'field' = 'Name', 'in the name');
select is((select array[l ->> 'field', l ->> 'value'] from pg_temp.line('sheet', '[{"q": "ahmednagar"}]') l), array['CITY (OTHER)', 'Ahmednagar camp'], 'a sheet row shows the heading as written and only the matching cell');
select ok('late:exact' in (select x from found_a) and pg_temp.line('late', '[{"q": "ahmednagar"}]') ->> 'value' like '…%near Ahmednagar station', 'a match late in a long address is shown, centred');
select is((select substr(l ->> 'value', (l -> 'marks' -> 0 ->> 0)::int + 1, (l -> 'marks' -> 0 ->> 1)::int) from pg_temp.line('late', '[{"q": "ahmednagar"}]') l), 'Ahmednagar', '... and the positions point at the word');
select ok('apart:spelling' in (select x from found_a), '"Ahmed Nagar" is the same as "ahmednagar"');
select ok((select array_agg(x) from found_a) @> pg_temp.found('[{"q": "ahmed nagar"}]', null) or pg_temp.labels('[{"q": "ahmed nagar"}]') @> array['exact', 'apart', 'othername'], '... both ways');

-- The invariant: every client returned has a proof line, and the totals agree.
create temp table runs as
with t(q) as (select unnest(array['ahmednagar','ahilyanagar','ahmed nagar','414001','414099','jewellers','jeweller','jewellery','jewels','jewellista','jewelista','ca','c.a.','cfa','dr','doctor','chartered accountant','thane','tha','thank','mumbai','pune',
    'road','station road','client','walk','raj','example','zqshirdi','zqnewword','camp','market','mk','mk jewels','9820088123','zqcommunity','lives','azadnagar','opp','occupation','savedi road','he is','family','nobodyhasthis','abc'])),
 m(match) as (values ('broad'), ('close'), ('exact')), tp(topic) as (select key from customer.search_topics union all select null)
select t.q, m.match, tp.topic, jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('q', t.q, 'match', m.match, 'topic', tp.topic))) as terms from t, m, tp;
create temp table checked as
select r.*, c.counts, (select count(*)::int from jsonb_object_keys(w.why)) as with_entry,
       (select count(*)::int from jsonb_each(w.why) e where jsonb_array_length(e.value -> 'lines') > 0 and not exists (select 1 from jsonb_array_elements(e.value -> 'lines') l where coalesce(l ->> 'value', '') = '' or coalesce(l ->> 'field', '') = '')) as with_proof,
       (select coalesce(sum(value::int), 0)::int from jsonb_each_text(c.counts -> 'by_strength')) as strengths,
       (select count(*)::int from customer.search_data_match(r.terms) m join customer.clients cl on cl.id = m.client_id where w.why -> cl.client_code ->> 'strength' is distinct from customer.search_strength_key(m.strength)) as other_strength
  from runs r cross join lateral (select public.customer_search_data_counts__unmasked(r.terms, 'all', true) as counts) c
  cross join lateral (select public.customer_search_data_why__unmasked(r.terms, array(select cl.client_code from customer.clients cl where cl.id = any ((select customer.search_data_client_ids(r.terms))::uuid[]))) as why) w;
select ok((select count(*) from checked) >= 40 * 3 * 8, 'at least 40 terms, each with every Match and Looking for');
select is((select count(*)::int from checked where (counts ->> 'total')::int > 0) > 200, true, '... many of them find someone');
select is((select string_agg(concat_ws('/', q, match, topic), ', ') from checked where with_proof <> (counts ->> 'total')::int), null, 'every client returned has a proof line: total = clients with proof');
select is((select string_agg(concat_ws('/', q, match, topic), ', ') from checked where strengths <> (counts ->> 'total')::int), null, 'the strengths add up to the total');
select is((select string_agg(concat_ws('/', q, match, topic), ', ') from checked where other_strength > 0), null, 'the label of a client is the strength it was found with');

-- B. Spellings.
select is((select array_agg(w order by w) from unnest(array['ahmadnagar','ahemednagar','ahmedanagar','ahmdnagar','ahemadnagar','ahemdnagar','azadnagar','ahsnagar','ahanagar']) w where customer.search_spelling('ahmednagar', w) = 1),
  array['ahemadnagar','ahemdnagar','ahemednagar','ahmadnagar','ahmdnagar','ahmedanagar'], 'ahmednagar keeps its six spellings and no other town');
select is((select array_agg(w order by w) from unnest(array['jeweller','jewellery','jwellers','jewelers','jewels']) w where customer.search_spelling('jewellers', w) = 1), array['jewelers','jeweller','jewellery','jwellers'], 'jewellers is not jewels');
select is(array[customer.search_spelling('ulhasnagar', 'ulashnagar'), customer.search_spelling('ca', 'cs'), customer.search_spelling('thane', 'thank'), customer.search_spelling('mumbai', 'pumbai')]::int[], array[1, 0, 2, 1], 'by length: none up to 3 letters, offered at 4 and 5, the first letter only as the one edit');
select ok(not pg_temp.labels('[{"q": "ahmednagar"}]') && array['azad', 'ahs', 'aha'], 'azadnagar, ahsnagar and ahanagar are not Ahmednagar');
select ok(pg_temp.labels('[{"q": "tha"}]') @> array['thane'], '"tha" in Broad still finds Thane');
select ok(not pg_temp.labels('[{"q": "thane"}]') && array['thank'], 'thane does not silently include "thank"');
select ok(public.customer_search_data_words('thane') @> '[{"word": "thank", "how": "similar", "auto": false}]', '... it is offered, unticked');
select ok(pg_temp.labels('[{"q": "thane", "include": ["thank"]}]') @> array['thank'], '... and found when ticked');

select is(public.customer_search_reject_word('ahmednagar', 'ahemadnagar') ->> 'saved', 'true', 'the company says a spelling is not the same');
select pg_temp.sign_in('second');
select ok(not pg_temp.labels('[{"q": "ahmednagar"}]') && array['spelling'], '... it stays out for another person');
select ok(public.customer_search_rejected_words('ahmednagar') -> 'words' @> '[{"word": "ahemadnagar"}]', '... and is listed');
select pg_temp.sign_in('boss');
select is(public.customer_search_reject_word('ahmednagar', 'ahemadnagar', true) ->> 'saved', 'true', 'it can be undone');
select ok(pg_temp.labels('[{"q": "ahmednagar"}]') @> array['spelling'], '... and comes back');
select is((select count(*)::int from audit_logs where tenant_id = pg_temp.id('tenant') and action in ('customer_search_word_not_same', 'customer_search_word_same_again')), 2, 'both are in the audit log');

-- C. Looking for and Match.
select is(pg_temp.found('[{"q": "jewellers", "topic": "occupation", "match": "close"}]'), array['jwname:exact', 'jwocc:spelling'], 'jewellers as an occupation: the trade name and the occupation; not an address, a data status, a source, this company or a remark about a product');
select ok(pg_temp.labels('[{"q": "jewellers", "topic": "occupation", "match": "close", "left_out": true}]') @> array['jwaddr', 'jwremark'], 'those left out can be added back');
select is((public.customer_search_data_counts('[{"q": "jewellers", "topic": "occupation", "match": "close"}]', 'all') -> 'left_out' -> 'only' ->> 'place')::int, 1, 'and the count says the word is only in an address');
select is(pg_temp.found('[{"q": "CA", "topic": "occupation", "match": "close"}]'), array['camid:possible', 'caname:exact', 'caocc:other_name', 'caremark:possible', 'casheet:other_name'],
  'CA as an occupation: at the start of a name, the occupation field and column; possible elsewhere in a name or said in a remark; no id, no street, no CFA');
select is(pg_temp.line('caocc', '[{"q": "CA", "topic": "occupation", "match": "close"}]') ->> 'value', 'Chartered Accountant', '... with what the field says');
select ok(pg_temp.labels('[{"mode": "value", "value": "occupation:accounts-and-finance", "q": "Accounts and Finance", "topic": "occupation", "match": "close"}]') @> array['caname', 'caocc', 'cfa', 'casheet'], 'the parent finds both CA and CFA');
select ok(not pg_temp.labels('[{"mode": "value", "value": "occupation:chartered-accountant", "q": "Chartered Accountant", "topic": "occupation", "match": "close"}]') && array['cfa'], '... and Chartered Accountant only CA');
select ok(pg_temp.found('[{"mode": "value", "value": "occupation:chartered-accountant", "q": "CA", "topic": "occupation", "match": "close"}]') @> array['caname:exact', 'caocc:exact'], 'a value chosen by typing its other name counts that word as written');
select ok(not pg_temp.labels('[{"q": "ca"}]') && array['caid'], 'a random id is not searched as words');
select ok(pg_temp.labels('[{"q": "9820088123"}]') @> array['caid'], 'a phone number in a technical column still is');
select is(pg_temp.found('[{"q": "Jewellista", "match": "exact"}]'), '{}'::text[], 'Exact "Jewellista" finds nobody');
select is(public.customer_search_data_counts('[{"q": "Jewellista", "match": "exact"}]', 'all') -> 'instead' -> 0 -> 'words' -> 0 ->> 'word', 'jewelista', '... and offers jewelista');
select is(pg_temp.found('[{"q": "jewelista", "match": "exact"}]'), array['jewelista:exact'], 'Exact "jewelista" finds only that word');
select is(pg_temp.labels('[{"q": "station road", "match": "exact"}]'), array['jwaddr'], 'Exact with several words is that phrase in that order');
select is(pg_temp.labels('[{"q": "road station", "match": "exact"}]'), '{}'::text[], '... not in another order');
select ok(not pg_temp.labels('[{"q": "ahmednagar", "match": "exact"}]') && array['derived', 'othername', 'spelling', 'pin', 'within'], 'Exact shows only what somebody wrote');
select ok(not pg_temp.labels('[{"q": "tha", "match": "close"}]') && array['thane'], 'Close does not take words that only start the same');
select ok(not pg_temp.labels('[{"q": "ahmednagar", "topic": "place"}]') && array['remark', 'inname'] and pg_temp.labels('[{"q": "ahmednagar", "topic": "place"}]') @> array['exact', 'sheet', 'derived'], 'Place reads place fields and place columns');
select is(pg_temp.labels('[{"q": "zqnewword", "topic": "place"}]') || pg_temp.labels('[{"q": "zqnewword"}]'), array['sheet'], 'an unknown column is found under Anything only');
select throws_ok($$ select * from customer.search_data_match('[{"q": "x1", "topic": "nonsense"}]') $$, '22023', null, 'an unknown topic is refused');
select is(public.customer_search_data_suggest('CA') -> 'values' -> 0 ->> 'label', 'Chartered Accountant', '"CA" suggests Chartered Accountant first');

-- The list, the table and the export are one search.
select is((public.customer_list('{"data": [{"q": "ahmednagar"}], "franchise": "all"}', 50, 0) ->> 'total')::int, (public.customer_table('{"data": [{"q": "ahmednagar"}], "franchise": "all", "columns": ["name"]}') ->> 'total')::int, 'the list and the table (which exports read) give the same total');
select is((public.customer_list('{"data": [{"q": "ahmednagar"}], "franchise": "all"}', 50, 0) ->> 'total')::int, (public.customer_search_data_counts('[{"q": "ahmednagar"}]', 'all') ->> 'total')::int, '... and so do the counts');
select is((public.customer_list('{"data": [{"q": "ahmednagar"}], "franchise": "all", "search_strengths": ["worked_out"]}', 50, 0) ->> 'total')::int, 1, 'a strength narrows the list');
select is((select array_agg(distinct x ->> 'match_strength') from jsonb_array_elements(public.customer_list('{"data": [{"q": "ahmednagar"}], "franchise": "all", "sort": "best"}', 3, 0) -> 'rows') x), array['exact'], 'Best match puts exact first');

-- Access.
select ok(not has_function_privilege('anon', 'public.customer_search_rejected_words(text)', 'execute') and not has_function_privilege('anon', 'public.customer_search_reject_word(text,text,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.customer_search_reject_word__unmasked(text,text,boolean)', 'execute') and not has_function_privilege('authenticated', 'customer.search_data_hits(jsonb,text[],uuid[],boolean,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'customer.search_index_now(uuid)', 'execute'), 'signed out: nothing; signed in: only the wrappers');
select pg_temp.sign_in('staff');
select throws_ok($$ select public.customer_search_data_counts('[{"q": "ahmednagar"}]') $$, '42501', null, 'without the CRM: no counts');
select throws_ok($$ select public.customer_search_rejected_words('ahmednagar') $$, '42501', null, '... no list of words');
select throws_ok($$ select public.customer_search_reject_word('ahmednagar', 'ahemadnagar') $$, '42501', null, '... and no saving');
select pg_temp.sign_in('outsider');
select is(public.customer_search_data_why('[{"q": "ahmednagar"}]', array[pg_temp.code('exact')]), '{}'::jsonb, 'another company gets no proof of our clients');
select is((public.customer_search_data_counts('[{"q": "ahmednagar"}]', 'all') ->> 'total')::int, 0, '... and counts none');

-- A person with the CRM but without sensitive fields, other franchises or full numbers.
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
select p.id, p.tenant_id, x.k, x.e from user_profiles p, (values ('crm.view', 'grant'), ('customers.view_sensitive', 'deny'), ('customers.view_full_phone', 'deny'), ('customers.manage_reference_values', 'deny')) x(k, e)
 where p.auth_user_id = pg_temp.id('crm');
select pg_temp.sign_in('crm');
select is((public.customer_search_data_counts('[{"q": "zqcommunity"}]', 'all') ->> 'total')::int, 0, 'a sensitive value is not found without its permission');
select ok(public.customer_search_data_why('[{"q": "ahmednagar"}]', array[pg_temp.code('phone')]) -> pg_temp.code('phone') -> 'lines' -> 0 ->> 'value' not like '%98200 77665%', 'a number inside a proof line is masked');
select throws_ok($$ select public.customer_search_reject_word('ahmednagar', 'ahemadnagar') $$, '42501', null, 'saving "Not the same" for everyone needs the data standards permission');


-- Everyone reads every franchise today (0437); customer.readable_franchise_ids() is the one place a narrower rule comes back.
create or replace function customer.readable_franchise_ids() returns uuid[] language sql stable security definer set search_path = '' as $$ select array_agg(id) from public.franchise_groups where code = 'MK636' $$;
select is(public.customer_search_data_why('[{"q": "ahmednagar"}]', array[pg_temp.code('otherfr')]), '{}'::jsonb, 'a franchise the person may not read gives no proof');
select ok((public.customer_search_data_counts('[{"q": "ahmednagar"}]', 'all') ->> 'total')::int = (public.customer_list('{"data": [{"q": "ahmednagar"}], "franchise": "all"}', 50, 0) ->> 'total')::int
  and not exists (select 1 from jsonb_array_elements(public.customer_list('{"data": [{"q": "ahmednagar"}], "franchise": "all"}', 50, 0) -> 'rows') r where r ->> 'client_id' = pg_temp.id('otherfr')::text), '... and is in neither the counts nor the list');

select * from finish();
rollback;
