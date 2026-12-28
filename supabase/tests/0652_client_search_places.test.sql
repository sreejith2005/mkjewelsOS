-- 0652: "Found in": every place a data search matched, and switching places off (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(57);

create temp table fx(label text primary key, id uuid);
grant select on fx to authenticated;
do $$
declare t uuid; t2 uuid; fg uuid; fg2 uuid; b uuid; b2 uuid; b3 uuid; d uuid; d2 uuid; v_auth uuid; p record;
begin
  insert into tenants(name, slug) values ('0652 Example', 'customer-0652') returning id into t;
  insert into tenants(name, slug) values ('0652 other', 'customer-0652-b') returning id into t2;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK652') returning id into fg;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'AH652') returning id into fg2;
  insert into franchise_groups (tenant_id, name, code) values (t2, 'Mumbai', 'MK652');
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, '0652 Store', 'S0652', fg) returning id into b;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, '0652 Store 2', 'S0652B', fg2) returning id into b2;
  insert into branches(tenant_id, name, code) values (t2, '0652 Other', 'S0652C') returning id into b3;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0652') returning id into d;
  insert into departments(tenant_id, branch_id, name, code) values (t2, b3, 'Sales', 'D0652B') returning id into d2;
  insert into fx values ('tenant', t), ('fg', fg), ('fg2', fg2);
  for p in select * from (values ('boss', 'super_admin', t, b), ('staff', 'staff', t, b), ('ahd', 'staff', t, b2), ('outsider', 'super_admin', t2, b3)) x(name, role, tenant, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0652@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (p.tenant, v_auth, p.branch, case when p.tenant = t then d else d2 end, '0652 ' || p.name, 'E0652-' || p.name, p.name || '-0652@test.local', p.role::user_role, 'active', 'active', true);
    insert into fx values (p.name, v_auth);
  end loop;
end $$;
create function pg_temp.id(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', case when p_who is null then '' else jsonb_build_object('sub', pg_temp.id(p_who), 'role', 'authenticated')::text end, true),
         set_config('request.jwt.claim.sub', coalesce(pg_temp.id(p_who)::text, ''), true), set_config('request.jwt.claim.role', case when p_who is null then '' else 'authenticated' end, true) $$;
insert into user_permission_overrides (tenant_id, user_profile_id, permission_key, effect)
select pg_temp.id('tenant'), up.id, k.key, k.effect from user_profiles up, (values ('crm.view', 'grant'), ('customers.view_sensitive', 'deny'), ('customers.view_full_phone', 'deny'), ('customers.export', 'deny')) k(key, effect)
 where up.auth_user_id in (pg_temp.id('staff'), pg_temp.id('ahd')) on conflict do nothing;

-- The shape of the brief: most have the word only in the column of the exhibition they were called for.
do $$
declare t uuid := pg_temp.id('tenant'); x uuid; i integer; v_at integer; v_l text;
begin
  v_at := coalesce((select max(position) from customer.source_columns), 0);
  insert into customer.source_columns (source, header, column_name, position)
  select s, h, 'c0652_' || row_number() over (), v_at + row_number() over () from unnest(array['runo', 'runo_live', 'walkin', 'zoho', 'exhibition_old']) s,
    unnest(array['Name', 'CLIENT NAME', 'Contact Name', 'Which Exhibhition', 'EMAIL', 'REMARK', 'CITY', 'STATE', 'ADDRESS', 'COMMUNITY', 'CRM NAME', 'STATUS', 'BEVERAGE', 'Mobile Number', 'Zq Brand New']) h on conflict do nothing;
  for i in 1..60 loop
    v_l := 'c' || i;
    x := customer.find_or_create_client(t, (9820065200 + i)::text, case when i between 41 and 46 then 'Zqexpo Person ' || i when i = 47 then 'Zqexpa Person' else 'Client ' || i end, 'walkin', now() - interval '9 days');
    insert into fx values (v_l, x);
    -- 1 to 40: called for the exhibition; 36 to 40 have it in their email too.
    if i <= 40 or i between 44 and 46 then
      insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id)
      values (t, case when i % 2 = 0 then 'runo' else 'runo_live' end, '0652-e' || i, jsonb_build_object('Which Exhibhition', case when i % 3 = 0 then 'Zqexpo Mumbai 2025' else 'ZQEXPO' end, 'Name', 'Client ' || i, 'CRM NAME', 'Asha', 'STATUS', 'Connected', 'BEVERAGE', 'Tea', 'CITY', 'Zqcity'), 'e' || i, 'applied', x);
    end if;
    if i between 36 and 43 then perform customer.set_field_value(x, 'email', 'zqexpo.' || i || '@example.test', 'walkin', now()); end if;
    if i between 47 and 50 then perform customer.set_field_value(x, 'feedback', 'Asked about zqexpo and more', 'walkin', now()); end if;
    -- The name comes back through a sheet column.
    if i between 41 and 43 then
      insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id)
      values (t, 'zoho', '0652-n' || i, jsonb_build_object('Contact Name', 'Zqexpo Person ' || i, 'CLIENT NAME', 'Zqexpo'), 'n' || i, 'applied', x);
    end if;
    if i = 51 then insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id) values (t, 'walkin', '0652-c', '{"COMMUNITY": "Zqexpo", "CITY": "Zqcity"}', 'c', 'applied', x); end if;
    -- Two places in one row, five kinds of column in another, a column nobody has placed, a number in a remark.
    if i = 52 then insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id) values (t, 'walkin', '0652-s', '{"CITY": "Zqtown", "STATE": "Zqland", "ADDRESS": "12 Zqtown Road"}', 's', 'applied', x); end if;
    if i = 53 then insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id) values (t, 'walkin', '0652-m', '{"CRM NAME": "Zqtea", "STATUS": "Zqtea done", "BEVERAGE": "Zqtea", "EMAIL": "a@example.test", "COMMUNITY": "Zqc", "Mobile Number": "98200 77001", "Zq Brand New": "Zqtea new"}', 'm', 'applied', x); end if;
    if i = 54 then insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id) values (t, 'walkin', '0652-p', '{"REMARK": "zqcall him on 98200 77665"}', 'p', 'applied', x); end if;
    if i = 55 then insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id) values (t, 'exhibition_old', '0652-x', '{"CITY": "Zqone", "STATUS": "Zqtwo"}', 'x', 'applied', x); end if;
    if i = 56 then insert into customer.interactions_all (tenant_id, client_id, occurred_at, channel, direction, purpose, source, staff_name, store_name, notes, book, interaction_code) values (t, x, now(), 'call', 'outbound', 'other', 'runo', 'Zqstaff', 'Zqstore', 'Zqnote', 'main', 'MKI-0652'); end if;
  end loop;
  -- One value recorded by two sheets.
  perform customer.set_field_value(pg_temp.id('c57'), 'city', 'Zqtwice', 'walkin', now() - interval '3 days');
  perform customer.set_field_value(pg_temp.id('c57'), 'city', 'Zqtwice', 'zoho', now() - interval '2 days');
  perform customer.set_field_value(pg_temp.id('c57'), 'city', 'Zqlast', 'manual', now());
  update customer.clients set franchise_group_id = pg_temp.id('fg') where tenant_id = t;
  update customer.clients set franchise_group_id = pg_temp.id('fg2') where id in (pg_temp.id('c1'), pg_temp.id('c48'));
  -- The column is called for something else in one sheet: a row of data, no code.
  update customer.search_state set batch_size = 200, paused = false, reindex_paused = false;
