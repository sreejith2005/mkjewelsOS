-- 0557: customer numbers are masked on the server unless the caller may see
-- them; reveal is permitted, logged and budgeted (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(45);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0557 test', 'crm-0557') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK557') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 557', 'S0557', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0557') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m), ('bandra', b);
  for p in select * from (values ('crm', 'crm'), ('crm2', 'crm'), ('manager', 'manager'), ('sales', 'staff'), ('gone', 'crm')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0557@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0557 ' || p.name, 'E0557-' || p.name, p.name || '-0557@test.local', p.role::user_role, 'active',
            (case when p.name = 'gone' then 'inactive' else 'active' end)::user_account_status, true) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  -- crm2 may not reveal (an owner override).
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  values ((select id from fx where label = 'profile_crm2'), t, 'customers.reveal_phone', 'deny');
end $$;
-- Linked-mode regression (0560): these assertions describe CRM V2 linked to the main database.
insert into customer.integration_settings (tenant_id, mode, version, reason)
select id, 'linked', 1, 'linked-mode regression test' from public.tenants
on conflict (tenant_id) do update set mode = 'linked';
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.code(p_id uuid) returns text language sql as $$ select client_code from customer.clients_all where id = p_id $$;

select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select set_config('customer.book', 'main', true);
insert into fx select 'main_ravi', customer.find_or_create_client(pg_temp.fid('tenant'), '9820057001', 'Zzq Ravi Main', 'walkin', now() - interval '50 days');
select set_config('customer.book', 'v2', true);
insert into fx select 'v2_asha', customer.find_or_create_client(pg_temp.fid('tenant'), '9820057011', 'Zzq Asha Vtwo', 'crm_walkin', now() - interval '3 days');
select set_config('customer.book', 'main', true);
select set_config('customer.current_franchise', '', true);

-- Defaults (owner decision 2026-12-14).
select is((select default_roles::text from permission_catalog where key = 'customers.view_full_phone'), '{super_admin,admin,manager}', 'full numbers: Super Admin, Admin, Manager by default');
select is((select default_roles::text from permission_catalog where key = 'customers.lookup_main'), '{super_admin,admin,manager}', 'main database lookup: the same group');
select is((select default_roles::text from permission_catalog where key = 'customers.reveal_phone'), '{crm}', 'reveal: CRM staff');
select is((select default_roles::text from permission_catalog where key = 'customers.view_sensitive'), '{super_admin,admin,manager}', 'sensitive fields are no longer given to every role');

-- Every staff entry point that returns customer data masks it.
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(crm|customer)_' and p.proname !~ '__'
            and has_function_privilege('authenticated', p.oid, 'EXECUTE') and pg_get_function_result(p.oid) = 'jsonb'
            and not (p.proname = any (customer.mask_exempt())) and p.proname <> 'crm_walkin_register'
            and p.prosrc !~ 'customer\.mask_out\('), 0, 'every staff-callable CRM and customer function masks its result');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '__(unmasked|v2)$'
            and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'))), 0,
          'no unmasked body can be called by staff or signed-out callers');
select ok(not has_function_privilege('anon', 'public.customer_reveal_phone(text)', 'EXECUTE'), 'signed-out callers cannot reveal');
select ok(not has_function_privilege('authenticated', 'customer.mask_out(jsonb,text[])', 'EXECUTE')
          and not has_function_privilege('authenticated', 'customer.note_reveal(customer.clients_all,text)', 'EXECUTE'), 'helpers are internal');
select ok(position('customer.unmask_walkin_request' in (select prosrc from pg_proc where proname = 'crm_walkin_register')) > 0,
          'registering a walk-in turns a masked number back on the server');
select ok((select proconfig::text like '%search_path=public%' from pg_proc where proname = 'notify_fms_stage_assignment'), 'definer function has a fixed search_path');

-- Masking rules.
select is(customer.mask_phone('919820057001'), '••••••7001', 'a number shows only its last 4 digits');
select is(customer.mask_json('{"phone": "919820057001", "product_number": "12345678", "phones": [{"phone": "919820057002", "kind": "primary"}]}'::jsonb, '{}'),
          '{"phone": "••••••7001", "phones": [{"kind": "primary", "phone": "••••••7002"}], "product_number": "12345678"}'::jsonb,
          'phone keys and lists are masked; a product number is not');
select is(customer.mask_json('{"label": "Customer mobile", "value": "+919820057003"}'::jsonb, '{}') ->> 'value', '••••••7003', 'a phone form answer is masked');
select is(customer.mask_json('{"phone": "919820057001"}'::jsonb, '{919820057001}') ->> 'phone', '919820057001', 'a number the caller typed stays readable');
select is(customer.mask_json('{"phone": "MKV-00012"}'::jsonb, '{}') ->> 'phone', 'MKV-00012', 'a value that is not a number is left alone');

