-- 0513: the CRM workspace - walk-in queue, walk-in form submission, dashboard,
-- Not bought, Purchase shifted, referrals and gift entries.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(80);
-- Since 0535 the CRM section works in the CRM V2 store: the test's customers are made there too.
select set_config('customer.book', 'v2', true);

create temp table fx(label text primary key, id uuid);
create temp table res(label text primary key, v jsonb);
do $$
declare t uuid; m uuid; a uuid; bb uuid; ba uuid; bx uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record; h uuid; c uuid; f uuid; i uuid;
  v_today date := customer.india_today();
begin
  insert into tenants(name, slug) values ('0512 test', 'crm-0512') returning id into t;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK512') returning id into m;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'MK513') returning id into a;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'MK Bandra 0512', 'BAN512', m) returning id into bb;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'MK Andheri 0512', 'AND512', m) returning id into bx;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'MK Ahmedabad 0512', 'AHD512', a) returning id into ba;
  insert into departments(tenant_id, branch_id, name, code) values (t, bb, 'Sales', 'D0512') returning id into d;
  insert into departments(tenant_id, branch_id, name, code) values (t, ba, 'Sales', 'D0513') returning id into d2;
  insert into fx values ('tenant', t), ('mumbai', m), ('ahmedabad', a), ('bandra', bb), ('andheri', bx), ('ahd', ba);
  for p in select * from (values ('crm1', 'crm', bb), ('crm2', 'crm', bb), ('crm_ahd', 'crm', ba), ('manager', 'manager', bb),
                                 ('staff', 'staff', bb), ('super', 'super_admin', bb)) as x(name, role, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0512@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, p.branch, case when p.branch = ba then d2 else d end, '0512 ' || p.name, 'E0512-' || p.name, p.name || '-0512@test.local', p.role::user_role, 'active', 'active', true)
    returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
  update branches set manager_id = (select id from fx where label = 'manager_profile') where id = bb;

  -- Known customers: Leena (Mumbai, a purchase 30 days ago), X (Not Bought 60 days ago, bought 50 days ago),
  -- Y (Not Bought 10 days ago, still open), Z (Not Bought before the lifecycle start; today at Bandra wanting Andheri).
  for p in select * from (values ('leena', 'Leena Shah', '919820041001'), ('x', 'Client X', '919820041011'),
                                 ('y', 'Client Y', '919820041012'), ('z', 'Client Z', '919820041013')) as x(label, name, phone) loop
    insert into customer.households(tenant_id) values (t) returning id into h;
    insert into customer.clients(tenant_id, household_id, primary_name, franchise_group_id, first_seen_at)
    values (t, h, p.name, m, now() - interval '400 days') returning id into c;
    insert into customer.client_phones(tenant_id, client_id, phone, kind) values (t, c, p.phone, 'primary');
    insert into fx values (p.label, c);
  end loop;
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, outcome, source, branch_id, external_ref, staff_name, recorded_by_name)
  select t, (select id from fx where label = x.who), ((v_today + x.dd) + time '12:00') at time zone 'Asia/Kolkata', 'walk_in', 'in_person',
         case when x.st = 'YES' then 'purchase' else 'visit' end, x.st, 'walkin', bb, '0512-' || x.ref, 'Old Sales', 'Old CRM'
    from (values ('leena', -30, 'YES', 'l1'), ('x', -60, 'NO', 'x1'), ('x', -50, 'YES', 'x2'), ('y', -10, 'NOT BOUGHT ANY PRODUCT', 'y1'),
                 ('z', null::integer, 'NO', 'z1'), ('z', 0, 'STORE VISIT', 'z2')) as x(who, dd, st, ref)
   where x.dd is not null;
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, outcome, source, branch_id, external_ref)
  values (t, (select id from fx where label = 'z'), timestamptz '2026-09-01 12:00+05:30', 'walk_in', 'in_person', 'visit', 'NO', 'walkin', bb, '0512-z1');
  select id into i from customer.interactions where tenant_id = t and external_ref = '0512-z2';
  insert into customer.client_field_values (tenant_id, client_id, field_key, value, source, observed_at, interaction_id)
  values (t, (select id from fx where label = 'z'), 'other_store_wanted', 'ANDHERI WEST', 'walkin', now(), i),
         (t, (select id from fx where label = 'z'), 'product_requirement', 'Bangles', 'walkin', now(), i);

  -- The walk-in form in Forms Library.
  insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions, created_by, updated_by)
  values (t, 'Client walk-in 0512', 1, 'draft', true, '{"roles":["crm","manager","super_admin","admin"]}', v_id, v_id) returning id into f;
  insert into form_fields(form_template_id, field_key, field_name, field_type, sort_order, is_required, options) values
    (f, 'client_name', 'Client name', 'text', 0, true, '[]'),
    (f, 'mobile', 'Mobile', 'text', 1, true, '[]'),
    (f, 'visit_status', 'Client bought any product?', 'select', 2, true,
       '[{"value":"yes","label":"YES"},{"value":"no","label":"NO"},{"value":"order_pickup_and_buying_new_product","label":"ORDER PICKUP AND BUYING NEW PRODUCT"}]'),
    (f, 'city', 'City', 'text', 3, false, '[]'),
    (f, 'other_store', 'Other store client wants to visit', 'text', 4, false, '[]'),
    (f, 'seen', 'Categories seen', 'checkbox', 5, false, '[{"value":"rings","label":"Rings"},{"value":"chains","label":"Chains"}]');
  update form_templates set lifecycle = 'published', published_at = now() where id = f;
  insert into fx values ('form', f), ('family', (select family_id from form_templates where id = f));
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.reg(p_branch text, p_name text, p_phone text, p_key uuid, p_confirm text default null) returns jsonb language sql as $$
  select crm_walkin_register(jsonb_build_object('branch_id', pg_temp.fx(p_branch), 'client_name', p_name, 'phone', p_phone,
                                                'idempotency_key', p_key, 'confirmation_key', p_confirm)) $$;
