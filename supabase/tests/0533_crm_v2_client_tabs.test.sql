-- 0533: CRM V2 phase 2 tabs, follow-ups and remarks: permission, audit, purchases kept apart from orders (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(34);
-- Since 0535 the CRM section works in the CRM V2 store: the test's customers are made there too.
select set_config('customer.book', 'v2', true);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0532 test', 'crm-v2-0532') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK532') returning id into m;
  insert into branches(tenant_id, name, code) values (t, 'Zzq Bandra', 'S0532') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0532') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m), ('bandra', b);
  for p in select * from (values ('boss', 'super_admin'), ('crm', 'crm'), ('crm2', 'crm'), ('gone', 'crm')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0532@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0532 ' || p.name, 'E0532-' || p.name, p.name || '-0532@test.local', p.role::user_role, 'active',
            (case when p.name = 'gone' then 'inactive' else 'active' end)::user_account_status, true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.code(p_label text) returns text language sql as $$ select client_code from customer.clients where id = pg_temp.fid(p_label) $$;
create function pg_temp.tab(p_tab text) returns jsonb language sql as $$ select public.crm_v2_client_tab(pg_temp.code('asha'), p_tab) $$;

-- Asha: a visit that only looked, a visit that bought, an order, an Instagram FMS enquiry contact, an enquiry,
-- a follow-up and an appointment; Ravi referred her and is in her household.
do $$
declare t uuid := pg_temp.fid('tenant'); a uuid; r uuid; h uuid; v1 uuid; v2 uuid; v3 uuid; v4 uuid;
begin
  a := customer.find_or_create_client(t, '9820053201', 'Zzq Asha Mehta', 'walkin', now() - interval '30 days');
  r := customer.find_or_create_client(t, '9820053202', 'Zzq Ravi Mehta', 'walkin', now() - interval '40 days');
  update customer.clients set franchise_group_id = pg_temp.fid('mumbai') where id in (a, r);
  insert into customer.households (tenant_id, household_code, main_client_id) values (t, 'HH-Z532', r) returning id into h;
  update customer.clients set household_id = h where id in (a, r);
  update customer.clients set referred_by_client_id = r, referral_relation = 'Brother' where id = a;
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, branch_id, outcome)
  values (t, a, now() - interval '20 days', 'walk_in', 'in_person', 'visit', 'walkin', pg_temp.fid('bandra'), 'Looked only') returning id into v1;
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, branch_id, outcome)
  values (t, a, now() - interval '10 days', 'walk_in', 'in_person', 'purchase', 'walkin', pg_temp.fid('bandra'), 'Bought bangles') returning id into v2;
  insert into customer.interaction_products (tenant_id, interaction_id, client_id, product_category, interest) values (t, v2, a, 'Bangles', 'bought');
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, branch_id, outcome)
  values (t, a, now() - interval '9 days', 'walk_in', 'in_person', 'visit', 'walkin', pg_temp.fid('bandra'), 'Ordered a custom ring') returning id into v3;
  insert into customer.interaction_products (tenant_id, interaction_id, client_id, product_category, interest) values (t, v3, a, 'Ring', 'ordered');
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, process_name, fms_stage)
  values (t, a, now() - interval '25 days', 'instagram', 'inbound', 'enquiry', 'instagram_fms', 'Instagram FMS', 'Lead captured') returning id into v4;
  insert into customer.enquiries (tenant_id, enquiry_code, client_id, source, reference_number, channel, received_at, current_stage, current_status)
  values (t, 'ENQ-Z532', a, 'instagram_fms', 'REF-Z532', 'instagram', now() - interval '25 days', 'Call back', 'open');
  insert into customer.appointments (tenant_id, appointment_code, client_id, type, scheduled_at, status, branch_id)
  values (t, 'APT-Z532', a, 'store', now() + interval '3 days', 'booked', pg_temp.fid('bandra'));
  insert into fx values ('asha', a), ('ravi', r), ('looked', v1), ('bought', v2), ('ordered', v3);
end $$;
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
select pg_temp.fid(x), pg_temp.fid('tenant'), 'crm.version_two', 'grant' from unnest(array['crm_profile', 'crm2_profile']) x;

select ok(not has_function_privilege('authenticated', 'public.crm_v2_client_for_write(uuid,text)', 'EXECUTE'), 'the write helper is internal');
select ok(not has_table_privilege('authenticated', 'customer.client_remarks', 'SELECT'), 'remarks are only read through CRM V2');

