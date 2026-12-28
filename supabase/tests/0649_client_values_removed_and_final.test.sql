-- 0649: remove one value, confirm one as final, take it back, and neither a sheet, a merge nor the clean-up brings it back (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(86);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; x uuid; y uuid; m uuid; i uuid; h uuid; f record; p record;
begin
  insert into tenants(name, slug) values ('0649 test', 'customer-0649') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK649');
  insert into branches(tenant_id, name, code) values (t, '0649 Store', 'S0649') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0649') returning id into d;
  for p in select * from (values ('boss', 'super_admin'), ('plain', 'admin')) v(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0649@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0649 ' || p.name, 'E0649-' || p.name, p.name || '-0649@test.local', p.role::user_role, 'active', 'active', true) returning id into x;
    insert into fx values (p.name, v_auth), (p.name || '_profile', x);
  end loop;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  select (select id from fx where label = 'plain_profile'), t, k, 'deny' from unnest(array['customers.view_sensitive']) k;
  x := customer.find_or_create_client(t, '9820064901', 'Zqs Asha Verma', 'walkin', '2026-01-05T06:00:00Z');
  insert into fx values ('client', x), ('tenant', t), ('other', customer.find_or_create_client(t, '9820064904', 'Zqs Another', 'walkin', '2026-01-07T06:00:00Z'));
end $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;

create function pg_temp.id(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.code(p text) returns text language sql as $$ select client_code from customer.clients where id = pg_temp.id(p) $$;
/** What the sheets sync does with this client, as they are written or in other capitals and spacing. */
create function pg_temp.sync(p text, p_loud boolean) returns void language plpgsql as $$
declare r record; w text; v_client uuid := pg_temp.id(p); v_at timestamptz := case when p_loud then now() + interval '1 day' else '2026-01-10' end;
begin
  for r in select * from (values ('name', 'Zqs Asha Verma', 'walkin'), ('name', 'Zqs Asha', 'runo'), ('name', 'Zqs Ashaa V', 'zoho'), ('name', 'Zqs Mrs Verma', 'exhibition'), ('name', 'Zqs Raj Verma', 'referral'),
      ('occupation', 'C.A. Zqs', 'walkin'), ('occupation', 'CFA Zqs', 'runo'), ('occupation', 'B.Com pass Zqs', 'exhibition'), ('city', 'Mumbai', 'walkin'), ('city', 'Thane', 'runo'), ('city', 'Dharavi', 'exhibition'),
      ('email', 'zqs@example.test', 'walkin'), ('feedback', 'Zqs lovely', 'walkin'), ('gender', 'Female', 'walkin')) z(k, v, s) loop
    w := case when p_loud then upper(replace(r.v, ' ', '   ')) else r.v end;
    if r.k = 'name' then perform customer.add_client_name(v_client, w, r.s, v_at);
    else perform customer.set_source_field(v_client, r.k, w, r.s, v_at, v_at, null); end if;
  end loop;
  perform customer.enrich_client_place(v_client);
  perform customer.refresh_client_answers(v_client);
end $$;
create function pg_temp.save(p text, p_changes jsonb) returns jsonb language sql as $$ select public.customer_save_edits(pg_temp.code(p), customer.edit_version(pg_temp.id(p)), p_changes) $$;
create function pg_temp.undo_last(p text) returns jsonb language sql as $$
  select public.customer_undo_save(pg_temp.code(p), (select max(version) from customer.edit_saves where client_id = pg_temp.id(p) and undone_at is null), customer.edit_version(pg_temp.id(p))) $$;
create function pg_temp.names(p text) returns text language sql as $$ select string_agg(x ->> 'name', '|' order by x ->> 'name') from jsonb_array_elements(public.customer_get_client_page(pg_temp.code(p)) -> 'names') x $$;
create function pg_temp.std(p text, p_key text) returns text language sql as $$ select customer.std_text(std_values -> p_key) from customer.clients where id = pg_temp.id(p) $$;
create function pg_temp.finds(p_q text) returns integer language sql as $$ select (public.customer_list(jsonb_build_object('franchise', 'all', 'data', jsonb_build_array(jsonb_build_object('q', p_q)))) ->> 'total')::int $$;
/** Everything that says what the client is, to compare before and after. */
create function pg_temp.state(p text) returns jsonb language sql as $$
  select jsonb_build_object('client', to_jsonb(c) - 'updated_at' - 'data_reviewed_at', 'names', (select jsonb_agg(to_jsonb(n) order by n.name_key) from customer.client_names_all n where n.client_id = c.id),
    'phones', (select jsonb_agg(to_jsonb(q) order by q.phone) from customer.client_phones_all q where q.client_id = c.id),
    'values', (select jsonb_agg(to_jsonb(v) - 'needs_review' order by v.id) from customer.client_field_values_all v where v.client_id = c.id and v.source <> 'std_derived'), 'answers', (select answers from customer.client_answers a where a.client_id = c.id))
    from customer.clients c where c.id = pg_temp.id(p) $$;
select pg_temp.sign_in('boss');
select pg_temp.sync('client', false);
-- The same rows as they stand in the sheet, for the search of original rows.
insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id, received_at)
select pg_temp.id('tenant'), 'runo', 'zqs-' || n, jsonb_build_object('Name', n, 'Occupation', o, 'City', c), n, 'applied', pg_temp.id('client'), now()
  from (values ('Zqs Asha', 'CFA Zqs', 'Thane'), ('Zqs Raj Verma', 'B.Com pass Zqs', 'Mumbai')) z(n, o, c);
select customer.search_index_now(pg_temp.id('client'));

-- 1. Five names, one confirmed.
select is(pg_temp.names('client'), 'Zqs Asha|Zqs Asha Verma|Zqs Ashaa V|Zqs Mrs Verma|Zqs Raj Verma', 'five names');
select is(pg_temp.finds('Zqs Mrs Verma'), 1, 'found by another name');
create temp table before_names as select pg_temp.state('client') s;
select ok(pg_temp.save('client', '[{"type": "name", "value": "Zqs Asha Verma"}, {"type": "final_name"}]') ->> 'version' = '1', 'one press on the right name, confirmed');
select is(pg_temp.names('client'), 'Zqs Asha Verma', 'the profile shows one name');
select is(public.customer_list('{"franchise": "all", "q": "Zqs Mrs"}') ->> 'total', '0', 'the list finds only it');
select is(pg_temp.finds('Zqs Mrs Verma'), 0, 'the search too, also not through the sheet row it came from');
select is((select other_names from customer.customer_master where client_id = pg_temp.id('client')), null, 'the list of clients has no other name');
select pg_temp.sync('client', true);
select is(pg_temp.names('client'), 'ZQS ASHA VERMA', 'a sync with all five in other capitals and spacing: still one');
select is((select count(*)::int from customer.client_names_all where client_id = pg_temp.id('client')), 5, 'nothing was erased and nothing added');
select is((select primary_name from customer.clients where id = pg_temp.id('client')), 'ZQS ASHA VERMA', 'the main name is the confirmed one');
select customer.add_client_name(pg_temp.id('client'), 'Zqs Somebody New', 'runo', now() + interval '2 days');
select is(pg_temp.names('client'), 'ZQS ASHA VERMA', 'a new name from a sheet is stored and not shown');
select ok(public.customer_get_client_page(pg_temp.code('client')) #> '{decisions,hidden}' @> '[{"kind": "name", "value": "Zqs Somebody New", "how": "final", "arrived_later": true}]', '... and Sources & history says it came later');
delete from customer.client_names_all where client_id = pg_temp.id('client') and name = 'Zqs Somebody New';
select ok(pg_temp.undo_last('client') ? 'version', 'undo');
select is((select string_agg(name_key, '|' order by name_key) from customer.client_names where client_id = pg_temp.id('client')), (select string_agg(x ->> 'name_key', '|' order by x ->> 'name_key') from before_names, jsonb_array_elements(s -> 'names') x), 'all five are back');
select is((select count(*)::int from customer.client_names where client_id = pg_temp.id('client') and source = 'person'), 0, '... and none is the person''s any more');

-- Undo at once is exact.
create temp table before_undo as select pg_temp.state('client') s;
select pg_temp.save('client', '[{"type": "name", "value": "Zqs Wholly New"}, {"type": "remove_name", "value": "zqs  raj verma"}, {"type": "final_name"}]');
select is(pg_temp.names('client'), 'Zqs Wholly New', 'a typed name, confirmed');
select pg_temp.undo_last('client');
select is(pg_temp.state('client'), (select s from before_undo), 'undone at once, every name, number and value is exactly as it was');
select pg_temp.save('client', '[{"type": "remove_name", "value": "Zqs Mrs Verma"}]');
select ok(pg_temp.names('client') !~* 'mrs' and pg_temp.names('client') ~* 'raj', 'one wrong name removed, the others kept');
select throws_ok($$ select pg_temp.save('client', '[{"type": "remove_name", "value": "Zqs Nobody"}]') $$, '22023', null, 'a name that is not there');
select pg_temp.undo_last('client');
select ok(pg_temp.save('client', '[{"type": "name_family", "value": "Zqs Raj Verma"}]') ? 'version', '"This is a family member"');
select is((select count(*)::int from customer.clients k where k.household_id = (select household_id from customer.clients where id = pg_temp.id('client')) and customer.name_key(k.primary_name) = customer.name_key('Zqs Raj Verma')), 1, 'they are a client of their own in the family');
select ok(pg_temp.names('client') !~* 'raj', '... and no longer a name of this one');
select pg_temp.undo_last('client');
select ok(pg_temp.names('client') ~* 'raj', 'undo brings the name back');

-- 2. Several values: one removed, the others all kept.
create temp table before_occ as select pg_temp.state('client') s;
select pg_temp.save('client', '[{"type": "remove_value", "key": "occupation", "values": ["B.Com pass Zqs"]}, {"type": "field", "key": "occupation", "values": [{"value": "C.A. Zqs"}, {"value": "CFA Zqs"}]}]');
select is(pg_temp.std('client', 'occupation'), 'C.A. Zqs, CFA Zqs', 'both are current');
select is(array[pg_temp.finds('CFA Zqs'), pg_temp.finds('C.A. Zqs'), pg_temp.finds('B.Com pass Zqs')], array[1, 1, 0], 'both are found, the removed one is not');
select pg_temp.sync('client', true);
select customer.search_index_now(pg_temp.id('client'));
select is(pg_temp.std('client', 'occupation'), 'C.A. Zqs, CFA Zqs', 'a sync does not bring it back');
select is(pg_temp.finds('B.Com pass Zqs'), 0, '... nor find it');
select ok(not public.customer_get_client_page(pg_temp.code('client')) #> '{answers}' @> '[{"field_key": "occupation", "value": "B.Com pass Zqs"}]', 'the page does not show it');
select ok(public.customer_get_client_page(pg_temp.code('client')) #> '{decisions,hidden}' @> '[{"field_key": "occupation", "value": "B.Com pass Zqs", "how": "removed", "by": "0649 BOSS"}]', 'Sources & history does, with who');
select ok((select answers ->> 'occupation' from customer.client_answers where client_id = pg_temp.id('client')) !~* 'b.com', 'columns, filters and exports read the kept ones');
select pg_temp.save('client', jsonb_build_array(jsonb_build_object('type', 'restore', 'decision', (select id from customer.value_decisions where client_id = pg_temp.id('client') and decision = 'removed' and ended_at is null and value ~ 'B.Com'))));
select ok(public.customer_get_client_page(pg_temp.code('client')) #> '{answers}' @> '[{"field_key": "occupation", "value": "B.Com pass Zqs"}]', 'one value brought back');
select pg_temp.undo_last('client');
select pg_temp.undo_last('client');
select is(pg_temp.std('client', 'occupation'), (select s #>> '{client,std_values,occupation,0}' from before_occ), 'undone twice: as it was');

-- "CA" and its listed name are one value: removing one removes the other way of writing it.
select customer.set_field_value(pg_temp.id('client'), 'occupation', 'Chartered Accountant', 'zoho', '2026-01-11');
select pg_temp.save('client', '[{"type": "remove_value", "key": "occupation", "values": ["Chartered Accountant"]}]');
select customer.set_field_value(pg_temp.id('client'), 'occupation', '  chartered   ACCOUNTANT ', 'runo', now());
select is((select count(*)::int from customer.client_field_values where client_id = pg_temp.id('client') and field_key = 'occupation' and value ~* 'chartered'), 0, 'hidden however it is written');
select pg_temp.undo_last('client');

-- 3. A place is one thing.
select is(pg_temp.finds('Thane'), 1, 'found by Thane');
select is(customer.place_levels('place:mumbai-dharavi', null) - 'country', '{"locality": {"code": "place:mumbai-dharavi", "label": "Dharavi"}, "city": {"code": "place:mumbai", "label": "Mumbai"}, "state": {"code": "place:maharashtra", "label": "Maharashtra"}}'::jsonb - 'country', 'Dharavi lies in Mumbai, Maharashtra');
create temp table before_place as select pg_temp.state('client') s;
select pg_temp.save('client', '[{"type": "place", "code": "place:mumbai-dharavi"}, {"type": "final", "key": "city"}]');
select is((select array[locality, city, state] from customer.clients where id = pg_temp.id('client')), array['Dharavi', 'Mumbai', 'Maharashtra'], 'area, city and state in one save');
select is(pg_temp.finds('Thane'), 0, 'not found by Thane any more');
select is(pg_temp.finds('Dharavi'), 1, 'found by Dharavi');
select pg_temp.sync('client', true);
select customer.project_place(pg_temp.id('client'));
select is((select array[locality, city, district, state] from customer.clients where id = pg_temp.id('client')), array['Dharavi', 'Mumbai', null, 'Maharashtra'], 'a sync and the nightly clean-up leave it');
select customer.set_source_field(pg_temp.id('client'), 'address', 'Zqs Lane, Thane West', 'walkin', now(), now(), null);
select customer.enrich_client_place(pg_temp.id('client')); select customer.search_index_now(pg_temp.id('client'));
select is((select city from customer.clients where id = pg_temp.id('client')), 'Mumbai', 'an address with Thane does not change the confirmed city');
select is(pg_temp.finds('Thane'), 1, '... but the client is found by it');
select ok(public.customer_search_data_why('[{"q": "Thane"}]', array[pg_temp.code('client')])::text ~ 'Zqs Lane', '... and the proof shows where it is written');
delete from customer.client_field_values_all where client_id = pg_temp.id('client') and field_key = 'address';
select pg_temp.undo_last('client');
select is((select city from customer.clients where id = pg_temp.id('client')), (select s #>> '{client,city}' from before_place), 'undo: the city as it was');
select pg_temp.save('client', '[{"type": "field", "key": "city", "value": "Zqs Dharavi West", "written": true}]');
select is(pg_temp.std('client', 'city'), 'Zqs Dharavi West', 'a value the list does not have is kept as written');
select ok(exists (select 1 from customer.std_dirty where field_key = 'city' and input_key = customer.std_key('Zqs Dharavi West')), '... and sent to Clean up data');
select pg_temp.undo_last('client');
select pg_temp.save('client', '[{"type": "field", "key": "locality", "value": "Zqs Lane Area", "written": true}]');
select customer.project_place(pg_temp.id('client'));
select is((select locality from customer.clients where id = pg_temp.id('client')), 'Zqs Lane Area', 'an area written by hand stays through the clean-up');
select pg_temp.undo_last('client');

-- 4. Every field a person can change, changed, confirmed and undone.
create temp table walked as select e.key, null::text as result from customer.editable_fields(pg_temp.id('client')) e;
do $$
declare r record; v jsonb; v_before jsonb; c text; m text;
begin
  for r in select e.* from customer.editable_fields(pg_temp.id('client')) e order by e.key loop
    begin
      v_before := pg_temp.state('client');
      v := case when r.data_type = 'date' then '{"value": "1988-04-12"}' when r.multi then '{"values": [{"value": "Zqs one"}, {"value": "Zqs two"}]}' else '{"value": "Zqs written", "written": true}' end;
      perform pg_temp.save('client', jsonb_build_array(jsonb_build_object('type', 'field', 'key', r.key) || v, jsonb_build_object('type', 'final', 'key', r.key)));
      select answers ->> r.key into c from customer.client_answers where client_id = pg_temp.id('client');
      if (public.customer_get_client_page(pg_temp.code('client')) -> 'answers')::text !~ '(Zqs written|Zqs one, Zqs two|1988-04-12)' then raise exception 'not shown'; end if;
      perform pg_temp.undo_last('client');
      if pg_temp.state('client') is distinct from v_before then raise exception 'undo is not exact: %', (select string_agg(k, ',') from jsonb_object_keys(v_before) k where v_before -> k is distinct from pg_temp.state('client') -> k); end if;
      update walked set result = 'ok' where key = r.key;
    exception when others then get stacked diagnostics m = message_text; update walked set result = m where key = r.key; end;
  end loop;
end $$;
select is((select string_agg(key || ': ' || result, '; ') from walked where result <> 'ok'), null, 'every field of the catalogue can be corrected, confirmed and undone exactly');
select ok((select count(*) from walked) > 40, 'and that is the whole catalogue');
-- ClientEditing.test.tsx reads this list and looks for each of them on the page: a new field needs its place in both.
select is((select string_agg(key, ' ' order by key) from customer.editable_fields(gen_random_uuid())), regexp_replace(btrim($fields$
address anniversary beverage bought_categories bought_tags buyer_status city client_bought_any_product client_category
communication_preference community contact_type country data_status district do_not_contact_date do_not_contact_noted_by
do_not_contact_reason dob email feedback first_interaction_source first_purchase_date gender gift_given google_review last_interaction_date
lead_source locality marital_status marketing_message not_bought_reasons occupation pincode recent_purchase_date referrals_given salesperson
seen_categories seen_tags snack state store sugar testimonial thank_you_note wedding_month wedding_year wrong_number_call_status
wrong_number_date wrong_number_reason wrong_number_remark
$fields$, E'\n '), '\s+', ' ', 'g'), 'the fields a person can correct');

-- Numbers: "not this client's number".
select pg_temp.save('client', '[{"type": "add_phone", "phone": "9820064902", "kind": "other"}]');
select throws_ok($$ select pg_temp.save('client', '[{"type": "remove_phone", "phone": "9820064901"}]') $$, '22023', 'Choose another main number first', 'the main number stays until another is chosen');
select pg_temp.save('client', '[{"type": "remove_phone", "phone": "9820064902"}]');
select ok(not public.customer_get_client_page(pg_temp.code('client')) #> '{phones}' @> '[{"phone": "919820064902"}]', 'a removed number is not on the page');
select ok(not public.customer_client_profile(pg_temp.code('client')) #> '{overview,client,phones}' @> '[{"phone": "919820064902"}]', 'nor offered for a call');
select is(public.customer_list('{"franchise": "all", "q": "9820064902"}') ->> 'total', '0', 'nor found');
select is(customer.find_or_create_client(pg_temp.id('tenant'), '9820064902', 'Zqs Asha Verma', 'runo', now()), pg_temp.id('client'), 'a sheet row with it does not make a new client');
select ok(not public.customer_get_client_page(pg_temp.code('client')) #> '{phones}' @> '[{"phone": "919820064902"}]', '... nor show it again');
select is((select outcome from customer.verifications where client_id = pg_temp.id('client') and phone = '919820064902' and withdrawn_at is null), 'wrong_number', 'it is recorded as a wrong number');
select pg_temp.undo_last('client');
select ok(public.customer_get_client_page(pg_temp.code('client')) #> '{phones}' @> '[{"phone": "919820064902"}]' and not exists (select 1 from customer.verifications where client_id = pg_temp.id('client') and withdrawn_at is null), 'undo: the number is back and the check withdrawn');

-- An email is also an ID.
insert into customer.client_identifiers (tenant_id, client_id, id_type, value, source) values (pg_temp.id('tenant'), pg_temp.id('client'), 'email', 'zqs@example.test', 'walkin');
select pg_temp.save('client', '[{"type": "remove_value", "key": "email", "values": ["zqs@example.test"]}]');
select ok(public.customer_get_client_page(pg_temp.code('client')) -> 'decisions' is not null and not (public.customer_get_client_page(pg_temp.code('client')) - 'decisions')::text ~* 'zqs@example', 'a removed email is nowhere on the page but in Sources & history');
select is((select email from customer.clients where id = pg_temp.id('client')), null, 'nothing is left in the field');

-- 5. Through a merge, its undo, and the older way of separating.
select pg_temp.save('client', '[{"type": "remove_value", "key": "occupation", "values": ["B.Com pass Zqs"]}]');
select pg_temp.save('client', '[{"type": "name", "value": "Zqs Asha Verma"}, {"type": "final_name"}]');
select customer.set_field_value(pg_temp.id('other'), 'occupation', 'b.com PASS zqs', 'zoho', now());
create temp table before_merge as select pg_temp.state('client') a, pg_temp.state('other') b;
create temp table merged as select public.customer_merge(pg_temp.code('other'), pg_temp.code('client')) j;
select is((select count(*)::int from customer.client_field_values where client_id = pg_temp.id('other') and value ~* 'b.com'), 0, 'merged away: what was removed is hidden on the one that stays, also its own');
select is(pg_temp.names('other'), 'Zqs Asha Verma', 'the confirmed name holds');
select is((select count(*)::int from customer.client_field_values_all where client_id = pg_temp.id('other') and value ~* 'b.com' and hidden_by is not null) > 1, true, 'and nothing was lost');
select ok(customer.reverse_identity_change((select (j ->> 'change')::uuid from merged)) ->> 'reversed' = 'true', 'the merge undone');
select is((select count(*)::int from customer.client_field_values where client_id = pg_temp.id('client') and value ~* 'b.com'), 0, 'still hidden on the first client');
select is((select count(*)::int from customer.client_field_values where client_id = pg_temp.id('other') and value ~* 'b.com'), 1, 'and shown again on the other');
select is(array[pg_temp.names('client'), pg_temp.names('other')], array['Zqs Asha Verma', 'Zqs Another'], 'each has its own names');
select customer.merge_clients(pg_temp.id('other'), pg_temp.id('client'), 'test', null); select customer.identity_change_end();
select customer.separate_merge((select id from customer.merge_records where keep_id = pg_temp.id('other') and separated_at is null), null); select customer.identity_change_end();
select is(array[pg_temp.names('client'), pg_temp.names('other')], array['Zqs Asha Verma', 'Zqs Another'], 'the older way of separating gives the decisions back too');
do $$ begin perform customer.interpret_observation(id) from customer.client_field_values_all where client_id = pg_temp.id('client'); perform customer.recompute_profile_field(pg_temp.id('client'), 'occupation'); perform customer.rebuild_client_answers(); end $$;
select ok(coalesce((select answers ->> 'occupation' from customer.client_answers where client_id = pg_temp.id('client')), '') !~* 'b.com', 'a clean-up run and the nightly rebuild leave it hidden');

-- 6. Two people at once.
select throws_ok(format($$ select public.customer_save_edits(%L, 0, '[{"type": "field", "key": "feedback", "value": "Zqs second"}]') $$, pg_temp.code('client')), 'PT409', null, 'the second is told');
select is((select pg_temp.save('client', '[{"type": "field", "key": "feedback", "value": "Zqs one more"}, {"type": "final", "key": "feedback"}]') ->> 'saved'), '2', 'and saves again from the new version');
select throws_ok(format($$ select public.customer_undo_save(%L, 1, %s) $$, pg_temp.code('client'), customer.edit_version(pg_temp.id('client'))), '22023', null, 'an undone save is not undone twice');

-- The history: each decision, and its own undo.
select ok(public.customer_edit_history(pg_temp.code('client')) -> 'items' @> '[{"kind": "final", "field": "feedback", "to": "Zqs one more", "in_force": true, "can_undo": true}, {"kind": "removed", "field": "occupation", "from": "B.Com pass Zqs"}]', 'the history tells it');
select ok(public.customer_revert_edit((select id from customer.manual_corrections where client_id = pg_temp.id('client') and kind = 'final' and field_key = 'feedback' and active), customer.edit_version(pg_temp.id('client'))) ? 'version', 'released from the history');
select is((select count(*)::int from customer.value_decisions where client_id = pg_temp.id('client') and field_key = 'feedback' and ended_at is null), 0, '... and no longer confirmed');
select ok((select count(*) from public.audit_logs where record_id = pg_temp.id('client') and action in ('customer_profile_edited', 'customer_profile_edit_reverted') and actor_user_id = pg_temp.id('boss_profile')) >= 20, 'every save and undo is in the audit log');

-- 7. Who may.
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) select pg_temp.id('plain_profile'), pg_temp.id('tenant'), k, e from (values ('customers.edit', 'grant'), ('customers.edit_identity', 'deny'), ('customers.view_full_phone', 'deny')) v(k, e);
select pg_temp.sign_in('plain');
select ok(pg_temp.save('client', '[{"type": "remove_value", "key": "feedback", "values": ["Zqs lovely"]}]') ? 'version', 'editing fields needs only "Edit customers"');
create function pg_temp.refused(p_changes jsonb) returns boolean language sql as $$ select coalesce(pg_temp.save('client', p_changes) ->> 'jewelos_refused', '') <> '' or not (pg_temp.save('client', p_changes) ? 'version') $$;
select throws_ok($$ select pg_temp.save('client', '[{"type": "final_name"}]') $$, '42501', null, 'names need "Correct customer names and numbers"');
select throws_ok($$ select pg_temp.save('client', '[{"type": "remove_phone", "phone": "9820064902"}]') $$, '42501', null, 'numbers too');
select throws_ok($$ select pg_temp.save('client', '[{"type": "remove_value", "key": "community", "values": ["x"]}]') $$, '22023', null, 'a sensitive field is unknown to them');
select ok(public.customer_get_client_page(pg_temp.code('client'))::text !~ '98200649', 'numbers stay masked');
update user_permission_overrides set effect = 'deny' where permission_key = 'customers.edit' and user_profile_id = pg_temp.id('plain_profile');
select throws_ok($$ select pg_temp.save('client', '[{"type": "final", "key": "feedback"}]') $$, '42501', null, 'without either nothing');
select throws_ok($$ select pg_temp.undo_last('client') $$, '42501', null, 'nor an undo');
select throws_ok($$ select public.customer_place_levels('place:mumbai', null) $$, '42501', null, 'nor the places');
select pg_temp.sign_in('boss');
update customer.clients set merged_into_client_id = pg_temp.id('client'), archived_at = now(), archive_reason = 'merged' where id = pg_temp.id('other');
select throws_ok($$ select pg_temp.save('other', '[{"type": "final", "key": "city"}]') $$, 'P0002', null, 'a merged client is not edited');
select ok(not has_table_privilege('authenticated', 'customer.value_decisions_all', 'select') and not has_table_privilege('authenticated', 'customer.client_names_every', 'select') and not has_table_privilege('authenticated', 'customer.edit_saves_all', 'select'), 'nobody reads the tables');
select ok(not has_function_privilege('authenticated', 'public.customer_undo_save__unmasked(text, integer, integer)', 'execute') and not has_function_privilege('anon', 'public.customer_undo_save(text, integer, integer)', 'execute'), 'nor calls past the wrapper');
select * from finish();
rollback;