end $$;
delete from customer.search_queue where client_id not in (select id from fx);
select ok((public.customer_search_index_pass() ->> 'done')::int >= 60, 'the clients are indexed');
do $$ begin
  update customer.search_state set words_built_at = null, recount_started_at = null, recount_cursor = null, backfill_done_at = now();
  for i in 1..1000 loop exit when (public.customer_search_words_refresh() ? 'finished'); end loop;
end $$;

create function pg_temp.panel(p_request jsonb) returns jsonb language sql as $$ select public.customer_search_places(p_request || '{"franchise": "all"}') $$;
create function pg_temp.pline(p_request jsonb, p_place text, p_source text default null) returns jsonb language sql as $$
  select case when p_source is null then l else (select s from jsonb_array_elements(l -> 'sources') s where s ->> 'source' = p_source) end from jsonb_array_elements(pg_temp.panel(p_request) -> 'lines') l where l ->> 'place' = p_place $$;
create function pg_temp.labels(p_request jsonb) returns text[] language sql as $$
  select coalesce(array_agg(f.label order by length(f.label), f.label), '{}') from jsonb_array_elements(public.customer_list(p_request || '{"franchise": "all"}', 200, 0) -> 'rows') x join customer.clients_all c on c.client_code = x ->> 'client_code' join fx f on f.id = c.id $$;
