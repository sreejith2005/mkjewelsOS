-- 0535: CRM V2's own customer store: the main database never sees V2 and V2 never sees the main database (except the
-- read-only note), forms capture into V2, the dashboard reads across the switch moment (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(41);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record; f uuid; f2 uuid;
begin
  insert into tenants(name, slug) values ('0535 test', 'crm-v2-0535') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK535') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 535', 'S0535', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0535') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m), ('bandra', b);
  for p in select * from (values ('crm', 'crm'), ('sales', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0535@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0535 ' || p.name, 'E0535-' || p.name, p.name || '-0535@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
  -- A form with a customer phone and name question; one without; an FMS-style one.
  insert into form_templates (tenant_id, name) values (t, 'Zzq lead form') returning id into f;
  insert into form_fields (form_template_id, field_name, field_type, field_key, sort_order) values
    (f, 'Client name', 'text', 'client_name', 1), (f, 'Mobile number', 'phone', 'mobile', 2), (f, 'Billing phone', 'phone', 'billing', 3);
  insert into form_templates (tenant_id, name) values (t, 'Zzq stock count') returning id into f2;
  insert into form_fields (form_template_id, field_name, field_type, field_key, sort_order) values (f2, 'Pieces counted', 'number', 'pieces', 1);
  insert into fx values ('lead_form', f), ('stock_form', f2);
end $$;
-- Linked-mode regression (0560): these assertions describe CRM V2 linked to the main database.
insert into customer.integration_settings (tenant_id, mode, version, reason)
select id, 'linked', 1, 'linked-mode regression test' from public.tenants
on conflict (tenant_id) do update set mode = 'linked';
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
values ((select id from fx where label = 'crm_profile'), (select id from fx where label = 'tenant'), 'crm.version_two', 'grant');

create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.book(p text) returns void language sql as $$ select set_config('customer.book', p, true) $$;
create function pg_temp.walk_in(p_client uuid, p_at timestamptz) returns uuid language sql as $$
  select customer.record_interaction(p_client, jsonb_build_object('occurred_at', p_at, 'channel', 'walk_in', 'direction', 'in_person',
    'purpose', 'visit', 'source', 'crm_walkin', 'external_ref', gen_random_uuid()::text, 'branch_id', pg_temp.fid('bandra'), 'outcome', 'NO')) $$;

-- The same number in both stores: two separate customers.
select pg_temp.book('main');
select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
insert into fx select 'main_asha', customer.find_or_create_client(pg_temp.fid('tenant'), '9820053501', 'Zzq Asha Main', 'walkin', now() - interval '60 days');
select pg_temp.book('v2');
insert into fx select 'v2_asha', customer.find_or_create_client(pg_temp.fid('tenant'), '9820053501', 'Zzq Asha App', 'crm_walkin', now());
select set_config('customer.current_franchise', '', true);

select isnt(pg_temp.fid('v2_asha'), pg_temp.fid('main_asha'), 'one number makes a separate customer in each store');
select matches((select client_code from customer.clients_all where id = pg_temp.fid('v2_asha')), '^MKV-', 'a V2 customer has an MKV- code');
select matches((select client_code from customer.clients_all where id = pg_temp.fid('main_asha')), '^MKC-', 'a main customer keeps an MKC- code');
select is((select book from customer.client_phones_all where client_id = pg_temp.fid('v2_asha') limit 1), 'v2', 'the V2 customer''s phone is in V2');
select is(customer.find_or_create_client(pg_temp.fid('tenant'), '9820053501', 'Zzq Asha App', 'crm_walkin', now()), pg_temp.fid('v2_asha'),
  'in V2 the number finds the V2 customer again');

-- Each store sees only itself through the usual names.
select is((select count(*)::int from customer.clients where tenant_id = pg_temp.fid('tenant')), 1, 'V2 sees one customer');
select is((select id from customer.clients where tenant_id = pg_temp.fid('tenant')), pg_temp.fid('v2_asha'), '... its own');
select pg_temp.book('main');
select is((select count(*)::int from customer.clients where tenant_id = pg_temp.fid('tenant')), 1, 'the main database sees one customer');
select is((select id from customer.clients where tenant_id = pg_temp.fid('tenant')), pg_temp.fid('main_asha'), '... its own');
select is((select count(*)::int from customer.client_phones where tenant_id = pg_temp.fid('tenant')), 1, 'the main database sees one phone');
select is(customer.find_or_create_client(pg_temp.fid('tenant'), '9820053501', 'Zzq Asha Main', 'walkin', now()), pg_temp.fid('main_asha'),
  'in the main database the number finds the main customer');

-- Visits follow their customer's store; the main database cannot write into V2.
insert into fx select 'old_visit', pg_temp.walk_in(pg_temp.fid('main_asha'), customer.crm_v2_from() - interval '2 days');
select pg_temp.book('v2');
insert into fx select 'v2_visit', pg_temp.walk_in(pg_temp.fid('v2_asha'), now());
select is((select book from customer.interactions_all where id = pg_temp.fid('v2_visit')), 'v2', 'a V2 customer''s visit is in V2');
select is((select book from customer.interactions_all where id = pg_temp.fid('old_visit')), 'main', 'a main customer''s visit is in the main database');
select is((select count(*)::int from customer.interactions where tenant_id = pg_temp.fid('tenant')), 1, 'V2 sees only its own visit');
select pg_temp.book('main');
select throws_ok($$ insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source)
                    values (pg_temp.fid('tenant'), pg_temp.fid('v2_asha'), now(), 'walk_in', 'in_person', 'visit', 'x') $$,
  '44000', null, 'the main database cannot add a visit to a V2 customer');
select throws_ok($$ select customer.record_interaction(pg_temp.fid('v2_asha'), '{"occurred_at":"2026-12-11","channel":"walk_in","direction":"in_person","purpose":"visit","source":"x"}') $$,
  '22023', 'Client not found', 'main-database code does not find a V2 customer');

-- A main walk-in after the switch: still in the main database, but no longer on the CRM dashboard.
insert into fx select 'late_main_visit', pg_temp.walk_in(pg_temp.fid('main_asha'), now());
select is((select count(*)::int from customer.crm_visits(pg_temp.fid('tenant'), null, null, null, null, null, null)), 2,
  'the dashboard counts the main visit before the switch and the V2 visit');
select ok(not exists (select 1 from customer.crm_visits(pg_temp.fid('tenant'), null, null, null, null, null, null) v where v.interaction_id = pg_temp.fid('late_main_visit')),
  '... and not a main walk-in after the switch');
select ok(exists (select 1 from customer.crm_visits(pg_temp.fid('tenant'), null, null, null, null, null, null) v where v.interaction_id = pg_temp.fid('v2_visit'))
      and exists (select 1 from customer.crm_visits(pg_temp.fid('tenant'), null, null, null, null, null, null) v where v.interaction_id = pg_temp.fid('old_visit')),
  '... both stores, each on its side of the switch');

-- Forms: a submission with a customer phone captures into V2; the main database is untouched.
select pg_temp.book('main');
insert into form_submissions (tenant_id, branch_id, form_template_id, data, submitted_by)
values (pg_temp.fid('tenant'), pg_temp.fid('bandra'), pg_temp.fid('lead_form'),
        '{"client_name":"Zzq Neel Lead","mobile":"98200 53502","billing":"9820053599"}', pg_temp.fid('sales_profile'));
select is((select result from customer.v2_capture_log where tenant_id = pg_temp.fid('tenant') order by id desc limit 1), 'captured', 'a lead form is captured');
select is((select c.primary_name from customer.clients_all c join customer.client_phones_all p on p.client_id = c.id where p.phone = '919820053502'),
  'Zzq Neel Lead', '... into a V2 customer named from the name question, found by the customer phone (not billing)');
select is((select c.book from customer.clients_all c join customer.client_phones_all p on p.client_id = c.id where p.phone = '919820053502'), 'v2', '... in V2');
select is((select count(*)::int from customer.client_phones where phone = '919820053502'), 0, '... and not in the main database');
select is((select i.source || '/' || i.process_name from customer.interactions_all i join customer.v2_capture_log l on l.interaction_id = i.id
            where l.tenant_id = pg_temp.fid('tenant') order by l.id desc limit 1), 'app_form/Zzq lead form', '... with the form as a visit of theirs');
select is(current_setting('customer.book', true), 'main', 'the capture leaves the caller in its own store');

-- The same number again joins the same V2 customer; an FMS form is marked as FMS.
insert into form_submissions (tenant_id, branch_id, form_template_id, data, submitted_by, linked_module, linked_record_id)
values (pg_temp.fid('tenant'), pg_temp.fid('bandra'), pg_temp.fid('lead_form'), '{"client_name":"Zzq Neel Lead","mobile":"9820053502"}',
        pg_temp.fid('sales_profile'), 'fms_entry', gen_random_uuid());
select is((select count(distinct client_id)::int from customer.v2_capture_log where tenant_id = pg_temp.fid('tenant') and result = 'captured'), 1, 'the same number joins the same customer');
select is((select i.source from customer.interactions_all i join customer.v2_capture_log l on l.interaction_id = i.id
            where l.tenant_id = pg_temp.fid('tenant') order by l.id desc limit 1), 'app_fms', 'an FMS form is recorded as FMS');

-- No customer phone question, no answer, or the walk-in form itself: nothing is captured.
insert into form_submissions (tenant_id, branch_id, form_template_id, data) values (pg_temp.fid('tenant'), pg_temp.fid('bandra'), pg_temp.fid('stock_form'), '{"pieces":"12"}');
insert into form_submissions (tenant_id, branch_id, form_template_id, data) values (pg_temp.fid('tenant'), pg_temp.fid('bandra'), pg_temp.fid('lead_form'), '{"client_name":"Nobody","mobile":""}');
select set_config('customer.capture', 'off', true);
insert into form_submissions (tenant_id, branch_id, form_template_id, data) values (pg_temp.fid('tenant'), pg_temp.fid('bandra'), pg_temp.fid('lead_form'), '{"mobile":"9820053503"}');
select set_config('customer.capture', '', true);
select is((select count(*)::int from customer.v2_capture_log where tenant_id = pg_temp.fid('tenant')), 2, 'forms without a customer number, and the walk-in form, capture nothing');

-- Which questions count (the same rule as the form screen).
select ok(customer.is_client_phone_question('phone', 'Mobile number', 'q1') and customer.is_client_phone_question('text', 'Mobile No.', 'q2')
      and customer.is_client_phone_question('text', 'Something', 'customer_phone'), 'phone questions and text questions worded as one count');
select ok(not customer.is_client_phone_question('phone', 'Billing phone', 'q') and not customer.is_client_phone_question('phone', 'Referral number', 'q')
      and not customer.is_client_phone_question('text', 'Remarks', 'q'), 'billing, referral and other questions do not');
select ok(customer.is_client_name_question('text', 'Customer Name', 'q') and customer.is_client_name_question('text', 'x', 'primary_name')
      and not customer.is_client_name_question('text', 'Name', 'gender') and not customer.is_client_name_question('file', 'Name', 'q'),
  'the name question is found as the form screen finds it');

-- CRM V2 shows only V2, with a read-only note about the main database.
select pg_temp.sign_in('crm');
select pg_temp.book('main');
select is((select count(*)::int from jsonb_array_elements(public.crm_v2_find_by_phone('9820053501') -> 'matches')), 1, 'CRM V2 search finds only the V2 customer');
select is(public.crm_v2_find_by_phone('9820053501') #>> '{matches,0,client_code}', (select client_code from customer.clients_all where id = pg_temp.fid('v2_asha')), '... the V2 one');
select is(public.crm_v2_main_matches('9820053501') #>> '{0,client_code}', (select client_code from customer.clients_all where id = pg_temp.fid('main_asha')),
  'the note names the main-database customer with that number');
select is(public.crm_v2_main_matches(null, (select client_code from customer.clients_all where id = pg_temp.fid('v2_asha'))) #>> '{0,name}', 'Zzq Asha Main',
  '... also from the V2 customer''s code');
select is(public.crm_v2_main_matches('9820099999'), '[]'::jsonb, 'an unknown number has no note');
select ok(not has_function_privilege('anon', 'public.crm_v2_main_matches(text,text)', 'EXECUTE'), 'anon cannot read the note');

-- A referral recorded before the switch still names its main-database customers in the CRM list.
insert into customer.referrals (tenant_id, franchise_group_id, giver_client_id, referral_client_id, referral_name_captured, referral_name_key, referral_phone, branch_id, created_at)
values (pg_temp.fid('tenant'), pg_temp.fid('mumbai'), pg_temp.fid('main_asha'), pg_temp.fid('main_asha'), 'Zzq Asha Main', 'zzq asha main', '919820053501',
        pg_temp.fid('bandra'), customer.crm_v2_from() - interval '3 days');
select ok(public.crm_referrals('{}'::jsonb)::text like '%' || (select client_code from customer.clients_all where id = pg_temp.fid('main_asha')) || '%',
  'CRM history rows from before the switch keep their main-database customer''s code');

-- Every public crm_* entry runs in V2: it is a wrapper that switches the store (0535 section 7).
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^crm_'
            and p.proname !~ '__v2$' and p.proname <> 'crm_v2_main_matches' -- reads the main database on purpose, for the note
            and has_function_privilege('authenticated', p.oid, 'EXECUTE')
            and p.prosrc !~ 'set_config\(''customer.book'', ''v2'''), 0, 'every CRM entry function switches to the V2 store');
select ok(not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '__v2$'
            and has_function_privilege('authenticated', p.oid, 'EXECUTE')), 'the wrapped bodies cannot be called directly');
select ok(not exists (select 1 from pg_proc p where p.proconfig::text ~ 'customer\.'), 'no function carries a customer setting (hosted Postgres refuses it)');

select * from finish();
rollback;