-- A CRM person: masked everywhere.
select pg_temp.sign_in('crm');
select is(public.crm_v2_clients() #>> '{rows,0,phone}', '••••••7011', 'CRM V2 list: masked');
select ok(position('9820057011' in public.crm_v2_client_360(pg_temp.code(pg_temp.fid('v2_asha')))::text) = 0, 'CRM V2 Client 360: no full number');
select ok(position('9820057011' in public.crm_v2_client_360(pg_temp.code(pg_temp.fid('v2_asha')))::text) = 0
          and position('7011' in public.crm_v2_client_360(pg_temp.code(pg_temp.fid('v2_asha')))::text) > 0, '... but the last 4 digits');
select ok(position('9820057001' in public.customer_get_client_page(pg_temp.code(pg_temp.fid('main_ravi')))::text) = 0, 'main database profile: no full number');
select is((select primary_phone from public.customer_search('Zzq Ravi', 5) limit 1), '••••••7001', 'main database search by name: masked');
select is((select primary_phone from public.customer_search('9820057001', 5) limit 1), '919820057001', 'search by the full number: that number stays readable');
select is(current_setting('customer.book', true), 'main', 'the caller is left in its own store');

-- Walk-in lookup without main database lookup.
select is((select count(*)::int from jsonb_array_elements(public.crm_v2_walkin_lookup('Zzq Ravi') -> 'people') p where p ->> 'store' = 'main'), 0,
          'a name does not search the main database');
select is(public.crm_v2_walkin_lookup('Zzq Asha') #>> '{people,0,phone}', '••••••7011', 'a CRM V2 person found by name: masked');
select is(public.crm_v2_walkin_lookup('9820057001') #>> '{people,0,name}', 'Zzq Ravi Main', 'a full typed number finds the main database person');
select ok(public.crm_v2_walkin_lookup('9820057001') #>> '{people,0,city}' is null
          and public.crm_v2_walkin_lookup('9820057001') #>> '{people,0,phone}' = '919820057001', '... with name and code only, and the typed number');

-- Masked numbers sent back by the app are resolved on the server.
select is(customer.unmask_for_client(pg_temp.fid('main_ravi'), '••••••7001'), '919820057001', 'a masked number is turned back into the customer''s own');
select throws_ok($$ select customer.unmask_for_client(pg_temp.fid('main_ravi'), '••••••9999') $$, '22023', 'Choose the number again', 'only a number of that customer');
select lives_ok($$ select public.customer_verify(pg_temp.fid('main_ravi'), '••••••7001', 'confirmed', '{}', null, null) $$, 'verify works with the masked number');

select throws_ok($$ select customer.unmask_changes(pg_temp.code(pg_temp.fid('main_ravi')), '[{"type": "set", "key": "other_phones", "value": "••••••7001"}]'::jsonb) $$,
                 '22023', 'A hidden number (••••••) cannot be saved. Type the full number.', 'an edit never stores a masked number');
select is(customer.unmask_changes(pg_temp.code(pg_temp.fid('main_ravi')), '[{"type": "phone_kind", "phone": "••••••7001", "kind": "billing"}]'::jsonb) #>> '{0,phone}',
          '919820057001', 'an edit of a masked number reaches the real one');
select ok(customer.is_masked('••••••7001') and not customer.is_masked('• first point') and not customer.has_masked_number('• first point • second'),
          'a bullet in a note is not a masked number');
reset role;
select ok(exists (select 1 from pg_trigger where tgname = 'a_form_submission_refuse_masked_numbers' and tgrelid = 'public.form_submissions'::regclass),
          'form answers holding a masked number are refused');

-- Reveal.
select is(jsonb_array_length(public.customer_reveal_phone(pg_temp.code(pg_temp.fid('main_ravi'))) -> 'phones'), 1, 'reveal returns the customer''s numbers');
select is(public.customer_reveal_phone(pg_temp.code(pg_temp.fid('v2_asha'))) #>> '{phones,0,phone}', '919820057011', '... in full, for CRM V2 too');
select is((select count(*)::int from customer.phone_reveals where user_profile_id = pg_temp.fid('profile_crm')), 2, 'each reveal is logged');
select is((select count(*)::int from audit_logs where action = 'customer_phone_revealed' and actor_user_id = pg_temp.fid('profile_crm')
            and new_value::text !~ '98200570'), 2, '... in the audit log, without the number');
select is((customer.unmask_walkin_request(jsonb_build_object('phone', '••••••7011', 'client_code', pg_temp.code(pg_temp.fid('v2_asha'))))) ->> 'phone',
          '919820057011', 'a walk-in for a looked-up person gets the real number');
select is((select count(*)::int from customer.phone_reveals where user_profile_id = pg_temp.fid('profile_crm') and reason = 'walkin_register'), 1, '... counted as a reveal');
insert into customer.phone_reveals (tenant_id, user_profile_id, client_id, book, reason)
select pg_temp.fid('tenant'), pg_temp.fid('profile_crm'), pg_temp.fid('main_ravi'), 'main', 'reveal' from generate_series(1, 47);
select throws_ok($$ select public.customer_reveal_phone(pg_temp.code(pg_temp.fid('main_ravi'))) $$, '42501', 'Daily limit of 50 numbers reached', 'the 51st reveal of the day is refused');

select pg_temp.sign_in('crm2');
select throws_ok($$ select public.customer_reveal_phone(pg_temp.code(pg_temp.fid('main_ravi'))) $$, '42501', 'You cannot see customer numbers', 'a denied override cannot reveal');
select pg_temp.sign_in('sales');
select throws_ok($$ select public.customer_reveal_phone(pg_temp.code(pg_temp.fid('main_ravi'))) $$, '42501', null, 'staff without CRM cannot reveal');
select pg_temp.sign_in('gone');
select throws_ok($$ select public.customer_reveal_phone(pg_temp.code(pg_temp.fid('main_ravi'))) $$, '42501', null, 'an inactive account cannot reveal');

-- A manager sees full numbers and searches the main database.
select pg_temp.sign_in('manager');
select is((select primary_phone from public.customer_search('Zzq Ravi', 5) limit 1), '919820057001', 'a manager sees full numbers');
select is((select count(*)::int from jsonb_array_elements(public.crm_v2_walkin_lookup('Zzq Ravi') -> 'people') p where p ->> 'store' = 'main'), 1,
          'a manager''s name search reaches the main database');

select * from finish();
rollback;