create function pg_temp.q(p_text text, p_off jsonb default null, p_match text default 'broad') returns jsonb language sql as $$
  select jsonb_build_object('data', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('q', p_text, 'match', p_match, 'off', p_off)))) $$;
select pg_temp.sign_in('boss');

-- A. The mapping is data, with a default.
select is((select array_agg(place order by header) from customer.source_columns where source = 'runo' and header in ('Name', 'CLIENT NAME', 'Contact Name')), array['name', 'name', 'name'], 'name columns of any heading are one place');
select is((select place from customer.source_columns where source = 'runo' and header = 'Which Exhibhition'), 'exhibition_called', 'the exhibition someone was called for is its own place');
select is((select place from customer.source_columns where source = 'runo' and header = 'Zq Brand New'), 'other', 'a new column has a place without code');
select is((select count(*)::int from customer.field_catalog where place is null), 0, 'every field has a place');
insert into customer.field_catalog (key, label, card, data_type, kind, expr) values ('zq_reference_name', 'Zq', 'Other details', 'text', 'answer', 'null::text');
select isnt((select place from customer.field_catalog where key = 'zq_reference_name'), null, 'a field found later gets one too');

-- B. The split of the brief.
select is((pg_temp.panel(pg_temp.q('zqexpo')) ->> 'total')::int, 51, 'everyone with the word, or a spelling of it, is counted');
select is((select array[l ->> 'clients', l ->> 'only'] from pg_temp.pline(pg_temp.q('zqexpo'), 'exhibition_called') l), array['43', '35'], 'the exhibition place: how many, and how many only there');
select is(pg_temp.labels(pg_temp.q('zqexpo', '[{"place": "exhibition_called"}]')), array['c36', 'c37', 'c38', 'c39', 'c40', 'c41', 'c42', 'c43', 'c44', 'c45', 'c46', 'c47', 'c48', 'c49', 'c50', 'c51'], 'switched off, exactly the others stay');
select is((select array[l ->> 'clients', l ->> 'on'] from pg_temp.pline(pg_temp.q('zqexpo', '[{"place": "exhibition_called"}]'), 'exhibition_called') l), array['43', 'false'], '... and the line stays in the panel, off, with who has it there');
select is(jsonb_array_length(pg_temp.pline(pg_temp.q('zqexpo'), 'exhibition_called') -> 'sources'), 1, 'two sheets with one label are one line');
select is((pg_temp.panel(pg_temp.q('zqexpo')) -> 'lines' -> 0) ->> 'place', 'exhibition_called', 'biggest first');
select is((select count(*)::int from jsonb_array_elements(pg_temp.panel(pg_temp.q('zqexpo')) -> 'lines') l where (l ->> 'clients')::int = 0), 0, 'no line with nobody');

-- C. Name off also takes the name columns of the sheets.
select is((select array_agg(s ->> 'source' order by s ->> 'source') from jsonb_array_elements(pg_temp.pline(pg_temp.q('zqexpo', null, 'exact'), 'name') -> 'sources') s), array['Store walk-in form', 'Zoho CRM (old)'], 'the profile''s name and a sheet''s name are one place, with two sources');
select is(pg_temp.labels(pg_temp.q('zqexpo', '[{"place": "name"}, {"place": "exhibition_called"}, {"place": "email"}]', 'exact')), array['c47', 'c48', 'c49', 'c50', 'c51'], 'Name off: the same name does not come back through Contact Name or CLIENT NAME');
select is(pg_temp.labels(pg_temp.q('zqexpo', '[{"place": "name", "source": "Store walk-in form"}, {"place": "exhibition_called"}, {"place": "email"}, {"place": "remark"}, {"place": "community"}]', 'exact')), array['c41', 'c42', 'c43'], 'only one source of a place off');

