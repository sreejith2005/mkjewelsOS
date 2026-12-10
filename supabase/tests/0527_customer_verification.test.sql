-- 0527: staff checks and trusted sheets verify customers number by number; staff decisions win; nothing else changes (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(32);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0527 test', 'customer-0527') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK527') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0527 Store', 'S0527') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0527') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('crm', 'crm'), ('crm2', 'crm'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0527@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0527 ' || p.name, 'E0527-' || p.name, p.name || '-0527@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.c(p_label text) returns customer.clients language sql as $$
  select * from customer.clients where id = (select id from fx where label = p_label) $$;

do $$
declare t uuid := (select id from fx where label = 'tenant'); a uuid; b uuid; c uuid; d uuid;
begin
  -- a has two numbers.
  a := customer.find_or_create_client(t, '9820052701', 'Zzq Asha Mehta', 'walkin', now() - interval '3 days', array['9820052702']);
  b := customer.find_or_create_client(t, '9820052703', 'Zzq Bina Shah', 'walkin', now() - interval '3 days');
  c := customer.find_or_create_client(t, '9820052704', 'Zzq Chetan Rao', 'walkin', now() - interval '3 days');
  d := customer.find_or_create_client(t, '9820052705', 'Zzq Dev Jain', 'walkin', now() - interval '3 days');
  insert into fx values ('a', a), ('b', b), ('c', c), ('d', d);
  -- Rows of the billing sheet: b's row has its number; c's row too; a row of d without any of d's numbers.
  insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id, received_at)
  values (t, 'software_account_list', 'r1', '{"NAME": "Zzq Bina Shah", "MOBILE": "98200 52703"}', 'f1', 'applied', b, now() - interval '2 days'),
         (t, 'software_account_list', 'r2', '{"NAME": "Zzq Chetan Rao", "MOBILE": "9820052704"}', 'f2', 'applied', c, now() - interval '2 days'),
         (t, 'software_account_list', 'r3', '{"NAME": "Zzq Dev Jain", "MOBILE": "9999911111"}', 'f3', 'applied', d, now() - interval '2 days');
end $$;

-- Staff check.
select pg_temp.sign_in('crm');
select is((public.customer_verify((select id from fx where label = 'a'), '9820052701', 'confirmed', array['dob'], 'Spoke to her') -> 'status') #>> '{}', 'verified',
  'a CRM check of the right person verifies the customer');
select is((pg_temp.c('a')).verified_phones, array['919820052701'], '... only the number that was checked');
select is((select fields from customer.verifications where client_id = (select id from fx where label = 'a')), array['dob', 'name', 'phone'],
  '... with what was confirmed: name, number and the ticked date of birth');
select ok(exists (select 1 from audit_logs where action = 'customer_verified' and record_id = (select id from fx where label = 'a')), '... and an audit entry');
select public.customer_verify((select id from fx where label = 'a'), '9820052701', 'confirmed', array['dob'], 'Spoke to her');
select is((select count(*)::int from customer.verifications where client_id = (select id from fx where label = 'a')), 1, 'a double tap records once');
select throws_ok($$ select public.customer_verify((select id from fx where label = 'a'), '9820052799', 'confirmed') $$, '22023', null,
  'a number that is not the customer''s is refused');
select throws_ok($$ select public.customer_verify((select id from fx where label = 'a'), null, 'confirmed') $$, '22023', null,
  'the number checked must be chosen');
select is((public.customer_verify((select id from fx where label = 'a'), '9820052702', 'wrong_number') -> 'status') #>> '{}', 'verified',
  'a wrong second number leaves the customer verified');
select is((pg_temp.c('a')).wrong_phones, array['919820052702'], '... and is listed as wrong');
select pg_temp.sign_in('staff');
select throws_ok($$ select public.customer_verify((select id from fx where label = 'b'), '9820052703', 'confirmed') $$, '42501', null,
  'a person without the permission cannot verify');
select pg_temp.sign_in('crm2');
select throws_ok($$ select public.customer_verify_withdraw((select id from customer.verifications where outcome = 'confirmed' and client_id = (select id from fx where label = 'a'))) $$,
  '42501', null, 'another CRM cannot withdraw someone else''s check');
select pg_temp.sign_in('crm');
select is((public.customer_verify_withdraw((select id from customer.verifications where outcome = 'confirmed' and client_id = (select id from fx where label = 'a')), 'Mistake') -> 'status') #>> '{}',
  'wrong_number', 'withdrawing your own check works out the status again');
select ok((select withdrawn_at is not null from customer.verifications where outcome = 'confirmed' and client_id = (select id from fx where label = 'a')),
  '... the check is kept as withdrawn');
