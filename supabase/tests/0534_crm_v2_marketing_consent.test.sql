-- 0534: CRM V2 phase 3 marketing consent: history, today's status, do not contact, merges, permission, audit (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(42);
-- Since 0535 the CRM section works in the CRM V2 store: the test's customers are made there too.
select set_config('customer.book', 'v2', true);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; o uuid; m uuid; p2 uuid; b uuid; d uuid; d2 uuid; b2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0534 test', 'crm-v2-0534') returning id into t;
  insert into tenants(name, slug) values ('0534 other', 'crm-v2-0534-other') returning id into o;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK534') returning id into m;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'MKA534') returning id into p2;
  insert into branches(tenant_id, name, code) values (t, 'Zzq Bandra 534', 'S0534') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0534') returning id into d;
  insert into branches(tenant_id, name, code) values (o, 'Zzq Other 534', 'O0534') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (o, b2, 'Sales', 'DO534') returning id into d2;
  insert into fx values ('tenant', t), ('other_tenant', o), ('mumbai', m), ('ahmedabad', p2), ('bandra', b);
  for p in select * from (values ('boss', 'super_admin', t), ('crm', 'crm', t), ('sales', 'staff', t), ('outsider', 'super_admin', o)) as x(name, role, tenant) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0534@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (p.tenant, v_auth, case when p.tenant = t then b else b2 end, case when p.tenant = t then d else d2 end, '0534 ' || p.name, 'E0534-' || p.name,
            p.name || '-0534@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.code(p_label text) returns text language sql as $$ select client_code from customer.clients where id = pg_temp.fid(p_label) $$;
create function pg_temp.status(p_label text, p_channel text, p_purpose text) returns text language sql as $$
  select s ->> 'status' from jsonb_array_elements(public.crm_v2_consent(pg_temp.code(p_label)) -> 'statuses') s
   where s ->> 'channel' = p_channel and s ->> 'purpose' = p_purpose $$;
create function pg_temp.allowed(p_label text, p_channel text, p_purpose text) returns boolean language sql as $$
  select (s ->> 'allowed')::boolean from jsonb_array_elements(public.crm_v2_consent(pg_temp.code(p_label)) -> 'statuses') s
   where s ->> 'channel' = p_channel and s ->> 'purpose' = p_purpose $$;

-- Asha bought and visited (no consent from that); Kiran is on the do not contact list; Old Asha was merged
-- into Asha.
do $$
declare t uuid := pg_temp.fid('tenant'); a uuid; k uuid; om uuid;
begin
  a := customer.find_or_create_client(t, '9820053401', 'Zzq Asha Shah', 'walkin', now() - interval '30 days');
  k := customer.find_or_create_client(t, '9820053402', 'Zzq Kiran Rao', 'walkin', now() - interval '30 days');
  om := customer.find_or_create_client(t, '9820053403', 'Zzq Asha Old', 'walkin', now() - interval '60 days');
  update customer.clients set franchise_group_id = pg_temp.fid('mumbai') where id in (a, k, om);
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, branch_id, outcome)
  values (t, a, now() - interval '10 days', 'walk_in', 'in_person', 'purchase', 'walkin', pg_temp.fid('bandra'), 'Bought earrings');
  update customer.clients set do_not_call = true, archive_reason = 'do_not_contact', archived_at = now() where id = k;
  insert into fx values ('asha', a), ('kiran', k), ('old_asha', om);
end $$;
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
values (pg_temp.fid('crm_profile'), pg_temp.fid('tenant'), 'crm.version_two', 'grant');

-- Nothing is reachable except through CRM V2.
select ok(not has_table_privilege('authenticated', 'customer.marketing_consents', 'SELECT'), 'consent history is not readable directly');
select ok(not has_table_privilege('authenticated', 'customer.marketing_consents', 'INSERT'), '... nor writable directly');
select ok(not has_function_privilege('authenticated', 'customer.marketing_allowed(uuid,text,text)', 'EXECUTE'), 'the allowed check is internal');
select ok(not has_function_privilege('anon', 'public.crm_v2_record_consent(text,text[],text[],text,text,timestamptz,text)', 'EXECUTE'), 'anon cannot record consent');
select ok(not has_function_privilege('anon', 'public.crm_v2_consent(text,integer)', 'EXECUTE'), 'anon cannot read consent');