-- D. The strength comes from what is on.
select is((select x ->> 'match_strength' from jsonb_array_elements(public.customer_list(pg_temp.q('zqexpo') || '{"franchise": "all"}', 200, 0) -> 'rows') x where x ->> 'client_code' = (select client_code from customer.clients_all where id = pg_temp.id('c47'))), 'exact', 'a client with the word in a remark and a spelling in the name is Exact');
select is((select x ->> 'match_strength' from jsonb_array_elements(public.customer_list(pg_temp.q('zqexpo', '[{"place": "remark"}]') || '{"franchise": "all"}', 200, 0) -> 'rows') x where x ->> 'client_code' = (select client_code from customer.clients_all where id = pg_temp.id('c48'))), null, '... one with only the remark leaves');
-- A spelling elsewhere: a remark off, an address with the near word stays as Spelling.
do $$ begin
  perform set_config('request.jwt.claims', '', true);
  perform customer.set_field_value(pg_temp.id('c47'), 'address', '5 Zqexpa Road', 'walkin', now());
  perform customer.search_index_now(pg_temp.id('c47'));
  delete from customer.search_queue;
end $$;
select pg_temp.sign_in('boss');
select is((select x ->> 'match_strength' from jsonb_array_elements(public.customer_list(pg_temp.q('zqexpo', '[{"place": "remark"}]') || '{"franchise": "all"}', 200, 0) -> 'rows') x where x ->> 'client_code' = (select client_code from customer.clients_all where id = pg_temp.id('c47'))), 'spelling', 'with the exact match off, a similar spelling elsewhere makes it Spelling');
select is((select l ->> 'place' from (select 1) o left join lateral (select customer_search_data_why -> (select client_code from customer.clients_all where id = pg_temp.id('c47')) -> 'lines' -> 0 as l from public.customer_search_data_why(pg_temp.q('zqexpo', '[{"place": "remark"}]') -> 'data', array[(select client_code from customer.clients_all where id = pg_temp.id('c47'))])) p on true), null, 'the proof is asked for the same way');
select is((select p -> (select client_code from customer.clients_all where id = pg_temp.id('c47')) -> 'lines' -> 0 ->> 'field' from public.customer_search_data_why(pg_temp.q('zqexpo', '[{"place": "remark"}]') -> 'data', array[(select client_code from customer.clients_all where id = pg_temp.id('c47'))]) p), 'Address', '... and quotes the place that is on');

-- E. The texts, and switching one off.
select is((select jsonb_agg(jsonb_build_array(x ->> 'written', x -> 'clients')) from jsonb_array_elements(public.customer_search_place(pg_temp.q('zqexpo') || '{"franchise": "all"}', 0, 'exhibition_called', 'Runo calling') -> 'texts') x), '[["ZQEXPO", 29], ["Zqexpo Mumbai 2025", 14]]', 'what is written, as the sheet wrote it, with clients');
select is((select count(*)::int from unnest(pg_temp.labels(pg_temp.q('zqexpo', '[{"place": "exhibition_called", "source": "Runo calling", "text": "zqexpo mumbai 2025"}, {"place": "email"}, {"place": "name"}, {"place": "remark"}, {"place": "address"}, {"place": "community"}]')))), 29, 'one text off: only the others count');
select ok(jsonb_array_length(public.customer_search_place(pg_temp.q('zqexpo') || '{"franchise": "all"}', 0, 'email') -> 'examples') between 2 and 4, 'a few examples');
select ok((public.customer_search_place(pg_temp.q('zqexpo') || '{"franchise": "all"}', 0, 'email') -> 'examples' -> 0 -> 'marks' -> 0) is not null, '... with the match marked');
select throws_ok($$ select public.customer_search_place__unmasked(pg_temp.q('zqexpo'), 0, 'zznowhere') $$, '22023', null, 'an unknown place is refused');

