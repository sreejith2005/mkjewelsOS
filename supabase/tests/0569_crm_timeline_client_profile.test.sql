-- 0569: the Client 360 timeline tells who the client is, in both CRMs, each from its own clients (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(34);

create temp table fx(label text primary key, id uuid);
create temp table res(label text primary key, v jsonb);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0569 test', 'crm-0569') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK569') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 569', 'S0569', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0569') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m), ('bandra', b);
  for p in select * from (values ('crm', 'crm'), ('boss', 'super_admin'), ('plain', 'housekeeping')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0569@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0569 ' || p.name, 'E0569-' || p.name, p.name || '-0569@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fx(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fx(p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- The same person in each CRM, with one thing that differs: the beverage.
do $$
declare t uuid := pg_temp.fx('tenant'); x record; a uuid; r uuid; h uuid; v1 uuid; v2 uuid; v3 uuid; v4 uuid; fl uuid; st uuid; fi uuid; fs uuid; ft uuid; sb uuid;
begin
  insert into fms_flows (tenant_id, name, created_by, updated_by) values (t, 'Zzq Feedback FMS', pg_temp.fx('boss_profile'), pg_temp.fx('boss_profile')) returning id into fl;
  insert into fms_instances (tenant_id, fms_flow_id, reference_number, title, started_by, flow_family_id, flow_version)
  select t, fl, 'ZZQ-569-1', 'Zzq run', pg_temp.fx('boss_profile'), f.family_id, f.version from fms_flows f where f.id = fl returning id into fi;
  -- The step's form, without a customer question: the entry below stands for what a form with one makes.
  insert into fms_stages (fms_flow_id, name, sort_order) values (fl, 'Call the client', 1) returning id into fs;
  insert into fms_instance_stages (fms_instance_id, fms_stage_id) values (fi, fs) returning id into st;
  insert into form_templates (tenant_id, name, version, lifecycle, is_active, permissions, created_by, updated_by)
  values (t, 'Zzq step form', 1, 'draft', true, '{"roles":["crm","super_admin"]}', pg_temp.fx('boss_profile'), pg_temp.fx('boss_profile')) returning id into ft;
  insert into form_submissions (tenant_id, branch_id, form_template_id, data, submitted_by, linked_module, linked_record_id, submitted_at)
  values (t, pg_temp.fx('bandra'), ft, '{}', pg_temp.fx('crm_profile'), 'fms_stage', st, now()) returning id into sb;
  for x in select * from (values ('main', 'Masala tea'), ('v2', 'Cold coffee')) as y(book, drink) loop
    perform set_config('customer.book', x.book, true), set_config('customer.current_franchise', pg_temp.fx('mumbai')::text, true);
    a := customer.find_or_create_client(t, '9820056901', 'Zzq Asha Mehta', 'walkin', now() - interval '60 days');
    r := customer.find_or_create_client(t, '9820056902', 'Zzq Ravi Mehta', 'walkin', now() - interval '61 days');
    update customer.clients set franchise_group_id = pg_temp.fx('mumbai') where id in (a, r);
    insert into customer.households (tenant_id, household_code, main_client_id) values (t, 'HH-569-' || x.book, r) returning id into h;
    update customer.clients set household_id = h where id in (a, r);
    update customer.clients set referred_by_client_id = r, dob = '1990-03-14', dob_year_known = true, anniversary = '2000-11-02', anniversary_year_known = false where id = a;
    -- Two evenings at the store (a Saturday and a Monday), one purchase on a day without a time, a call that was not answered, an FMS step.
    insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, branch_id, outcome, staff_name)
    values (t, a, '2026-10-03 18:30+05:30', 'walk_in', 'in_person', 'visit', 'walkin', pg_temp.fx('bandra'), 'NO', 'Zzq Seller') returning id into v1;
    insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, branch_id, outcome, staff_name)
    values (t, a, '2026-10-12 17:15+05:30', 'walk_in', 'in_person', 'visit', 'walkin', pg_temp.fx('bandra'), 'YES', 'Zzq Seller') returning id into v2;
    insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, branch_id, outcome)
    values (t, a, '2026-11-01 00:00+05:30', 'walk_in', 'in_person', 'purchase', 'walkin', pg_temp.fx('bandra'), 'YES') returning id into v3;
    insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, outcome, has_call_log, call_duration_seconds, call_type, caller_name)
    values (t, a, '2026-11-05 11:00+05:30', 'call', 'outbound', 'follow_up', 'runo', 'Interested', true, 95, 'outgoing', 'Zzq Caller');
    insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, fms_instance_id, external_ref)
    values (t, a, '2026-11-06 12:00+05:30', 'not_recorded', 'outbound', 'other', 'app_fms', fi, sb::text) returning id into v4;
    insert into customer.interaction_products (tenant_id, interaction_id, client_id, product_category, interest)
    values (t, v1, a, 'Bangles', 'seen'), (t, v2, a, 'Bangles', 'bought'), (t, v2, a, 'Rings', 'seen');
    insert into customer.client_field_values (tenant_id, client_id, field_key, value, source, observed_at, interaction_id)
    values (t, a, 'beverage', x.drink, 'walkin', '2026-10-03 18:30+05:30', v1), (t, a, 'community', 'Zzq community', 'walkin', '2026-10-03 18:30+05:30', v1),
           (t, a, 'occupation', 'Doctor', 'walkin', '2026-10-03 18:30+05:30', v1), (t, a, 'occupation', 'Dentist', 'walkin', '2026-10-12 17:15+05:30', v2),
           (t, a, 'address', 'Zzq secret lane', 'walkin', '2026-10-12 17:15+05:30', v2);
    insert into customer.follow_ups (tenant_id, follow_up_code, client_id, kind, due_at, reason, origin_interaction_id)
    values (t, 'FUP-569A-' || x.book, a, 'hot', now() + interval '2 days', 'Show rings', null), (t, 'FUP-569B-' || x.book, a, 'cold', now() + interval '3 days', 'From the visit', v1);
    insert into customer.gift_entries (tenant_id, client_id, client_name, phone, salesperson_user_id, salesperson_name, branch_id, branch_name, amount, gift_count, idempotency_key, entered_by, book)
    values (t, a, 'Zzq Asha Mehta', '919820056901', pg_temp.fx('crm_profile'), 'Zzq Seller', pg_temp.fx('bandra'), 'Zzq Bandra 569', 5000, 2, gen_random_uuid(), pg_temp.fx('crm_profile'), x.book);
    insert into fx values (x.book || '_a', a), (x.book || '_r', r);
  end loop;
  perform set_config('customer.book', '', true), set_config('customer.current_franchise', '', true);