select is((public.customer_verify((select id from fx where label = 'a'), '9820052701', 'confirmed') -> 'status') #>> '{}', 'verified', 'checked again');

-- c's number: staff found it wrong before any sheet.
select public.customer_verify((select id from fx where label = 'c'), '9820052704', 'wrong_number', null, 'Someone else');

-- Trusted sheets.
select pg_temp.sign_in('crm');
select throws_ok($$ select public.customer_trusted_source_preview('software_account_list') $$, '42501', null, 'only a Super Admin chooses trusted sheets');
select pg_temp.sign_in('boss');
select throws_ok($$ select public.customer_trusted_source_set('software_account_list', '{purchase}', 'both') $$, '22023', 'See the preview of this sheet first',
  'trusting rows already read needs the preview first');
select public.customer_trusted_source_preview('software_account_list');
reset role;
select public.customer_verify_pass();
select pg_temp.sign_in('boss');
select is((select p -> 'preview' -> 'result' from jsonb_array_elements(public.customer_trusted_sources() -> 'sources') p where p ->> 'source' = 'software_account_list'),
  '{"rows": 3, "numbers": 2, "customers": 2, "already_verified": 0, "become_verified": 1, "rows_without_number": 1, "staff_wrong_numbers": 1, "staff_checked_numbers": 1}'::jsonb,
  'the preview counts rows, numbers written in them, who would become verified and the staff decisions kept');
select lives_ok($$ select public.customer_trusted_source_set('software_account_list', '{purchase}', 'both', 'Billing is reliable') $$, 'then the sheet can be trusted');
reset role;
select public.customer_verify_pass();
select is((pg_temp.c('b')).verify_status, 'verified', 'the sheet verifies its customer');
select is((select fields from customer.verifications where client_id = (select id from fx where label = 'b')), array['name', 'phone', 'purchase'], '... for the details chosen');
select is((pg_temp.c('c')).verify_status, 'wrong_number', 'a staff decision wins over the sheet');
select is((pg_temp.c('d')).verify_status, null, 'a row without the customer''s number verifies nothing');

-- New rows of the sheet.
do $$
declare t uuid := (select id from fx where label = 'tenant'); e uuid;
begin
  e := customer.find_or_create_client(t, '9820052706', 'Zzq Esha Patel', 'walkin', now());
  insert into fx values ('e', e);
  insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id, received_at)
  values (t, 'software_account_list', 'r4', '{"NAME": "Zzq Esha Patel", "MOBILE": "9820052706"}', 'f4', 'applied', e, now());
end $$;
select public.customer_verify_pass();
select is((pg_temp.c('e')).verify_status, 'verified', 'a row read after the sheet was trusted verifies too');

-- The list filter and the counts.
select pg_temp.sign_in('boss');
select is((select array_agg(x ->> 'client_code' order by x ->> 'client_code') from jsonb_array_elements(public.customer_list('{"q": "zzq", "verification": "verified"}') -> 'rows') x),
  array[(pg_temp.c('a')).client_code, (pg_temp.c('b')).client_code, (pg_temp.c('e')).client_code], 'the Client database filters verified customers');
select is((public.customer_list('{"q": "zzq", "verification": "not_checked"}') ->> 'total')::int, 1, '... and those not verified yet');
select is((public.customer_verification_overview('{"method": "staff"}') -> 'by_method' ->> 'staff')::int, 1, 'the overview counts staff verification once per customer');

-- A merge takes the evidence along; reversing it brings it back.
reset role;
select customer.merge_clients((select id from fx where label = 'd'), (select id from fx where label = 'b'), 'test merge', null);
select customer.identity_change_end();
select is((pg_temp.c('d')).verify_status, 'verified', 'a merge moves the checks with the numbers');
select customer.reverse_identity_change((select id from customer.identity_changes order by started_at desc limit 1), null);
select customer.identity_change_end();
select ok((pg_temp.c('b')).verify_status = 'verified' and (pg_temp.c('d')).verify_status is null, 'reversing the merge puts them back exactly');

-- No longer trusted: only that sheet's evidence goes.
select pg_temp.sign_in('crm');
select public.customer_verify((select id from fx where label = 'b'), '9820052703', 'partial');
select pg_temp.sign_in('boss');
select public.customer_trusted_source_remove('software_account_list', 'Test');
reset role;
select public.customer_verify_pass();
select is((pg_temp.c('e')).verify_status, null, 'untrusting a sheet withdraws what it verified');
select is((pg_temp.c('b')).verify_status, 'partial', '... a staff check of the same customer stays');
select is((pg_temp.c('a')).verify_status, 'verified', '... and customers checked by staff are untouched');

select throws_ok($$ set local role anon; select public.customer_verify(null, null, 'confirmed') $$, '42501', null, 'not callable without signing in');

select * from finish();
rollback;