-- F. Rows with many columns.
select is((select array_agg(l ->> 'place' order by l ->> 'place') from jsonb_array_elements(pg_temp.panel(pg_temp.q('zqtea')) -> 'lines') l), array['call', 'other', 'preferences', 'staff'], 'each column of one row is its own place');
select is(pg_temp.labels(pg_temp.q('zqtea', '[{"place": "call"}, {"place": "other"}, {"place": "preferences"}]')), array['c53'], 'one of them on is enough');
select is(pg_temp.labels(pg_temp.q('zqtea', '[{"place": "call"}, {"place": "other"}, {"place": "preferences"}, {"place": "staff"}]')), '{}'::text[], 'none on: not found');
select is((select p -> (select client_code from customer.clients_all where id = pg_temp.id('c53')) -> 'lines' -> 0 ->> 'field' from public.customer_search_data_why(pg_temp.q('zqtea', '[{"place": "call"}, {"place": "other"}, {"place": "staff"}]') -> 'data', array[(select client_code from customer.clients_all where id = pg_temp.id('c53'))]) p), 'BEVERAGE', 'the proof quotes the column that is on');
select is(pg_temp.labels(pg_temp.q('zqtown zqland')), array['c52'], 'words in two columns about one thing match together');
select is(pg_temp.labels(pg_temp.q('zqtown zqland', '[{"place": "region"}]')), '{}'::text[], '... and need both places on');
select is((select array_agg((l ->> 'place') || ':' || (l ->> 'only') order by l ->> 'place') from jsonb_array_elements(pg_temp.panel(pg_temp.q('zqtown zqland')) -> 'lines') l), array['address:1', 'city:1', 'region:1'], '... which "only here" says of each');
select is(pg_temp.labels(pg_temp.q('zqone zqtwo')), '{}'::text[], 'words in columns about different things do not');
select is(pg_temp.labels(pg_temp.q('zqstaff', '[{"place": "staff"}]')), '{}'::text[], 'a staff name in a call is the Staff place');
select is(pg_temp.labels(pg_temp.q('zqstore', '[{"place": "staff"}, {"place": "call"}]')), array['c56'], '... the store is not');
select is((select array_agg(s ->> 'source' order by s ->> 'source') from jsonb_array_elements(pg_temp.pline(pg_temp.q('zqtwice'), 'city') -> 'sources') s), array['Store walk-in form', 'Zoho CRM (old)'], 'a value two sheets recorded is under both');
select is(pg_temp.labels(pg_temp.q('zqtwice', '[{"place": "city", "source": "Zoho CRM (old)"}]')), array['c57'], '... and stays while one of them is on');

-- G. Several terms: a switch belongs to its own term.
select is((select count(distinct l ->> 'term') = 2 from jsonb_array_elements(pg_temp.panel('{"data": [{"q": "zqexpo"}, {"q": "zqtea"}]}') -> 'lines') l), true, 'places are listed for each term');
select is((select count(*)::int from unnest(pg_temp.labels('{"data": [{"q": "zqexpo", "match": "exact", "off": [{"place": "name"}]}, {"q": "zqexpo", "match": "exact", "topic": "name"}]}'))), (select count(*)::int from unnest(pg_temp.labels(pg_temp.q('zqexpo', null, 'exact')))), 'Name off for one term does not switch it off for another');

-- H. Sensitive, masked, franchise, other companies, no permission.
select ok(pg_temp.pline(pg_temp.q('zqexpo'), 'community') is not null, 'the owner sees the community place');
select pg_temp.sign_in('staff');
select is(public.customer_search_places(pg_temp.q('zqexpo') || '{"franchise": "all"}') -> 'lines' @> '[{"place": "community"}]', false, 'without the permission the community place does not exist');
select ok(not 'c51' = any (pg_temp.labels(pg_temp.q('zqexpo'))), '... nor the client it alone would find');
select throws_ok($$ select public.customer_search_place__unmasked(pg_temp.q('zqexpo'), 0, 'community') $$, '22023', null, '... and asking for it by name says nothing more than for a place that never was');
select ok((public.customer_search_place(pg_temp.q('zqcall'), 0, 'remark', 'Store walk-in form'))::text !~ '98200 ?77665', 'numbers in the examples are masked');
select is((public.customer_search_places(pg_temp.q('zqexpo', null, 'exact')) ->> 'total')::int, (public.customer_list(pg_temp.q('zqexpo', null, 'exact'), 200, 0) ->> 'total')::int, 'a person''s own franchise: the panel counts what the list shows');
select pg_temp.sign_in('ahd');
select is((public.customer_search_places(pg_temp.q('zqexpo', null, 'exact')) ->> 'total')::int, 2, '... and nothing of another franchise');
select pg_temp.sign_in('outsider');
select is((public.customer_search_places(pg_temp.q('zqexpo')) ->> 'total')::int, 0, 'another company finds nothing');
select pg_temp.sign_in(null);
select throws_ok($$ select public.customer_search_places__unmasked(pg_temp.q('zqexpo')) $$, '42501', null, 'signed out: refused');
select is(has_function_privilege('anon', 'public.customer_search_places(jsonb)', 'execute') or has_function_privilege('authenticated', 'public.customer_search_places__unmasked(jsonb)', 'execute'), false, 'only the masked function can be called');

