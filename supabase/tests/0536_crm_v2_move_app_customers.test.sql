-- 0536: the move into CRM V2 (closed since 0566), and the CRM V2 permission default (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);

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

-- The move ran once, by hand, after 0535. Since 0566 nothing can be moved between the two CRMs, either way.
select throws_ok($$ select customer.v2_move_app_customers(pg_temp.fid('tenant')) $$, '42501', null, 'customers cannot be moved from CRM V1 to CRM V2');
select throws_ok($$ select customer.v2_move_undo() $$, '42501', null, '... nor back');
select is((select string_agg(primary_name || ':' || book, ' ' order by primary_name, book) from customer.clients_all where tenant_id = pg_temp.fid('tenant')),
  'Zzq Asha:main Zzq Bina:main Zzq Chirag:main Zzq Chirag:v2 Zzq Dev:main', 'every customer stays in its own CRM');

-- CRM staff can open CRM V2 by default.
select is((select default_roles from permission_catalog where key = 'crm.version_two'), '{super_admin,admin,manager,crm}'::user_role[],
  '"Use CRM V2" is a default for the roles that register walk-ins');

select * from finish();
rollback;
