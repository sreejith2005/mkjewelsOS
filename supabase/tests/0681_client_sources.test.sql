-- 0681: the standard source of every client, every sheet that holds them, and the filters over both (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(48);

-- What the sheets write, as they write it.
select is(customer.standard_source(w), s, format('"%s" is %s', w, s)) from (values
  ('Exhibhition', 'exhibition'), ('PROVIDED BY EXHIBITION', 'exhibition'), ('Instagram Ad Exhibition', 'instagram'), ('Refferal', 'referral'), ('DOUBLETICK CTWA', 'whatsapp'),
  ('DIRECT MESSAGE (WEBSITE)', 'website'), ('JIYO SAJ KE OFFER', 'invite'), ('OLD CLIENT', 'existing'), ('In-Store', 'walk_in'), ('Customer Database', 'contact_list'),
  ('SHOWROOM DISPLAY SCREENS', 'advertisement'), ('FROM FOLLOW UP CALLING', 'calling'), ('Zqq something new', 'other')) v(w, s);
select is(customer.standard_source(' None '), null, 'nothing written is no source');
select is((select count(*)::int from customer.sources s where s.standard is null and s.source not in
  ('manual', 'std_derived', 'master_sheet', 'master_old_final', 'master_no_name', 'master_no_number', 'master_buyer_soft', 'master_dont_contact', 'master_wrong_number')), 0, 'every sheet about one source says which');

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; g1 uuid; g2 uuid; b uuid; d uuid; v_auth uuid; x uuid; p record;
begin
  insert into tenants(name, slug) values ('0681 test', 'customer-0681') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK680') returning id into g1;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'AH680') returning id into g2;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, '0681 Store', 'S0681', g1) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0681') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', g1), ('ahmedabad', g2);
  for p in select * from (values ('boss', 'super_admin'), ('seller', 'staff')) v(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0681@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0681 ' || p.name, 'E0681-' || p.name, p.name || '-0681@test.local', p.role::user_role, 'active', 'active', true) returning id into x;
    insert into fx values (p.name, v_auth), (p.name || '_profile', x);
  end loop;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) values ((select id from fx where label = 'seller_profile'), t, 'crm.view', 'deny');
  delete from customer.client_sources_queue;

  -- Says it itself; the sheet says it; another record says it; nobody says it; only an invite; an old customer; another franchise.
  for p in select * from (values ('wrote', 'master_sheet', 'Exhibhition'), ('sheet', 'exhibition', null), ('understood', 'master_sheet', 'JIYO SAJ KE OFFER'), ('nothing', 'master_sheet', null),
                                 ('invite', 'master_sheet', 'Store Invite'), ('billing', 'software_account_list', null), ('ahd', 'ahd_walkin', 'OLD CLIENT'), ('gone', 'zoho', null)) v(label, source, words) loop
    x := customer.find_or_create_client(t, '98201' || (64100 + (select count(*) from fx)), 'Zqx ' || p.label, p.source, '2026-01-05'::timestamptz);
    insert into fx values (p.label, x);
    update customer.clients set franchise_group_id = case when p.label = 'ahd' then g2 else g1 end where id = x;
    insert into customer.ingest_rows (tenant_id, source, row_key, sheet_row, payload, fingerprint, status, client_id) values (t, p.source, '0681-' || p.label, 100 + (select count(*) from fx), '{}', p.label, 'applied', x);
    if p.words is not null then perform customer.set_field_value(x, 'lead_source', p.words, p.source, '2026-01-05'::timestamptz); end if;
  end loop;
  insert into customer.ingest_rows (tenant_id, source, row_key, sheet_row, payload, fingerprint, status, client_id) values (t, 'instagram_fms', '0681-u', 77, '{}', 'u', 'applied', (select id from fx where label = 'understood'));
