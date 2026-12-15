-- 0562: CRM V2 identity (Sanket / Sahil brief), the full activity record and the family tab (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(32);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0562 test', 'crm-v2-0562') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK561') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 561', 'S0562', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0562') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m), ('bandra', b);
  for p in select * from (values ('crm', 'crm'), ('sales', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0562@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0562 ' || p.name, 'E0562-' || p.name, p.name || '-0562@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
-- A capture into CRM V2, as the walk-in and form paths call it.
create function pg_temp.capture(p_phone text, p_name text, p_billing text) returns uuid language sql as $$
  select set_config('customer.book', 'v2', true), set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
  select customer.find_or_create_client(pg_temp.fid('tenant'), p_phone, p_name, 'crm_walkin', now(), '{}'::text[], p_billing, null, null);
$$;
create function pg_temp.v2(p_sql text) returns bigint language plpgsql as $$
declare n bigint; begin perform set_config('customer.book', 'v2', true); execute p_sql into n; return n; end $$;
create function pg_temp.code(p_label text) returns text language sql as $$
  select set_config('customer.book', 'v2', true); select client_code from customer.clients where id = pg_temp.fid(p_label) $$;

-- TEST 1: new customer.
insert into fx select 'sanket', pg_temp.capture('+91 80803 73124', 'Sanket Kadam', '8080373124');
select is(pg_temp.v2($$select count(*) from customer.clients where primary_name ilike '%kadam%'$$), 1::bigint, 'T1: one individual');
select is(pg_temp.v2($$select count(distinct household_id) from customer.clients where primary_name ilike '%kadam%'$$), 1::bigint, 'T1: one family group');
select is(pg_temp.v2(format($$select count(*) from customer.person_phones where client_id = %L and role = 'billing' and phone = '918080373124'$$, pg_temp.fid('sanket'))), 1::bigint,
          'T1: his billing number is kept (normalised from +91 80803 73124)');

-- TEST 2: another person, same billing number.
insert into fx select 'sahil', pg_temp.capture('9004980520', 'Sahil Kadam', '91-8080373124');
select isnt(pg_temp.fid('sahil'), pg_temp.fid('sanket'), 'T2: Sahil is his own person');
select is(pg_temp.v2(format($$select count(*) from customer.clients a, customer.clients b where a.id = %L and b.id = %L and a.household_id = b.household_id$$, pg_temp.fid('sahil'), pg_temp.fid('sanket'))),
          1::bigint, 'T2: in Sanket''s family');
select is(pg_temp.v2($$select count(*) from customer.clients where primary_name ilike '%kadam%'$$), 2::bigint, 'T2: two individuals');
select is(pg_temp.v2($$select count(distinct household_id) from customer.clients where primary_name ilike '%kadam%'$$), 1::bigint, 'T2: one family group');
select is(pg_temp.v2(format($$select count(*) from customer.client_phones where client_id = %L and phone = '919004980520' and kind = 'primary'$$, pg_temp.fid('sahil'))), 1::bigint,
          'T2: 9004980520 is Sahil''s registered number');

-- TEST 3: Sanket returns on Sahil's number.
insert into fx select 'sanket_again', pg_temp.capture('9004980520', 'Sanket Kadam', '8080373124');
select is(pg_temp.fid('sanket_again'), pg_temp.fid('sanket'), 'T3: matched to Sanket, not Sahil');
select is(pg_temp.v2($$select count(*) from customer.clients where primary_name ilike '%kadam%'$$), 2::bigint, 'T3: still two individuals');
select is(pg_temp.v2(format($$select count(*) from customer.client_phones where client_id = %L and phone = '919004980520'$$, pg_temp.fid('sahil'))), 1::bigint,
          'T3: the number stays Sahil''s');
select is(pg_temp.v2(format($$select count(*) from customer.person_phones where client_id = %L and phone = '919004980520' and role = 'used'$$, pg_temp.fid('sanket'))), 1::bigint,
          'T3: recorded as a number Sanket used');
select is(pg_temp.v2(format($$select count(*) from customer.client_names where client_id = %L and name_key = 'SANKET KADAM'$$, pg_temp.fid('sahil'))), 0::bigint,
          'T3: Sanket''s name is not added to Sahil');
-- Three visits: two for Sanket, one for Sahil; the same submission replayed stays one.
select set_config('customer.book', 'v2', true);
select customer.record_interaction(pg_temp.fid('sanket'), jsonb_build_object('occurred_at', now() - interval '2 days', 'channel', 'walk_in', 'direction', 'in_person', 'purpose', 'visit', 'source', 'crm_walkin', 'external_ref', 'w1'));
select customer.record_interaction(pg_temp.fid('sahil'), jsonb_build_object('occurred_at', now() - interval '1 day', 'channel', 'walk_in', 'direction', 'in_person', 'purpose', 'visit', 'source', 'crm_walkin', 'external_ref', 'w2'));
select customer.record_interaction(pg_temp.fid('sanket'), jsonb_build_object('occurred_at', now(), 'channel', 'walk_in', 'direction', 'in_person', 'purpose', 'visit', 'source', 'crm_walkin', 'external_ref', 'w3'));
select customer.record_interaction(pg_temp.fid('sanket'), jsonb_build_object('occurred_at', now(), 'channel', 'walk_in', 'direction', 'in_person', 'purpose', 'visit', 'source', 'crm_walkin', 'external_ref', 'w3'));
select is(pg_temp.v2($$select count(*) from customer.interactions i join customer.clients c on c.id = i.client_id where c.primary_name ilike '%kadam%'$$), 3::bigint,
          'T3/T8: three visit records; a replayed submission adds none');

-- TEST 4: a different person on a number already used in the family, no billing number.
insert into fx select 'riya', pg_temp.capture('8080373124', 'Riya Kadam', null);
select isnt(pg_temp.fid('riya'), pg_temp.fid('sanket'), 'T4: not merged into the number''s owner');
select is(pg_temp.v2(format($$select count(*) from customer.identity_review where reason = 'shared_phone_check' and status = 'open' and client_a = %L and client_b = %L$$, pg_temp.fid('sanket'), pg_temp.fid('riya'))),
          1::bigint, 'T4: a shared-number check is opened for a person to decide');
select is(pg_temp.v2(format($$select count(*) from customer.clients a, customer.clients b where a.id = %L and b.id = %L and a.household_id = b.household_id$$, pg_temp.fid('riya'), pg_temp.fid('sanket'))),
          1::bigint, 'T4: kept in the family of the shared number');
select is(pg_temp.capture('8080373124', 'Riya Kadam', null), pg_temp.fid('riya'), 'T4: next time she is found again by her name on that number');

-- TEST 5: the same person, a new number, same family billing.
select is(pg_temp.capture('7777012345', 'Sahil Kadam', '8080373124'), pg_temp.fid('sahil'), 'T5: matched to Sahil');
select is(pg_temp.v2(format($$select count(*) from customer.client_phones where client_id = %L and phone = '917777012345' and kind = 'other'$$, pg_temp.fid('sahil'))), 1::bigint,
          'T5: the new number is kept as another number of his');

-- TEST 6: the same name, another billing number: never merged on the name alone.
insert into fx select 'sanket2', pg_temp.capture('9123400001', 'Sanket Kadam', '9123400002');
select isnt(pg_temp.fid('sanket2'), pg_temp.fid('sanket'), 'T6: a different family''s Sanket Kadam is a separate person');
select is(pg_temp.v2(format($$select count(*) from customer.identity_review where reason = 'same_name_check' and status = 'open' and client_b = %L$$, pg_temp.fid('sanket2'))), 1::bigint,
          'T6: a possible duplicate is opened for review');

-- Names; the main database is untouched.
select ok(customer.same_person_name('Sanket', 'sanket  kadam'), 'a shorter name of the same person matches');
select ok(not customer.same_person_name('Sahil Kadam', 'Sanket Kadam'), 'two family members do not match');
select set_config('customer.book', 'main', true);
select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select customer.find_or_create_client(pg_temp.fid('tenant'), '9820056201', 'Zzq Main Person', 'walkin', now());
select is(customer.find_or_create_client(pg_temp.fid('tenant'), '9820056201', 'Zzq Other Name', 'walkin', now()),
          customer.find_or_create_client(pg_temp.fid('tenant'), '9820056201', 'Zzq Main Person', 'walkin', now()),
          'the main database keeps one number = one client');
select set_config('customer.current_franchise', '', true);

-- The activity record: a Forms Library submission with its questions.
insert into public.form_submissions (tenant_id, branch_id, data, submitted_by, submitted_at, template_snapshot)
select pg_temp.fid('tenant'), pg_temp.fid('bandra'),
       jsonb_build_object('mobile', '919004980520', 'category', 'gold_chain', 'budget', 150000, 'who', (select id::text from user_profiles where email = 'crm-0562@test.local'), 'remark', 'Wants a lighter chain'),
       (select id from user_profiles where email = 'crm-0562@test.local'), now(),
       jsonb_build_object('template', jsonb_build_object('name', 'Zzq Store visit', 'version', 3),
         'fields', jsonb_build_array(
           jsonb_build_object('field_key', 'mobile', 'field_name', 'Customer mobile', 'field_type', 'phone', 'sort_order', 1),
           jsonb_build_object('field_key', 'h', 'field_name', 'About', 'field_type', 'section_header', 'sort_order', 2),
           jsonb_build_object('field_key', 'category', 'field_name', 'Product category', 'field_type', 'select', 'sort_order', 3,
                              'options', jsonb_build_array(jsonb_build_object('value', 'gold_chain', 'label', 'Chain Gold'))),
           jsonb_build_object('field_key', 'budget', 'field_name', 'Budget', 'field_type', 'currency', 'sort_order', 4),
           jsonb_build_object('field_key', 'who', 'field_name', 'Salesperson', 'field_type', 'user_dropdown', 'sort_order', 5),
           jsonb_build_object('field_key', 'remark', 'field_name', 'Discussion', 'field_type', 'textarea', 'sort_order', 6)));
create temp table sub_id as select id from public.form_submissions where template_snapshot #>> '{template,name}' = 'Zzq Store visit';
select set_config('customer.book', 'v2', true);
insert into fx select 'visit', customer.record_interaction(pg_temp.fid('sanket'), jsonb_build_object('occurred_at', now(), 'channel', 'not_recorded', 'direction', 'not_recorded',
  'purpose', 'other', 'source', 'app_form', 'external_ref', (select id::text from sub_id), 'branch_id', pg_temp.fid('bandra'), 'notes', 'Wants a lighter chain'));
create temp table visit_code as select interaction_code from customer.interactions where id = pg_temp.fid('visit');
select set_config('customer.book', 'main', true);

select pg_temp.sign_in('sales');
select throws_ok(format($$ select public.crm_v2_activity(%L, %L) $$, pg_temp.code('sanket'), (select interaction_code from visit_code)), '42501', null, 'without CRM V2 the record is refused');
-- A CRM person without full-number access (0561 gives CRM full numbers by default; denied here).
insert into public.user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
select id, tenant_id, 'customers.view_full_phone', 'deny' from public.user_profiles where email = 'crm-0562@test.local';
select pg_temp.sign_in('crm');
create temp table act as select public.crm_v2_activity(pg_temp.code('sanket'), (select interaction_code from visit_code)) as j;
select is((select jsonb_array_length(j -> 'answers') from act), 5, 'every question with its answer, section titles left out');
select is((select j #>> '{source,submission,form_name}' from act), 'Zzq Store visit', 'the form''s name as it was sent');
select is((select j #>> '{answers,0,value}' from act), '••••••0520', 'a customer number in the answers is masked');
select is((select a -> 'names' ->> (a ->> 'value') from act, jsonb_array_elements(j -> 'answers') a where a ->> 'key' = 'who'), '0562 crm', 'a person question comes with the person''s name');
select throws_ok(format($$ select public.crm_v2_activity(%L, %L) $$, pg_temp.code('sahil'), (select interaction_code from visit_code)), 'P0002', null, 'another customer''s activity is not shown on this one');

create temp table fam as select public.crm_v2_client_tab(pg_temp.code('sanket'), 'family') as j;
select is((select jsonb_agg(m ->> 'name' order by m ->> 'name') || jsonb_agg((m ->> 'visits')::int order by m ->> 'name') from fam, jsonb_array_elements(j #> '{rows,household,members}') m),
          '["Riya Kadam", "Sahil Kadam", "Sanket Kadam", 0, 1, 2]'::jsonb, 'family tab: each member with their own visits (Sanket 2, Sahil 1) and the open checks');
select * from finish();
rollback;