select pg_temp.sign_in('crm');
-- Not asked is never yes, even after a purchase.
select is(jsonb_array_length(public.crm_v2_consent(pg_temp.code('asha')) -> 'statuses'), 12, 'every channel and purpose is listed');
select is((select count(*)::int from jsonb_array_elements(public.crm_v2_consent(pg_temp.code('asha')) -> 'statuses') s where s ->> 'status' = 'not_asked'), 12,
  'a customer who bought but was never asked is Not asked everywhere');
select is((select count(*)::int from jsonb_array_elements(public.crm_v2_consent(pg_temp.code('asha')) -> 'statuses') s where (s ->> 'allowed')::boolean), 0, '... and allowed nowhere');
select ok(not customer.marketing_allowed(pg_temp.fid('asha'), 'whatsapp', 'offers'), '... the internal check agrees');

-- Agrees to WhatsApp and SMS for offers and greetings, in the store.
select is(jsonb_array_length(public.crm_v2_record_consent(pg_temp.code('asha'), array['whatsapp', 'sms', 'whatsapp'], array['offers', 'greetings'], 'opted_in', 'in_person') -> 'history'), 4,
  'one decision for two channels and two purposes records four rows (duplicates ignored)');
select is(pg_temp.status('asha', 'whatsapp', 'offers'), 'opted_in', 'WhatsApp offers: agreed');
select ok(pg_temp.allowed('asha', 'sms', 'greetings'), 'SMS greetings: allowed');
select is(pg_temp.status('asha', 'call', 'offers'), 'not_asked', 'a channel not chosen stays Not asked');
select is(pg_temp.status('asha', 'whatsapp', 'events'), 'not_asked', 'a purpose not chosen stays Not asked');
select ok(customer.marketing_allowed(pg_temp.fid('asha'), 'whatsapp', 'offers'), 'the internal check says yes');
select is((select count(*)::int from audit_logs where action = 'crm_v2_consent_recorded' and actor_user_id = pg_temp.fid('crm_profile')), 1, 'one audit row for the decision');
select is((select new_value ->> 'rows' from audit_logs where action = 'crm_v2_consent_recorded' limit 1), '4', '... saying how many rows it recorded');
select is((select count(distinct batch_id)::int from customer.marketing_consents where client_id = pg_temp.fid('asha')), 1, '... all in one batch');
select is((select branch_id from customer.marketing_consents where client_id = pg_temp.fid('asha') limit 1), pg_temp.fid('bandra'), 'the recorder''s branch is kept');

-- Later she opts out of WhatsApp offers on the phone: the latest decision wins, the history keeps both.
select lives_ok($$ select public.crm_v2_record_consent(pg_temp.code('asha'), array['whatsapp'], array['offers'], 'opted_out', 'phone_call', null, 'Asked to stop offers') $$,
  'an opt-out is recorded');
select is(pg_temp.status('asha', 'whatsapp', 'offers'), 'opted_out', 'WhatsApp offers: opted out');
select ok(not customer.marketing_allowed(pg_temp.fid('asha'), 'whatsapp', 'offers'), '... no longer allowed');
select ok(pg_temp.allowed('asha', 'whatsapp', 'greetings'), 'WhatsApp greetings: still allowed');
select is((public.crm_v2_consent(pg_temp.code('asha')) ->> 'history_total')::int, 5, 'the history keeps every decision');
select is((public.crm_v2_consent(pg_temp.code('asha')) -> 'history' -> 0 ->> 'note'), 'Asked to stop offers', '... newest first, with its note');

