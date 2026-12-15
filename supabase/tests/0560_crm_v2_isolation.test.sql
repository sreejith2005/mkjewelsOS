-- 0560: CRM V2 isolated from the main client database, the mode switch, the
-- shared walk-in queue and take-over, form capture and the fresh start
-- (synthetic data only). Codes in the descriptions are the brief's acceptance tests.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(71);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; m uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record; f uuid; f2 uuid;
begin
  insert into tenants(name, slug) values ('0560 test', 'crm-0560') returning id into t;
  insert into tenants(name, slug) values ('0560 other', 'crm-0560-other') returning id into t2;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK560') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 560', 'BAN560', m) returning id into b;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Andheri 560', 'AND560', m) returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0560') returning id into d;
  insert into departments(tenant_id, branch_id, name, code) values (t, b2, 'Sales', 'D0561') returning id into d2;
  insert into fx values ('tenant', t), ('other_tenant', t2), ('mumbai', m), ('bandra', b), ('andheri', b2);
  for p in select * from (values ('owner', 'super_admin', 'b'), ('crm1', 'crm', 'b'), ('crm2', 'crm', 'b'), ('crm_far', 'crm', 'a'),
                                 ('manager', 'manager', 'b'), ('admin', 'admin', 'b')) as x(name, role, br) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0560@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, case when p.br = 'b' then b else b2 end, case when p.br = 'b' then d else d2 end, '0560 ' || p.name, 'E0560-' || p.name,
            p.name || '-0560@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  -- A customer form, and a form whose only phone question is an employee's.
  insert into form_templates (tenant_id, name) values (t, 'Zzq Instagram enquiry') returning id into f;
  insert into form_fields (form_template_id, field_name, field_type, field_key, sort_order) values
    (f, 'Client name', 'text', 'client_name', 1), (f, 'Mobile number', 'phone', 'mobile', 2), (f, 'Referral phone', 'phone', 'ref_phone', 3);
  insert into form_templates (tenant_id, name) values (t, 'Zzq staff contact') returning id into f2;
  insert into form_fields (form_template_id, field_name, field_type, field_key, sort_order) values (f2, 'Employee phone', 'phone', 'emp_phone', 1);
  insert into fx values ('insta_form', f), ('staff_form', f2);
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.code(p_id uuid) returns text language sql as $$ select client_code from customer.clients_all where id = p_id $$;
create function pg_temp.mode(p_mode text, p_reason text) returns jsonb language sql as $$
  select public.settings_crm_integration_mode_set(p_mode, p_reason, coalesce((select version from customer.integration_settings where tenant_id = pg_temp.fid('tenant')), 0)) $$;
create function pg_temp.store_rows() returns text language sql as $$
  select string_agg(book || ':' || n, ' ' order by book) from (select book, count(*) n from customer.clients_all where tenant_id = pg_temp.fid('tenant') group by book) x $$;

-- A main-database (CRM V1) customer with a visit, and a CRM V2 customer.
select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select set_config('customer.book', 'main', true);
insert into fx select 'main_old', customer.find_or_create_client(pg_temp.fid('tenant'), '9820060001', 'Zzq Vone Oldtimer', 'walkin', now() - interval '400 days');
select set_config('customer.book', 'v2', true);
insert into fx select 'v2_asha', customer.find_or_create_client(pg_temp.fid('tenant'), '9820060011', 'Zzq Vtwo Asha', 'crm_walkin', now() - interval '3 days');
select set_config('customer.book', 'main', true);
select set_config('customer.current_franchise', '', true);
insert into customer.store_switch (v2_from) select now() - interval '1 day' where not exists (select 1 from customer.store_switch);
update customer.clients_all set gender = 'Female', city = 'Mumbai' where id = pg_temp.fid('v2_asha');
update customer.clients_all set city = 'Surat' where id = pg_temp.fid('main_old');

