-- 0565: CRM V2 marketing analytics and CRM performance, from walk-in forms saved through the app's own submit (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(64);
select set_config('customer.book', 'v2', true);

create temp table fx(label text primary key, id uuid);
create temp table res(label text primary key, v jsonb);
do $$
declare t uuid; m uuid; a uuid; b uuid; b2 uuid; d uuid; d2 uuid; f uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0565 test', 'crm-v2-0565') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK564') returning id into m;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'MA564') returning id into a;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 564', 'S0565', m) returning id into b;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Ahmedabad 564', 'A0565', a) returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0565') returning id into d;
  insert into departments(tenant_id, branch_id, name, code) values (t, b2, 'Sales', 'E0565') returning id into d2;
  insert into fx values ('tenant', t), ('bandra', b), ('ahd', b2);
  for p in select * from (values ('crm1', 'crm', 1), ('crm2', 'crm', 1), ('crm_ahd', 'crm', 2), ('staff', 'staff', 1), ('super', 'super_admin', 1)) as x(name, role, store) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0565@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, case p.store when 1 then b else b2 end, case p.store when 1 then d else d2 end, '0565 ' || p.name, 'E0565-' || p.name, p.name || '-0565@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
  insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions, created_by, updated_by)
  values (t, 'Client walk-in 0565', 1, 'draft', true, '{"roles":["crm","manager","super_admin","admin"]}', v_id, v_id) returning id into f;
  insert into form_fields(form_template_id, field_key, field_name, field_type, sort_order, is_required, options) values
    (f, 'nm', 'Client name', 'text', 0, true, '[]'), (f, 'mob', 'Mobile', 'text', 1, true, '[]'), (f, 'at', 'Visit date', 'text', 2, false, '[]'),
    (f, 'st', 'Bought?', 'select', 3, true, '[{"value":"yes","label":"YES"},{"value":"no","label":"NO"},{"value":"order_placed","label":"ORDER PLACED"}]'),
    (f, 'src', 'Source', 'select', 4, false, '[{"value":"ig","label":"INSTAGRAM"},{"value":"gs","label":"Google Search"},{"value":"ex","label":"Existing Client"},{"value":"ref","label":"Reference"},{"value":"o","label":"Other"}]'),
    (f, 'src_o', 'Source other', 'text', 5, false, '[]'), (f, 'state', 'State', 'text', 6, false, '[]'), (f, 'city', 'City', 'text', 7, false, '[]'), (f, 'com', 'Community', 'text', 8, false, '[]'),
    (f, 'dob', 'Date of birth', 'date', 9, false, '[]'), (f, 'ann', 'Anniversary', 'date', 10, false, '[]'),
    (f, 'why', 'Reasons', 'checkbox', 11, false, '[{"value":"p","label":"Pricing Issue"},{"value":"d","label":"Want to see more designs, later"},{"value":"o","label":"Other"}]'), (f, 'why_o', 'Other reason', 'text', 12, false, '[]'),
    (f, 'seen', 'Seen', 'checkbox', 13, false, '[{"value":"n","label":"Diamond Necklace Set"},{"value":"r","label":"Rings Gold"},{"value":"e","label":"Diamond Earring"}]'),
    (f, 'got', 'Bought', 'checkbox', 14, false, '[{"value":"n","label":"Diamond Necklace Set"},{"value":"r","label":"Rings Gold"}]'),
    (f, 'ts', 'Testimonial', 'select', 15, false, '[{"value":"yes","label":"YES"},{"value":"no","label":"NO"},{"value":"not_interested","label":"NOT INTERESTED"}]'),
    (f, 'fb', 'Feedback form', 'select', 16, false, '[{"value":"yes","label":"YES"},{"value":"no","label":"NO"}]');
  insert into form_fields(form_template_id, field_key, field_name, field_type, sort_order, is_required, options, validation) values
    (f, 'refs', 'Referrals', 'repeat', 17, false, '[]', '{"repeat":{"countLabel":"How many","min":1,"max":10,"fields":[{"key":"name","label":"Name","type":"text"},{"key":"mobile","label":"Number","type":"phone"}]}}'),
    (f, 'fam', 'With the client', 'repeat', 18, false, '[]', '{"repeat":{"countLabel":"How many","min":0,"max":10,"fields":[{"key":"name","label":"Name","type":"text"},{"key":"relation","label":"Relation","type":"text"}]}}'),
    (f, 'tag', 'Tags seen', 'repeat', 19, false, '[]', '{"repeat":{"countLabel":"How many","min":1,"max":10,"allowNa":true,"fields":[{"key":"tag","label":"Tag","type":"text"}]}}'),
    (f, 'tagb', 'Tags bought', 'repeat', 20, false, '[]', '{"repeat":{"countLabel":"How many","min":1,"max":10,"fields":[{"key":"tag","label":"Tag","type":"text"}]}}');
  update form_templates set lifecycle = 'published', published_at = now() where id = f;
  insert into fx values ('form', f);
  insert into customer.crm_form_bindings (tenant_id, purpose, form_family_id, field_map)
  values (t, 'walkin', (select family_id from form_templates where id = f), '{"primary_name":"nm","primary_phone":"mob","event_date":"at","visit_status":"st","source_of_lead":"src","source_of_lead_other":"src_o","state":"state","city":"city","community":"com",
    "dob":"dob","anniversary":"ann","not_bought_reasons":"why","not_bought_other":"why_o","seen_categories":"seen","bought_categories":"got","engagement_testimonial":"ts","engagement_feedback_form":"fb","referrals":"refs","companions":"fam","seen_tags":"tag","bought_tags":"tagb"}');
