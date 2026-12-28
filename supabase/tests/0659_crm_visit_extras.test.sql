-- 0659: what a visit row says besides its columns, in either CRM (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);
select set_config('customer.book', 'v2', true);

create temp table fx(label text primary key, id uuid);
create temp table res(label text primary key, v jsonb);
do $$
declare t uuid; m uuid; a uuid; b uuid; b2 uuid; d uuid; d2 uuid; f uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0659 test', 'crm-v2-0659') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK659') returning id into m;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'MA659') returning id into a;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 564', 'S0659', m) returning id into b;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Ahmedabad 564', 'A0659', a) returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0659') returning id into d;
  insert into departments(tenant_id, branch_id, name, code) values (t, b2, 'Sales', 'E0659') returning id into d2;
  insert into fx values ('tenant', t), ('bandra', b), ('ahd', b2);
  for p in select * from (values ('crm1', 'crm', 1), ('crm2', 'crm', 1), ('crm_ahd', 'crm', 2), ('staff', 'staff', 1), ('super', 'super_admin', 1)) as x(name, role, store) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0659@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, case p.store when 1 then b else b2 end, case p.store when 1 then d else d2 end, '0659 ' || p.name, 'E0659-' || p.name, p.name || '-0659@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
  insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions, created_by, updated_by)
  values (t, 'Client walk-in 0659', 1, 'draft', true, '{"roles":["crm","manager","super_admin","admin"]}', v_id, v_id) returning id into f;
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

create function pg_temp.code(p_label text) returns text language sql as $$ select i.interaction_code from customer.interactions_all i join res r on r.label = p_label and i.id::text = (r.v ->> 'interaction_id') or i.interaction_code = (r.v ->> 'interaction_code') where r.label = p_label limit 1 $$;
create function pg_temp.x(p_codes text[]) returns jsonb language sql as $$ select crm_visit_extras(p_codes) $$;
insert into fx select 'bina_sub', q.form_submission_id from customer.walkin_queue q join customer.interactions_all i on i.id = q.interaction_id where i.interaction_code = pg_temp.code('bina');
update customer.interactions_all set notes = '  Wants a lighter set  ' where interaction_code = pg_temp.code('bina');
insert into form_submission_files (tenant_id, form_template_id, field_key, form_submission_id, storage_path, original_filename, mime_type, size_bytes, uploaded_by, created_at)
select pg_temp.fx('tenant'), pg_temp.fx('form'), x.k, pg_temp.fx('bina_sub'), '0659/' || x.n, x.n, x.m, 10, pg_temp.fx('crm1_profile'), now()
  from (values ('engagement_testimonial_proof', 'a.jpg', 'image/jpeg'), ('remark_photos', 'b.jpg', 'image/jpeg'), ('remark_photos', 'c.pdf', 'application/pdf')) x(k, n, m);

