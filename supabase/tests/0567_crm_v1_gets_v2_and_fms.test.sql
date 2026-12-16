-- 0567: what CRM V2, forms and FMS collect is saved in CRM V1 too; nothing of CRM V1 reaches CRM V2; each CRM has its own walk-in form (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(48);

create temp table fx(label text primary key, id uuid);
create temp table res(label text primary key, v jsonb);
do $$
declare t uuid; m uuid; b uuid; d uuid; f uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0567 test', 'crm-0567') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK567') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 567', 'S0567', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0567') returning id into d;
  insert into fx values ('tenant', t), ('bandra', b), ('mumbai', m);
  for p in select * from (values ('crm1', 'crm'), ('old_only', 'crm'), ('no_crm', 'staff'), ('super', 'super_admin')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0567@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0567 ' || p.name, 'E0567-' || p.name, p.name || '-0567@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect) select id, t, 'crm.version_two', 'deny' from fx where label = 'old_only_profile';
  insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions, created_by, updated_by)
  values (t, 'Client walk-in 0567', 1, 'draft', true, '{"roles":["crm","manager","super_admin","admin"]}', v_id, v_id) returning id into f;
  insert into form_fields(form_template_id, field_key, field_name, field_type, sort_order, is_required, options) values
    (f, 'nm', 'Client name', 'text', 0, true, '[]'), (f, 'mob', 'Mobile', 'text', 1, true, '[]'), (f, 'at', 'Visit date', 'text', 2, false, '[]'),
    (f, 'st', 'Bought?', 'select', 3, true, '[{"value":"yes","label":"YES"},{"value":"no","label":"NO"}]'),
    (f, 'src', 'Source', 'select', 4, false, '[{"value":"ig","label":"INSTAGRAM"},{"value":"gs","label":"Google Search"}]'),
    (f, 'city', 'City', 'text', 5, false, '[]'), (f, 'com', 'Community', 'text', 6, false, '[]'),
    (f, 'seen', 'Seen', 'checkbox', 7, false, '[{"value":"n","label":"Diamond Necklace Set"},{"value":"r","label":"Rings Gold"}]'),
    (f, 'got', 'Bought', 'checkbox', 8, false, '[{"value":"n","label":"Diamond Necklace Set"},{"value":"r","label":"Rings Gold"}]');
  update form_templates set lifecycle = 'published', published_at = now() where id = f;
  insert into fx values ('form', f);
  insert into customer.crm_form_bindings (tenant_id, purpose, form_family_id, field_map)
  values (t, 'walkin', (select family_id from form_templates where id = f), '{"primary_name":"nm","primary_phone":"mob","event_date":"at","visit_status":"st","source_of_lead":"src","city":"city","community":"com","seen_categories":"seen","bought_categories":"got"}');