-- I. For varied searches with places off at random, the list, the strengths, the proof, the panel and the export hold the
-- same clients, nobody is without proof, and "only here" is exactly how many leave.
select pg_temp.sign_in('boss');
create temp table seen(n integer, what text, detail text);
do $$
declare v_terms text[] := array['zqexpo', 'zqexpo', 'zqexpa', 'zqtea', 'zqtown', 'zqtown zqland', 'zqcity', 'client', 'person', 'example', 'mumbai', 'asha', 'tea', 'connected', 'zqtwice', 'zq', 'zqstaff', 'test', 'zqexpo mumbai', 'asked'];
  r jsonb; p jsonb; l jsonb; v_off jsonb; v_list text[]; v_total integer; v_why jsonb; v_e jsonb; v_x text[]; v_less integer; v_req jsonb; v_checks integer := 0;
begin
  perform setseed(0.652);
  for i in 1..80 loop
    r := jsonb_build_object('franchise', 'all', 'sort', 'best', 'data', case when i % 4 = 0 then jsonb_build_array(jsonb_build_object('q', v_terms[1 + floor(random() * 20)]), jsonb_build_object('q', v_terms[1 + floor(random() * 20)], 'match', 'exact'))
                                                                        else jsonb_build_array(jsonb_build_object('q', v_terms[1 + (i % 20)], 'match', (array['broad', 'close', 'exact'])[1 + i % 3])) end);
    if i % 5 = 0 then r := r || '{"search_strengths": ["exact"]}'; elsif i % 7 = 0 then r := r || '{"search_strengths": ["spelling", "starts"]}'; end if;
    if i % 6 = 0 then r := r || jsonb_build_object('filter', '{"match": "all", "items": [{"field": "name", "op": "contains", "value": "e"}]}'::jsonb); end if;
    p := public.customer_search_places(r);
    -- Some places, and some single sheets, off at random, each for its own term.
    select jsonb_agg(case when o.off is null then t.e else t.e || jsonb_build_object('off', o.off) end order by t.n) into v_off
      from jsonb_array_elements(r -> 'data') with ordinality t(e, n) left join lateral (
        select jsonb_agg(z.o) as off from (
          select jsonb_build_object('place', x ->> 'place') as o from jsonb_array_elements(p -> 'lines') x where (x ->> 'term')::int = t.n - 1 and random() < 0.3
          union all select jsonb_build_object('place', x ->> 'place', 'source', s ->> 'source') from jsonb_array_elements(p -> 'lines') x cross join lateral jsonb_array_elements(x -> 'sources') s where (x ->> 'term')::int = t.n - 1 and random() < 0.2) z) o on true;
    r := r || jsonb_build_object('data', v_off);
    p := public.customer_search_places(r);
    v_e := public.customer_list(r, 200, 0); v_total := (v_e ->> 'total')::int;
    v_list := array(select x ->> 'client_code' from jsonb_array_elements(v_e -> 'rows') x order by 1);
    if (p ->> 'total')::int <> v_total then insert into seen values (i, 'panel total', format('%s, list %s: %s', p ->> 'total', v_total, r)); end if;
    if not r ? 'search_strengths' and not r ? 'filter' and (public.customer_search_data_counts(r -> 'data', 'all', false) ->> 'total')::int <> v_total then insert into seen values (i, 'strength counts', r::text); end if;
    if v_total > 0 then
      v_why := (select jsonb_object_agg(k, v) from generate_series(0, (cardinality(v_list) - 1) / 100) g cross join lateral jsonb_each(public.customer_search_data_why(r -> 'data', v_list[g * 100 + 1 : g * 100 + 100])) e(k, v));
      if (select count(*) from jsonb_each(v_why) e where jsonb_array_length(e.value -> 'lines') > 0) <> v_total then insert into seen values (i, 'without proof', r::text); end if;
      if exists (select 1 from jsonb_array_elements(v_e -> 'rows') x where v_why -> (x ->> 'client_code') ->> 'strength' <> x ->> 'match_strength') then insert into seen values (i, 'proof strength', r::text); end if;
      if (select count(*) from jsonb_each(v_why) e cross join lateral jsonb_array_elements(e.value -> 'lines') y where y ->> 'how' = 'refreshing') > 0 then insert into seen values (i, 'proof without its cell', r::text); end if;
      if i % 3 = 0 then
        v_e := public.customer_export_start(jsonb_build_object('table', r, 'columns', '["name"]'::jsonb, 'file_type', 'csv', 'name', 'zq', 'options', '{"proof": true}'::jsonb, 'reason', 'a synthetic check'));
        for g in 1..20 loop exit when (public.customer_export_prepare((v_e ->> 'id')::uuid) ->> 'done')::boolean; end loop;
        v_x := array(select x ->> 'client_code' from jsonb_array_elements(public.customer_export_rows((v_e ->> 'id')::uuid, 0, 500) -> 'rows') x order by 1);
        if v_x <> v_list then insert into seen values (i, 'export', r::text); end if;
      end if;
    end if;
    for l in select x || jsonb_build_object('only_source', null) from jsonb_array_elements(p -> 'lines') x
             union all select jsonb_build_object('term', x -> 'term', 'place', x -> 'place', 'only_source', s -> 'source', 'only', s -> 'only', 'on', s -> 'on') from jsonb_array_elements(p -> 'lines') x cross join lateral jsonb_array_elements(x -> 'sources') s loop
      continue when not (l ->> 'on')::boolean;
      v_req := jsonb_set(r, array['data', l ->> 'term', 'off'], coalesce(r -> 'data' -> (l ->> 'term')::int -> 'off', '[]') || jsonb_strip_nulls(jsonb_build_object('place', l ->> 'place', 'source', l ->> 'only_source')));
      v_x := array(select x ->> 'client_code' from jsonb_array_elements(public.customer_list(v_req, 200, 0) -> 'rows') x);
      v_less := (select count(*) from unnest(v_list) c where c <> all (v_x)); v_checks := v_checks + 1;
      if v_less <> (l ->> 'only')::int then insert into seen values (i, 'only here', format('%s says %s, %s left: %s', l ->> 'place', l ->> 'only', v_less, v_req)); end if;
    end loop;
  end loop;
  insert into seen values (0, 'checked', v_checks::text);
