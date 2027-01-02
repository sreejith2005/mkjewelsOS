-- 0566: CRM V1 and CRM V2 are two separate CRMs with the same features (synthetic only).
-- One person, with one number, is in both; nothing done in one may show in the other.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(65);

create temp table fx(label text primary key, id uuid);
create temp table res(label text primary key, v jsonb);
do $$
declare t uuid; m uuid; b uuid; d uuid; f uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0566 test', 'crm-0566') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK566') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 566', 'S0566', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0566') returning id into d;
  insert into fx values ('tenant', t), ('bandra', b), ('mumbai', m);
  for p in select * from (values ('crm1', 'crm'), ('old_only', 'crm'), ('no_crm', 'staff'), ('super', 'super_admin')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0566@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0566 ' || p.name, 'E0566-' || p.name, p.name || '-0566@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) select id, t, 'crm.version_two', 'deny' from fx where label = 'old_only_profile';
  insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions, created_by, updated_by)
  values (t, 'Client walk-in 0566', 1, 'draft', true, '{"roles":["crm","manager","super_admin","admin"]}', v_id, v_id) returning id into f;
  insert into form_fields(form_template_id, field_key, field_name, field_type, sort_order, is_required, options) values
    (f, 'nm', 'Client name', 'text', 0, true, '[]'), (f, 'mob', 'Mobile', 'text', 1, true, '[]'), (f, 'at', 'Visit date', 'text', 2, false, '[]'),
    (f, 'st', 'Bought?', 'select', 3, true, '[{"value":"yes","label":"YES"},{"value":"no","label":"NO"}]'),
    (f, 'src', 'Source', 'select', 4, false, '[{"value":"ig","label":"INSTAGRAM"},{"value":"gs","label":"Google Search"}]'),
    (f, 'city', 'City', 'text', 5, false, '[]'), (f, 'com', 'Community', 'text', 6, false, '[]'),
    (f, 'seen', 'Seen', 'checkbox', 7, false, '[{"value":"n","label":"Diamond Necklace Set"},{"value":"r","label":"Rings Gold"}]'),
    (f, 'got', 'Bought', 'checkbox', 8, false, '[{"value":"n","label":"Diamond Necklace Set"},{"value":"r","label":"Rings Gold"}]');
  update form_templates set lifecycle = 'published', published_at = now() where id = f;
  insert into fx values ('form', f);
  insert into customer.crm_form_bindings (tenant_id, purpose, form_family_id, field_map)
  values (t, 'walkin', (select family_id from form_templates where id = f), '{"primary_name":"nm","primary_phone":"mob","event_date":"at","visit_status":"st","source_of_lead":"src","city":"city","community":"com","seen_categories":"seen","bought_categories":"got"}');