create function pg_temp.save(p_label text, p_value jsonb) returns jsonb language sql as $$
  insert into res values (p_label, p_value) on conflict (label) do update set v = excluded.v returning v $$;
create function pg_temp.r(p text) returns jsonb language sql as $$ select v from res where label = p $$;

-- Grants and status classes -------------------------------------------------------------------
select ok(has_function_privilege('authenticated', 'public.crm_dashboard(jsonb)', 'execute')
          and not has_function_privilege('anon', 'public.crm_dashboard(jsonb)', 'execute'), 'the dashboard is open to signed-in people only');
select ok(not has_table_privilege('authenticated', 'customer.walkin_queue', 'select') and not has_table_privilege('authenticated', 'customer.gift_entries', 'select'),
          'the new tables are read only through the RPCs');
select ok(not has_function_privilege('authenticated', 'customer.crm_visits(uuid,uuid[],date,date,uuid[],text,text)', 'execute'), 'the row helpers are not open to the app');
select is(customer.visit_status_classes('Order pickup and buying new product'), array['bought', 'order_pickup', 'upsale'], 'a combined status counts in every class it belongs to');
select is(customer.visit_status_classes('ORDER_PLACED_AND_BUYING_NEW_PRODUCT'), array['order_placed', 'upsale'], '... as the legacy dashboard counted it (an order placed is not a completed purchase)');
select is(customer.visit_status_classes(' not bought any product '), array['not_bought'], 'the four Not Bought spellings are Not Bought');
select is(customer.visit_status_classes('YES_AND_ORDER_PLACED'), array['bought', 'order_placed'], 'YES and order placed is a purchase and an order');
select is(customer.visit_status_classes('STORE VISIT'), '{}'::text[], 'a known neutral status counts in no class');
select is(customer.visit_status_classes('Maybe later'), array['unclassified'], 'an unknown status is unclassified, never guessed');

-- Form binding ----------------------------------------------------------------------------------
select pg_temp.sign_in('crm1');
select throws_ok($$ select crm_form_binding_save(pg_temp.fx('family'), '{}') $$, '42501', null, 'only people who manage CRM forms link the walk-in form');
select pg_temp.sign_in('super');
select throws_ok($$ select crm_form_binding_save(pg_temp.fx('family'), '{"primary_name":"client_name","primary_phone":"mobile"}') $$, '22023', null,
                 'the visit status must be linked');