end $$;
select is((select string_agg(what || ' ' || n || ' ' || detail, E'\n') from seen where n > 0), null, 'the same clients everywhere, all with proof, and "only here" is how many leave');
select ok((select detail::int from seen where n = 0) > 100, 'over a hundred lines were switched off one by one');

-- J. Before a client is read again.
do $$ begin
  perform set_config('request.jwt.claims', '', true);
  update customer.search_facts_all set place_set = null, words = customer.search_parts_vector(array[array_to_string(tsvector_to_array(words), ' ')]) where client_id = pg_temp.id('c2') and scope = 'sheet';
  update customer.search_facts_all set place_set = null, words = customer.search_parts_vector(array[array_to_string(tsvector_to_array(words), ' ')]) where client_id = pg_temp.id('c52') and scope = 'sheet';
  update customer.search_state set backfill_done_at = null;
  insert into customer.search_queue (client_id, priority) values (pg_temp.id('c52'), 9);
end $$;
select pg_temp.sign_in('boss');
select ok(not 'c2' = any (pg_temp.labels(pg_temp.q('zqexpo', '[{"place": "exhibition_called"}]'))), 'a sheet row not sorted yet: columns that can be only one place already are');
select is((select array_agg(l ->> 'place') from jsonb_array_elements(pg_temp.panel(pg_temp.q('zqland', null, 'exact')) -> 'lines') l), array['sheet'], '... the others are a line that says so');
select ok((pg_temp.panel(pg_temp.q('zqland')) -> 'sorting' ->> 'left')::int = 1, '... and the panel says how many clients are left');
do $$ begin perform set_config('request.jwt.claims', '', true); update customer.search_state set reindex_paused = true; delete from customer.search_queue where priority < 7; end $$;
select is((public.customer_search_index_pass() ->> 'done')::int, 0, 'the pause switch stops the reading again');
do $$ begin update customer.search_state set reindex_paused = false; perform public.customer_search_index_pass(); end $$;
select isnt((select min(place_set) from customer.search_facts_all where client_id = pg_temp.id('c52') and scope = 'sheet'), null, '... and it goes on afterwards');
select * from finish();
rollback;
