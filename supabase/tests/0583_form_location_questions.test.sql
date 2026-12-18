begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(16);

insert into tenants(id, name, slug) values ('f5740000-0000-0000-0000-000000000001', 'Form Location Test', 'form-location-test');
insert into branches(id, tenant_id, name, code) values
  ('f5740000-0000-0000-0000-000000000002', 'f5740000-0000-0000-0000-000000000001', 'Andheri', 'AND');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('f5740000-0000-0000-0000-000000000005','f5740000-0000-0000-0000-000000000001','f5740000-0000-0000-0000-000000000002','Sales','SALES');
insert into auth.users(id, aud, role, email) values
  ('f5740000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'form-location@example.invalid');
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, is_login_enabled)
values ('f5740000-0000-0000-0000-000000000004','f5740000-0000-0000-0000-000000000003','f5740000-0000-0000-0000-000000000001',
  'f5740000-0000-0000-0000-000000000002','f5740000-0000-0000-0000-000000000005','Form Location Test Author','F574','form-location@example.invalid','super_admin','active',true);
insert into dropdown_master_categories(tenant_id, category_key, display_name)
values ('f5740000-0000-0000-0000-000000000001', 'test_branches', 'Test branches');
insert into dropdown_masters(tenant_id, master_type, value, label) values
  ('f5740000-0000-0000-0000-000000000001','test_branches','AND','Andheri'),
  ('f5740000-0000-0000-0000-000000000001','test_branches','BAN','Bandra');

select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', 'f5740000-0000-0000-0000-000000000003', true);

select ok(not has_function_privilege('anon','public.list_form_locations(text,text,text,text)','EXECUTE'),'anonymous lookup is denied');
select ok(not has_table_privilege('authenticated','customer.form_geo_places','SELECT'),'staff cannot read the internal table directly');
select ok((select count(*) >= 249 from customer.form_geo_places where kind='country'),'countries and territories are present');
select throws_ok($$select normalize_form_fields('[{"key":"city","label":"City","type":"text","validation":{"location":{"kind":"city","parentKey":"bogus"}}}]')$$,
  '22023','Field city has an invalid location setting','missing parent is rejected');
create temp table location_form(id uuid);
grant all on location_form to authenticated;

set local role authenticated;
select is((select label from list_form_locations('city','India','Karnataka','Bangalore') where label='Bengaluru'),
  'Bengaluru','the existing Bangalore alias finds the existing canonical city');
select is((select count(*) from list_form_locations('country','','','!!!')),0::bigint,'a search without a normalized key still filters labels');
select is((select label from list_form_locations('country','','','United States') where label='United States of America'),
  'United States of America','the current CRM country label wins');
select is((select count(*) from list_form_locations('city','India','Maharashtra','Bangalore') where label='Bengaluru'),
  0::bigint,'the same search cannot cross states');
select is((select label from list_form_locations('city','Canada','Ontario','Toronto') where label='Toronto'),
  'Toronto','international provinces and cities are available');

insert into location_form select save_form_draft_with_audit(null,'{"name":"Location test","permissions":{"roles":["super_admin","staff"]}}','[
  {"key":"country","label":"Country","type":"text","required":true,"validation":{"location":{"kind":"country"}}},
  {"key":"state","label":"State","type":"text","required":true,"validation":{"location":{"kind":"state","parentKey":"country"}}},
  {"key":"city","label":"City","type":"text","required":true,"validation":{"location":{"kind":"city","parentKey":"state"}}},
  {"key":"pin","label":"PIN","type":"text","validation":{"location":{"kind":"india_pin"}}},
  {"key":"address","label":"Address","type":"text"}
]'::jsonb);
select lives_ok($$select publish_form_with_audit((select id from location_form))$$,'the configured sequence publishes');
select throws_ok($$select submit_form_with_audit((select id from location_form),'{"country":"India","state":"Karnataka","city":"Bangalore"}')$$,
  '22023','Field city must use a listed place for its selected location','the server rejects an alias as a submitted label');
select throws_ok($$select submit_form_with_audit((select id from location_form),'{"country":"India","state":"Maharashtra","city":"Bengaluru"}')$$,
  '22023','Field city must use a listed place for its selected location','the server rejects a city in the wrong state');
select throws_ok($$select submit_form_with_audit((select id from location_form),'{"country":"India","state":"Karnataka","city":"Bengaluru","pin":"560A01"}')$$,
  '22023','Field pin requires a six-digit Indian PIN code','the server rejects an invalid PIN');
select lives_ok($$select submit_form_with_audit((select id from location_form),'{"country":"India","state":"Karnataka","city":"Bengaluru","pin":"560001","address":"21 m.g. Road"}')$$,
  'canonical labels submit through the audited Forms flow');
select is((select data->>'address' from form_submissions where form_template_id=(select id from location_form)),
  '21 m.g. Road','street address stays free text');
reset role;
update user_profiles set is_login_enabled=false where id='f5740000-0000-0000-0000-000000000004';
set local role authenticated;
select throws_ok($$select list_form_locations('country')$$,
  '42501','An active account is required','disabled profiles cannot search places');
select * from finish();
rollback;