end $$;
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fx(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fx(p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
-- A walk-in as the app saves it: registered, then the form submitted.
create function pg_temp.walk(p_label text, p_name text, p_phone text, p_days integer, p_hour integer, p_answers jsonb) returns void language plpgsql as $$
declare q jsonb; r jsonb;
begin
  q := crm_walkin_register(jsonb_build_object('branch_id', pg_temp.fx('bandra'), 'client_name', p_name, 'phone', p_phone, 'idempotency_key', gen_random_uuid()));
  if q ->> 'result' = 'needs_confirmation' then
    q := crm_walkin_register(jsonb_build_object('branch_id', pg_temp.fx('bandra'), 'client_name', p_name, 'phone', p_phone, 'idempotency_key', gen_random_uuid(), 'confirmation_key', q ->> 'confirmation_key'));
  end if;
  r := crm_walkin_submit((q #>> '{entry,id}')::uuid, pg_temp.fx('form'), p_answers || jsonb_build_object('nm', p_name, 'mob', p_phone,
         'at', to_char((customer.india_today() - p_days)::timestamp + make_interval(hours => p_hour), 'YYYY-MM-DD"T"HH24:MI')), gen_random_uuid());
  insert into res values (p_label, r);
end $$;
create function pg_temp.an(p jsonb default '{}') returns jsonb language sql as $$ select crm_v2_analytics('{"period":"all"}'::jsonb || p) $$;
create function pg_temp.n(p_key text, p jsonb default '{}') returns integer language sql as $$ select (crm_v2_analytics_drill('{"period":"all"}'::jsonb || p, p_key) ->> 'total')::integer $$;
create function pg_temp.row_of(p_an jsonb, p_dim text, p_key text) returns jsonb language sql as $$ select x from jsonb_array_elements(p_an #> array['dims', p_dim]) x where x ->> 'key' = p_key $$;
create function pg_temp.who(p_an jsonb, p_who text) returns jsonb language sql as $$ select x from jsonb_array_elements(p_an -> 'crms') x where x ->> 'key' = pg_temp.fx(p_who || '_profile')::text $$;

-- How values are named.
select is(customer.source_group('Google Search') || '|' || customer.source_group('reference') || '|' || customer.source_group('Existing Client') || '|' || customer.source_group('WALK-IN') || '|' || customer.source_group('Exhibition'),
          'Google|Referral|Existing Customer|Walk-in|Exhibition', 'sources go in the owner''s groups; any other keeps its name');
select is(customer.source_group('Other; Facebook ad') || '|' || customer.source_group('Other'), 'Facebook|Other', 'a written "Other" answer is what it says');
select is((select string_agg(customer.category_group(x), '|') from unnest(array['Diamond Necklace Earring', 'Diamond Earring', 'Rings Gold', 'Diamond Nosepin', 'Mangalsutra Gold', 'Watch Gold', 'Pendant Set Earring Gold']) x),
          'Necklace|Earrings|Rings|Nose Pins|Mangalsutra|Others|Pendants', 'categories go in the owner''s groups (an earring is not a ring)');

-- The visits. Asha (new, Instagram) buys; comes again two days later with crm2 and buys again.
select pg_temp.sign_in('crm1');
select pg_temp.walk('asha1', 'Zzq Asha', '9820056401', 5, 11, '{"st":"yes","src":"ig","state":"MAHARASHTRA","city":"mumbai","com":"Jain","dob":"1990-02-03","ann":"2015-12-01","seen":["n","r"],"got":["r"],"ts":"yes","fb":"yes",
  "refs":{"kind":"repeat","count":"2","rows":[{"name":"Zzq Rina","mobile":"9820056411"},{"name":"Zzq Tina","mobile":"9820056412"},{"name":"Removed","mobile":"9820056419"}]},
  "fam":{"kind":"repeat","count":"1","rows":[{"name":"Zzq Mother","relation":"Mother"}]},"tag":{"kind":"repeat","count":"2","rows":[{"tag":"gb-118"},{"tag":"RN-7"}]},"tagb":{"kind":"repeat","count":"1","rows":[{"tag":"RN-7"}]}}');
select pg_temp.walk('bina', 'Zzq Bina', '9820056402', 4, 12, '{"st":"no","src":"gs","state":"Gujarat","city":"Surat","com":"Hindu","why":["p","d","o"],"why_o":"wants loan","seen":["n"],"ts":"no","fb":"yes","tag":{"kind":"repeat","count":"NA","rows":[]}}');
select pg_temp.sign_in('crm2');
select pg_temp.walk('chitra', 'Zzq Chitra', '9820056403', 3, 13, '{"st":"no","src":"ex","state":"Maharashtra","city":"Pune","com":"jain","why":["p"],"seen":["r","e"],"ts":"not_interested"}');
select pg_temp.walk('asha2', 'Zzq Asha', '9820056401', 3, 16, '{"st":"yes","src":"ex","state":"Maharashtra","city":"Mumbai","com":"Jain","dob":"1990-02-03","ann":"2015-12-01","seen":["r"],"got":["r"],"ts":"yes"}');
select pg_temp.walk('devi', 'Zzq Devi', '9820056404', 1, 10, '{"st":"order_placed","src":"o","src_o":"Facebook ad","state":"Maharashtra","city":"Mumbai"}');
-- Rina, one of Asha's referrals, comes and leaves without buying.
select pg_temp.walk('rina', 'Zzq Rina', '9820056411', 0, 9, '{"st":"no","src":"ref","state":"Maharashtra","city":"Mumbai","why":["d"],"seen":["n"]}');
select is((select count(*)::int from res where v ->> 'result' = 'completed'), 6, 'six walk-ins are saved through the app''s own submit');

select results_eq($$ select f.source, f.reasons, f.seen, f.bought, f.tags_seen, f.birthday_new, f.anniversary_new, f.companions from customer.visit_facts f join customer.interactions_all i on i.id = f.interaction_id
                      where i.interaction_code = (select v ->> 'interaction_code' from res where label = 'asha1') $$,
  $$ values ('Instagram', '{}'::text[], array['Diamond Necklace Set', 'Rings Gold'], array['Rings Gold'], array['GB-118', 'RN-7'], true, true, 1) $$,
  'the form''s answers are kept with the visit: a category both seen and bought is in both');
select is((select reasons from customer.visit_facts f join customer.interactions_all i on i.id = f.interaction_id where i.interaction_code = (select v ->> 'interaction_code' from res where label = 'bina')),
          array['Pricing Issue', 'Want To See More Designs, Later', 'Wants Loan'], 'each reason once, a comma inside one does not split it, and the written "Other" replaces "Other"');
select ok((select not birthday_new and not anniversary_new from customer.visit_facts f join customer.interactions_all i on i.id = f.interaction_id where i.interaction_code = (select v ->> 'interaction_code' from res where label = 'asha2')),
          'dates the form already knew are not counted as collected again');

insert into res values ('a', pg_temp.an());
create function pg_temp.a() returns jsonb language sql as $$ select v from res where label = 'a' $$;
-- Walk-ins and people.
select is(pg_temp.a() #>> '{totals,walkins}', '6', 'six walk-ins');
select is(pg_temp.a() #>> '{totals,clients}', '5', '... by five people');
select is(pg_temp.a() #>> '{totals,came_again}', '1', '... one of them twice');
select ok(pg_temp.a() #>> '{totals,sales}' = '2' and pg_temp.a() #>> '{totals,buyers}' = '1', 'two purchases by one buyer');
select is(pg_temp.a() #>> '{totals,non_buyers}', '3', 'three left without buying (an order placed is neither)');
select ok(pg_temp.a() #>> '{totals,new_clients}' = '4' and pg_temp.a() #>> '{totals,existing_clients}' = '1', 'a client the form calls existing is not new, even on their first visit in CRM V2');
select ok(pg_temp.a() #>> '{totals,nbd_buyers}' = '1' and pg_temp.a() #>> '{totals,nbd_non_buyers}' = '2' and pg_temp.a() #>> '{totals,ncrr_buyers}' = '0' and pg_temp.a() #>> '{totals,ncrr_non_buyers}' = '1', 'NBD and NCRR, buyers and non-buyers');
select ok(pg_temp.a() #>> '{totals,new_buyers}' = '1' and pg_temp.a() #>> '{totals,repeat_buyers}' = '0', 'a first purchase in the period is a new buyer');
select ok(pg_temp.an(jsonb_build_object('period', 'custom', 'from', customer.india_today() - 3, 'to', customer.india_today() - 3)) @> '{"totals":{"walkins":2,"new_clients":0,"existing_clients":2,"new_buyers":0,"repeat_buyers":1}}',
          'on the day of her second purchase the same client is existing, and a repeat buyer');
select is(pg_temp.a() #>> '{totals,without_details}', '0', 'every visit has its form''s details');
select ok(crm_dashboard('{"period":"all"}') @> '{"totals":{"walkins":6,"unique_clients":5,"new_clients":4,"repeat_clients":1}}', 'the dashboard''s own totals agree');

-- Clients and leads on record: the five, and Tina is only a name in a form.
select ok(pg_temp.a() @> '{"database":{"clients":5,"buyers":1,"non_buyers":4,"leads":5,"leads_converted":1,"leads_open":4}}', 'clients on record, buyers, and leads converted');

-- Places, sources, community.
select ok(pg_temp.row_of(pg_temp.a(), 'state', 'MAHARASHTRA') @> '{"walkins":5,"clients":4,"buyers":1,"non_buyers":2}', 'one row per state however it was typed');
select ok(pg_temp.row_of(pg_temp.a(), 'zone', 'OTHER') @> '{"label":"Other states","walkins":1,"non_buyers":1}', 'Maharashtra against other states');
select ok(pg_temp.row_of(pg_temp.a(), 'city', 'MUMBAI') @> '{"label":"Mumbai","walkins":4,"clients":3,"leads":3,"leads_converted":1}', 'a city''s walk-ins, people and leads');
select ok(pg_temp.row_of(pg_temp.a(), 'community', 'JAIN') @> '{"clients":2,"buyers":1,"non_buyers":1,"clients_total":2}', 'community as recorded');
select ok(pg_temp.row_of(pg_temp.a(), 'source', 'INSTAGRAM') @> '{"walkins":1,"buyers":1,"leads":1,"leads_converted":1}' and pg_temp.row_of(pg_temp.a(), 'source', 'FACEBOOK') @> '{"walkins":1,"buyers":0}', 'each visit counts for the source on its form');

-- Why people left.
select is(pg_temp.a() -> 'reasons' -> 0, '{"label":"Pricing Issue","clients":2,"new_clients":1}'::jsonb, 'the main reason, by people');
select ok(pg_temp.a() -> 'reasons_by' @> '[{"reason":"Pricing Issue","dim":"city","label":"Surat","clients":1},{"reason":"Pricing Issue","dim":"source","label":"Google","clients":1},{"reason":"Pricing Issue","dim":"category","label":"Earrings","clients":1}]',
          'reasons by city, source and category');
select is(pg_temp.a() ->> 'reasons_missing', '0', 'every non-buyer gave a reason');

-- Demand.
select ok(pg_temp.a() -> 'categories' @> '[{"label":"Necklace","viewed":3,"bought":0},{"label":"Rings","viewed":2,"bought":1},{"label":"Earrings","viewed":1,"bought":0}]', 'people who saw and bought each category');
select ok(pg_temp.a() -> 'products' @> '[{"label":"RN-7","viewed":1,"bought":1},{"label":"GB-118","viewed":1,"bought":0}]' and pg_temp.a() ->> 'products_total' = '2', 'and each tag');

-- Referrals: two in the form; Add Referrals repeats one and adds one.
select ok(pg_temp.a() -> 'referrals' @> '{"givers":1,"received":2,"came":1,"bought":0}', 'referrals written in the form, one of whom came');
select pg_temp.sign_in('super');
select is(crm_add_referrals(jsonb_build_object('branch_id', pg_temp.fx('bandra'), 'crm_user_id', pg_temp.fx('crm2_profile'), 'giver_client_code', (select v ->> 'client_code' from res where label = 'asha1'),
            'rows', '[{"name":"Zzq Rina","phone":"9820056411"},{"name":"Zzq Uma","phone":"9820056413"}]'::jsonb)) ->> 'added', '2', 'Add Referrals takes both');
select pg_temp.sign_in('crm1');
update res set v = pg_temp.an() where label = 'a';
select ok(pg_temp.a() -> 'referrals' @> '{"givers":1,"received":3}', 'the same person given twice is one referral');
select is(pg_temp.a() #>> '{referrals,top,0,given}', '3', 'the top giver');
select ok(pg_temp.row_of(pg_temp.a(), 'source', 'REFERRAL') @> '{"walkins":1,"leads":2}', 'a referred person is a lead before they come');
select pg_temp.walk('uma', 'Zzq Uma', '9820056413', 0, 10, '{"st":"yes","src":"ref","got":["n"]}');
update res set v = pg_temp.an() where label = 'a';
select ok(pg_temp.a() @> '{"totals":{"nbd_buyers":2}}' and pg_temp.a() -> 'referrals' @> '{"came":2,"bought":1,"sales":1}', 'a referral''s first visit is a new client, and their purchase is a referral''s');

-- CRM performance.
select ok(pg_temp.who(pg_temp.a(), 'crm1') @> '{"walkins":3,"clients":3,"new_clients":3,"buyers":2,"non_buyers":1,"birthday":1,"anniversary":1,"testimonial":1,"feedback_form":2,"referrals":2,"referral_givers":1,"companions":1}',
          'each CRM''s clients, new clients, dates, testimonials, feedback forms and referrals');
select ok(pg_temp.who(pg_temp.a(), 'crm2') @> '{"walkins":4,"clients":4,"new_clients":2,"buyers":1,"birthday":0,"anniversary":0,"testimonial":1,"feedback_form":0,"referrals":1}',
          '... "not interested" is not a testimonial, and a client another CRM brought in is not new');

-- Filters change everything, alone and together.
select ok(pg_temp.an('{"cities":["MUMBAI"]}') @> '{"totals":{"walkins":4,"clients":3}}', 'one city');
select ok(pg_temp.an('{"cities":["MUMBAI","SURAT"]}') @> '{"totals":{"walkins":5,"clients":4},"database":{"clients":4}}', 'two cities');
select ok(pg_temp.an('{"sources":["INSTAGRAM"]}') #>> '{totals,walkins}' = '1' and pg_temp.an('{"communities":["JAIN"],"reasons":["Pricing Issue"]}') #>> '{totals,clients}' = '1', 'source; community with a reason');
select ok(pg_temp.an(jsonb_build_object('crms', jsonb_build_array(pg_temp.fx('crm1_profile')))) @> '{"totals":{"walkins":3}}' and jsonb_array_length(pg_temp.an(jsonb_build_object('crms', jsonb_build_array(pg_temp.fx('crm1_profile')))) -> 'crms') = 1, 'one CRM''s performance alone');
select ok(pg_temp.an(jsonb_build_object('crm', pg_temp.fx('crm1_profile'))) -> 'totals' = pg_temp.an(jsonb_build_object('crms', jsonb_build_array(pg_temp.fx('crm1_profile')))) -> 'totals', 'one CRM chosen either way counts the same');
select ok(pg_temp.an('{"client_type":"existing"}') @> '{"totals":{"clients":1,"new_clients":0,"existing_clients":1}}' and pg_temp.an('{"client_type":"new"}') @> '{"totals":{"existing_clients":0,"new_clients":5}}', 'NBD or NCRR only');
select ok(pg_temp.an('{"buyer":"buyer"}') @> '{"totals":{"buyers":2,"non_buyers":0,"clients":2}}' and pg_temp.an('{"buyer":"non_buyer"}') @> '{"totals":{"buyers":0,"non_buyers":3}}', 'buyers or non-buyers only');
select is(pg_temp.an('{"buyer_type":"repeat"}') #>> '{totals,clients}', '0', 'nobody''s first purchase was before this period');
select ok(pg_temp.an('{"categories":["Earrings"]}') #>> '{totals,clients}' = '1' and pg_temp.an('{"products":["RN-7"]}') #>> '{totals,clients}' = '1', 'a category; a tag');
select is(pg_temp.an('{"referred":"yes"}') #>> '{totals,clients}', '2', 'only clients who were referred');
select ok(crm_dashboard('{"period":"all","cities":["SURAT"]}') @> '{"totals":{"walkins":1,"not_bought":1}}' and crm_dashboard_drill('{"period":"all","cities":["SURAT"]}', 'walkins') ->> 'total' = '1', 'the dashboard''s totals and lists take the same filters');
select is(crm_dashboard('{"period":"all"}') #>> '{totals,walkins}', '7', '... and the next call without filters counts everything');
select is((crm_not_bought('{"status":"all"}') #>> '{counts,all}')::int, 3, '... as do the other pages');
select throws_ok($$ select crm_v2_analytics('{"period":"all","buyer":"maybe"}') $$, '22023', null, 'an unknown filter value is refused, never ignored');

-- A figure and the list behind it agree.
select is((select count(*)::int from unnest(array['walkins', 'sales', 'clients', 'came_again', 'buyers', 'non_buyers', 'new_clients', 'existing_clients', 'new_buyers', 'repeat_buyers', 'nbd_buyers', 'nbd_non_buyers', 'ncrr_buyers', 'ncrr_non_buyers']) k
            where pg_temp.n(k) is distinct from (pg_temp.a() #>> array['totals', k])::int), 0, 'every total equals its list');
select is((select count(*)::int from (values ('db_clients', 'clients'), ('db_buyers', 'buyers'), ('db_non_buyers', 'non_buyers'), ('leads', 'leads'), ('leads_converted', 'leads_converted'), ('leads_open', 'leads_open')) x(k, a)
            where pg_temp.n(x.k) is distinct from (pg_temp.a() #>> array['database', x.a])::int), 0, '... so do the clients on record');
select is((select count(*)::int from jsonb_array_elements(pg_temp.a() -> 'crms') c, unnest(array['walkins', 'clients', 'new_clients', 'buyers', 'non_buyers', 'sales', 'birthday', 'anniversary', 'testimonial', 'feedback_form']) k
            where pg_temp.n(k, jsonb_build_object('row', jsonb_build_object('dim', 'crm', 'key', c ->> 'key'))) is distinct from (c ->> k)::int), 0, '... every number of every CRM');
select is((select count(*)::int from unnest(array['state', 'city', 'source', 'community', 'zone', 'branch', 'salesperson']) d, jsonb_array_elements(pg_temp.a() #> array['dims', d]) r, unnest(array['walkins', 'clients', 'buyers', 'non_buyers', 'new_clients']) k
            where pg_temp.n(k, jsonb_build_object('row', jsonb_build_object('dim', d, 'key', r ->> 'key'))) is distinct from (r ->> k)::int), 0, '... every place, source and community');
select is((select count(*)::int from jsonb_array_elements(pg_temp.a() -> 'categories') c, unnest(array['viewed', 'bought', 'ordered']) k
            where pg_temp.n(k, jsonb_build_object('row', jsonb_build_object('dim', 'category', 'key', c ->> 'label'))) is distinct from (c ->> k)::int), 0, '... every category');
select is((select count(*)::int from jsonb_array_elements(pg_temp.a() -> 'reasons') c where pg_temp.n('non_buyers', jsonb_build_object('row', jsonb_build_object('dim', 'reason', 'key', c ->> 'label'))) is distinct from (c ->> 'clients')::int), 0, '... and every reason');

select ok(crm_v2_analytics_options() @> '{"cities":[{"value":"MUMBAI","label":"Mumbai"}],"sources":[{"value":"INSTAGRAM"}],"reasons":[{"value":"Pricing Issue","label":"Pricing Issue"}],"categories":[{"value":"Rings"}],"products":[{"value":"RN-7"}]}', 'the filters offer what CRM V2 has');

-- Families: a second person on the first one's number is in that family.
select pg_temp.walk('meena', 'Zzq Meena', '9820056401', 0, 11, '{"st":"no","src":"o","why":["p"]}');
select ok(pg_temp.an() -> 'family' @> '{"families":1,"clients":2,"members":1,"members_new":1,"walkins":3,"buyers":1,"sales":2,"companions":1}', 'a family, its new member, walk-ins and purchases');

-- Who may read it.
select pg_temp.sign_in('crm_ahd');
select is(pg_temp.an() #>> '{totals,walkins}', '0', 'another franchise sees none of it');
select is(pg_temp.n('db_clients'), 0, '... nor its clients');
select pg_temp.sign_in('staff');
select throws_ok($$ select crm_v2_analytics('{}') $$, '42501', null, 'someone without CRM V2 is refused');
select throws_ok($$ select crm_v2_analytics_drill('{}', 'walkins') $$, '42501', null, '... for the lists too');
select ok(has_function_privilege('authenticated', 'public.crm_v2_analytics(jsonb)', 'execute') and not has_function_privilege('anon', 'public.crm_v2_analytics(jsonb)', 'execute')
          and not has_function_privilege('authenticated', 'public.crm_v2_analytics__v2(jsonb)', 'execute') and not has_function_privilege('authenticated', 'customer.crm_visits(uuid,uuid[],date,date,uuid[],text,text)', 'execute')
          and not has_table_privilege('authenticated', 'customer.visit_people', 'select'), 'only the masked entries are open, to signed-in people');

select * from finish();
rollback;
