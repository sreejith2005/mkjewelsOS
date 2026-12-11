-- 0532: CRM V2 phase 1 reads the one customer master; only with crm.v2; franchise rules hold; nothing writes (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);
-- Since 0535 the CRM section works in the CRM V2 store: the test's customers are made there too.
select set_config('customer.book', 'v2', true);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; a2 uuid; b uuid; b2 uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0532 test', 'crm-v2-0532') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK531') returning id into m;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'AH531') returning id into a2;
  insert into branches(tenant_id, name, code) values (t, 'Zzq Andheri', 'S0532') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'Zzq Bandra', 'S0539') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0532') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m), ('ahmedabad', a2), ('andheri', b), ('bandra', b2);
  for p in select * from (values ('boss', 'super_admin'), ('crm', 'crm')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0532@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0532 ' || p.name, 'E0532-' || p.name, p.name || '-0532@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.code(p_label text) returns text language sql as $$ select client_code from customer.clients where id = pg_temp.fid(p_label) $$;

-- Asha: Instagram first, a call, a walk-in at Andheri, a purchase at Bandra, a follow-up.
-- Kiran, in the Ahmedabad franchise, also holds Asha's number (one number is one client per franchise).
do $$
declare t uuid := pg_temp.fid('tenant'); a uuid; k uuid; v uuid; p uuid;
begin
  a := customer.find_or_create_client(t, '9820053101', 'Zzq Asha Mehta', 'instagram_fms', now() - interval '20 days');
  k := customer.find_or_create_client(t, '9820053102', 'Zzq Kiran Shah', 'walkin', now() - interval '2 days');
  update customer.clients set franchise_group_id = pg_temp.fid('mumbai'), city = 'Mumbai', segment = 'buyer', first_source = 'instagram_fms' where id = a;
  update customer.clients set franchise_group_id = pg_temp.fid('ahmedabad') where id = k;
  update customer.client_phones set franchise_group_id = pg_temp.fid('mumbai') where client_id = a;
  update customer.client_phones set franchise_group_id = pg_temp.fid('ahmedabad') where client_id = k;
  insert into customer.client_phones (tenant_id, client_id, phone, kind, franchise_group_id) values (t, k, '919820053101', 'other', pg_temp.fid('ahmedabad'));
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, notes)
  values (t, a, now() - interval '20 days', 'instagram', 'inbound', 'enquiry', 'instagram_fms', 'Asked about bangles');
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source)
  values (t, a, now() - interval '18 days', 'call', 'outbound', 'follow_up', 'runo');
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, branch_id)
  values (t, a, now() - interval '10 days', 'walk_in', 'in_person', 'visit', 'walkin', pg_temp.fid('andheri')) returning id into v;
  insert into customer.interaction_products (tenant_id, interaction_id, client_id, product_category, interest) values (t, v, a, 'Bangles', 'seen'), (t, v, a, 'Necklace', 'interested');
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, branch_id, outcome)
  values (t, a, now() - interval '3 days', 'walk_in', 'in_person', 'purchase', 'walkin', pg_temp.fid('bandra'), 'Bought') returning id into p;
  insert into customer.interaction_products (tenant_id, interaction_id, client_id, product_category, interest) values (t, p, a, 'Bangles', 'bought');
  insert into customer.follow_ups (tenant_id, client_id, kind, due_at, status, origin_interaction_id) values (t, a, 'hot', now() + interval '2 days', 'pending', v);
  insert into fx values ('asha', a), ('kiran', k);
end $$;
select ok(not has_function_privilege('anon', 'public.crm_v2_find_by_phone(text)', 'EXECUTE'), 'signed-out callers cannot search');
select ok(not has_function_privilege('authenticated', 'public.crm_v2_assert_access()', 'EXECUTE'), 'the access helper is internal');
select is((select default_roles::text[] from public.permission_catalog where key = 'crm.version_two'), '{super_admin,admin,manager,crm}'::text[],
  'CRM V2 is a default for Super Admin and the roles that register walk-ins (0536; Super Admin only before)');