end $$;
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.r(p text) returns jsonb language sql as $$ select v from res where label = p $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fx(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fx(p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.code_of(p_book text, p_phone text) returns text language sql as $$
  select c.client_code from customer.clients_all c join customer.client_phones_all p on p.client_id = c.id where p.phone = p_phone and c.book = p_book and c.tenant_id = pg_temp.fx('tenant') $$;

insert into customer.crm_form_bindings (tenant_id, purpose, form_family_id, field_map, store) select tenant_id, purpose, form_family_id, field_map, 'main' from customer.crm_form_bindings where tenant_id = pg_temp.fx('tenant');
-- Since 0567 a CRM V2 walk-in is also saved in CRM V1 (its own test). Off here: this test is about what each CRM reads.
create or replace function customer.copy_walkin_to_v1(p_queue uuid, p_actor uuid default null) returns jsonb language sql as $$ select null::jsonb $$;

-- 1. The entries -----------------------------------------------------------------------------------------------
-- 42 before 0588 (a later CRM V2 function also got its CRM V1 entry); 0588 adds the 17 calling functions, 0590 five more.
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^crm_v1_'), 79, 'CRM V1 has an entry for each of the 79 CRM V2 functions its pages use (four since 0567, 32 calling since 0588, 0590, 0591, 0592, 0595, 0596 and 0633, orders 0636, visit rows 0659, a franchise''s own walk-in form 0694)');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^crm_v1_'
            and (prosrc !~ 'set_config\(''customer.book'', ''main'', true\)' or prosrc !~ 'set_config\(''customer.crm'', ''v1'', true\)' or prosrc ~ '''v2''')), 0, '... each runs in the main store only');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^crm_v1_'
            and (not has_function_privilege('authenticated', oid, 'EXECUTE') or has_function_privilege('anon', oid, 'EXECUTE'))), 0, '... for signed-in people only');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^crm_' and proname !~ '^crm_v1_' and prosrc ~ 'set_config\(''customer.book'', ''main'''), 0, 'no CRM V2 function switches to the main store');

-- 2. The same person walks in at each CRM ------------------------------------------------------------------------
select pg_temp.sign_in('crm1');
insert into res select 'q1', crm_v1_walkin_register(jsonb_build_object('branch_id', pg_temp.fx('bandra'), 'client_name', 'Zzq Asha', 'phone', '9820056601', 'idempotency_key', gen_random_uuid()));
insert into res select 'q2', crm_walkin_register(jsonb_build_object('branch_id', pg_temp.fx('bandra'), 'client_name', 'Zzq Asha', 'phone', '9820056601', 'idempotency_key', gen_random_uuid()));
select is(pg_temp.r('q2') ->> 'result', pg_temp.r('q1') ->> 'result', 'the same number registered in CRM V1 today is no "already here" in CRM V2');
select is((select string_agg(book, ',' order by book) from customer.walkin_queue where tenant_id = pg_temp.fx('tenant')), 'main,v2', 'each entry is in its own CRM');
select is((crm_v1_walkin_queue('{"scope":"mine"}') ->> 'total') || (crm_v1_walkin_queue('{"scope":"mine"}') #>> '{rows,0,id}'), '1' || (pg_temp.r('q1') #>> '{entry,id}'), 'CRM V1''s queue shows its own entry');
select is((crm_walkin_queue('{"scope":"mine"}') ->> 'total') || (crm_walkin_queue('{"scope":"mine"}') #>> '{rows,0,id}'), '1' || (pg_temp.r('q2') #>> '{entry,id}'), 'CRM V2''s queue shows its own entry');
select throws_ok($$ select crm_walkin_entry((pg_temp.r('q1') #>> '{entry,id}')::uuid) $$, 'P0002', null, 'CRM V2 cannot open CRM V1''s entry');
select throws_ok($$ select crm_v1_walkin_entry((pg_temp.r('q2') #>> '{entry,id}')::uuid) $$, 'P0002', null, '... nor CRM V1 CRM V2''s');
select throws_ok($$ select crm_v1_walkin_submit((pg_temp.r('q2') #>> '{entry,id}')::uuid, pg_temp.fx('form'), '{}', gen_random_uuid()) $$, 'P0002', null, '... nor submit it');
select throws_ok($$ select crm_v1_walkin_take_over((pg_temp.r('q2') #>> '{entry,id}')::uuid) $$, 'P0002', null, '... nor take it over');
select throws_ok($$ select crm_walkin_cancel((pg_temp.r('q1') #>> '{entry,id}')::uuid, 'wrong client') $$, null, null, '... nor cancel it');

insert into res select 's1', crm_v1_walkin_submit((pg_temp.r('q1') #>> '{entry,id}')::uuid, pg_temp.fx('form'),
  jsonb_build_object('nm', 'Zzq Asha', 'mob', '9820056601', 'st', 'yes', 'src', 'ig', 'city', 'Mumbai', 'com', 'Jain', 'seen', array['n', 'r'], 'got', array['r']), gen_random_uuid());
select is(pg_temp.r('s1') ->> 'result', 'completed', 'the CRM V1 walk-in is saved');
select matches(pg_temp.code_of('main', '919820056601'), '^MKC-', '... as a main-database client with an MKC- code');
select is(pg_temp.code_of('v2', '919820056601'), null, '... and nothing in CRM V2');
select is((select count(*)::int from customer.v2_capture_log where tenant_id = pg_temp.fx('tenant')), 0, '... not through form capture either');
select ok(coalesce(crm_walkin_entry((pg_temp.r('q2') #>> '{entry,id}')::uuid) -> 'prefill', 'null') = 'null'::jsonb, 'CRM V2''s form for the same number starts empty');

insert into res select 's2', crm_walkin_submit((pg_temp.r('q2') #>> '{entry,id}')::uuid, pg_temp.fx('form'),
  jsonb_build_object('nm', 'Zzq Asha', 'mob', '9820056601', 'st', 'no', 'src', 'gs', 'city', 'Pune', 'com', 'Hindu', 'seen', array['n']), gen_random_uuid());
select matches(pg_temp.code_of('v2', '919820056601'), '^MKV-', 'the CRM V2 walk-in makes a CRM V2 client');
select is((select string_agg(book || ':' || n, ' ' order by book) from (select book, count(*) n from customer.clients_all where tenant_id = pg_temp.fx('tenant') group by 1) x), 'main:1 v2:1', 'one person in each CRM, not merged');
insert into res select 'again', crm_v1_walkin_register(jsonb_build_object('branch_id', pg_temp.fx('bandra'), 'client_name', 'Zzq Asha', 'phone', '9820056601', 'idempotency_key', gen_random_uuid()));
insert into res select 'again', crm_v1_walkin_register(jsonb_build_object('branch_id', pg_temp.fx('bandra'), 'client_name', 'Zzq Asha', 'phone', '9820056601', 'idempotency_key', gen_random_uuid(), 'confirmation_key', pg_temp.r('again') ->> 'confirmation_key'))
  on conflict (label) do update set v = excluded.v;
select is(crm_v1_walkin_entry((pg_temp.r('again') #>> '{entry,id}')::uuid) #>> '{prefill,city}', 'Mumbai', 'CRM V1''s next form is filled in from CRM V1 (Mumbai, not CRM V2''s Pune)');
select is((select string_agg(x ->> 'assigned_name', ',') from jsonb_array_elements(pg_temp.r('again') -> 'same_day') x), null, 'CRM V2''s visit today is not mentioned');

-- 3. Seen and bought ---------------------------------------------------------------------------------------------
select is((select string_agg(p.product_category || ':' || p.interest, ',' order by p.product_category) from customer.interaction_products_all p join customer.interactions_all i on i.id = p.interaction_id
            where i.interaction_code = pg_temp.r('s1') ->> 'interaction_code'), 'Diamond Necklace Set:seen,Rings Gold:bought', 'a category seen and bought is kept as bought');
select customer.add_interaction_product(i.id, null, 'Rings Gold', 'seen') from customer.interactions_all i where i.interaction_code = pg_temp.r('s1') ->> 'interaction_code';
select is((select count(*)::int from customer.interaction_products_all p join customer.interactions_all i on i.id = p.interaction_id where i.interaction_code = pg_temp.r('s1') ->> 'interaction_code' and p.interest = 'bought'), 1, '... whichever comes first');
insert into res select 'c1', crm_v1_client_360(pg_temp.code_of('main', '919820056601'));
select ok(exists (select 1 from jsonb_path_query(pg_temp.r('c1'), '$.**.categories[*]') x where x ->> 'label' ilike 'rings gold' and (x ->> 'seen')::int = 1 and (x ->> 'bought')::int = 1)
       or exists (select 1 from jsonb_path_query(pg_temp.r('c1'), '$.**') x where jsonb_typeof(x) = 'object' and x ? 'seen' and x ? 'bought' and x::text ilike '%rings gold%' and x ->> 'seen' = '1' and x ->> 'bought' = '1'), 'Client 360 shows it seen and bought');

-- 4. What each CRM reads ---------------------------------------------------------------------------------------------
insert into res select 'a1', crm_v1_analytics('{"period":"all"}');
insert into res select 'a2', crm_v2_analytics('{"period":"all"}');
select is((pg_temp.r('a1') #>> '{totals,walkins}') || (pg_temp.r('a1') #>> '{totals,buyers}'), '11', 'CRM V1''s report: its one walk-in, a buyer');
select is((pg_temp.r('a2') #>> '{totals,walkins}') || (pg_temp.r('a2') #>> '{totals,buyers}'), '10', 'CRM V2''s report: its one walk-in, not a buyer');
select ok(pg_temp.r('a1')::text ilike '%Instagram%' and pg_temp.r('a1')::text not ilike '%Pune%', 'CRM V1''s sources and places are its own');
select ok(pg_temp.r('a2') #>> '{dims,source,0,key}' ilike 'google' and pg_temp.r('a2')::text not ilike '%Mumbai%', '... and CRM V2''s its own');
select is(crm_v1_analytics_drill('{"period":"all"}', 'walkins') #>> '{rows,0,client_code}', pg_temp.code_of('main', '919820056601'), 'the client list behind a CRM V1 number has the CRM V1 client');
select is(crm_v2_analytics_drill('{"period":"all"}', 'walkins') #>> '{rows,0,client_code}', pg_temp.code_of('v2', '919820056601'), '... and CRM V2''s its own');
select ok(crm_v1_dashboard('{"period":"all"}')::text is distinct from crm_dashboard('{"period":"all"}')::text, 'the Overview is each CRM''s own');
select is(jsonb_array_length(crm_v1_walkin_lookup('9820056601') -> 'people') || (crm_v1_walkin_lookup('9820056601') #>> '{people,0,client_code}'), '1' || pg_temp.code_of('main', '919820056601'), 'CRM V1''s number search finds its own client only');
select is(jsonb_array_length(crm_v2_walkin_lookup('9820056601') -> 'people') || (crm_v2_walkin_lookup('9820056601') #>> '{people,0,client_code}'), '1' || pg_temp.code_of('v2', '919820056601'), '... and CRM V2''s its own only');
select throws_ok($$ select crm_v1_client_360(pg_temp.code_of('v2', '919820056601')) $$, 'P0002', null, 'CRM V1 cannot open a CRM V2 client');
select throws_ok($$ select crm_v2_client_360(pg_temp.code_of('main', '919820056601')) $$, 'P0002', null, 'CRM V2 cannot open a CRM V1 client');
select throws_ok($$ select crm_v2_activity(pg_temp.code_of('v2', '919820056601'), pg_temp.r('s1') ->> 'interaction_code') $$, 'P0002', null, '... nor a CRM V1 visit');
select lives_ok($$ select crm_v1_activity(pg_temp.code_of('main', '919820056601'), pg_temp.r('s1') ->> 'interaction_code') $$, 'CRM V1 opens its own visit');
select is(crm_v1_form_lookup('9820056601') ->> 'client_code', pg_temp.code_of('main', '919820056601'), 'CRM V1''s form autofill reads CRM V1');
select is(crm_v1_not_bought('{"period":"all"}') ->> 'total', '0', 'CRM V2''s client who did not buy is not in CRM V1''s Not bought');
select is(crm_not_bought('{"period":"all"}') ->> 'total', '1', '... but in CRM V2''s');

-- 5. Referrals and gifts ------------------------------------------------------------------------------------------------
insert into customer.gift_entries (tenant_id, franchise_group_id, client_name, phone, salesperson_user_id, salesperson_name, branch_id, branch_name, amount, gift_count, idempotency_key, entered_by, book)
select pg_temp.fx('tenant'), pg_temp.fx('mumbai'), 'Zzq Gift ' || b, '919820056660', pg_temp.fx('crm1_profile'), '0566 crm1', pg_temp.fx('bandra'), 'Zzq Bandra 566', 1000, 1, gen_random_uuid(), pg_temp.fx('crm1_profile'), b from unnest(array['main', 'v2']) b;
select pg_temp.sign_in('super');
select is((crm_v1_gifts('{}') ->> 'total') || (crm_v1_gifts('{}') #>> '{rows,0,client_name}'), '1Zzq Gift main', 'a gift entry not linked to a client yet is in its own CRM');
select is((crm_gifts('{}') ->> 'total') || (crm_gifts('{}') #>> '{rows,0,client_name}'), '1Zzq Gift v2', '... on both sides');
select throws_ok(format('select crm_gift_resolve(%L, %L)', (select entry_code from customer.gift_entries where tenant_id = pg_temp.fx('tenant') and book = 'main'), pg_temp.code_of('v2', '919820056601')), 'P0002', null, 'CRM V2 cannot link CRM V1''s entry to its client');

-- 6. Who may open which -----------------------------------------------------------------------------------------------------
select pg_temp.sign_in('old_only');
select lives_ok($$ select crm_v1_client_360(pg_temp.code_of('main', '919820056601')) $$, 'CRM access alone opens CRM V1''s Client 360');
select lives_ok($$ select crm_v1_analytics('{}') $$, '... and its reports');
select throws_ok($$ select crm_v2_analytics('{}') $$, '42501', null, '... but not CRM V2''s');
select throws_ok($$ select crm_v2_clients() $$, '42501', 'You cannot open CRM V2', '... nor its client list');
select pg_temp.sign_in('no_crm');
select throws_ok($$ select crm_v1_client_360(pg_temp.code_of('main', '919820056601')) $$, '42501', null, 'without CRM, CRM V1 is closed');
select throws_ok($$ select crm_v1_analytics('{}') $$, '42501', null, '... its reports too');
select throws_ok($$ select crm_v1_walkin_lookup('9820056601') $$, '42501', null, '... and its number search');
select is(coalesce(current_setting('customer.crm', true), '') || coalesce(current_setting('customer.book', true), ''), '', 'the caller is left in no CRM, also after a refusal');
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) values (pg_temp.fx('old_only_profile'), pg_temp.fx('tenant'), 'customers.view_sensitive', 'deny');
select pg_temp.sign_in('old_only');
select ok(not (crm_v1_analytics('{"period":"all"}') -> 'dims' ? 'community') and not (crm_v1_analytics_options() ? 'communities'), 'without sensitive fields the report leaves the community out');
select throws_ok($$ select crm_v1_analytics('{"period":"all","communities":["JAIN"]}') $$, '42501', null, '... and refuses to filter by it');

-- 7. Follow-ups: the app's are tasks, the sheets' are not ---------------------------------------------------------------------
select pg_temp.sign_in('crm1');
insert into res select 'f1', crm_v1_create_follow_up(pg_temp.code_of('main', '919820056601'), 'call_later', now() + interval '1 day', 'Call about the ring', pg_temp.fx('crm1_profile'));
select is((select count(*)::int from task_instances where tenant_id = pg_temp.fx('tenant')), 1, 'a follow-up made in CRM V1 is a task');
select ok((select t::text like '%' || pg_temp.code_of('main', '919820056601') || '%' from task_instances t where tenant_id = pg_temp.fx('tenant')), '... that names the CRM V1 client');
select customer.create_follow_up((select id from customer.clients_all where client_code = pg_temp.code_of('main', '919820056601') and tenant_id = pg_temp.fx('tenant')), 'call_later', now() + interval '2 days', null, pg_temp.fx('crm1_profile'), 'from a sheet');
select is((select count(*)::int from task_instances where tenant_id = pg_temp.fx('tenant')), 1, 'a follow-up read from a sheet is not');

-- 8. CRM V1's years of sheet walk-ins ---------------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
insert into customer.ingest_rows (tenant_id, source, row_key, sheet_row, payload, fingerprint)
select pg_temp.fx('tenant'), 'walkin', 'ZZ566-1', 2, jsonb_build_object('TIMESTAMP', '05/11/2026 11:20:00', 'CLIENT VISIT DATE', '05/11/2026', 'CLIENT NAME', 'Zzq Sheet Person', 'CLIENT PHONE', '9820056677',
  'BRANCH', 'Zzq Bandra 566', 'CRM NAME', '0566 CRM1', 'CLIENT BOUGHT ANY PRODUCT?', 'YES', 'SEEN CATEGORIES', 'POLKI SET, RINGS GOLD', 'BOUGHT CATEGORIES', 'RINGS GOLD', 'BOUGHT TAGS (COMBINED)', 'N123456, NA',
  'COMPANION 1 NAME', 'Zzq Mother', 'COMPANION 1 RELATION', 'MOTHER'), 'x';
select set_config('customer.current_franchise', pg_temp.fx('mumbai')::text, true);
select customer.apply_walkin_row((select id from customer.ingest_rows where tenant_id = pg_temp.fx('tenant')));
create function pg_temp.facts() returns customer.visit_facts language sql as $$
  select f from customer.visit_facts f join customer.ingest_rows g on g.interaction_id = f.interaction_id where g.tenant_id = pg_temp.fx('tenant') $$;
select ok((pg_temp.facts()).interaction_id is null, 'a sheet walk-in has no details at first');
select ok(customer.visit_facts_catch_up(5000) >= 1, 'the background read takes it');
select is((pg_temp.facts()).bought || (pg_temp.facts()).tags_bought, array['Rings Gold', 'N123456'], '... with what was bought, from the sheet''s columns');
select is((pg_temp.facts()).companions, 1, '... and who came along');
select is(customer.visit_facts_catch_up(5000), 0, 'a second run has nothing to do');
select is((select string_agg(p.interest, ',') from customer.interaction_products_all p join customer.ingest_rows g on g.interaction_id = p.interaction_id where g.tenant_id = pg_temp.fx('tenant') and p.product_category ilike 'rings gold'), 'bought', 'the sheet''s category seen and bought is bought');
select pg_temp.sign_in('crm1');
select is(crm_v1_analytics('{"period":"all"}') #>> '{totals,walkins}', '2', 'CRM V1''s report now has both its walk-ins');
select is(crm_v2_analytics('{"period":"all"}') #>> '{totals,walkins}', '1', 'CRM V2''s still has only its own');

select * from finish();
rollback;
