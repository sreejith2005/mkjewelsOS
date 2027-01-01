-- 0648: one opening of a client profile: both halves, counted once, masked, and no field unknown to the page (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; x uuid; y uuid; m uuid; i uuid; h uuid; f record; p record;
begin
  insert into tenants(name, slug) values ('0648 test', 'customer-0648') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK648');
  insert into branches(tenant_id, name, code) values (t, '0648 Store', 'S0648') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0648') returning id into d;
  for p in select * from (values ('boss', 'super_admin'), ('plain', 'admin')) v(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0648@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0648 ' || p.name, 'E0648-' || p.name, p.name || '-0648@test.local', p.role::user_role, 'active', 'active', true) returning id into x;
    insert into fx values (p.name, v_auth), (p.name || '_profile', x);
  end loop;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  select (select id from fx where label = 'plain_profile'), t, k, 'deny' from unnest(array['customers.view_sensitive']) k;
  x := customer.find_or_create_client(t, '9820064801', 'Zqp Main Name', 'walkin', '2026-01-05T06:00:00Z', array['9820064802']);
  y := customer.find_or_create_client(t, '9820064803', 'Zqp Family Member', 'walkin', '2026-01-06T06:00:00Z');
  m := customer.find_or_create_client(t, '9820064804', 'Zqp Same Person', 'walkin', '2026-01-07T06:00:00Z');
  insert into fx values ('client', x), ('member', y), ('same', m), ('sparse', customer.find_or_create_client(t, '9820064805', 'Zqp Sparse', 'walkin', '2026-01-08T06:00:00Z'));
  insert into customer.client_phones (tenant_id, client_id, phone, kind, source, is_valid) values (t, x, '919820064806', 'other', 'walkin', true), (t, x, '919820064807', 'billing', 'walkin', false);
  perform customer.add_client_name(x, 'Zqp Other Name', 'runo', '2025-05-01T06:00:00Z');
  insert into customer.client_identifiers (tenant_id, client_id, id_type, value, source) values (t, x, 'zoho_id', 'ZQP-ID-7', 'walkin'), (t, x, 'email', 'zqp@example.test', 'walkin');
  -- Every field of the catalogue that a sheet can answer, twice, and one the catalogue has never heard of.
  for f in select key, data_type from customer.field_catalog where kind = 'answer' or key in ('email', 'gender', 'dob', 'anniversary', 'marital_status', 'community', 'occupation', 'city', 'locality', 'district', 'state', 'country', 'pincode',
             'address', 'beverage', 'sugar', 'snack', 'communication_preference', 'marketing_message', 'acquisition_source') union all select 'zqp_new_field', 'text' loop
    perform customer.set_field_value(x, f.key, case when f.data_type = 'date' then '2024-03-04' else 'zqp ' || f.key || ' old' end, 'runo', '2025-02-03T06:00:00Z');
    perform customer.set_field_value(x, f.key, case when f.data_type = 'date' then '2025-06-07' when f.key = 'pincode' then '400050' else 'zqp ' || f.key || ' now' end, 'walkin', '2026-02-03T06:00:00Z');
  end loop;
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, branch_id, outcome) values (t, x, '2026-02-04T06:00:00Z', 'walk_in', 'inbound', 'visit', 'walkin', b, 'Zqp outcome') returning id into i;
  insert into customer.interaction_products (tenant_id, interaction_id, client_id, product_code, product_category, interest) values (t, i, x, 'ZQP-TAG-1', 'Zqp Necklace', 'seen');
  insert into customer.interactions (tenant_id, client_id, occurred_at, channel, direction, purpose, source, branch_id, outcome) values (t, x, '2026-02-05T06:00:00Z', 'software', 'inbound', 'purchase', 'walkin', b, 'Zqp bought');
  insert into customer.follow_ups (tenant_id, client_id, kind, due_at, reason, origin_interaction_id, assigned_to_user_id) values (t, x, 'hot', '2030-01-02T06:00:00Z', 'Zqp call back', i, (select id from fx where label = 'boss_profile'));
  insert into customer.follow_ups (tenant_id, client_id, kind, due_at, reason, status, closed_at, closed_by_interaction_id) values (t, x, 'cold', '2026-01-02T06:00:00Z', 'Zqp done one', 'done', '2026-01-03T06:00:00Z', i);
  insert into customer.appointments (tenant_id, client_id, type, scheduled_at, status, branch_id, origin_interaction_id, visit_interaction_id) values (t, x, 'store', '2026-03-04T06:00:00Z', 'visited', b, i, i);
  insert into customer.identity_review (tenant_id, reason, client_a, client_b, status) values (t, 'possible_same_person', x, m, 'open');
  insert into customer.ingest_rows (tenant_id, source, row_key, sheet_row, payload, fingerprint, status, client_id, received_at) values (t, 'runo', 'zqp-1', 412, '{"A": "b"}', 'zqp', 'applied', x, now());
  select household_id into h from customer.clients where id = x;
  update customer.clients set household_id = h where id = y;
  update customer.clients set referred_by_client_id = y, referral_relation = 'Zqp cousin', segment = 'buyer', buyer_marks = array['Zqp buyer sheet'], first_purchase_at = '2026-02-05T06:00:00Z', last_purchase_at = '2026-02-06T06:00:00Z',
         last_contacted_at = '2026-02-07T06:00:00Z', last_attempt_at = '2026-02-08T06:00:00Z', first_origin = 'Zqp origin', do_not_call = true, data_problems = '{wrong_number}', data_review = 'main', data_reviewed_by = (select id from fx where label = 'boss_profile'),
         data_reviewed_at = '2026-02-09T06:00:00Z', franchise_group_id = (select id from franchise_groups where code = 'MK648') where id = x;
  insert into customer.verifications (tenant_id, client_id, phone, outcome, fields, method, verified_by, verified_at, note) values (t, x, '919820064801', 'confirmed', '{name,phone}', 'employee', (select id from fx where label = 'boss_profile'), '2026-02-10T06:00:00Z', 'Zqp check note');
end $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- Every key the page gets, with [] for a list and * for a map with field keys. When this fails because a field was added:
-- add it to the list, to apps/web/src/features/crmV2/clientProfile.fixture.json, and show it on the page
-- (clientProfile.test.tsx walks the fixture and says what is missing).
create function pg_temp.paths(j jsonb, p text default '') returns setof text language plpgsql as $$
declare k text; v jsonb;
begin
  if jsonb_typeof(j) = 'array' then for v in select x from jsonb_array_elements(j) x loop return query select * from pg_temp.paths(v, p || '[]'); end loop;
  elsif jsonb_typeof(j) = 'object' then
    for k, v in select * from jsonb_each(j) loop return query select * from pg_temp.paths(v, p || '.' || case when p in ('.record.standards', '.record.field_sources', '.record.client.std_values', '.record.client.std_codes', '.record.client.std_status') then '*' else k end); end loop;
  else return next p; end if;
end $$;
select pg_temp.sign_in('boss');
create function pg_temp.code(p text) returns text language sql as $$ select client_code from customer.clients where id = (select id from fx where label = p) $$;
-- What people decide (0649): one value removed, one confirmed, a wrong name and a wrong number removed.
select customer.add_client_name((select id from fx where label = 'client'), 'Zqp Wrong Name', 'runo', '2025-04-01T06:00:00Z');
create temp table decided as select public.customer_save_edits(pg_temp.code('client'), 0, '[{"type": "remove_value", "key": "feedback", "values": ["zqp feedback old"]}, {"type": "final", "key": "testimonial"},
  {"type": "remove_name", "value": "Zqp Wrong Name"}, {"type": "remove_phone", "phone": "9820064807"}]', 'Zqp told us');
create temp table got as select public.customer_client_profile(pg_temp.code('client')) j;
-- dump
select results_eq($$ select distinct p from got, pg_temp.paths(j) p order by 1 $$, $$ select btrim(x) from regexp_split_to_table($contract$
.overview.branches[] .overview.categories[].bought .overview.categories[].category .overview.categories[].seen .overview.client.archive_reason
.overview.client.archived .overview.client.city .overview.client.client_code .overview.client.communication_preference .overview.client.customer_type
.overview.client.do_not_call .overview.client.first_seen_at .overview.client.franchise .overview.client.has_anniversary .overview.client.has_birthday
.overview.client.id .overview.client.last_contacted_at .overview.client.lifecycle_stage .overview.client.locality .overview.client.name
.overview.client.original_source .overview.client.phones[].kind .overview.client.phones[].phone .overview.client.pincode .overview.client.segment
.overview.client.state .overview.client.verify_status .overview.journey.branches_visited .overview.journey.counts.call
.overview.journey.counts.message .overview.journey.counts.other .overview.journey.counts.purchase .overview.journey.counts.visit
.overview.journey.first_interaction_at .overview.journey.follow_ups .overview.journey.last_purchase_at .overview.journey.latest_interaction_at
.overview.journey.open_follow_ups .overview.journey.total .overview.latest_purchase.branch .overview.latest_purchase.interaction_code
.overview.latest_purchase.occurred_at .overview.latest_purchase.outcome .overview.next_follow_up.assigned_to .overview.next_follow_up.code
.overview.next_follow_up.due_at .overview.next_follow_up.kind .overview.next_follow_up.reason .overview.provenance.basis .overview.provenance.label .overview.provenance.others[] .overview.provenance.said_by
.overview.provenance.says_how .overview.provenance.source .overview.provenance.written .overview.provenance.sheets[].contacts
.overview.provenance.sheets[].file .overview.provenance.sheets[].first .overview.provenance.sheets[].first_at .overview.provenance.sheets[].label
.overview.provenance.sheets[].last_at .overview.provenance.sheets[].read_at .overview.provenance.sheets[].row_numbers[]
.overview.provenance.sheets[].rows .overview.provenance.sheets[].rows_gone .overview.provenance.sheets[].source .overview.provenance.sheets[].tab
.overview.provenance.sheets[].written[] .overview.recent_visit.branch
.overview.recent_visit.interaction_code .overview.recent_visit.occurred_at .overview.recent_visit.outcome .overview.sources.conversion_branch
.overview.sources.first_capture_at .overview.sources.latest_channel .overview.sources.latest_source .overview.sources.original_source
.record.answers[].field_key .record.answers[].has_column .record.answers[].is_current .record.answers[].label .record.answers[].needs_review
.record.answers[].observed_at .record.answers[].source .record.answers[].source_label .record.answers[].value .record.appointments[].branch
.record.appointments[].code .record.appointments[].origin_interaction_code .record.appointments[].scheduled_at .record.appointments[].status
.record.appointments[].type .record.appointments[].visit_interaction_code .record.archive_reason .record.archived .record.can_review_data
.record.client.address .record.client.anniversary .record.client.anniversary_year_known .record.client.archive_reason .record.client.archived_at
.record.client.archived_by .record.client.beverage .record.client.book .record.client.buyer_marks[] .record.client.city .record.client.client_code
.record.client.communication_preference .record.client.community .record.client.country .record.client.created_at .record.client.data_problems[]
.record.client.data_review .record.client.data_reviewed_at .record.client.data_reviewed_by .record.client.district .record.client.do_not_call
.record.client.dob .record.client.dob_status .record.client.dob_year_known .record.client.email .record.client.first_origin
.record.client.first_purchase_at .record.client.first_seen_at .record.client.first_source .record.client.franchise_group_id .record.client.gender
.record.client.household_id .record.client.id .record.client.interaction_count .record.client.last_attempt_at .record.client.last_contacted_at
.record.client.last_purchase_at .record.client.lifecycle_stage .record.client.locality .record.client.marital_status .record.client.marketing_message
.record.client.merged_into_client_id .record.client.occupation .record.client.pincode .record.client.primary_name .record.client.referral_code
.record.client.referral_relation .record.client.referred_by_client_id .record.client.segment .record.client.snack .record.client.source_row
.record.client.state .record.client.std_status.* .record.client.std_values.* .record.client.std_values.*[]
.record.client.successful_interaction_count .record.client.sugar .record.client.updated_at .record.client.verified_at
.record.client.verified_phones[] .record.client.verify_status .record.client.wrong_phones[] .record.data_problems[] .record.data_review
.record.data_reviewed_at .record.data_reviewed_by .record.decisions.final[].at .record.decisions.final[].by .record.decisions.final[].field_key
.record.decisions.final[].id .record.decisions.final[].kind .record.decisions.final[].reason .record.decisions.final[].value
.record.decisions.hidden[].arrived_later .record.decisions.hidden[].at .record.decisions.hidden[].by .record.decisions.hidden[].decision
.record.decisions.hidden[].field_key .record.decisions.hidden[].how .record.decisions.hidden[].kind .record.decisions.hidden[].label
.record.decisions.hidden[].observed_at .record.decisions.hidden[].reason .record.decisions.hidden[].source_label .record.decisions.hidden[].value
.record.decisions.version .record.family.household_code .record.family.main_client_id .record.family.members[].client_code
.record.family.members[].client_id .record.family.members[].name .record.field_sources.*.observed_at .record.field_sources.*.source
.record.field_sources.*.value .record.follow_ups[].assigned_to .record.follow_ups[].closed_at .record.follow_ups[].closed_by_interaction_code
.record.follow_ups[].code .record.follow_ups[].due_at .record.follow_ups[].kind .record.follow_ups[].origin_interaction_code
.record.follow_ups[].reason .record.follow_ups[].status .record.franchise .record.identifiers[].source .record.identifiers[].type
.record.identifiers[].value .record.names[].first_seen_at .record.names[].last_seen_at .record.names[].name .record.names[].source
.record.needs_review_count .record.phones[].first_seen_at .record.phones[].is_valid .record.phones[].kind .record.phones[].phone
.record.phones[].source .record.possibly_same_as[].client_code .record.possibly_same_as[].name .record.products[].category .record.products[].code
.record.products[].interaction_code .record.products[].interest .record.products[].occurred_at .record.referred_by.client_code
.record.referred_by.client_id .record.referred_by.name .record.referred_by.referral_code .record.sheet_rows[].label .record.sheet_rows[].rows
.record.sheet_rows[].source .record.standards.*.code .record.standards.*.readings[].method .record.standards.*.readings[].observed_at
.record.standards.*.readings[].raw .record.standards.*.readings[].source .record.standards.*.readings[].status .record.standards.*.readings[].value
.record.standards.*.status .record.standards.*.value .record.standards.*.value[] .record.tags[] .record.verification.can_verify
.record.verification.evidence[].at .record.verification.evidence[].by .record.verification.evidence[].can_withdraw
.record.verification.evidence[].fields[] .record.verification.evidence[].id .record.verification.evidence[].method
.record.verification.evidence[].note .record.verification.evidence[].outcome .record.verification.evidence[].phone
.record.verification.evidence[].source_label .record.verification.evidence[].withdrawn_at .record.verification.evidence[].withdrawn_reason
.record.verification.evidence_total .record.verification.phones[].at .record.verification.phones[].method .record.verification.phones[].outcome
.record.verification.phones[].phone .record.verification.status .record.verification.verified_at .record.verification.verified_phones[]
.record.verification.wrong_phones[]
$contract$, '\s+') x where x <> '' order by 1 $$, 'the page knows every key');
select is((select j -> 'overview' from got), public.crm_v1_client_360(pg_temp.code('client')), 'the first half is Client 360');
select is((select j -> 'record' from got), public.customer_get_client_page(pg_temp.code('client')), 'the second half is the whole record');
select ok((select (j #> '{record,answers}') @> '[{"field_key": "zqp_new_field", "value": "zqp zqp_new_field now", "is_current": true}]' from got), 'a field the catalogue has never heard of is there');
select is(public.customer_client_profile(pg_temp.code('sparse')) #>> '{record,client,primary_name}', 'Zqp Sparse', 'a client with only a name opens');
select is(customer.access_kind('customer_client_profile'), 'profile', 'an opening counts against the hourly limit');

-- Counted once, and stopped at the limit.
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) select id, (select tenant_id from user_profiles where id = fx.id), k, e from fx, (values ('customers.view_full_phone', 'deny'), ('crm.view', 'grant')) v(k, e) where label = 'plain_profile';
select pg_temp.sign_in('plain');
create function pg_temp.opened() returns integer language sql as $$ select coalesce(sum(n), 0)::int from customer.access_counts where kind = 'profile' and user_profile_id = (select id from fx where label = 'plain_profile') $$;
create temp table masked as select public.customer_client_profile(pg_temp.code('client')) j;
select is(pg_temp.opened(), 1, 'one opening is one');
create temp table again as select public.customer_client_profile(lower(pg_temp.code('client'))) j;
select is(pg_temp.opened(), 1, 'reading the same client again, as after a save, is the same opening');
create temp table another as select public.customer_client_profile(pg_temp.code('member')) j;
select is(pg_temp.opened(), 2, 'another client is another');
select ok((select j::text !~ '9198200648' from masked), 'no full number in either half without the permission');
select ok((select j #>> '{overview,client,phones,0,phone}' like '%4801' from masked), '... only the last digits');
select ok((select not (j #> '{record,client}') ? 'community' and not (j #> '{record,standards}') ? 'community' and not (j #> '{record,answers}') @> '[{"field_key": "community"}]' from masked), 'sensitive fields are not sent');
update customer.access_counts set n = 100 where kind = 'profile' and user_profile_id = (select id from fx where label = 'plain_profile');
select throws_ok($$ select public.customer_client_profile(pg_temp.code('sparse')) $$, '53400', null, 'and is stopped at the limit');
select throws_ok($$ select public.customer_client_profile(pg_temp.code('sparse')) $$, '53400', null, '... every time');
update customer.access_counts set n = 0 where user_profile_id = (select id from fx where label = 'plain_profile');

-- Merged, archived, unknown, and not allowed.
select pg_temp.sign_in('boss');
update customer.clients set merged_into_client_id = (select id from fx where label = 'client'), archived_at = now(), archive_reason = 'merged' where id = (select id from fx where label = 'same');
select is(public.customer_client_profile(pg_temp.code('same')), jsonb_build_object('merged_into', pg_temp.code('client')), 'a merged code answers where to go');
update customer.clients set archived_at = now(), archive_reason = 'do_not_contact' where id = (select id from fx where label = 'sparse');
select is(public.customer_client_profile(pg_temp.code('sparse')) #>> '{record,archive_reason}', 'do_not_contact', 'an archived client still opens');
select throws_ok($$ select public.customer_client_profile('MKC-1') $$, 'P0002', null, 'an unknown code is not found');
insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) select id, (select tenant_id from user_profiles where id = fx.id), 'crm.view', 'deny' from fx where label = 'plain_profile' on conflict (user_profile_id, permission_key) do update set effect = 'deny';
select pg_temp.sign_in('plain');
select throws_ok($$ select public.customer_client_profile(pg_temp.code('client')) $$, '42501', null, 'without CRM nobody opens it');
select ok(not has_function_privilege('anon', 'public.customer_client_profile(text)', 'execute') and not has_function_privilege('authenticated', 'public.customer_client_profile__unmasked(text)', 'execute'), 'only through the wrapper, only signed in');
select is(coalesce(current_setting('customer.crm', true), '') || coalesce(current_setting('customer.book', true), ''), '', 'the store on screen is left as it was');

select * from finish();
rollback;