end $$;
create function pg_temp.c(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.c(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.c(p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.known(p text) returns text language sql as $$ select first_source || ' ' || basis from customer.client_sources where client_id = pg_temp.c(p) $$;

select is((select count(distinct client_id)::int from customer.client_sources_queue), 8, 'every new client waits to be worked out');
select is((public.customer_client_sources_pass() ->> 'clients')::int, 8, 'the job works them out');
select is((select count(*)::int from customer.client_sources_queue), 0, '... and nobody waits');
select is(pg_temp.known('wrote'), 'exhibition written', 'the first record says it, in any spelling');
select is(pg_temp.known('sheet'), 'exhibition sheet', 'a sheet about one source says it');
select is(pg_temp.known('understood'), 'instagram understood', 'an offer gives way to a sheet that says how they came');
select is(pg_temp.known('nothing'), 'unknown none', 'nothing recorded is said to be not known, never guessed');
select is(pg_temp.known('invite'), 'invite written', 'an invite stands when there is nothing better');
select is(pg_temp.known('billing'), 'billing sheet', 'the billing software is a source of its own');
select is(pg_temp.known('ahd'), 'existing written', 'what the record says comes before what its sheet is about');
select is((select sheets from customer.client_sources where client_id = pg_temp.c('understood')), array['instagram_fms', 'master_sheet'], 'every sheet is kept');
select is((select sources from customer.client_sources where client_id = pg_temp.c('understood')), array['instagram', 'invite'], '... and every source');

-- Kept up to date.
select customer.set_field_value(pg_temp.c('nothing'), 'lead_source', 'Reference', 'manual', now());
select public.customer_client_sources_pass();
select is(pg_temp.known('nothing'), 'referral corrected', 'a correction in JewelOS decides');
update customer.ingest_rows set removed_at = now() where row_key = '0681-u';
select public.customer_client_sources_pass();
select is(pg_temp.known('understood'), 'invite written', 'a row gone from its sheet no longer says anything');
update customer.ingest_rows set removed_at = null where row_key = '0681-u';
update customer.ingest_rows set client_id = pg_temp.c('wrote') where row_key = '0681-gone';
select public.customer_client_sources_pass();
select is((select sheets from customer.client_sources where client_id = pg_temp.c('wrote')), array['master_sheet', 'zoho'], 'a row moved to another client moves its sheet');
update customer.client_sources set worked_out_at = '2026-01-01';
select is(customer.refresh_client_sources(array(select id from fx where label in ('wrote', 'sheet', 'invite'))), 0, 'working it out again changes nothing');

-- The list, the table, an export's columns and the choices agree.
select pg_temp.sign_in('boss');
create function pg_temp.names(r jsonb) returns text language sql as $$
  select string_agg(x ->> 'primary_name', ', ' order by x ->> 'primary_name') from jsonb_array_elements(public.customer_list('{"franchise": "all"}'::jsonb || r, 200, 0) -> 'rows') x $$;
select is(pg_temp.names('{"sources": ["exhibition"]}'), 'Zqx sheet, Zqx wrote', 'the list by first source');
select is(pg_temp.names('{"sources": ["exhibition", "billing"]}'), 'Zqx billing, Zqx sheet, Zqx wrote', '... by several');
select is(pg_temp.names('{"any_sources": ["invite"]}'), 'Zqx invite, Zqx understood', '... by any source');
select is(pg_temp.names('{"sheets": ["instagram_fms"]}'), 'Zqx understood', '... by sheet');
select is(pg_temp.names('{"sources": ["exhibition"], "sheets": ["zoho"]}'), 'Zqx wrote', '... and by both');
select is(pg_temp.names('{"sources": ["nope''; drop table x"]}'), null, 'a source nobody has finds nobody');
select is((public.customer_list('{"franchise": "all", "q": "Zqx understood"}', 10, 0) -> 'rows' -> 0 -> 'source') - 'sheet', '{"key": "instagram", "label": "Instagram", "basis": "understood", "sheets": 2}', 'a row says its source');
select is((public.customer_table('{"franchise": "all", "columns": ["name"], "filter": {"match": "all", "items": [{"field": "source", "op": "is_any_of", "value": ["Exhibition"]}]}}') ->> 'total')::int, 2, 'the condition built by field is the same');
select is((select x -> 'values' -> 'all_sources' from jsonb_array_elements(public.customer_table('{"franchise": "all", "columns": ["name", "source", "all_sources", "source_sheets", "source_basis"]}') -> 'rows') x where x::text like '%Zqx understood%'),
  '["Instagram", "Offer or event invite"]', 'the columns are there for the table and exports');
create temp table ch as select public.customer_source_choices('all') j;
select is((select sum((x ->> 'first')::int)::int from ch, jsonb_array_elements(j -> 'sources') x), (public.customer_list('{"franchise": "all"}', 1, 0) ->> 'total')::int, 'the first sources add up to the list');
select is((select x ->> 'any' from ch, jsonb_array_elements(j -> 'sources') x where x ->> 'value' = 'invite'), '2', 'any source is counted too');
select is((select count(*)::int from jsonb_array_elements(public.customer_source_choices(pg_temp.c('ahmedabad')::text) -> 'sources') x where (x ->> 'first')::int > 0), 1, 'only the franchise asked for is counted');

-- The client's page, worked out on the spot.
create temp table pg as select public.customer_client_profile((select client_code from customer.clients where id = pg_temp.c('understood'))) -> 'overview' -> 'provenance' j;
select is((select j - 'sheets' - 'said_by' from pg), '{"source": "instagram", "label": "Instagram", "basis": "understood", "written": null, "says_how": true, "others": ["Offer or event invite"]}', 'the page says the source and how it is known');
select is((select j -> 'sheets' -> 0 ->> 'first' from pg), 'true', 'the sheet of the first record comes first');
select is((select x -> 'row_numbers' from pg, jsonb_array_elements(j -> 'sheets') x where x ->> 'source' = 'instagram_fms'), '[77]', '... and every sheet says its rows');

select pg_temp.sign_in('seller');
select throws_ok($$ select public.customer_source_choices('all') $$, '42501', null, 'without CRM access the choices are refused');
select ok(not has_function_privilege('anon', 'public.customer_source_choices(text,boolean)', 'execute') and not has_function_privilege('authenticated', 'public.customer_source_choices__unmasked(text,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.customer_client_sources_pass()', 'execute') and not has_table_privilege('authenticated', 'customer.client_sources', 'select'), 'only the wrapper can be called');
select * from finish();
rollback;