select throws_ok($$ select crm_form_binding_save(pg_temp.fx('family'), '{"primary_name":"client_name","primary_phone":"mobile","visit_status":"visit_status","city":"nope"}') $$,
                 '22023', null, 'every linked question must be in the published form');
select is(crm_form_binding_save(pg_temp.fx('family'), '{"primary_name":"client_name","primary_phone":"mobile","visit_status":"visit_status","city":"city","other_store_client_wants_to_visit":"other_store","seen_categories":"seen"}')
          ->> 'published_template_id', pg_temp.fx('form')::text, 'a Super Admin links the published walk-in form');

-- Registration ----------------------------------------------------------------------------------
select pg_temp.sign_in('staff');
select throws_ok($$ select pg_temp.reg('bandra', 'Riya Mehta', '9820051001', gen_random_uuid()) $$, '42501', null, 'someone without CRM cannot register walk-ins');

select pg_temp.sign_in('crm1');
select pg_temp.save('r1', pg_temp.reg('bandra', 'riya   mehta', '98200 51001', '00000000-0000-0000-0000-000000000501'));
select is(pg_temp.r('r1') ->> 'result', 'registered', 'a CRM registers a walk-in');
select is(pg_temp.r('r1') #>> '{entry,assigned_name}', '0512 crm1', '... the first CRM in turn takes it');
select ok(pg_temp.r('r1') #>> '{entry,client_name}' = 'RIYA MEHTA' and pg_temp.r('r1') #>> '{entry,phone}' = '919820051001' and not (pg_temp.r('r1') #>> '{entry,is_existing_client}')::boolean,
          '... the name and number are cleaned and the client is new');
select ok(pg_temp.r('r1') #>> '{entry,token}' = 'BAN512-001', '... with the branch''s first token of the day');
select is(pg_temp.reg('bandra', 'Riya Mehta', '9820051001', '00000000-0000-0000-0000-000000000501') #>> '{entry,id}', pg_temp.r('r1') #>> '{entry,id}',
          'a retry with the same request key returns the same entry');
select is((select count(*)::int from customer.walkin_queue where phone = '919820051001'), 1, '... and creates nothing more');
select pg_temp.save('r2', pg_temp.reg('bandra', 'Someone Else', '+91 98200 51001', gen_random_uuid()));
select ok(pg_temp.r('r2') ->> 'result' = 'needs_confirmation' and jsonb_array_length(pg_temp.r('r2') -> 'entries') = 1,
          'the same number on the same day asks for confirmation, whatever the name');
select is(pg_temp.reg('bandra', 'Someone Else', '9820051001', gen_random_uuid(), 'stale') ->> 'result', 'confirmation_expired', 'a confirmation of other entries is refused');
select pg_temp.save('r3', pg_temp.reg('bandra', 'Riya Mehta', '9820051001', gen_random_uuid(), pg_temp.r('r2') ->> 'confirmation_key'));
select is(pg_temp.r('r3') #>> '{entry,assigned_name}', '0512 crm1', 'a confirmed separate visit is registered, for the CRM who registered it (0560)');
select throws_ok($$ select pg_temp.reg('ahd', 'Riya Mehta', '9820051001', gen_random_uuid()) $$, '42501', null, 'a CRM cannot register at another franchise''s store');
select pg_temp.sign_in('crm_ahd');
select is(pg_temp.reg('ahd', 'Riya Mehta', '9820051001', gen_random_uuid()) ->> 'result', 'registered', 'the other franchise''s same-day entries do not count');
select pg_temp.sign_in('super');
select is(pg_temp.reg('andheri', 'Andheri Client', '9820051002', gen_random_uuid()) #>> '{entry,assigned_user_id}', null,
          'a branch with no CRM keeps the entry unassigned (never a fake name)');
select pg_temp.sign_in('crm1');
select pg_temp.save('leena_q', pg_temp.reg('bandra', 'Leena', '9820041001', gen_random_uuid()));
select ok((pg_temp.r('leena_q') #>> '{entry,is_existing_client}')::boolean and pg_temp.r('leena_q') #>> '{entry,client_code}' is not null,
          'a known number is recognised as an existing client');

-- Availability ------------------------------------------------------------------------------------
select throws_ok($$ select crm_availability_save(pg_temp.fx('bandra'), array[pg_temp.fx('crm2_profile')]) $$, '42501', null, 'a CRM cannot set who is on duty');
select pg_temp.sign_in('manager');
select throws_ok($$ select crm_availability_save(pg_temp.fx('bandra'), array[pg_temp.fx('crm_ahd_profile')]) $$, '22023', null, 'on duty must be from the branch''s CRM list');
select is(jsonb_array_length(crm_availability_save(pg_temp.fx('bandra'), array[pg_temp.fx('crm2_profile')]) -> 'on_duty'), 1, 'the store manager sets today''s CRM on duty');
select is(pg_temp.reg('bandra', 'Duty Test', '9820051003', gen_random_uuid()) #>> '{entry,assigned_name}', '0512 crm2', '... and the next walk-in goes to them');

-- Queue -----------------------------------------------------------------------------------------
select pg_temp.sign_in('crm1');
select is((crm_walkin_queue('{"scope":"mine"}') ->> 'total')::int, 4, 'a CRM''s queue holds every waiting visit of their branch, to take one over (0560)');
select pg_temp.sign_in('manager');
select is((crm_walkin_queue('{"scope":"all"}') ->> 'total')::int, 4, 'the store manager sees every waiting entry of their store, and not other stores''');
select throws_ok($$ select crm_walkin_cancel((pg_temp.r('r3') #>> '{entry,id}')::uuid, ' ') $$, '22023', null, 'cancelling needs a reason');
select is(crm_walkin_reassign((pg_temp.r('r3') #>> '{entry,id}')::uuid, pg_temp.fx('crm2_profile'), 'Covering') ->> 'assigned_name', '0512 crm2', 'the manager reassigns an entry');
select is((select count(*)::int from customer.walkin_queue_events where queue_id = (pg_temp.r('r3') #>> '{entry,id}')::uuid and kind = 'reassigned'), 1, '... and the change is kept');
select pg_temp.sign_in('crm_ahd');
select throws_ok($$ select crm_walkin_entry((pg_temp.r('r1') #>> '{entry,id}')::uuid) $$, 'P0002', null, 'another franchise''s CRM cannot open the entry');

-- Draft and submission ----------------------------------------------------------------------------
select pg_temp.sign_in('crm1');
select is(crm_walkin_save_draft((pg_temp.r('r1') #>> '{entry,id}')::uuid, pg_temp.fx('form'), '{"client_name":"Riya Mehta"}', 0) ->> 'result', 'saved', 'a draft is saved');
select is(crm_walkin_save_draft((pg_temp.r('r1') #>> '{entry,id}')::uuid, pg_temp.fx('form'), '{"client_name":"Riya M"}', 0) ->> 'result', 'conflict',
          'a draft saved from an older copy is not overwritten silently');
select is(crm_walkin_entry((pg_temp.r('r1') #>> '{entry,id}')::uuid) #>> '{draft,answers,client_name}', 'Riya Mehta', 'the draft reopens with its answers');
select throws_ok($$ select crm_walkin_submit((pg_temp.r('r1') #>> '{entry,id}')::uuid, gen_random_uuid(), '{}', gen_random_uuid()) $$, '40001', null,
                 'an answer set made on another form version is refused');
select pg_temp.save('s1', crm_walkin_submit((pg_temp.r('r1') #>> '{entry,id}')::uuid, pg_temp.fx('form'),
  '{"client_name":"Riya Mehta","mobile":"9820051001","visit_status":"yes","city":"Pune","other_store":"","seen":["rings","chains"]}', gen_random_uuid()));
select ok(pg_temp.r('s1') ->> 'result' = 'completed' and pg_temp.r('s1') ->> 'client_code' like 'MKV-%' and pg_temp.r('s1') ->> 'interaction_code' like 'MKI-%',
          'submitting the form records the visit and creates the customer (in CRM V2 since 0535: an MKV- code)');
select ok(exists (select 1 from customer.interactions i where i.interaction_code = pg_temp.r('s1') ->> 'interaction_code' and i.channel = 'walk_in'
                    and i.source = 'crm_walkin' and i.outcome = 'YES' and i.purpose = 'purchase' and i.branch_id = pg_temp.fx('bandra')
                    and i.recorded_by_user_id = pg_temp.fx('crm1_profile')),
          '... a walk-in at the branch with the answer as written and its CRM');
select ok(exists (select 1 from form_submissions s where s.id = (pg_temp.r('s1') ->> 'form_submission_id')::uuid and s.form_template_id = pg_temp.fx('form')),
          '... the full answers are kept as a Forms Library submission');
select is((select value from customer.client_field_values v join customer.clients c on c.id = v.client_id
            where c.client_code = pg_temp.r('s1') ->> 'client_code' and v.field_key = 'city'), 'Pune', '... the answers reach the customer');
select is((select count(*)::int from customer.interaction_products p join customer.interactions i on i.id = p.interaction_id
            where i.interaction_code = pg_temp.r('s1') ->> 'interaction_code' and p.interest = 'seen'), 2, '... with the categories seen');
select is(crm_walkin_submit((pg_temp.r('r1') #>> '{entry,id}')::uuid, pg_temp.fx('form'), '{"client_name":"x","mobile":"9820051001","visit_status":"no"}', gen_random_uuid())
          ->> 'repeated_request', 'true', 'a retry after the visit was saved returns it');
select is((select count(*)::int from customer.interactions where source = 'crm_walkin' and external_ref = pg_temp.r('r1') #>> '{entry,id}'), 1, '... one visit only');
select is((select status from customer.walkin_queue where id = (pg_temp.r('r1') #>> '{entry,id}')::uuid), 'completed', '... and the queue entry is completed');
select pg_temp.save('s2', crm_walkin_submit((pg_temp.r('leena_q') #>> '{entry,id}')::uuid, pg_temp.fx('form'),
  '{"client_name":"Leena Shah","mobile":"9820041001","visit_status":"order_pickup_and_buying_new_product","city":""}', gen_random_uuid()));
select is(pg_temp.r('s2') ->> 'client_code', (select client_code from customer.clients where id = pg_temp.fx('leena')), 'an existing client''s visit joins their record');
select is((select count(*)::int from customer.client_phones where phone = '919820041001'), 1, '... no second customer for the number');

-- Dashboard ---------------------------------------------------------------------------------------
select pg_temp.save('dash', crm_dashboard('{"period":"today"}'));
select is(pg_temp.r('dash') #>> '{totals,walkins}', '3', 'today''s walk-ins count submitted visits only, not waiting registrations');
select ok(pg_temp.r('dash') #>> '{totals,bought}' = '2' and pg_temp.r('dash') #>> '{totals,upsale}' = '1' and pg_temp.r('dash') #>> '{totals,order_pickup}' = '1',
          '... with each visit in every class it belongs to');
select is(crm_dashboard_drill('{"period":"today"}', 'bought') ->> 'total', pg_temp.r('dash') #>> '{totals,bought}', 'a card and the list behind it agree');
select ok(pg_temp.r('dash') #>> '{totals,new_clients}' = '1' and pg_temp.r('dash') #>> '{totals,repeat_clients}' = '2',
          'a client the database already knew is not new; a first-ever visitor is');
select pg_temp.save('all', crm_dashboard('{"period":"all"}'));
select ok(pg_temp.r('all') #>> '{lifecycle,cohort_clients}' = '2' and pg_temp.r('all') #>> '{lifecycle,converted_clients}' = '1'
          and pg_temp.r('all') #>> '{lifecycle,conversion_pct}' = '50.0' and pg_temp.r('all') #>> '{lifecycle,avg_days_to_convert}' = '10.0',
          'the lifecycle counts Not Bought visits since its start date and their conversions');
select ok(pg_temp.r('all') #>> '{lifecycle,open_total}' = '1' and pg_temp.r('all') #>> '{lifecycle,buckets,d0to30}' = '1', 'the open one is aged');
select ok(pg_temp.r('all') #>> '{lifecycle,repeat_buyers}' = '1' and pg_temp.r('all') #>> '{lifecycle,avg_days_between}' = '30.0', 'a second purchase makes a repeat buyer');
select is(crm_dashboard_drill('{"period":"all"}', 'converted') #>> '{rows,0,days_to_convert}', '10', 'the converted list says how long it took');
select pg_temp.sign_in('crm_ahd');
select is(crm_dashboard('{"period":"today"}') #>> '{totals,walkins}', '0', 'another franchise sees none of these visits');
select pg_temp.sign_in('staff');
select throws_ok($$ select crm_dashboard('{}') $$, '42501', null, 'someone without CRM cannot read the dashboard');

-- Not bought and Purchase shifted ------------------------------------------------------------------
select pg_temp.sign_in('crm1');
select pg_temp.save('nb', crm_not_bought('{"status":"all"}'));
select ok(pg_temp.r('nb') #>> '{counts,open}' = '1' and pg_temp.r('nb') #>> '{counts,converted}' = '1',
          'Not bought lists visits since the start date, open and converted');
select is(crm_not_bought('{"status":"open"}') #>> '{rows,0,client_name}', 'Client Y', '... the open list holds the unconverted one');
select pg_temp.save('ps', crm_purchase_shifted('{}'));
select ok(pg_temp.r('ps') ->> 'total' = '1' and pg_temp.r('ps') #>> '{rows,0,destination_branch}' = 'MK Andheri 0512' and pg_temp.r('ps') #>> '{rows,0,requirement}' = 'Bangles',
          'a visit naming another store is shifted to it, with what the client wants');

-- Referrals -----------------------------------------------------------------------------------------
select pg_temp.save('ref', crm_add_referrals(jsonb_build_object('giver_client_code', (select client_code from customer.clients where id = pg_temp.fx('x')),
  'branch_id', pg_temp.fx('bandra'), 'crm_user_id', pg_temp.fx('crm1_profile'),
  'rows', '[{"name":"Asha Rao","phone":"9820061001"},{"name":"asha  rao","phone":"98200 61001"},{"name":"No Number","phone":"12"},{"name":"Leena Again","phone":"9820041001"}]'::jsonb)));
select ok(pg_temp.r('ref') ->> 'added' = '2' and pg_temp.r('ref') ->> 'skipped' = '2', 'referrals are added once, invalid and repeated rows skipped');
select is(crm_add_referrals(jsonb_build_object('giver_client_code', (select client_code from customer.clients where id = pg_temp.fx('x')), 'branch_id', pg_temp.fx('bandra'),
  'rows', '[{"name":"Asha Rao","phone":"9820061001"}]'::jsonb)) ->> 'added', '0', 'the same referral sent again is not added twice');
select ok((select primary_name from customer.clients where id = pg_temp.fx('leena')) = 'Leena Shah'
          and (select referred_by_client_id from customer.clients where id = pg_temp.fx('leena')) = pg_temp.fx('x'),
          'a known number keeps its customer and name, and gains the referrer');
select throws_ok($$ select crm_add_referrals(jsonb_build_object('giver_client_code', 'MKC-0', 'branch_id', pg_temp.fx('bandra'),
  'rows', (select jsonb_agg(jsonb_build_object('name', 'R' || n, 'phone', '98200700' || lpad(n::text, 2, '0'))) from generate_series(1, 21) n))) $$,
  '22023', null, 'at most 20 referrals at a time');

-- Gift entries -----------------------------------------------------------------------------------------
select throws_ok($$ select crm_gifts('{}') $$, '42501', null, 'gift entries need their own permission');
select pg_temp.sign_in('super');
select pg_temp.save('g1', crm_gift_save(jsonb_build_object('idempotency_key', '00000000-0000-0000-0000-000000000601', 'client_name', 'Walk Up', 'phone', '9820099001',
  'salesperson_user_id', pg_temp.fx('crm1_profile'), 'branch_id', pg_temp.fx('bandra'), 'amount', 5000, 'certificates', '["gc 001", "GC002"]'::jsonb)));
select ok(pg_temp.r('g1') ->> 'result' = 'saved' and pg_temp.r('g1') ->> 'resolved' = 'false', 'a gift entry for an unknown client is kept unresolved');
select is(crm_gift_save(jsonb_build_object('idempotency_key', '00000000-0000-0000-0000-000000000601', 'client_name', 'Walk Up', 'phone', '9820099001',
  'salesperson_user_id', pg_temp.fx('crm1_profile'), 'branch_id', pg_temp.fx('bandra'), 'amount', 5000, 'certificates', '["GC001", "GC002"]'::jsonb)) ->> 'repeated_request', 'true',
  'a retry returns the saved entry');
select throws_ok($$ select crm_gift_save(jsonb_build_object('idempotency_key', gen_random_uuid(), 'client_name', 'Other', 'phone', '9820099002',
  'salesperson_user_id', pg_temp.fx('crm1_profile'), 'branch_id', pg_temp.fx('bandra'), 'amount', 10, 'certificates', '["GC 001"]'::jsonb)) $$,
  '23505', null, 'a certificate number is used once across the company');
select throws_ok($$ select crm_gift_save(jsonb_build_object('idempotency_key', gen_random_uuid(), 'client_name', 'Other', 'phone', '9820099002',
  'salesperson_user_id', pg_temp.fx('crm1_profile'), 'branch_id', pg_temp.fx('bandra'), 'amount', 10, 'certificates', '["A1","a1"]'::jsonb)) $$,
  '22023', null, 'a certificate entered twice in one entry is refused');
select ok(crm_gifts('{}') #>> '{totals,amount}' = '5000.00' and crm_gifts('{}') #>> '{totals,certificates}' = '2', 'the total amount counts each entry once');
select is(crm_gift_resolve(pg_temp.r('g1') ->> 'entry_code', (select client_code from customer.clients where id = pg_temp.fx('y'))) ->> 'entry_code', pg_temp.r('g1') ->> 'entry_code',
          'an unresolved entry is linked to its client later');

-- Settings ------------------------------------------------------------------------------------------
select is(crm_settings_save(customer.india_today() - 5) ->> 'not_bought_from', (customer.india_today() - 5)::text, 'a Super Admin moves the Not Bought start');
select is(crm_not_bought('{"status":"all"}') #>> '{counts,all}', '0', '... and the lists follow it');

-- Answer text: ids become names, only within the form's own company ---------------------------------
reset role;
do $$
declare f uuid; t2 uuid; g2 uuid; b2 uuid;
begin
  insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions, created_by, updated_by)
  values (pg_temp.fx('tenant'), 'Answer text 0512', 1, 'draft', true, '{"roles":["super_admin"]}', pg_temp.fx('super_profile'), pg_temp.fx('super_profile')) returning id into f;
  insert into form_fields(form_template_id, field_key, field_name, field_type, sort_order, is_required, options) values
    (f, 'store', 'Store', 'branch_dropdown', 0, false, '[]'), (f, 'who', 'Who', 'user_dropdown', 1, false, '[]');
  insert into tenants(name, slug) values ('0512 other', 'crm-0512-other') returning id into t2;
  insert into franchise_groups (tenant_id, name, code) values (t2, 'Other', 'MK514') returning id into g2;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t2, 'Other tenant store', 'OTH512', g2) returning id into b2;
  insert into fx values ('answer_form', f), ('other_branch', b2);
end $$;
select is(customer.form_answer_text(pg_temp.fx('answer_form'), 'store', to_jsonb(pg_temp.fx('bandra')::text)), 'MK Bandra 0512', 'a store answer is saved as the store name');
select is(customer.form_answer_text(pg_temp.fx('answer_form'), 'who', to_jsonb(pg_temp.fx('crm1_profile')::text)),
          (select employee_name from user_profiles where id = pg_temp.fx('crm1_profile')), 'a person answer is saved as the person''s name');
select is(customer.form_answer_text(pg_temp.fx('answer_form'), 'store', to_jsonb(pg_temp.fx('other_branch')::text)), pg_temp.fx('other_branch')::text,
          'another company''s store is never named (the raw answer is kept)');

select * from finish();
rollback;