select pg_temp.sign_in('crm1');
create temp table got as select pg_temp.x(array[lower(pg_temp.code('bina')), pg_temp.code('asha1'), 'MKI-NOPE', null, '']) as v;
select is((select count(*) from jsonb_object_keys((select v from got)))::int, 2, 'one answer for each visit asked for; unknown codes are left out');
select is((select v #>> array[pg_temp.code('bina'), 'channel'] from got), 'walk_in', 'what kind of contact it was');
select is((select v #>> array[pg_temp.code('bina'), 'phone'] from got), '919820056402', 'the phone');
select is((select v #>> array[pg_temp.code('bina'), 'remark'] from got), 'Wants a lighter set', 'the remark');
select matches((select v #>> array[pg_temp.code('bina'), 'reason'] from got), 'Pricing Issue', 'the reason for not buying');
select is((select v #>> array[pg_temp.code('bina'), 'branch'] from got), 'Zzq Bandra 564', 'the store');
select is((select v #>> array[pg_temp.code('bina'), 'crm'] from got), '0659 CRM1', 'the CRM person');
select is((select jsonb_path_query_array(v -> pg_temp.code('bina'), '$.files[*].name') from got), '["b.jpg", "a.jpg"]'::jsonb, 'its pictures, the remark''s first, other files left out');
select ok((select not (v -> pg_temp.code('asha1') ? 'files') and not (v -> pg_temp.code('asha1') ? 'remark') from got), 'nothing recorded: nothing said');
select ok((select v::text !~ '0659/' from got), 'the storage path is never given');

-- The same visit in CRM V1 is its own copy; neither CRM answers for the other.
select is(crm_v1_visit_extras(array[pg_temp.code('bina')]), '{}'::jsonb, 'CRM V1 knows nothing of a CRM V2 visit');
insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint)
values (pg_temp.fx('tenant'), 'walkin', '0659-1', '{"UPLOAD":" https://docs.google.com/document/d/abc/edit?usp=drivesdk","THANK-YOU NOTE - PHOTO URL":"javascript:alert(1)","TESTIMONIAL - MEDIA URL":"https://evil.example/drive.google.com/x"}', '0659');
update customer.interactions_all i set source = 'walkin', source_row = (select id from customer.ingest_rows where row_key = '0659-1')
 where i.id = (select id from customer.interactions_all where book = 'main' and tenant_id = pg_temp.fx('tenant') order by occurred_at limit 1);
select is((select jsonb_path_query_array(crm_v1_visit_extras(array[i.interaction_code]), '$.*.files[*]') from customer.interactions_all i join customer.ingest_rows w on w.id = i.source_row where w.row_key = '0659-1'),
  '[{"url": "https://docs.google.com/document/d/abc/edit?usp=drivesdk", "field": "upload"}]'::jsonb, 'a sheet visit gives its Google link; anything else in the cell is left out');

-- Someone else of CRM sees the visit, but not a private photo they may not open.
select pg_temp.sign_in('crm2');
select ok((select x ? pg_temp.code('bina') and not (x -> pg_temp.code('bina') ? 'files') from pg_temp.x(array[pg_temp.code('bina')]) x), 'a photo follows the submission''s own access');
-- Without the permission for full numbers the phone is masked.
insert into user_permission_overrides (tenant_id, user_profile_id, permission_key, effect) select pg_temp.fx('tenant'), pg_temp.fx('crm2_profile'), 'customers.view_full_phone', 'deny';
select matches(pg_temp.x(array[pg_temp.code('bina')]) #>> array[pg_temp.code('bina'), 'phone'], '^•+6402$', 'the phone is masked');
-- Every franchise is readable today (0437); a narrower rule there holds here too.
create or replace function customer.readable_franchise_ids() returns uuid[] language sql stable security definer set search_path = '' as
  $$ select array(select g.id from public.franchise_groups g where g.code = 'MA659') $$;
select is(pg_temp.x(array[pg_temp.code('bina')]), '{}'::jsonb, 'a client of a franchise they may not read gives nothing');
create or replace function customer.readable_franchise_ids() returns uuid[] language sql stable security definer set search_path = '' as $$ select null::uuid[] $$;
select pg_temp.sign_in('staff');
select throws_ok($$ select crm_visit_extras(array['MKI-1']) $$, '42501', null, 'someone without CRM access is refused');
select pg_temp.sign_in('crm1');
select throws_ok($$ select crm_visit_extras(array(select 'MKI-' || n from generate_series(1, 201) n)) $$, '22023', null, 'at most 200 visits at once');
select ok(not has_function_privilege('authenticated', 'public.crm_visit_extras__v2(text[])', 'execute') and not has_function_privilege('anon', 'public.crm_visit_extras(text[])', 'execute')
  and not has_function_privilege('anon', 'public.crm_v1_visit_extras(text[])', 'execute'), 'nobody calls the body directly, and nobody without signing in');
select * from finish();
rollback;
