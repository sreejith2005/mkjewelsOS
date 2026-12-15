-- 0536: moving what the app captured before 0535 into CRM V2, the journal and undo, and the CRM V2 permission default (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(32);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid;
begin
  insert into tenants(name, slug) values ('0536 test', 'crm-v2-0536') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK536') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 536', 'S0536', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0536') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'crm-0536@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0536 crm', 'E0536-crm', 'crm-0536@test.local', 'crm', 'active', 'active', true) returning id into v_id;
  insert into fx values ('tenant', t), ('mumbai', m), ('bandra', b), ('crm_profile', v_id);
end $$;
-- Linked-mode regression (0560): these assertions describe CRM V2 linked to the main database.
insert into customer.integration_settings (tenant_id, mode, version, reason)
select id, 'linked', 1, 'linked-mode regression test' from public.tenants
on conflict (tenant_id) do update set mode = 'linked';

create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.book(p text) returns void language sql as $$ select set_config('customer.book', p, true) $$;
create function pg_temp.visit(p_client uuid, p_source text, p_days integer) returns uuid language sql as $$
  select customer.record_interaction(p_client, jsonb_build_object('occurred_at', now() - (p_days || ' days')::interval, 'channel', 'walk_in',
    'direction', 'in_person', 'purpose', 'visit', 'source', p_source, 'external_ref', gen_random_uuid()::text, 'branch_id', pg_temp.fid('bandra'), 'outcome', 'NO')) $$;
create function pg_temp.v2_of(p_phone text) returns uuid language sql as $$
  select p.client_id from customer.client_phones_all p where p.book = 'v2' and p.phone = p_phone and p.tenant_id = pg_temp.fid('tenant') $$;

-- Before 0535, in the main database:
--   Asha: made by the app's walk-in form (an answer, a product, a next visit, a queue entry, a gift entry);
--   Bina: known from the sheets, then a walk-in in the app, with a CRM V2 remark and consent;
--   Chirag: an app walk-in whose number is already a V2 customer (a new walk-in after the switch);
--   Dev: only the sheets; untouched.
select pg_temp.book('main');
select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
insert into fx select 'asha', customer.find_or_create_client(pg_temp.fid('tenant'), '9820053601', 'Zzq Asha', 'crm_walkin', now() - interval '5 days');
insert into fx select 'bina', customer.find_or_create_client(pg_temp.fid('tenant'), '9820053602', 'Zzq Bina', 'walkin', now() - interval '90 days');
insert into fx select 'chirag', customer.find_or_create_client(pg_temp.fid('tenant'), '9820053603', 'Zzq Chirag', 'crm_walkin', now() - interval '4 days');
insert into fx select 'dev', customer.find_or_create_client(pg_temp.fid('tenant'), '9820053604', 'Zzq Dev', 'walkin', now() - interval '80 days');
insert into fx select 'asha_visit', pg_temp.visit(pg_temp.fid('asha'), 'crm_walkin', 5);
insert into fx select 'bina_sheet', pg_temp.visit(pg_temp.fid('bina'), 'walkin', 90);
insert into fx select 'bina_app', pg_temp.visit(pg_temp.fid('bina'), 'crm_walkin', 3);
insert into fx select 'chirag_visit', pg_temp.visit(pg_temp.fid('chirag'), 'crm_walkin', 4);
insert into fx select 'dev_sheet', pg_temp.visit(pg_temp.fid('dev'), 'walkin', 80);
select customer.set_source_field(pg_temp.fid('asha'), 'city', 'Pune', 'crm_walkin', now() - interval '5 days', null, pg_temp.fid('asha_visit'));
select customer.add_interaction_product(pg_temp.fid('asha_visit'), null, 'Rings', 'seen');
select customer.create_appointment(pg_temp.fid('asha'), 'store', now() + interval '3 days', pg_temp.fid('asha_visit'), pg_temp.fid('bandra'));
insert into customer.walkin_queue (tenant_id, branch_id, branch_name, business_day, token_no, token, client_name, phone, idempotency_key, status, interaction_id, completed_at, client_id)
values (pg_temp.fid('tenant'), pg_temp.fid('bandra'), 'Zzq Bandra 536', current_date - 5, 1, 'B-1', 'Zzq Asha', '919820053601', gen_random_uuid(), 'completed',
        pg_temp.fid('asha_visit'), now() - interval '5 days', pg_temp.fid('asha'));
insert into customer.gift_entries (tenant_id, client_id, client_name, phone, salesperson_user_id, salesperson_name, branch_id, branch_name, amount, gift_count, idempotency_key, entered_by)
values (pg_temp.fid('tenant'), pg_temp.fid('asha'), 'Zzq Asha', '919820053601', pg_temp.fid('crm_profile'), '0536 crm', pg_temp.fid('bandra'), 'Zzq Bandra 536', 1000, 1,
        gen_random_uuid(), pg_temp.fid('crm_profile'));
insert into customer.client_remarks_all (tenant_id, client_id, body, created_by) values (pg_temp.fid('tenant'), pg_temp.fid('bina'), 'Prefers evenings', pg_temp.fid('crm_profile'));
insert into customer.marketing_consents_all (tenant_id, client_id, channel, purpose, status, method, effective_at, batch_id)
values (pg_temp.fid('tenant'), pg_temp.fid('bina'), 'whatsapp', 'offers', 'opted_out', 'phone_call', now() - interval '2 days', gen_random_uuid());
-- After the switch, Chirag walked in again: he is already a V2 customer.
select pg_temp.book('v2');
insert into fx select 'chirag_v2', customer.find_or_create_client(pg_temp.fid('tenant'), '9820053603', 'Zzq Chirag', 'crm_walkin', now());
select pg_temp.book('main');
select set_config('customer.current_franchise', '', true);

-- The move.
create temp table result as select customer.v2_move_app_customers(pg_temp.fid('tenant')) as r;
select is((select r ->> 'customers' from result), '3', 'three customers had app data: Asha, Bina and Chirag');
select is((select r ->> 'v2_created' from result), '2', 'two V2 customers were created; Chirag''s already existed');
select is((select r ->> 'visits_moved' from result), '3', 'the three app walk-ins moved');
select is((select r ->> 'main_removed' from result), '2', 'the two app-made customers with nothing else left the main database');

-- Asha: wholly in V2 now.
select ok(not exists (select 1 from customer.clients_all where id = pg_temp.fid('asha')), 'Asha (made by the app) is no longer in the main database');
select matches((select client_code from customer.clients_all where id = pg_temp.v2_of('919820053601')), '^MKV-', 'Asha is a V2 customer with an MKV- code');
select is((select client_id from customer.interactions_all where id = pg_temp.fid('asha_visit')), pg_temp.v2_of('919820053601'), '... with her walk-in');
select is((select book from customer.interactions_all where id = pg_temp.fid('asha_visit')), 'v2', '... in V2');
select is((select client_id from customer.interaction_products_all where interaction_id = pg_temp.fid('asha_visit')), pg_temp.v2_of('919820053601'), '... its product');
select ok(exists (select 1 from customer.client_field_values_all where client_id = pg_temp.v2_of('919820053601') and field_key = 'city' and value = 'Pune'), '... her answer');
select is((select client_id from customer.appointments_all where origin_interaction_id = pg_temp.fid('asha_visit')), pg_temp.v2_of('919820053601'), '... her next visit');
select is((select client_id from customer.walkin_queue where interaction_id = pg_temp.fid('asha_visit')), pg_temp.v2_of('919820053601'), '... her queue entry');
select is((select client_id from customer.gift_entries where phone = '919820053601'), pg_temp.v2_of('919820053601'), '... and her gift entry');

-- Bina: the sheets' history stays in the main database; the app's part is in V2.
select is((select client_id from customer.interactions_all where id = pg_temp.fid('bina_sheet')), pg_temp.fid('bina'), 'Bina keeps her sheet visit in the main database');
select is((select client_id from customer.interactions_all where id = pg_temp.fid('bina_app')), pg_temp.v2_of('919820053602'), 'her app walk-in is in V2');
select is((select client_id from customer.client_remarks_all where body = 'Prefers evenings'), pg_temp.v2_of('919820053602'), 'her CRM V2 remark moved');
select is((select client_id from customer.marketing_consents_all where client_id in (pg_temp.fid('bina'), pg_temp.v2_of('919820053602'))), pg_temp.v2_of('919820053602'), '... and her consent');
select is((select count(*)::int from customer.interactions where client_id = pg_temp.fid('bina')), 1, 'the main database sees only her sheet visit');

-- Chirag: joined the V2 customer he already was; Dev untouched.
select is((select client_id from customer.interactions_all where id = pg_temp.fid('chirag_visit')), pg_temp.fid('chirag_v2'), 'Chirag''s old walk-in joined his existing V2 customer');
select ok(not exists (select 1 from customer.clients_all where id = pg_temp.fid('chirag')), '... and his app-made main record left');
select is((select client_id from customer.interactions_all where id = pg_temp.fid('dev_sheet')), pg_temp.fid('dev'), 'a sheet-only customer is untouched');
select ok(exists (select 1 from customer.clients where id = pg_temp.fid('dev')), '... and still in the main database');

-- The dashboard still counts every visit before the switch, from both stores, exactly once.
select is((select count(*)::int from customer.crm_visits(pg_temp.fid('tenant'), null, null, null, null, null, null)), 5, 'the dashboard counts the five visits once each');

-- A second run moves nothing.
select is(customer.v2_move_app_customers(pg_temp.fid('tenant')) ->> 'customers', '0', 'running the move again changes nothing');

-- Undo puts everything back.
select ok((select count(*) from customer.v2_move_journal where kind = 'row') > 0, 'every change is journaled');
create temp table undone as select customer.v2_move_undo() as r;
select ok(exists (select 1 from customer.clients where id = pg_temp.fid('asha')), 'undo: Asha is back in the main database');
select is((select client_id from customer.interactions_all where id = pg_temp.fid('asha_visit')), pg_temp.fid('asha'), '... with her walk-in');
select is((select count(*)::int from customer.client_phones where client_id = pg_temp.fid('asha')), 1, '... and her number');
select is((select client_id from customer.interactions_all where id = pg_temp.fid('bina_app')), pg_temp.fid('bina'), 'undo: Bina''s app walk-in is back');
select ok(pg_temp.v2_of('919820053601') is null and pg_temp.v2_of('919820053602') is null, 'undo: the V2 customers the move created are gone');
select is(pg_temp.v2_of('919820053603'), pg_temp.fid('chirag_v2'), 'undo: Chirag''s own V2 customer stays');

-- CRM staff can open CRM V2 by default.
select is((select default_roles from permission_catalog where key = 'crm.version_two'), '{super_admin,admin,manager,crm}'::user_role[],
  '"Use CRM V2" is a default for the roles that register walk-ins');

select * from finish();
rollback;