end $$;
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
select pg_temp.fx('crm_profile'), pg_temp.fx('tenant'), k, e from (values ('crm.version_two', 'grant'), ('customers.view_sensitive', 'deny'), ('crm.gift_entries', 'deny')) x(k, e);
create function pg_temp.code(p text) returns text language sql as $$ select client_code from customer.clients_all where id = pg_temp.fx(p) $$;
create function pg_temp.store(p_book text) returns text language sql as $$ select case p_book when 'main' then 'v1' else 'v2' end $$;
create function pg_temp.keep(p_label text) returns void language plpgsql as $$
declare b text; v jsonb;
begin
  foreach b in array array['main', 'v2'] loop
    execute format('select public.crm_%s_client_tab($1, ''persona'') -> ''rows''', pg_temp.store(b)) into v using pg_temp.code(b || '_a');
    insert into res values (p_label || '_' || b, v);
    execute format('select public.crm_%s_timeline($1, ''{}'')', pg_temp.store(b)) into v using pg_temp.code(b || '_a');
    insert into res values (p_label || '_' || b || '_timeline', v);
  end loop;
end $$;
create function pg_temp.r(p text) returns jsonb language sql as $$ select v from res where label = p $$;
create function pg_temp.entry(p text, p_channel text, p_outcome text default null) returns jsonb language sql as $$
  select e from jsonb_array_elements(pg_temp.r(p) -> 'entries') e where e ->> 'channel' = p_channel and (p_outcome is null or e ->> 'outcome' = p_outcome) limit 1 $$;