end $$;
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.r(p text) returns jsonb language sql as $$ select v from res where label = p $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fx(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fx(p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.code_of(p_book text, p_phone text) returns text language sql as $$
  select c.client_code from customer.clients_all c join customer.client_phones_all p on p.client_id = c.id where p.phone = p_phone and c.book = p_book and c.tenant_id = pg_temp.fx('tenant') $$;

insert into customer.crm_form_bindings (tenant_id, purpose, form_family_id, field_map, store) select tenant_id, purpose, form_family_id, field_map, 'main' from customer.crm_form_bindings where tenant_id = pg_temp.fx('tenant');
do $$
declare t uuid := pg_temp.fx('tenant'); f uuid; v_by uuid := pg_temp.fx('super_profile');
begin
  insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions, created_by, updated_by) values (t, 'Zzq CRM V1 walk-in', 1, 'draft', true, '{"roles":["crm","manager","super_admin","admin"]}', v_by, v_by) returning id into f;
  insert into form_fields(form_template_id, field_key, field_name, field_type, sort_order, is_required, options) values
    (f, 'who', 'Client name', 'text', 0, true, '[]'), (f, 'num', 'Mobile', 'text', 1, true, '[]'), (f, 'bought', 'Bought?', 'select', 2, true, '[{"value":"yes","label":"YES"},{"value":"no","label":"NO"}]'),
    (f, 'how', 'Source', 'select', 3, false, '[{"value":"wi","label":"WALK-IN"}]');
  update form_templates set lifecycle = 'published', published_at = now() where id = f;
  insert into fx values ('form1', f), ('form1_family', (select family_id from form_templates where id = f));
  insert into form_templates(tenant_id, name) values (t, 'Zzq Instagram enquiry') returning id into f;
  insert into form_fields(form_template_id, field_name, field_type, field_key, sort_order) values (f, 'Client name', 'text', 'client_name', 1), (f, 'Mobile number', 'phone', 'mobile', 2), (f, 'Wanted', 'text', 'wanted', 3);
  insert into fx values ('enquiry', f);
end $$;
create function pg_temp.walk(p_label text, p_crm text, p_form text, p_name text, p_phone text, p_answers jsonb) returns void language plpgsql as $$
declare q jsonb; r jsonb; req jsonb := jsonb_build_object('branch_id', pg_temp.fx('bandra'), 'client_name', p_name, 'phone', p_phone, 'idempotency_key', gen_random_uuid());
begin
  q := case p_crm when 'v1' then crm_v1_walkin_register(req) else crm_walkin_register(req) end;
  if q ->> 'result' = 'needs_confirmation' then
    req := req || jsonb_build_object('idempotency_key', gen_random_uuid(), 'confirmation_key', q ->> 'confirmation_key');
    q := case p_crm when 'v1' then crm_v1_walkin_register(req) else crm_walkin_register(req) end;
  end if;
  r := case p_crm when 'v1' then crm_v1_walkin_submit((q #>> '{entry,id}')::uuid, pg_temp.fx(p_form), p_answers, gen_random_uuid())
                  else crm_walkin_submit((q #>> '{entry,id}')::uuid, pg_temp.fx(p_form), p_answers, gen_random_uuid()) end;
  insert into res values (p_label, r || jsonb_build_object('queue', q #>> '{entry,id}'));
end $$;
create function pg_temp.visits(p_book text, p_phone text) returns integer language sql as $$
  select count(*)::int from customer.interactions_all i join customer.client_phones_all p on p.client_id = i.client_id and p.kind = 'primary' where p.phone = p_phone and i.book = p_book $$;
create function pg_temp.n_rows(p_book text) returns text language sql as $$
  select (select count(*) from customer.clients_all where tenant_id = pg_temp.fx('tenant') and book = p_book) || '/' || (select count(*) from customer.interactions_all where tenant_id = pg_temp.fx('tenant') and book = p_book) $$;

-- 1. CRM V1 -> CRM V2: nothing -----------------------------------------------------------------------------------
select pg_temp.sign_in('crm1');
select pg_temp.walk('asha1', 'v1', 'form', 'Zzq Asha', '9820056701', '{"nm":"Zzq Asha","mob":"9820056701","st":"no","src":"ig","city":"Mumbai","seen":["n"]}');
select is(pg_temp.r('asha1') ->> 'result', 'completed', 'a CRM V1 walk-in is saved');
select is(pg_temp.n_rows('v2'), '0/0', '... and CRM V2 stays blank: no client, no visit');
select is((select count(*)::int from customer.walkin_queue where tenant_id = pg_temp.fx('tenant') and book = 'v2'), 0, '... no walk-in');
select is(jsonb_array_length(crm_v2_walkin_lookup('9820056701') -> 'people'), 0, '... and its number finds nobody there');

-- 2. CRM V2 -> CRM V1: every walk-in -----------------------------------------------------------------------------------
select pg_temp.walk('bina', 'v2', 'form', 'Zzq Bina', '9820056702', '{"nm":"Zzq Bina","mob":"9820056702","st":"yes","src":"gs","city":"Pune","com":"Jain","seen":["n","r"],"got":["r"]}');
select matches(pg_temp.code_of('v2', '919820056702'), '^MKV-', 'a CRM V2 walk-in makes a CRM V2 client');
select matches(pg_temp.code_of('main', '919820056702'), '^MKC-', '... and CRM V1''s own client, with an MKC- code');
select results_eq($$ select i.outcome, i.purpose, i.recorded_by_name, i.store_name from customer.interactions_all i where i.interaction_code = pg_temp.r('bina') ->> 'interaction_code' $$,
  $$ select i.outcome, i.purpose, i.recorded_by_name, i.store_name from customer.interactions_all i join customer.client_phones_all p on p.client_id = i.client_id where p.phone = '919820056702' and i.book = 'main' $$,
  'the visit says the same in both: result, CRM and store');
select is((select count(distinct i.occurred_at)::int || '/' || count(distinct i.interaction_code) from customer.interactions_all i join customer.client_phones_all p on p.client_id = i.client_id where p.phone = '919820056702'), '1/2', '... at the same time, as two records');
select is((select string_agg(p.product_category || ':' || p.interest, ',' order by p.product_category) from customer.interaction_products_all p where p.book = 'main' and p.client_id = (select id from customer.clients_all where client_code = pg_temp.code_of('main', '919820056702') and tenant_id = pg_temp.fx('tenant'))),
  'Diamond Necklace Set:seen,Rings Gold:bought', '... with what was seen and bought');
select is((select f.source || '/' || f.bought[1] from customer.visit_facts f join customer.interactions_all i on i.id = f.interaction_id where i.book = 'main' and i.client_id = (select client_id from customer.walkin_queue where copied_from = (pg_temp.r('bina') ->> 'queue')::uuid)), 'Google/Rings Gold', '... and the details CRM V1''s reports count');
select is(crm_v1_analytics('{"period":"all"}') #>> '{totals,walkins}', '2', 'CRM V1''s report counts its own walk-in and CRM V2''s');
select is(crm_v2_analytics('{"period":"all"}') #>> '{totals,walkins}', '1', 'CRM V2''s counts only its own');
select is(crm_v1_walkin_queue('{"scope":"all","status":"completed"}') ->> 'total', '2', 'both are in CRM V1''s walk-ins of the day');
select is(crm_v1_client_360(pg_temp.code_of('main', '919820056702')) #>> '{journey,total}', '1', 'CRM V1''s Client 360 has the visit');
select is((select count(*)::int from jsonb_array_elements(crm_v1_activity(pg_temp.code_of('main', '919820056702'), (select interaction_code from customer.interactions_all where book = 'main' and client_id = (select client_id from customer.walkin_queue where copied_from = (pg_temp.r('bina') ->> 'queue')::uuid))) -> 'answers') x where x ->> 'value' is not null), 8, '... with every answer of the form');
select is(customer.copy_walkin_to_v1((pg_temp.r('bina') ->> 'queue')::uuid) ->> 'result' || pg_temp.visits('main', '919820056702'), 'copied1', 'copying it again adds nothing');
select is(customer.copy_walkin_to_v1((pg_temp.r('asha1') ->> 'queue')::uuid) ->> 'result', 'none', 'a CRM V1 walk-in is never copied');

-- The same person, already a CRM V1 client.
select pg_temp.walk('asha2', 'v2', 'form', 'Zzq Asha', '9820056701', '{"nm":"Zzq Asha","mob":"9820056701","st":"yes","src":"gs","seen":["r"],"got":["r"]}');
select is(pg_temp.visits('main', '919820056701') || '/' || pg_temp.visits('v2', '919820056701'), '2/1', 'a known CRM V1 client gets the CRM V2 visit on the same record; CRM V2 has only its own');
select ok((select city is null from customer.clients_all where client_code = pg_temp.code_of('v2', '919820056701') and tenant_id = pg_temp.fx('tenant')), 'CRM V2''s client does not get the city CRM V1 knows');
select is((select city from customer.clients_all where client_code = pg_temp.code_of('main', '919820056701') and tenant_id = pg_temp.fx('tenant')), 'Mumbai', '... and CRM V1''s keeps it');

-- 3. Forms and FMS: both -----------------------------------------------------------------------------------------------------
insert into form_submissions (tenant_id, branch_id, form_template_id, data, submitted_by) values (pg_temp.fx('tenant'), pg_temp.fx('bandra'), pg_temp.fx('enquiry'), '{"client_name":"Zzq Chitra","mobile":"9820056703","wanted":"Polki set"}', pg_temp.fx('crm1_profile'));
select is(pg_temp.visits('main', '919820056703') || '/' || pg_temp.visits('v2', '919820056703'), '1/1', 'a form with a customer number is in both CRMs');
set local session_replication_role = replica;
insert into fms_flows (id, tenant_id, name, created_by, family_id) values ('00000000-0000-4000-8000-000000056701', pg_temp.fx('tenant'), 'Zzq Instagram FMS', pg_temp.fx('super_profile'), gen_random_uuid());
insert into fms_stages (id, fms_flow_id, name, sort_order) values ('00000000-0000-4000-8000-000000056702', '00000000-0000-4000-8000-000000056701', 'Zzq Call the client', 1);
insert into fms_instances (id, tenant_id, branch_id, fms_flow_id, reference_number, title, started_by, flow_family_id, flow_version) values
  ('00000000-0000-4000-8000-000000056703', pg_temp.fx('tenant'), pg_temp.fx('bandra'), '00000000-0000-4000-8000-000000056701', 'ZZ-567-1', 'Zzq run', pg_temp.fx('crm1_profile'), gen_random_uuid(), 1),
  ('00000000-0000-4000-8000-000000056704', pg_temp.fx('tenant'), pg_temp.fx('bandra'), '00000000-0000-4000-8000-000000056701', 'ZZ-567-2', 'Zzq run from CRM V1', pg_temp.fx('crm1_profile'), gen_random_uuid(), 1);
insert into fms_instance_stages (id, fms_instance_id, fms_stage_id) values
  ('00000000-0000-4000-8000-000000056705', '00000000-0000-4000-8000-000000056703', '00000000-0000-4000-8000-000000056702'), ('00000000-0000-4000-8000-000000056706', '00000000-0000-4000-8000-000000056704', '00000000-0000-4000-8000-000000056702');
insert into fms_instance_trigger_sources (fms_instance_id, tenant_id, event_id, fms_flow_id, flow_family_id, source_type, case_key, exclusive, source_record_id)
select '00000000-0000-4000-8000-000000056704', pg_temp.fx('tenant'), gen_random_uuid(), '00000000-0000-4000-8000-000000056701', gen_random_uuid(), 'jewelos_form', 'zz', false, form_submission_id from customer.walkin_queue where id = (pg_temp.r('asha1') ->> 'queue')::uuid;
alter table form_submissions disable trigger user;
alter table form_submissions enable always trigger form_submissions_v2_capture;
insert into form_submissions (tenant_id, branch_id, form_template_id, data, submitted_by, linked_module, linked_record_id, submitted_at) values
  (pg_temp.fx('tenant'), pg_temp.fx('bandra'), pg_temp.fx('enquiry'), '{"client_name":"Zzq Chitra","mobile":"9820056703","wanted":"Called back"}', pg_temp.fx('crm1_profile'), 'fms_stage', '00000000-0000-4000-8000-000000056705', now()),
  (pg_temp.fx('tenant'), pg_temp.fx('bandra'), pg_temp.fx('enquiry'), '{"client_name":"Zzq Asha","mobile":"9820056701","wanted":"Step of a CRM V1 walk-in"}', pg_temp.fx('crm1_profile'), 'fms_stage', '00000000-0000-4000-8000-000000056706', now());
set local session_replication_role = origin;
select is(pg_temp.visits('main', '919820056703') || '/' || pg_temp.visits('v2', '919820056703'), '2/2', 'an FMS step with a customer number is in both CRMs');
select is(crm_v1_client_tab(pg_temp.code_of('main', '919820056703'), 'forms_fms') ->> 'total', '2', 'CRM V1''s Forms & FMS tab lists both');
select ok(crm_v1_timeline(pg_temp.code_of('main', '919820056703'), '{}')::text like '%JewelOS FMS form%', 'CRM V1''s timeline shows the FMS entry');
select is(crm_v1_activity(pg_temp.code_of('main', '919820056703'), (select interaction_code from customer.interactions_all where book = 'main' and source = 'app_fms' and fms_instance_id = '00000000-0000-4000-8000-000000056703')) #>> '{source,fms,stage}', 'Zzq Call the client', '... with the FMS and its step');
select is(pg_temp.visits('main', '919820056701') || '/' || pg_temp.visits('v2', '919820056701'), '3/1', 'a step of an FMS that a CRM V1 walk-in started stays out of CRM V2');

-- 4. A copy that fails never stops CRM V2 ------------------------------------------------------------------------------------------
create function pg_temp.fail_main() returns trigger language plpgsql as $$ begin if new.book = 'main' and new.primary_name = 'Zzq Devi' then raise exception 'CRM V1 is busy'; end if; return new; end $$;
create trigger zz_fail before insert on customer.clients_all for each row execute function pg_temp.fail_main();
select pg_temp.walk('devi', 'v2', 'form', 'Zzq Devi', '9820056704', '{"nm":"Zzq Devi","mob":"9820056704","st":"no"}');
insert into form_submissions (tenant_id, branch_id, form_template_id, data, submitted_by) values (pg_temp.fx('tenant'), pg_temp.fx('bandra'), pg_temp.fx('enquiry'), '{"client_name":"Zzq Devi","mobile":"9820056705"}', pg_temp.fx('crm1_profile'));
select is(pg_temp.r('devi') ->> 'result' || pg_temp.visits('v2', '919820056704') || pg_temp.visits('v2', '919820056705'), 'completed11', 'when CRM V1 cannot take it, CRM V2 still saves the walk-in and the form');
select is((select count(*)::int from customer.walkin_queue w where w.copied_from = (pg_temp.r('devi') ->> 'queue')::uuid), 0, '... and nothing half-made is left in CRM V1');
select is(coalesce(current_setting('customer.book', true), '') || coalesce(current_setting('customer.crm', true), ''), '', '... with the caller left in no CRM');
select throws_ok($$ select settings_customer_capture_problems() $$, '42501', null, 'a CRM cannot see the list of failed entries');
select pg_temp.sign_in('super');
select is((select count(*)::int from jsonb_array_elements(settings_customer_capture_problems()) x where x ->> 'crm' = 'CRM V1' and x ->> 'error' = 'CRM V1 is busy'), 2, 'a Super Admin sees both');
drop trigger zz_fail on customer.clients_all;
select is((select string_agg(distinct settings_customer_capture_retry((x ->> 'submission_id')::uuid) ->> 'result', ',') from jsonb_array_elements(settings_customer_capture_problems()) x), 'captured', 'Retry saves them');
select is(pg_temp.visits('main', '919820056704') || '/' || pg_temp.visits('main', '919820056705') || '/' || pg_temp.visits('v2', '919820056704') || '/' || pg_temp.visits('v2', '919820056705'), '1/1/1/1', '... once in each CRM');
select is(settings_customer_capture_problems(), '[]'::jsonb, '... and the list is empty');

-- 5. Follow-ups: one task -----------------------------------------------------------------------------------------------------------
select pg_temp.sign_in('crm1');
select crm_v2_create_follow_up(pg_temp.code_of('v2', '919820056702'), 'call_later', now() + interval '1 day', 'Call about the ring', pg_temp.fx('crm1_profile'));
select crm_v1_create_follow_up(pg_temp.code_of('main', '919820056701'), 'call_later', now() + interval '1 day', 'Call about the set', pg_temp.fx('crm1_profile'));
select is((select count(*)::int from task_instances where tenant_id = pg_temp.fx('tenant') and title like '%MK%'), 2, 'a follow-up made in either CRM is one task');
select is(crm_v1_client_tab(pg_temp.code_of('main', '919820056701'), 'follow_ups') ->> 'total', '1', '... listed on the CRM V1 client');

-- 6. Each CRM's own walk-in form ---------------------------------------------------------------------------------------------------------
select throws_ok($$ select crm_v1_form_binding_save(pg_temp.fx('form1_family'), '{}') $$, '42501', null, 'a CRM cannot choose the walk-in form');
select pg_temp.sign_in('super');
insert into res select 'bound', crm_v1_form_binding_save(pg_temp.fx('form1_family'), '{"primary_name":"who","primary_phone":"num","visit_status":"bought","source_of_lead":"how"}');
select is(crm_v1_form_binding() ->> 'form_name', 'Zzq CRM V1 walk-in', 'CRM V1 links its own form');
select is((crm_v1_workspace() #>> '{walkin_form,form_name}') || '|' || (crm_workspace() #>> '{walkin_form,form_name}'), 'Zzq CRM V1 walk-in|Client walk-in 0567', '... CRM V2 keeps its own');
select crm_v1_settings_save(date '2026-10-01');
select is((crm_v1_workspace() ->> 'not_bought_from') || '|' || (crm_workspace() ->> 'not_bought_from'), '2026-10-01|2026-09-09', '... and so does the Not Bought start date');
select pg_temp.sign_in('crm1');
select pg_temp.walk('esha', 'v1', 'form1', 'Zzq Esha', '9820056706', '{"who":"Zzq Esha","num":"9820056706","bought":"no","how":"wi"}');
select is((select f.source from customer.visit_facts f join customer.interactions_all i on i.id = f.interaction_id where i.interaction_code = pg_temp.r('esha') ->> 'interaction_code' and i.book = 'main'), 'Walk-in', 'a CRM V1 walk-in is read with CRM V1''s links');
select pg_temp.walk('farah', 'v2', 'form', 'Zzq Farah', '9820056707', '{"nm":"Zzq Farah","mob":"9820056707","st":"yes","src":"ig","got":["n"]}');
select is((select f.source || '/' || f.bought[1] from customer.visit_facts f join customer.walkin_queue w on w.interaction_id = f.interaction_id where w.copied_from = (pg_temp.r('farah') ->> 'queue')::uuid), 'Instagram/Diamond Necklace Set', '... and a copied CRM V2 walk-in with CRM V2''s');
select is((select count(*)::int from customer.v2_capture_log where tenant_id = pg_temp.fx('tenant') and client_id in (select client_id from customer.client_phones_all where phone = '919820056706')), 0, 'CRM V1''s own form is not captured into CRM V2 either');
select is(pg_temp.code_of('v2', '919820056706'), null, '... CRM V2 does not know that client');

-- 7. CRM V2's fresh start leaves CRM V1 as it is ----------------------------------------------------------------------------------------------
select pg_temp.sign_in('super');
insert into res select 'before', to_jsonb(pg_temp.n_rows('main'));
select is(settings_crm_v2_store('archive', 'ARCHIVE CRM V2', 'fresh start test') #>> '{v2,clients}', '0', 'CRM V2 can be emptied');
select is(to_jsonb(pg_temp.n_rows('main')), pg_temp.r('before'), '... CRM V1 keeps everything it got');
select is(crm_workspace() #>> '{walkin_form,configured}', 'true', '... and CRM V2 keeps its form link');
select ok(not has_table_privilege('authenticated', 'customer.v1_copy_log', 'SELECT') and not has_function_privilege('authenticated', 'customer.copy_walkin_to_v1(uuid,uuid)', 'EXECUTE')
      and not has_function_privilege('authenticated', 'customer.copy_form_to_v1(uuid)', 'EXECUTE') and not has_function_privilege('anon', 'public.crm_v1_form_binding_save(uuid,jsonb)', 'EXECUTE'), 'the copy and its log cannot be reached directly');

select * from finish();
rollback;
