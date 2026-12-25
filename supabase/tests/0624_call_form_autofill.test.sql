-- 0624: the linked interaction form opens filled in (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0624 test', 'calls-0624') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK595') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 595', 'S0624', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0624') returning id into d;
  for p in select * from (values ('caller', 'crm', 'Zzq Asha Caller', '9820062490'), ('mate', 'crm', 'Zzq Mate Caller', '9820062491'), ('boss', 'super_admin', 'Zzq Sanket Boss', '9820062499')) as x(name, role, full_name, mobile) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0624@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile)
    values (t, v_auth, b, d, p.full_name, 'E0624-' || p.name, p.name || '-0624@test.local', p.role::user_role, 'active', 'active', true, p.mobile) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  insert into fx values ('tenant', t), ('mumbai', m);
end $$;
-- Since 0616 a phone's calls are taken only from an office phone: every test user has an Official mobile in Users.
update user_profiles set official_mobile = '97' || lpad((abs(hashtext(id::text)) % 100000000)::text, 8, '0')
 where tenant_id = (select id from fx where label = 'tenant');
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select set_config('customer.book', 'main', true);
insert into fx select 'ravi', customer.find_or_create_client(pg_temp.fid('tenant'), '9820062401', 'Zzq Ravi Main', 'walkin', now() - interval '50 days');
select set_config('customer.current_franchise', '', true);
create temp table r(label text primary key, value jsonb);
create function pg_temp.row_of(p_label text, p_entry text) returns jsonb language sql as $$
  select x from r, jsonb_array_elements(value -> 'results') x where label = p_label and x ->> 'entry_id' = p_entry $$;

insert into public.form_templates (tenant_id, name, lifecycle) select pg_temp.fid('tenant'), 'Zzq Call form', 'published';
insert into fx select 'form', id from public.form_templates where name = 'Zzq Call form' and tenant_id = pg_temp.fid('tenant');
insert into public.form_fields (form_template_id, field_key, field_name, field_type, sort_order) values
  (pg_temp.fid('form'), 'phone_number', 'Phone Number', 'phone', 0), (pg_temp.fid('form'), 'name', 'Name', 'text', 1),
  (pg_temp.fid('form'), 'store', 'Store', 'branch_dropdown', 2), (pg_temp.fid('form'), 'attended_by', 'Attended By', 'user_dropdown', 3);
insert into public.form_templates (tenant_id, name, lifecycle) select pg_temp.fid('tenant'), 'Zzq Other form', 'published';
insert into fx select 'other_form', id from public.form_templates where name = 'Zzq Other form' and tenant_id = pg_temp.fid('tenant');
insert into public.form_fields (form_template_id, field_key, field_name, field_type, sort_order) values (pg_temp.fid('other_form'), 'mobile', 'Mobile', 'phone', 0);

-- Question settings take the new sources only on a question type they can fill.
select lives_ok($$ select normalize_form_fields('[{"key":"p","label":"Phone Number","type":"phone","validation":{"prefill":"call_phone"}},
  {"key":"n","label":"Name","type":"text","validation":{"prefill":"call_client_name"}},
  {"key":"s","label":"Store","type":"branch_dropdown","validation":{"prefill":"profile_branch"}},
  {"key":"a","label":"Attended By","type":"user_dropdown","validation":{"prefill":"profile_user"}}]') $$, 'the four sources save on their question types');
select throws_ok($$ select normalize_form_fields('[{"key":"n","label":"Name","type":"phone","validation":{"prefill":"call_client_name"}}]') $$, '22023', NULL, 'a name source cannot fill a phone question');
select throws_ok($$ select normalize_form_fields('[{"key":"a","label":"Attended By","type":"text","validation":{"prefill":"profile_user"}}]') $$, '22023', NULL, 'the signed-in person fills only a Users question');

-- Choices for the linked form: Super Admin (calls.link_form), audited, validated.
select pg_temp.sign_in('boss');
select public.crm_v1_call_link_form(pg_temp.fid('form'));
select is(public.calls_save_form_autofill(pg_temp.fid('form'), '{"call_phone":"phone_number","call_client_name":"name","profile_branch":"store","profile_user":null}') -> 'autofill',
          '{"call_phone":"phone_number","call_client_name":"name","profile_branch":"store","profile_user":null}'::jsonb, 'Super Admin saves which question each source fills (None allowed)');
select is((select count(*)::int from public.audit_logs where action = 'calls_form_autofill_saved' and tenant_id = pg_temp.fid('tenant')), 1, '... audited');
select throws_ok(format($$ select public.calls_save_form_autofill(%L, '{"call_phone":"store"}') $$, pg_temp.fid('form')), '22023', NULL, 'a phone source cannot fill a Branch question');
select throws_ok(format($$ select public.calls_save_form_autofill(%L, '{"call_phone":"nope"}') $$, pg_temp.fid('form')), '22023', NULL, 'nor a question that is not in the form');
select throws_ok(format($$ select public.calls_save_form_autofill(%L, '{"call_notes":"name"}') $$, pg_temp.fid('form')), '22023', NULL, 'unknown sources are refused');
select throws_ok(format($$ select public.calls_save_form_autofill(%L, '{"call_phone":"mobile"}') $$, pg_temp.fid('other_form')), '22023', NULL, 'only the linked form takes choices');

-- Every call carries the choices; a caller cannot change them.
select pg_temp.sign_in('caller');
insert into r select 'start', public.crm_v1_call_start((select client_code from customer.clients_all where id = pg_temp.fid('ravi')));
select is(public.crm_v1_call_get((select (value #>> '{call,id}')::uuid from r where label = 'start')) #>> '{interaction_form,autofill,call_client_name}', 'name', 'a call''s sheet gets the choices with the form');
select is(public.crm_v1_call_options() #>> '{interaction_form,autofill,profile_branch}', 'store', 'the options name them too');
select throws_ok(format($$ select public.calls_save_form_autofill(%L, '{}') $$, pg_temp.fid('form')), '42501', NULL, 'a caller cannot change them');

-- Linking another form drops them; linking the same one again keeps them.
select pg_temp.sign_in('boss');
select public.crm_v1_call_link_form(pg_temp.fid('form'));
select is(public.crm_v1_call_options() #>> '{interaction_form,autofill,call_phone}', 'phone_number', 'linking the same form again keeps the choices');
select is(public.crm_v1_call_link_form(pg_temp.fid('other_form')) #> '{interaction_form,autofill}', '{}'::jsonb, 'linking another form starts with no choices');
select public.crm_v1_call_link_form(pg_temp.fid('form'));
select is(public.crm_v1_call_options() #> '{interaction_form,autofill}', '{}'::jsonb, '... and the old ones do not come back');
select is((select count(*)::int from public.form_submissions where form_template_id = pg_temp.fid('form')), 0, 'choosing what opens filled in submits nothing');

select * from finish();
rollback;