select pg_temp.sign_in('crm');
select lives_ok($$ select pg_temp.keep('crm') $$, 'a CRM reads both');
select is(pg_temp.r('crm_main') #>> '{facts,beverage,value}', 'Masala tea', 'CRM V1 tells what its own client drinks');
select is(pg_temp.r('crm_v2') #>> '{facts,beverage,value}', 'Cold coffee', '... CRM V2 its own');
select is(pg_temp.r('crm_' || b) #>> '{facts,occupation,value}', 'Dentist', b || ': the newest answer counts') from unnest(array['main', 'v2']) b;
select ok(not (pg_temp.r('crm_' || b) -> 'facts' ? 'community') and not (pg_temp.r('crm_' || b) -> 'facts' ? 'address'), b || ': a sensitive answer needs its permission; an address is not part of it') from unnest(array['main', 'v2']) b;
select is(pg_temp.r('crm_' || b) -> 'birthday', '{"month": 3, "day": 14, "year": 1990}', b || ': the birthday') from unnest(array['main', 'v2']) b;
select is(pg_temp.r('crm_' || b) -> 'anniversary', '{"month": 11, "day": 2, "year": null}', b || ': ... a year nobody gave is not shown') from unnest(array['main', 'v2']) b;
select is(pg_temp.r('crm_' || b) -> 'times' ->> 'n' || '/' || (pg_temp.r('crm_' || b) -> 'times' ->> 'evening') || '/' || (pg_temp.r('crm_' || b) -> 'times' ->> 'weekend'), '2/2/1', b || ': evenings; a day without a time is not counted') from unnest(array['main', 'v2']) b;
select is(pg_temp.r('crm_' || b) ->> 'bought_days' || '/' || (pg_temp.r('crm_' || b) ->> 'came_days'), '2/3', b || ': came on three days, bought on two') from unnest(array['main', 'v2']) b;
select is(pg_temp.r('crm_' || b) -> 'staff' -> 0, '{"name": "Zzq Seller", "n": 2}', b || ': who usually attends') from unnest(array['main', 'v2']) b;
select is(pg_temp.r('crm_' || b) -> 'categories', '[{"name": "Bangles", "seen": 2, "bought": 1}, {"name": "Rings", "seen": 1, "bought": 0}]', b || ': what they look at and buy') from unnest(array['main', 'v2']) b;
select is(pg_temp.r('crm_' || b) ->> 'family' || ' ' || (pg_temp.r('crm_' || b) ->> 'referred_by'), '1 Zzq Ravi Mehta', b || ': family and who referred them') from unnest(array['main', 'v2']) b;
select is((select string_agg(e ->> 'type' || ':' || coalesce(e ->> 'text', ''), ' ') from jsonb_array_elements(pg_temp.r('crm_' || b) -> 'events') e), 'follow_up:Show rings', b || ': what is not part of a contact; gifts need their permission') from unnest(array['main', 'v2']) b;

select is(pg_temp.entry('crm_' || b || '_timeline', 'not_recorded') -> 'fms', '{"name": "Zzq Feedback FMS", "reference": "ZZQ-569-1", "stage": "Call the client"}', b || ': an FMS entry names its FMS and step') from unnest(array['main', 'v2']) b;
select is(pg_temp.entry('crm_' || b || '_timeline', 'call') -> 'call' ->> 'duration_seconds', '95', b || ': a call tells how long it was') from unnest(array['main', 'v2']) b;
select is((select string_agg(a ->> 'key', ' ') from jsonb_array_elements(pg_temp.entry('crm_' || b || '_timeline', 'walk_in', 'NO') -> 'answers') a), 'beverage occupation', b || ': a visit has its own answers, without the sensitive one') from unnest(array['main', 'v2']) b;

select pg_temp.sign_in('boss'), pg_temp.keep('boss');
select is(pg_temp.r('boss_main') #>> '{facts,community,value}', 'Zzq community', 'with the permission the sensitive answer is shown');
select ok(exists (select 1 from jsonb_array_elements(pg_temp.r('boss_main') -> 'events') e where e ->> 'type' = 'gift' and e ->> 'text' = '2 certificates'), '... and a gift');
select is((select e -> 'fms' ->> 'stage' from jsonb_array_elements(public.customer_get_timeline_v2(pg_temp.fx('main_a'), 'all', 0, 50) -> 'entries') e where e ->> 'source' = 'app_fms'), 'Call the client', 'the Client Database page names the step too');
select pg_temp.sign_in('plain');
select throws_ok($$ select public.crm_v1_client_tab(pg_temp.code('main_a'), 'persona') $$, '42501', null, 'someone without the CRM is refused');
select ok(not has_function_privilege('authenticated', 'customer.client_persona(customer.clients)', 'EXECUTE'), 'the profile is read only through the client tab');
select * from finish();
rollback;
