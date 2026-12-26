-- 0591: Calls as a section of its own, on CRM V1 (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(44);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0591 test', 'calls-0591') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK591') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 591', 'S0591', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0591') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m), ('bandra', b);
  for p in select * from (values ('manager', 'manager', 'Zzq Manager'), ('caller', 'crm', 'Zzq Asha Caller'),
                                 ('tele', 'staff', 'Zzq Tele Caller'), ('crmonly', 'staff', 'Zzq Crm Only')) as x(name, role, full_name) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0591@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, p.full_name, 'E0591-' || p.name, p.name || '-0591@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  -- A telecaller with the Calls section and "Make calls" but no CRM; a person with CRM but not the Calls section.
  -- Since 0615 the phone's history (WhatsApp calls seen on the phone too) is taken only for people chosen for it.
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  select (select id from fx where label = 'profile_tele'), t, k, 'grant' from unnest(array['calls.view', 'crm.make_calls', 'calls.phone_history']) k;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  select (select id from fx where label = 'profile_crmonly'), t, k, 'grant' from unnest(array['crm.view', 'crm.make_calls']) k;
  -- The Super Admin lets the manager upload lists and give calls to anyone.
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  values ((select id from fx where label = 'profile_manager'), t, 'crm.upload_calls', 'grant');
end $$;
-- Since 0616 a phone's calls are taken only from an office phone: every test user has an Official mobile in Users.
update user_profiles set official_mobile = '97' || lpad((abs(hashtext(id::text)) % 100000000)::text, 8, '0')
 where tenant_id = (select id from fx where label = 'tenant');
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.code(p_label text) returns text language sql as $$ select client_code from customer.clients_all where id = pg_temp.fid(p_label) $$;
create temp table r(label text primary key, value jsonb);
create function pg_temp.call_id(p_label text) returns uuid language sql as $$ select (value #>> '{call,id}')::uuid from r where label = p_label $$;

select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select set_config('customer.book', 'main', true);
insert into fx select 'ravi', customer.find_or_create_client(pg_temp.fid('tenant'), '9820059101', 'Zzq Ravi Main', 'walkin', now() - interval '50 days');
insert into fx select 'meena', customer.find_or_create_client(pg_temp.fid('tenant'), '9820059102', 'Zzq Meena Main', 'walkin', now() - interval '40 days');
select set_config('customer.current_franchise', '', true);

-- 1. The section and its permissions -----------------------------------------------------------------------------------
select is((select kind || '|' || page_id || '|' || default_roles::text from permission_catalog where key = 'calls.view'),
          'module|calls|{super_admin,admin,manager,crm}', 'Open Calls is the section''s permission, for the roles that make calls');
select is((select default_roles::text from permission_catalog where key = 'crm.export_calls'), '{super_admin,admin,manager}', 'Download call reports: Super Admin, Admin, Manager');
select ok(position('''calls''' in pg_get_functiondef('public.default_section_availability()'::regprocedure)) > 0
          and position('''calls''' in pg_get_functiondef('public.validated_section_availability(jsonb)'::regprocedure)) > 0, 'Calls can be switched off in Developer Mode');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^crm_v[12]_call_'), 66, 'each calling function has a CRM V1 and a CRM V2 entry (28, 30 since 0592, 31 since 0595)');
select ok(not has_function_privilege('authenticated', 'public.crm_call_home__v2(jsonb)', 'EXECUTE')
          and has_function_privilege('authenticated', 'public.crm_v1_call_home(jsonb)', 'EXECUTE'), 'the shared bodies are reached only through the entries');

select pg_temp.sign_in('tele');
select ok((public.crm_v1_call_options() ->> 'can_make')::boolean, 'a telecaller without CRM access uses Calls');
select is((public.crm_v1_call_options() ->> 'can_open_clients')::boolean, false, '... and is told Client 360 is not theirs to open');
select is((public.crm_v1_call_options() ->> 'can_export')::boolean, false, '... and cannot download reports');
select throws_ok($$ select public.crm_v2_call_home('{}') $$, '42501', NULL, 'CRM V2''s calls still need CRM V2');
select pg_temp.sign_in('crmonly');
select throws_ok($$ select public.crm_v1_call_home('{}') $$, '42501', NULL, 'CRM access alone does not open Calls');
select pg_temp.sign_in('manager');
select is((public.crm_v1_call_options() ->> 'can_export')::boolean, true, 'a manager may download call reports');

-- 2. Allocations: a client leaves the list as soon as it is called ------------------------------------------------------
select pg_temp.sign_in('manager');
insert into r select 'up', public.crm_v1_call_upload(jsonb_build_object('name', 'Diwali calls'),
  jsonb_build_array(jsonb_build_object('name', 'Zzq Ravi Main', 'phone', '9820059101', 'offer', 'Diwali offer', 'user', 'Zzq Tele Caller'),
                    jsonb_build_object('name', 'Zzq Meena Main', 'phone', '9820059102', 'offer', 'Diwali offer', 'user', 'Zzq Tele Caller')), null);
select is((select value ->> 'added' from r where label = 'up')::int, 2, 'two clients given to the telecaller');
select pg_temp.sign_in('tele');
insert into r select 'alloc', public.crm_v1_call_allocations('{}', 0, 50);
select is((select value ->> 'total' from r where label = 'alloc')::int, 2, 'the telecaller sees the clients given');
select is((select value #>> '{rows,0,offer,name}' from r where label = 'alloc'), 'Diwali offer', '... with the offer');
select is((select value #>> '{rows,0,list_name}' from r where label = 'alloc'), 'Diwali calls', '... and the list');
select is((select value #>> '{rows,0,added_by_name}' from r where label = 'alloc'), 'Zzq Manager', '... and who gave them');
select throws_ok(format($$ select public.crm_v1_call_allocations(%L) $$, jsonb_build_object('staff', pg_temp.fid('profile_caller'))), '42501', NULL,
                 'a caller sees only their own clients');
select is((public.crm_v1_call_allocations('{"q": "9101"}') ->> 'total')::int, 1, 'search by the last digits of the number');
insert into r select 'call1', public.crm_v1_call_start(pg_temp.code('ravi'), null,
  (select (x ->> 'id')::uuid from r, jsonb_array_elements(value -> 'rows') x where label = 'alloc' and x #>> '{client,name}' = 'Zzq Ravi Main'));
update customer.calls_all set dialed_at = now() - interval '1 minute' where id = pg_temp.call_id('call1');
insert into r select 'alloc2', public.crm_v1_call_allocations('{}', 0, 50);
select is((select value ->> 'total' from r where label = 'alloc2')::int, 1, 'the called client left the list at once');
select is((select jsonb_array_length(value -> 'unsaved') from r where label = 'alloc2'), 1, '... and the call waits under To fill in');
select is((public.crm_v1_call_home('{}') #>> '{open,unsaved}')::int, 1, 'Home counts it as to fill in');
select lives_ok(format($$ select public.crm_v1_call_save(%L, '{"outcome": "busy"}') $$, pg_temp.call_id('call1')), 'the telecaller saves the call');
select is((select status from customer.call_list_items_all where client_id = pg_temp.fid('ravi')), 'done', 'saved: the client''s turn on the list is over');
insert into r select 'fu', public.crm_v1_call_follow_ups('all', 0, 50);
select is((select (value #>> '{rows,0,kind}') || '|' || (value #>> '{rows,0,client,name}') from r where label = 'fu'), 'retry|Zzq Ravi Main',
          'not reached: a Call again follow-up for the telecaller');
select is((select (value #>> '{counts,today}')::int + (value #>> '{counts,upcoming}')::int from r where label = 'fu'), 1, '... counted as today or coming');
select is((public.crm_v1_call_allocations('{}') ->> 'total')::int, 1, 'one client is still to call');

-- The sheet saved before the phone reported the call: the phone's talk time still counts.
insert into r select 'early', public.crm_v1_call_start(pg_temp.code('meena'));
select lives_ok(format($$ select public.crm_v1_call_save(%L, '{"outcome": "connected", "interest": "warm"}') $$, pg_temp.call_id('early')), 'the sheet is saved first');
select is((public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'dev-early', 'call_id', pg_temp.call_id('early'), 'direction', 'outbound',
           'duration_seconds', 63, 'answered', true))) #>> '{results,0,call_id}')::uuid, pg_temp.call_id('early'), '... then the phone reports it');
select is((select status || '|' || duration_seconds || '|' || outcome from customer.calls_all where id = pg_temp.call_id('early')), 'saved|63|connected',
          '... and the call keeps the sheet and gets the talk time');

-- 3. Dial pad -------------------------------------------------------------------------------------------------------------
select is((public.crm_v1_call_dial('+91 98200 59102', null, 'lookup') #>> '{client,name}'), 'Zzq Meena Main', 'a number that is a client shows who it is');
select is((public.crm_v1_call_dial('9820059199', null, 'lookup') ->> 'found')::boolean, false, 'another number is nobody yet');
select is((public.crm_v1_call_dial('9820059199', null, 'call') ->> 'found')::boolean, false, '... and without a name nothing is called or made');
insert into r select 'new', public.crm_v1_call_dial('9820059199', 'Zzq Priya New', 'call');
select is((select (value ->> 'created')::boolean from r where label = 'new'), true, 'with a name the number becomes a client');
select is((select k.primary_name || '|' || c.direction || '|' || c.status from customer.calls_all c join customer.clients_all k on k.id = c.client_id
            where c.id = pg_temp.call_id('new')), 'Zzq Priya New|outbound|dialing', '... and is called');
select is((public.crm_v1_call_dial('9820059199', 'Zzq Priya New', 'lookup') #>> '{client,code}') ~ '^MKC-', true, 'the new client is in CRM V1');
insert into r select 'logged', public.crm_v1_call_dial('9820059102', null, 'log', 'whatsapp');
select is((select direction || '|' || channel || '|' || status from customer.calls_all where id = pg_temp.call_id('logged')), 'inbound|whatsapp|ended',
          'a call received on an iPhone is logged by hand and waits for its sheet');

-- 4. WhatsApp calls the Android app saw -----------------------------------------------------------------------------------
insert into r select 'wa', public.crm_v1_call_report_whatsapp(jsonb_build_array(
  jsonb_build_object('entry_id', 'wa-1', 'direction', 'inbound', 'phone', '+919820059101', 'started_at', now() - interval '3 minutes',
                     'ended_at', now() - interval '1 minute', 'duration_seconds', 95, 'answered', true),
  jsonb_build_object('entry_id', 'wa-2', 'direction', 'inbound', 'phone', '+919820000000', 'answered', true),
  jsonb_build_object('entry_id', 'wa-3', 'direction', 'inbound', 'phone', null)));
select is((select string_agg(x ->> 'action' || coalesce(':' || (x ->> 'reason'), ''), ',' order by x ->> 'entry_id') from r, jsonb_array_elements(value -> 'results') x where label = 'wa'),
          'done,done,dropped:no_number', 'a WhatsApp call is kept, a client''s and (since 0592, for the caller only) another number''s');
select is((select channel || '|' || direction || '|' || duration_seconds || '|' || answered from customer.calls_all where device_entry_id = 'wa-1'),
          'whatsapp|inbound|95|true', '... as a WhatsApp call with its talk time');
select is((select count(*)::int from customer.calls_all where device_entry_id = 'wa-1' and interaction_id is not null), 1, '... on the client''s Timeline');
select is((public.crm_v1_call_report_whatsapp(jsonb_build_array(jsonb_build_object('entry_id', 'wa-1', 'direction', 'inbound', 'phone', '+919820059101')))
           #>> '{results,0,call_id}')::uuid, (select id from customer.calls_all where device_entry_id = 'wa-1'), 'a report sent twice is one call');
insert into r select 'waout', public.crm_v1_call_dial('9820059102', null, 'call', 'whatsapp');
select is((public.crm_v1_call_report_whatsapp(jsonb_build_array(jsonb_build_object('entry_id', 'wa-4', 'direction', 'outbound', 'phone', '+919820059102',
           'started_at', now(), 'duration_seconds', 40, 'answered', true))) #>> '{results,0,call_id}')::uuid, pg_temp.call_id('waout'),
          'an outgoing WhatsApp call joins the one started from JewelOS');

-- 5. Home and Team --------------------------------------------------------------------------------------------------------
select is((public.crm_v1_call_home('{"period": "today", "team": true}') #>> '{totals,whatsapp}')::int, 4, 'Home: the telecaller''s own numbers (team is not theirs)');
select throws_ok($$ select public.crm_v1_call_team('{"period": "7d"}') $$, '42501', NULL, 'Team is for people who review calls');
select pg_temp.sign_in('manager');
insert into r select 'team', public.crm_v1_call_team('{"period": "7d"}');
select is((select x ->> 'assigned' || '|' || (x ->> 'called') || '|' || (x ->> 'pending') || '|' || (x ->> 'not_connected')
             from r, jsonb_array_elements(value -> 'rows') x where label = 'team' and x ->> 'name' = 'Zzq Tele Caller'), '2|1|1|1',
          'Team: assigned, called, pending and not connected per person');

select * from finish();
rollback;