-- A decision dated earlier than the latest one does not override it.
select lives_ok($$ select public.crm_v2_record_consent(pg_temp.code('asha'), array['whatsapp'], array['offers'], 'opted_in', 'signed_form', now() - interval '20 days') $$,
  'an older signed form can be recorded late');
select is(pg_temp.status('asha', 'whatsapp', 'offers'), 'opted_out', '... but the newer opt-out still stands');

-- Validation.
select throws_ok($$ select public.crm_v2_record_consent(pg_temp.code('asha'), array['fax'], array['offers'], 'opted_in', 'in_person') $$, '22023', 'Choose at least one channel', 'an unknown channel is refused');
select throws_ok($$ select public.crm_v2_record_consent(pg_temp.code('asha'), array['sms'], '{}', 'opted_in', 'in_person') $$, '22023', 'Choose at least one kind of message', 'a purpose is required');
select throws_ok($$ select public.crm_v2_record_consent(pg_temp.code('asha'), array['sms'], array['offers'], 'maybe', 'in_person') $$, '22023', null, 'agreed or opted out only');
select throws_ok($$ select public.crm_v2_record_consent(pg_temp.code('asha'), array['sms'], array['offers'], 'opted_in', 'assumed') $$, '22023', 'Choose how the customer told us', 'consent cannot be assumed');
select throws_ok($$ select public.crm_v2_record_consent(pg_temp.code('asha'), array['sms'], array['offers'], 'opted_in', 'other', null, '  ') $$, '22023', 'Say how the customer told us', '"Other" needs a note');
select throws_ok($$ select public.crm_v2_record_consent(pg_temp.code('asha'), array['sms'], array['offers'], 'opted_in', 'in_person', now() + interval '2 days') $$, '22023', null, 'a future date is refused');
select throws_ok($$ update customer.marketing_consents set status = 'opted_in' $$, '42501', null, 'history cannot be edited, even by the table owner');

-- Do not contact: never allowed, whatever was recorded.
select lives_ok($$ select public.crm_v2_record_consent(pg_temp.code('kiran'), array['whatsapp'], array['offers'], 'opted_in', 'in_person') $$, 'a decision can be recorded for a do-not-contact customer');
select ok((public.crm_v2_consent(pg_temp.code('kiran')) ->> 'do_not_contact')::boolean and not pg_temp.allowed('kiran', 'whatsapp', 'offers'),
  '... but they stay not allowed while they are on the do not contact list');

-- Merged: the merged record's decisions are read with the customer it went into; the old code points there.
update customer.clients set merged_into_client_id = pg_temp.fid('asha') where id = pg_temp.fid('old_asha');
insert into customer.marketing_consents (tenant_id, client_id, channel, purpose, status, method, effective_at, batch_id)
values (pg_temp.fid('tenant'), pg_temp.fid('old_asha'), 'email', 'events', 'opted_in', 'online_form', now() - interval '1 day', gen_random_uuid());
select is(pg_temp.status('asha', 'email', 'events'), 'opted_in', 'a merged record''s decision counts for the customer it went into');
select is(public.crm_v2_consent(pg_temp.code('old_asha')) ->> 'merged_into', pg_temp.code('asha'), 'the merged code points to that customer');
select ok(not customer.marketing_allowed(pg_temp.fid('old_asha'), 'email', 'events'), 'a merged record itself is never an audience member');

-- A customer kept by the import cleanup because of their decision.
select ok(not customer.client_is_empty(pg_temp.fid('kiran')), 'a customer with a consent decision is not removed as empty');

-- Without CRM V2, or in another tenant.
select pg_temp.sign_in('sales');
select throws_ok($$ select public.crm_v2_consent(pg_temp.code('asha')) $$, '42501', 'You cannot open CRM V2', 'without CRM V2 nothing is read');
select pg_temp.sign_in('outsider');
select throws_ok($$ select public.crm_v2_record_consent(pg_temp.code('asha'), array['sms'], array['offers'], 'opted_out', 'in_person') $$, 'P0002', null,
  'another tenant''s Super Admin cannot find the customer');

select * from finish();
rollback;
