-- 0577: the Walk-in page's list: search, status filters and counts, in either CRM (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);
select set_config('customer.book', 'v2', true);

create temp table fx(label text primary key, id uuid);
create temp table res(label text primary key, v jsonb);
do $$
declare t uuid; m uuid; a uuid; b uuid; b2 uuid; d uuid; d2 uuid; f uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0577 test', 'crm-v2-0577') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK577') returning id into m;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'MA577') returning id into a;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 564', 'S0577', m) returning id into b;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Ahmedabad 564', 'A0577', a) returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0577') returning id into d;
  insert into departments(tenant_id, branch_id, name, code) values (t, b2, 'Sales', 'E0577') returning id into d2;
  insert into fx values ('tenant', t), ('bandra', b), ('ahd', b2);
  for p in select * from (values ('crm1', 'crm', 1), ('crm2', 'crm', 1), ('crm_ahd', 'crm', 2), ('staff', 'staff', 1), ('super', 'super_admin', 1)) as x(name, role, store) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0577@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, case p.store when 1 then b else b2 end, case p.store when 1 then d else d2 end, '0577 ' || p.name, 'E0577-' || p.name, p.name || '-0577@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
  insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions, created_by, updated_by)
  values (t, 'Client walk-in 0577', 1, 'draft', true, '{"roles":["crm","manager","super_admin","admin"]}', v_id, v_id) returning id into f;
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

create function pg_temp.list(p jsonb default '{}') returns jsonb language sql as $$ select crm_walkin_list('{"period":"all"}'::jsonb || p) $$;
create function pg_temp.names(p jsonb default '{}') returns text language sql as $$
  select string_agg(r ->> 'client_name', ',' order by (r ->> 'occurred_at') desc) from jsonb_array_elements(pg_temp.list(p) -> 'rows') r $$;

select pg_temp.sign_in('crm1');
select is((pg_temp.list() ->> 'total')::int, 5, 'every visit of the period, newest first');
select is(pg_temp.names(), 'Zzq Devi,Zzq Asha,Zzq Chitra,Zzq Bina,Zzq Asha', '... in time order');
select is(pg_temp.list() -> 'counts', '{"all": 5, "new": 3, "bought": 2, "repeat": 2, "follow_up": 0, "not_bought": 2}'::jsonb, 'a count for each status button');
select is(pg_temp.names('{"status":"bought"}'), 'Zzq Asha,Zzq Asha', 'Bought');
select is(pg_temp.names('{"status":"not_bought"}'), 'Zzq Chitra,Zzq Bina', 'Not Bought');
select is(pg_temp.names('{"status":"repeat"}'), 'Zzq Asha,Zzq Chitra', 'Repeat: not a first visit, as the dashboard counts it');
select is((pg_temp.list('{"status":"new"}') ->> 'total')::int, 3, 'New: a first visit');
select is(pg_temp.names('{"search":"chit"}'), 'Zzq Chitra', 'search by name');
select is(pg_temp.names('{"search":"98200 56404"}'), 'Zzq Devi', 'search by mobile, spaces ignored');
select is(pg_temp.names(jsonb_build_object('search', (select r ->> 'interaction_code' from jsonb_array_elements(pg_temp.list('{"search":"bina"}') -> 'rows') r))), 'Zzq Bina', 'search by walk-in ID');
select ok((select bool_and(r ? 'branch' and r ? 'salesperson' and r ? 'phone' and r ? 'occurred_at') from jsonb_array_elements(pg_temp.list() -> 'rows') r), 'each row has the table''s columns');
-- A follow-up Bina's visit opened, still pending.
insert into customer.follow_ups_all (tenant_id, follow_up_code, client_id, kind, origin_interaction_id, due_at, status, book)
select i.tenant_id, 'MKFU-0577', i.client_id, 'not_bought', i.id, now() + interval '2 days', 'pending', i.book
  from customer.interactions_all i where i.interaction_code = (select r ->> 'interaction_code' from jsonb_array_elements(pg_temp.list('{"search":"bina"}') -> 'rows') r);
select is(pg_temp.names('{"status":"follow_up"}'), 'Zzq Bina', 'Follow-up: a visit whose follow-up is still pending');
select throws_ok($$ select crm_walkin_list('{"period":"all","status":"lost"}') $$, '22023', null, 'an unknown status is refused');
select ok((select bool_and(r ->> 'client_code' like 'MKC-%') from jsonb_array_elements(crm_v1_walkin_list('{"period":"all"}') -> 'rows') r), 'CRM V1 lists its own copies of the visits (0567), with CRM V1 client IDs');
select pg_temp.sign_in('staff');
select throws_ok($$ select crm_walkin_list('{"period":"all"}') $$, '42501', null, 'someone without CRM access gets no list');

select * from finish();
rollback;