-- Mode -----------------------------------------------------------------------------------------
select is(customer.integration_mode(pg_temp.fid('tenant')), 'isolated', 'every tenant starts isolated');
select is(customer.integration_mode(pg_temp.fid('other_tenant')), 'isolated', '... including one made later, with no setting yet');
select ok(not has_table_privilege('authenticated', 'customer.integration_settings', 'UPDATE')
          and not has_function_privilege('authenticated', 'customer.integration_mode(uuid)', 'EXECUTE'), 'the setting cannot be changed or read directly');
select ok(not has_function_privilege('anon', 'public.settings_crm_integration_mode_set(text,text,integer)', 'EXECUTE'), 'signed-out callers cannot change it');

-- A: isolation (as a CRM; their own access is not changed) --------------------------------------
select pg_temp.sign_in('crm1');
select is(jsonb_array_length(public.crm_v2_walkin_lookup('9820060001') -> 'people'), 0, 'A01 a main-database customer''s number finds nobody in CRM V2');
select is(public.crm_v2_walkin_lookup('9820060001') ->> 'phone', '919820060001', '... and comes back as a new number for Add walk-in');
select is(jsonb_array_length(public.crm_v2_walkin_lookup('Zzq Vone') -> 'people'), 0, 'A02 a main-database customer''s name finds nobody');
select is(jsonb_array_length(public.crm_v2_walkin_lookup(pg_temp.code(pg_temp.fid('main_old'))) -> 'people'), 0, 'A03 a main-database Client ID finds nobody');
select is(public.crm_v2_walkin_lookup('9820060011') #>> '{people,0,name}', 'Zzq Vtwo Asha', 'a CRM V2 customer is found by number');
select is(public.crm_v2_main_matches('9820060001', null), '[]'::jsonb, 'A04 the main-database note says nothing');
select is(public.crm_v2_main_matches(null, pg_temp.code(pg_temp.fid('v2_asha'))), '[]'::jsonb, '... nor for a CRM V2 customer''s code');
select throws_ok($$ select public.crm_v2_client_360(pg_temp.code(pg_temp.fid('main_old'))) $$, 'P0002', null, 'A04 Client 360 does not open a main-database customer');
select ok(public.crm_form_lookup('9820060001') is null, 'A09 form autofill finds nothing for a main-database number');
select is(public.crm_form_lookup('+91 98200 60011') ->> 'primary_name', 'Zzq Vtwo Asha', '... and fills a CRM V2 customer''s details');
select is(public.crm_form_lookup('9820060011') ->> 'city', 'Mumbai', '... from CRM V2, not the main database');
select is(public.crm_form_lookup('9820060011') ->> 'client_code', pg_temp.code(pg_temp.fid('v2_asha')), 'D03 with their CRM V2 Client ID, to open Client 360');
select is(jsonb_array_length(public.crm_form_verify_lookup('9820060001')), 0, 'A09 form verification finds no main-database customer');
select throws_ok($$ select public.crm_form_verify(pg_temp.fid('main_old'), null, 'confirmed', '{}', null, null) $$, 'P0002', null,
                 'F06 a main-database customer cannot be verified from a form');
select throws_ok($$ select customer.unmask_walkin_request(jsonb_build_object('phone', '••••••0001', 'client_code', pg_temp.code(pg_temp.fid('main_old')))) $$,
                 '22023', 'Type the client''s full mobile number', 'F06 a masked main-database number cannot be registered through its code');
select is(current_setting('customer.book', true), 'main', 'F08 the caller is left in its own store');

-- Dashboards: the main database before the switch counts only when linked.
select is(customer.crm_v2_from(pg_temp.fid('tenant')), '-infinity'::timestamptz, 'A05 A06 dashboards, Not bought and Purchase shifted read CRM V2 only');

-- V1 keeps working on its own pages.
select pg_temp.sign_in('manager');
select is(public.customer_form_lookup('9820060001') ->> 'primary_name', 'Zzq Vone Oldtimer', 'A10 the main database still works from its own pages');

-- E: the switch ----------------------------------------------------------------------------------
select throws_ok($$ select pg_temp.mode('linked', 'Project manager approved') $$, '42501', null, 'E01 a manager cannot change the mode');
select pg_temp.sign_in('admin');
select throws_ok($$ select pg_temp.mode('linked', 'Project manager approved') $$, '42501', null, '... nor an Admin');
select pg_temp.sign_in('crm1');
select ok(not (public.settings_crm_integration_mode() ? 'history'), 'a CRM sees the mode but not who changed it');
select pg_temp.sign_in('owner');
select throws_ok($$ select pg_temp.mode('unified', 'Merge it all now') $$, '22023', null, 'UNIFIED cannot be chosen before the merge');
select throws_ok($$ select pg_temp.mode('linked', 'no') $$, '22023', 'Say why (5 to 300 characters)', 'a reason is needed');
select throws_ok($$ select public.settings_crm_integration_mode_set('linked', 'Project manager approved', 99) $$, '40001', null, 'a stale version is refused');
create temp table before_switch as select pg_temp.store_rows() as rows;
select is(pg_temp.mode('linked', 'Project manager approved') ->> 'mode', 'linked', 'E02 a Super Admin links CRM V2');
select is(pg_temp.store_rows(), (select rows from before_switch), 'E03 E07 no customer record moves');
select ok(exists (select 1 from audit_logs where action = 'crm_integration_mode_changed' and actor_user_id = pg_temp.fid('profile_owner')), 'F07 the change is audited');
select is(jsonb_array_length(public.settings_crm_integration_mode() -> 'history'), 1, '... and in the history, with who and why');
select pg_temp.sign_in('crm1');
select is(public.crm_v2_walkin_lookup('9820060001') #>> '{people,0,store}', 'main', 'E02 linked: a full typed number finds the main-database customer again');
select is(public.crm_form_lookup('9820060001') ->> 'primary_name', 'Zzq Vone Oldtimer', '... and form autofill falls back to the main database');
select ok(customer.crm_v2_from(pg_temp.fid('tenant')) > '-infinity'::timestamptz, '... and dashboards count the main database before the switch');
select pg_temp.sign_in('owner');
select is(pg_temp.mode('isolated', 'Back to independent testing') ->> 'mode', 'isolated', 'E04 back to isolated');
select pg_temp.sign_in('crm1');
select is(jsonb_array_length(public.crm_v2_walkin_lookup('9820060001') -> 'people'), 0, '... cross-store lookups stop at once');
select is(pg_temp.store_rows(), (select rows from before_switch), 'E07 still no record moved');

-- C: the shared walk-in queue ----------------------------------------------------------------------
insert into customer.walkin_queue (tenant_id, franchise_group_id, branch_id, branch_name, business_day, token_no, token, client_name, phone,
                                   idempotency_key, assigned_user_id, assigned_name, registered_by, registered_by_name, draft_answers, draft_version)
values (pg_temp.fid('tenant'), pg_temp.fid('mumbai'), pg_temp.fid('bandra'), 'Zzq Bandra 560', customer.india_today(), 901, 'BAN560-901', 'Zzq Vtwo Asha',
        '919820060011', gen_random_uuid(), pg_temp.fid('profile_crm1'), '0560 crm1', pg_temp.fid('profile_crm1'), '0560 crm1', '{"note":"half done"}', 3),
       (pg_temp.fid('tenant'), pg_temp.fid('mumbai'), pg_temp.fid('bandra'), 'Zzq Bandra 560', customer.india_today() - 1, 902, 'BAN560-902', 'Zzq Yesterday',
        '919820060021', gen_random_uuid(), pg_temp.fid('profile_crm1'), '0560 crm1', pg_temp.fid('profile_crm1'), '0560 crm1', null, 0),
       (pg_temp.fid('tenant'), pg_temp.fid('mumbai'), pg_temp.fid('bandra'), 'Zzq Bandra 560', customer.india_today(), 903, 'BAN560-903', 'Zzq Vone Oldtimer',
        '919820060001', gen_random_uuid(), pg_temp.fid('profile_crm1'), '0560 crm1', pg_temp.fid('profile_crm1'), '0560 crm1', null, 0);
insert into fx select 'q_today', id from customer.walkin_queue where token = 'BAN560-901';
insert into fx select 'q_old', id from customer.walkin_queue where token = 'BAN560-902';
insert into fx select 'q_new', id from customer.walkin_queue where token = 'BAN560-903';
select pg_temp.sign_in('crm2');
select ok((select bool_or(e ->> 'token' = 'BAN560-901') from jsonb_array_elements(public.crm_walkin_queue('{"scope":"mine"}') -> 'rows') e),
          'C03 a CRM sees a colleague''s waiting visit in their branch');
select ok((select bool_or(e ->> 'token' = 'BAN560-902') from jsonb_array_elements(public.crm_walkin_queue('{"scope":"mine"}') -> 'rows') e),
          'B11 a visit left waiting yesterday is still in today''s waiting list');
select is((select e ->> 'can_work' from jsonb_array_elements(public.crm_walkin_queue('{"scope":"mine"}') -> 'rows') e where e ->> 'token' = 'BAN560-901'), 'false',
          '... marked to be taken over before it is continued');
select throws_ok($$ select public.crm_walkin_entry(pg_temp.fid('q_today')) $$, 'P0002', null, '... a colleague cannot edit it without taking it over');
select pg_temp.sign_in('crm_far');
select throws_ok($$ select public.crm_walkin_take_over(pg_temp.fid('q_today')) $$, 'P0002', null, 'C07 a CRM of another branch cannot take it over');
select ok(not (select coalesce(bool_or(e ->> 'token' = 'BAN560-901'), false) from jsonb_array_elements(public.crm_walkin_queue('{"scope":"mine"}') -> 'rows') e),
          '... or see it');
select pg_temp.sign_in('crm2');
select is(public.crm_walkin_take_over(pg_temp.fid('q_today')) ->> 'assigned_name', '0560 crm2', 'C04 a CRM of the branch takes it over');
select is((select draft_answers ->> 'note' from customer.walkin_queue where id = pg_temp.fid('q_today')), 'half done', 'C05 the saved answers stay');
select ok((select registered_by = pg_temp.fid('profile_crm1') and draft_version = 3 from customer.walkin_queue where id = pg_temp.fid('q_today')),
          '... with the original registrant and draft version');
select ok(exists (select 1 from customer.walkin_queue_events where queue_id = pg_temp.fid('q_today') and kind = 'taken_over' and from_name = '0560 crm1')
          and exists (select 1 from audit_logs where action = 'crm_walkin_taken_over' and record_id = pg_temp.fid('q_today')), 'C06 the take-over is recorded and audited');
select is(public.crm_walkin_entry(pg_temp.fid('q_today')) ->> 'can_work', 'true', '... and the new CRM continues the same visit');
select is(public.crm_walkin_entry(pg_temp.fid('q_today')) #>> '{prefill,primary_name}', 'Zzq Vtwo Asha', 'B05 a returning CRM V2 customer''s details are offered');
select is(public.crm_walkin_entry(pg_temp.fid('q_today')) #>> '{prefill,gender}', 'Female', '... stable profile details from CRM V2');
select pg_temp.sign_in('crm1');
select ok(public.crm_walkin_entry(pg_temp.fid('q_new')) -> 'prefill' is null or public.crm_walkin_entry(pg_temp.fid('q_new')) -> 'prefill' = 'null'::jsonb,
          'B01 a main-database customer gets a fresh form: nothing from the main database');
select ok(position('then q.registered_at' in (select prosrc from pg_proc where proname = 'crm_walkin_submit__v2')) > 0,
          'B07 a visit''s time is when it was registered, unless the form gives one');

-- D: forms and FMS capture into CRM V2 ---------------------------------------------------------------
insert into form_submissions (tenant_id, branch_id, form_template_id, data, submitted_by)
values (pg_temp.fid('tenant'), pg_temp.fid('bandra'), pg_temp.fid('insta_form'), '{"client_name":"Zzq Vtwo Asha","mobile":"+91 98200 60011","ref_phone":"9820060099"}', pg_temp.fid('profile_crm1'))
returning id as sid \gset
select is((select result from customer.v2_capture_log where form_submission_id = :'sid' order by id desc limit 1), 'captured', 'D03 an Instagram enquiry is captured');
select is((select client_id from customer.v2_capture_log where form_submission_id = :'sid' and result = 'captured'), pg_temp.fid('v2_asha'),
          '... on the walk-in customer already in CRM V2, not a new one');
select is((select count(*)::int from customer.clients_all where tenant_id = pg_temp.fid('tenant') and book = 'v2' and id in
            (select client_id from customer.client_phones_all where phone = '919820060099')), 0, 'D06 the referral phone does not make a customer');
select is(customer.v2_capture_submission(:'sid') ->> 'result', 'captured', 'D09 capturing the same form again');
select is((select count(*)::int from customer.interactions_all where external_ref = :'sid'), 1, '... adds no second interaction');
insert into form_submissions (tenant_id, branch_id, form_template_id, data)
values (pg_temp.fid('tenant'), pg_temp.fid('bandra'), pg_temp.fid('insta_form'), '{"client_name":"Bad","mobile":"12"}') returning id as bad \gset
select is((select result from customer.v2_capture_log where form_submission_id = :'bad'), 'skipped', 'D07 a number that cannot be read is logged, not dropped');
insert into form_submissions (tenant_id, branch_id, form_template_id, data)
values (pg_temp.fid('tenant'), pg_temp.fid('bandra'), pg_temp.fid('staff_form'), '{"emp_phone":"9820060077"}') returning id as emp \gset
select ok(not exists (select 1 from customer.v2_capture_log where form_submission_id = :'emp'), 'D06 an employee''s phone question captures no customer');
select pg_temp.sign_in('owner');
select ok((select bool_or(e ->> 'submission_id' = :'bad') from jsonb_array_elements(public.settings_customer_capture_problems()) e), 'D08 the skipped form is listed');
select pg_temp.sign_in('crm1');
select throws_ok($$ select public.settings_customer_capture_problems() $$, '42501', null, '... to people who manage the organization only');

-- G: fresh start ------------------------------------------------------------------------------------
select pg_temp.sign_in('crm1');
select throws_ok($$ select public.settings_crm_v2_store() $$, '42501', null, 'only a Super Admin sees the CRM V2 store report');
select pg_temp.sign_in('owner');
select ok((public.settings_crm_v2_store() #>> '{v2,clients}')::int >= 1, 'the dry run counts CRM V2 customers');
select throws_ok($$ select public.settings_crm_v2_store('archive', 'yes', 'Fresh start for UAT') $$, '22023', 'Type ARCHIVE CRM V2 to confirm', 'archiving needs the exact words');
select is((public.settings_crm_v2_store('archive', 'ARCHIVE CRM V2', 'Fresh start for UAT') #>> '{v2,clients}')::int, 0, 'G01 after the archive CRM V2 is empty');
select pg_temp.sign_in('crm1');
select is((public.crm_v2_clients() ->> 'total')::int, 0, '... the CRM V2 client list shows nobody');
select is(jsonb_array_length(public.crm_v2_walkin_lookup('9820060011') -> 'people'), 0, '... and a former CRM V2 customer is new again');
select is((select count(*)::int from customer.clients_all where id = pg_temp.fid('main_old') and book = 'main'), 1, 'G03 the main database is untouched');
select is((select status from customer.walkin_queue where id = pg_temp.fid('q_old')), 'cancelled', '... and waiting visits are closed for the fresh start');
select pg_temp.sign_in('owner');
select is((public.settings_crm_v2_store('restore', 'RESTORE CRM V2', 'UAT finished') #>> '{v2,clients}')::int >= 1, true, 'G04 archived records come back');

select * from finish();
rollback;