-- Someone whose CRM V2 permission is turned off has CRM but not CRM V2 (since 0536 the CRM role has it by default).
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
values (pg_temp.fid('crm_profile'), pg_temp.fid('tenant'), 'crm.version_two', 'deny');
select pg_temp.sign_in('crm');
select throws_ok($$ select public.crm_v2_find_by_phone('9820053101') $$, '42501', 'You cannot open CRM V2', 'without the CRM V2 permission the search is refused');
select throws_ok($$ select public.crm_v2_client_360('MKC-1') $$, '42501', 'You cannot open CRM V2', 'and the Client 360');
select throws_ok($$ select public.crm_v2_timeline('MKC-1') $$, '42501', 'You cannot open CRM V2', 'and the timeline');

-- A Super Admin grants CRM V2 to that person: it opens for them.
delete from user_permission_overrides where user_profile_id = pg_temp.fid('crm_profile') and permission_key = 'crm.version_two';
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
values (pg_temp.fid('crm_profile'), pg_temp.fid('tenant'), 'crm.version_two', 'grant');
select is((public.crm_v2_find_by_phone('9820053102') -> 'matches' -> 0 ->> 'name'), 'Zzq Kiran Shah', 'once granted, the same person can search');

select pg_temp.sign_in('boss');
select is((public.crm_v2_find_by_phone('+91 98200 53101') -> 'matches' -> 0 ->> 'name'), 'Zzq Asha Mehta', 'a number in any format finds the customer');
select is(jsonb_array_length(public.crm_v2_find_by_phone('98200 53101') -> 'matches'), 2, 'a number held in two franchises lists both customers, never one guessed');
select is((public.crm_v2_find_by_phone('9820053101') -> 'matches' -> 0 ->> 'original_source'), (select label from customer.sources where source = 'instagram_fms'), 'with their original source');
select is((public.crm_v2_find_by_phone('9820053101') -> 'matches' -> 0 ->> 'last_branch'), 'Zzq Bandra', 'and the last branch they were seen at');
select is((public.crm_v2_find_by_phone('9820053101') -> 'matches' -> 0 ->> 'city'), 'Mumbai', 'and their city');
select is(public.crm_v2_find_by_phone('9820059999') -> 'matches', '[]'::jsonb, 'an unknown number finds nobody');
select is(public.crm_v2_find_by_phone('12') ->> 'valid', 'false', 'a number too short is not searched');

create temp table c360 as select public.crm_v2_client_360(pg_temp.code('asha')) as v;
select is((select v -> 'journey' ->> 'total' from c360), '4', 'Client 360 counts every contact');
select is((select v -> 'journey' -> 'counts' ->> 'visit' from c360), '1', 'one walk-in');
select is((select v -> 'journey' -> 'counts' ->> 'purchase' from c360), '1', 'one purchase (a visit that ended in a purchase counts as the purchase)');
select is((select v -> 'journey' ->> 'branches_visited' from c360), '2', 'two branches visited');
select is((select v -> 'sources' ->> 'conversion_branch' from c360), 'Zzq Bandra', 'the conversion branch is where the first purchase happened');
select is((select v -> 'sources' ->> 'original_source' from c360), (select label from customer.sources where source = 'instagram_fms'), 'the original source is kept after later visits');
select is((select v -> 'next_follow_up' ->> 'kind' from c360), 'hot', 'the next open follow-up is shown');
select is((select v -> 'categories' -> 0 ->> 'category' from c360), 'Bangles', 'the most seen category comes first');

select is((public.crm_v2_timeline(pg_temp.code('asha'), '{"order": "oldest"}') -> 'entries' -> 0 ->> 'channel'), 'instagram', 'oldest first starts with the first enquiry');
select is((public.crm_v2_timeline(pg_temp.code('asha'), '{}') -> 'entries' -> 0 ->> 'purpose'), 'purchase', 'newest first starts with the latest purchase');
select is((public.crm_v2_timeline(pg_temp.code('asha'), '{"branch": "Zzq Andheri"}') ->> 'total'), '1', 'the branch filter keeps that branch');
select is((public.crm_v2_timeline(pg_temp.code('asha'), jsonb_build_object('from', (current_date - 12)::text, 'kind', 'all')) ->> 'total'), '2', 'the period filter keeps the last days only');
select throws_ok($$ select public.crm_v2_timeline(pg_temp.code('asha'), '{"from": "2026-12-10", "to": "2026-12-01"}') $$, '22023', 'The end date is before the start date', 'a reversed period is refused');
select throws_ok($$ select public.crm_v2_client_360('MKC-NOPE') $$, 'P0002', 'Client not found', 'an unknown code is not found');

select * from finish();
rollback;