select pg_temp.sign_in('crm');
select is((pg_temp.tab('visits') ->> 'total')::int, 3, 'Visits lists every store visit, bought or not');
select is((select count(*)::int from jsonb_array_elements(pg_temp.tab('visits') -> 'rows') e where (e ->> 'bought')::boolean), 1, '... and marks the one that bought');
select is((pg_temp.tab('purchases') ->> 'total')::int, 1, 'Purchases has only the completed purchase');
select is((pg_temp.tab('orders') ->> 'total')::int, 1, 'Orders has the order, kept apart from purchases');
select is((pg_temp.tab('orders') -> 'rows' -> 0 ->> 'outcome'), 'Ordered a custom ring', '... the right one');
select is((pg_temp.tab('forms_fms') -> 'rows' -> 0 ->> 'process_name'), 'Instagram FMS', 'Forms and FMS shows the FMS contact');
select is((pg_temp.tab('enquiries') -> 'rows' -> 0 ->> 'current_stage'), 'Call back', 'Enquiries shows the stage');
select is((pg_temp.tab('appointments') -> 'rows' -> 0 ->> 'code'), 'APT-Z532', 'Appointments are listed');
select is((pg_temp.tab('family') -> 'rows' -> 'household' ->> 'household_code'), 'HH-Z532', 'Family shows the household');
select is(jsonb_array_length(pg_temp.tab('family') -> 'rows' -> 'household' -> 'members'), 2, '... with both members');
select is((pg_temp.tab('family') -> 'rows' -> 'referred_by' ->> 'relation'), 'Brother', '... and who referred them');
select throws_ok($$ select public.crm_v2_client_tab(pg_temp.code('asha'), 'everything') $$, '22023', 'Unknown tab', 'an unknown tab is refused');

-- Follow-ups
select is((public.crm_v2_create_follow_up(pg_temp.code('asha'), 'hot', now() + interval '2 days', 'Show the bridal set') ->> 'assigned_to'), '0532 crm',
  'a follow-up is created, assigned to the person by default');
select is((select count(*)::int from audit_logs where action = 'crm_v2_follow_up_created' and actor_user_id = pg_temp.fid('crm_profile')), 1, '... with its audit row');
select is((pg_temp.tab('follow_ups') -> 'rows' -> 0 ->> 'reason'), 'Show the bridal set', '... and shows first among the follow-ups');
select throws_ok($$ select public.crm_v2_create_follow_up(pg_temp.code('asha'), 'hot', now() + interval '2 days', '  ') $$, '22023', 'Say what the follow-up is for', 'a follow-up needs a reason');
select throws_ok($$ select public.crm_v2_create_follow_up(pg_temp.code('asha'), 'someday', now() + interval '2 days', 'x') $$, '22023', 'Choose the kind of follow-up', 'and a known kind');
select throws_ok($$ select public.crm_v2_create_follow_up(pg_temp.code('asha'), 'hot', now() - interval '5 days', 'x') $$, '22023', null, 'and a date from today');
select throws_ok(format($$ select public.crm_v2_create_follow_up(pg_temp.code('asha'), 'hot', now() + interval '1 day', 'x', %L) $$, pg_temp.fid('gone_profile')), '22023',
  'Choose an active employee for the follow-up', 'an inactive employee cannot be given a follow-up');
select is((public.crm_v2_close_follow_up((pg_temp.tab('follow_ups') -> 'rows' -> 0 ->> 'code'), 'done', 'Visited') ->> 'status'), 'done', 'a follow-up is marked done');
select is((select status from customer.follow_ups where client_id = pg_temp.fid('asha')), 'done', '... in the customer master');
select throws_ok($$ select public.crm_v2_close_follow_up((select follow_up_code from customer.follow_ups where client_id = pg_temp.fid('asha')), 'cancelled') $$, '22023',
  'This follow-up is already closed', 'a closed follow-up is not closed again');

-- Remarks
select is((public.crm_v2_add_remark(pg_temp.code('asha'), '  Prefers evening visits  ', true) ->> 'body'), 'Prefers evening visits', 'a remark is added, trimmed');
select is((pg_temp.tab('remarks') -> 'rows' -> 0 ->> 'important'), 'true', '... and is important');
select throws_ok($$ select public.crm_v2_add_remark(pg_temp.code('asha'), '   ') $$, '22023', 'Write the remark', 'an empty remark is refused');
select pg_temp.sign_in('crm2');
select is((pg_temp.tab('remarks') -> 'rows' -> 0 ->> 'can_withdraw'), 'false', 'another CRM cannot withdraw it');
select throws_ok($$ select public.crm_v2_withdraw_remark((select id from customer.client_remarks limit 1)) $$, '42501', null, '... even by calling the function');
select pg_temp.sign_in('crm');
select lives_ok($$ select public.crm_v2_withdraw_remark((select id from customer.client_remarks limit 1), 'Wrong customer') $$, 'the author withdraws it');
select is((pg_temp.tab('remarks') ->> 'total')::int, 0, '... it is no longer listed');
select is((select count(*)::int from customer.client_remarks where withdrawn_at is not null), 1, '... but kept');

-- Without CRM V2
select pg_temp.sign_in('boss');
delete from user_permission_overrides where user_profile_id = pg_temp.fid('crm_profile');
-- Since 0536 the CRM role has CRM V2 by default: turn it off for this person.
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
values (pg_temp.fid('crm_profile'), pg_temp.fid('tenant'), 'crm.version_two', 'deny');
select pg_temp.sign_in('crm');
select throws_ok($$ select public.crm_v2_add_remark(pg_temp.code('asha'), 'x') $$, '42501', 'You cannot open CRM V2', 'without CRM V2 nothing is written');
select throws_ok($$ select pg_temp.tab('visits') $$, '42501', 'You cannot open CRM V2', 'or read');

select * from finish();
rollback;
