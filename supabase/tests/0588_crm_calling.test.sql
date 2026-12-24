-- 0588: JewelOS Calling (synthetic data only). Calls from the app in CRM V1 and CRM V2: start, the phone's report,
-- recordings, the after-call sheet, calling lists, incoming calls, the dashboard, and who may do what.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(65);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; m uuid; b uuid; d uuid; b2 uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0588 test', 'crm-0588') returning id into t;
  insert into tenants(name, slug) values ('0588 other', 'crm-0588-other') returning id into t2;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK587') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 587', 'S0587', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0587') returning id into d;
  insert into branches(tenant_id, name, code) values (t2, 'Zzq Other 587', 'O0587') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t2, b2, 'Sales', 'F0587') returning id into d2;
  insert into fx values ('tenant', t), ('tenant2', t2), ('mumbai', m), ('bandra', b);
  for p in select * from (values ('caller', 'crm', 1), ('caller2', 'crm', 1), ('manager', 'manager', 1), ('sales', 'staff', 1), ('outsider', 'crm', 2)) as x(name, role, tn) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0588@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (case p.tn when 1 then t else t2 end, v_auth, case p.tn when 1 then b else b2 end, case p.tn when 1 then d else d2 end, '0588 ' || p.name, 'E0587-' || p.name,
            p.name || '-0588@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  -- caller2 may call but sees numbers masked (the owner switched full numbers off for them).
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  values ((select id from fx where label = 'profile_caller2'), t, 'customers.view_full_phone', 'deny');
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

select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select set_config('customer.book', 'main', true);
insert into fx select 'ravi', customer.find_or_create_client(pg_temp.fid('tenant'), '9820058701', 'Zzq Ravi Main', 'walkin', now() - interval '50 days');
insert into fx select 'meena', customer.find_or_create_client(pg_temp.fid('tenant'), '9820058702', 'Zzq Meena Main', 'walkin', now() - interval '40 days');
insert into fx select 'kiran', customer.find_or_create_client(pg_temp.fid('tenant'), '9820058703', 'Zzq Kiran Main', 'walkin', now() - interval '30 days');
insert into fx select 'dnc', customer.find_or_create_client(pg_temp.fid('tenant'), '9820058704', 'Zzq Nocall Main', 'walkin', now() - interval '30 days');
update customer.clients_all set do_not_call = true where id = pg_temp.fid('dnc');
select set_config('customer.book', 'v2', true);
insert into fx select 'asha', customer.find_or_create_client(pg_temp.fid('tenant'), '9820058711', 'Zzq Asha Vtwo', 'crm_walkin', now() - interval '3 days');
select set_config('customer.book', 'main', true);
select set_config('customer.current_franchise', '', true);

-- 1. Permissions and entries -------------------------------------------------------------------------------------
select is((select default_roles::text from permission_catalog where key = 'crm.make_calls'), '{super_admin,admin,manager,crm}', 'Make calls: CRM staff and managers by default');
select is((select default_roles::text from permission_catalog where key = 'crm.calling_lists'), '{super_admin,admin,manager}', 'Calling lists: managers by default');
select is((select default_roles::text from permission_catalog where key = 'crm.review_calls'), '{super_admin,admin,manager}', 'Review calls: managers by default');
-- 17 functions in 0588, 22 since 0590.
-- 17 functions in 0588, 22 since 0590, 28 since 0591, 30 since 0592, 31 since 0595.
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^crm_v[12]_call_'), 64, 'each calling function has a CRM V1 and a CRM V2 entry');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^crm_v[12]_call_'
            and (prosrc !~ 'customer\.mask_out\(' or not has_function_privilege('authenticated', oid, 'EXECUTE') or has_function_privilege('anon', oid, 'EXECUTE'))), 0,
          '... every entry masks numbers and is for signed-in people only');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^crm_call_.*__v2$'
            and (has_function_privilege('authenticated', oid, 'EXECUTE') or has_function_privilege('anon', oid, 'EXECUTE'))), 0, 'the bodies cannot be called directly');
select ok(not exists (select 1 from storage.buckets where id = 'call-recordings' and public), 'the recordings bucket is private');
select ok(not has_table_privilege('authenticated', 'customer.calls_all', 'SELECT') and not has_table_privilege('authenticated', 'customer.call_lists_all', 'SELECT'),
          'the tables are reached only through the functions');

-- 2. A call from a Client 360 in CRM V1 ---------------------------------------------------------------------------
select pg_temp.sign_in('caller');
create temp table r(label text primary key, value jsonb);
insert into r select 'start', public.crm_v1_call_start(pg_temp.code('ravi'));
select is((select value ->> 'dial' from r where label = 'start'), '+919820058701', 'the phone gets the number to dial');
select is((select value #>> '{call,status}' from r where label = 'start'), 'dialing', 'the call is dialling');
select ok(exists (select 1 from audit_logs where action = 'crm_call_started' and actor_user_id = pg_temp.fid('profile_caller')), 'starting a call is audited');
select throws_ok($$ select public.crm_v1_call_start(pg_temp.code('dnc')) $$, '22023', 'This client is marked Do not call', 'a Do not call client is not called');
select throws_ok($$ select public.crm_v2_call_start(pg_temp.code('ravi')) $$, 'P0002', 'Client not found', 'CRM V2 cannot call a CRM V1 client');
select is(current_setting('customer.book', true), 'main', 'the caller is left in its own store');

-- 3. The phone's report ---------------------------------------------------------------------------------------------
create function pg_temp.call_id(p_label text) returns uuid language sql as $$ select (value #>> '{call,id}')::uuid from r where label = p_label $$;
insert into r select 'report', public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'dev-1', 'call_id', pg_temp.call_id('start'),
  'direction', 'outbound', 'started_at', now() - interval '3 minutes', 'ended_at', now() - interval '2 minutes', 'duration_seconds', 65, 'answered', true,
  'recording', jsonb_build_object('mime', 'audio/mp4', 'bytes', 120000))));
select is((select value #>> '{results,0,action}' from r where label = 'report'), 'upload', 'an answered call with a recording asks for the file');
select is((select value #>> '{results,0,upload_path}' from r where label = 'report'),
          pg_temp.fid('tenant') || '/main/' || pg_temp.call_id('start') || '.m4a', '... at the call''s own path');
select is((select count(*)::int from customer.interactions_all where source = 'app_call' and client_id = pg_temp.fid('ravi')), 1, 'the call is on the client''s Timeline at once');
select is((select outcome || '|' || channel || '|' || direction || '|' || successful from customer.interactions_all where source = 'app_call' and client_id = pg_temp.fid('ravi')),
          'Answered · 1m 5s|call|outbound|true', '... as the phone reported it');
select lives_ok($$ select public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'dev-1', 'call_id', pg_temp.call_id('start'),
  'direction', 'outbound', 'duration_seconds', 65, 'answered', true, 'recording', jsonb_build_object('mime', 'audio/mp4', 'bytes', 120000)))) $$, 'the same report again is accepted');
select is((select count(*)::int from customer.interactions_all where source = 'app_call' and client_id = pg_temp.fid('ravi')), 1, '... and is still one contact');
select is((select value #>> '{results,0,action}' from r where label = 'report'), 'upload', '... still waiting for the file');
select is((public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'dev-x', 'call_id', gen_random_uuid(), 'direction', 'outbound')))) #>> '{results,0,action}',
          'dropped', 'a call that is not the caller''s is dropped');

-- 4. Recordings: upload and play --------------------------------------------------------------------------------------
create function pg_temp.path() returns text language sql as $$ select recording_path from customer.calls_all where id = pg_temp.call_id('start') $$;
select ok(public.call_recording_object_writable(pg_temp.path()), 'the caller may upload the recording');
select pg_temp.sign_in('caller2');
select ok(not public.call_recording_object_writable(pg_temp.path()), '... nobody else may');
select pg_temp.sign_in('caller');
select ok(not public.call_recording_object_writable(pg_temp.fid('tenant') || '/main/' || gen_random_uuid() || '.m4a'), '... and only to the call''s path');
select is(public.crm_v1_call_recording_done(pg_temp.call_id('start'), true) ->> 'recording_status', 'failed', 'a file that never arrived is not uploaded');
insert into storage.objects (bucket_id, name, owner_id, metadata) values ('call-recordings', pg_temp.path(), pg_temp.fid('caller')::text, '{"size": 118000, "mimetype": "audio/mp4"}');
select is(public.crm_v1_call_recording_done(pg_temp.call_id('start'), true) ->> 'recording_status', 'uploaded', 'the file is there: uploaded');
select ok(not public.call_recording_object_writable(pg_temp.path()), 'an uploaded recording cannot be replaced');
select ok(public.call_recording_object_readable(pg_temp.path()), 'the caller can play it');
select pg_temp.sign_in('caller2');
select ok(not public.call_recording_object_readable(pg_temp.path()), 'another caller cannot');
select pg_temp.sign_in('manager');
select ok(public.call_recording_object_readable(pg_temp.path()), 'a manager (Review calls) can');
select is(public.crm_v1_call_of_interaction((select interaction_id from customer.calls_all where id = pg_temp.call_id('start'))) ->> 'can_play', 'true', 'the Timeline offers Play recording to the manager');
select pg_temp.sign_in('outsider');
select ok(not public.call_recording_object_readable(pg_temp.path()), 'nobody from another company can');

-- 5. The after-call sheet ----------------------------------------------------------------------------------------------
select pg_temp.sign_in('caller');
select throws_ok($$ select public.crm_v1_call_save(pg_temp.call_id('start'), '{"outcome": "no_answer", "interest": "hot"}') $$, '22023',
                 'Interest is only for a call that connected', 'interest needs a call that connected');
insert into r select 'save', public.crm_v1_call_save(pg_temp.call_id('start'), jsonb_build_object('outcome', 'connected', 'interest', 'hot', 'notes', 'Wants the bridal set',
  'follow_up', jsonb_build_object('kind', 'hot', 'due_at', now() + interval '2 days', 'reason', 'Show the bridal set')));
select is((select value #>> '{call,status}' from r where label = 'save'), 'saved', 'the sheet is saved');
select is((select outcome || '|' || result || '|' || notes from customer.interactions_all where source = 'app_call' and client_id = pg_temp.fid('ravi')),
          'Connected · Hot|positive|Wants the bridal set', 'the Timeline contact now says what the caller recorded');
select is((select count(*)::int from customer.follow_ups_all f join customer.calls_all c on c.follow_up_id = f.id where c.id = pg_temp.call_id('start')
             and f.status = 'pending' and f.assigned_to_user_id = pg_temp.fid('profile_caller') and f.book = 'main'), 1, 'the follow-up is the caller''s');
select is((select count(*)::int from customer.follow_up_tasks l join customer.calls_all c on c.follow_up_id = l.follow_up_id where c.id = pg_temp.call_id('start')), 1,
          '... and a task in Tasks (CRM V1 follow-ups made in the app are tasks)');
select ok(exists (select 1 from audit_logs where action = 'crm_call_saved' and actor_user_id = pg_temp.fid('profile_caller')), 'saving is audited');
select pg_temp.sign_in('caller2');
select throws_ok($$ select public.crm_v1_call_save(pg_temp.call_id('start'), '{"outcome": "busy"}') $$, 'P0002', 'Call not found', 'only the caller fills in the sheet');

-- 6. Masking ------------------------------------------------------------------------------------------------------------
insert into r select 'masked', public.crm_v1_call_start(pg_temp.code('meena'));
select is((select value #>> '{call,phone}' from r where label = 'masked'), '••••••8702', 'without full numbers the call shows the last 4 digits');
select is((select value ->> 'dial' from r where label = 'masked'), '+919820058702', '... the phone still gets the number to dial');

-- 7. Incoming calls ------------------------------------------------------------------------------------------------------
select pg_temp.sign_in('caller');
select is((public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'in-1', 'direction', 'inbound', 'phone', '+91 98111 00000',
  'started_at', now() - interval '1 hour', 'duration_seconds', 30, 'answered', true)))) #>> '{results,0,action}', 'done', 'a number that is not a client is kept (0592)');
select is((select count(*)::int from customer.calls_all where phone = '919811100000' and client_id is null and interaction_id is null), 1, '... for the caller only, on no Timeline');
select is((public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'in-2', 'direction', 'inbound', 'phone', '09820058703',
  'started_at', now() - interval '50 minutes', 'duration_seconds', 0, 'answered', false)))) #>> '{results,0,action}', 'done', 'a client''s missed call is logged');
select is((select outcome || '|' || direction from customer.interactions_all where source = 'app_call' and client_id = pg_temp.fid('kiran')), 'Missed call|inbound', '... as a missed call');
select is(public.crm_v1_call_lookup('+919820058703') #>> '{client,name}', 'Zzq Kiran Main', 'caller ID names the client');
select ok(public.crm_v1_call_lookup('+919811100000') is null, 'caller ID says nothing for other numbers');

-- 8. Calling lists ---------------------------------------------------------------------------------------------------------
select throws_ok($$ select public.crm_v1_call_list_save('{"name": "Bridal follow-ups"}') $$, '42501', 'You cannot manage calling lists', 'a caller cannot make lists');
-- From the web app a refusal is an answer, so its log survives the failed request (0558).
select set_config('request.headers', '{"x-client-info": "supabase-js-web/2"}', true);
select is(public.crm_v1_call_list_save('{"name": "Bridal follow-ups"}') ->> 'jewelos_refused', 'true', '... the web app gets the refusal as an answer');
select set_config('request.headers', '', true);
select ok(exists (select 1 from customer.security_events e where e.function_name = 'crm_v1_call_list_save' and e.kind = 'refused'), '... and it is kept');
select pg_temp.sign_in('manager');
insert into fx select 'list', (public.crm_v1_call_list_save('{"name": "Bridal follow-ups", "purpose": "follow_up"}') ->> 'id')::uuid;
insert into r select 'added', public.crm_v1_call_list_add(pg_temp.fid('list'), array[pg_temp.code('meena'), '9820058703', pg_temp.code('dnc'), 'MKC-999999999', pg_temp.code('meena')],
  array[pg_temp.fid('profile_caller')]);
select is((select value ->> 'added' || '/' || (value ->> 'already') || '/' || (value ->> 'do_not_call') || '/' || jsonb_array_length(value -> 'not_found') from r where label = 'added'),
          '2/1/1/1', 'clients are added by Client ID or number; repeats, Do not call and unknown entries are not');
select pg_temp.sign_in('caller');
insert into r select 'queue', public.crm_v1_call_queue(null);
select is((select value #>> '{next,client,name}' from r where label = 'queue'), 'Zzq Meena Main', 'the caller''s queue starts with the first client');
insert into r select 'listcall', public.crm_v1_call_start(pg_temp.code('meena'), null, (select (value #>> '{next,id}')::uuid from r where label = 'queue'));
select is((public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'dev-2', 'call_id', pg_temp.call_id('listcall'), 'direction', 'outbound',
  'duration_seconds', 0, 'answered', false)))) #>> '{results,0,action}', 'done', 'an unanswered call needs no recording');
insert into r select 'listsave', public.crm_v1_call_save(pg_temp.call_id('listcall'), '{"outcome": "no_answer"}');
-- Since 0591 the client leaves the list once the call is saved; not reached, it comes back as a follow-up.
select is((select status || '|' || attempts || '|' || coalesce((select f.kind || '>' || (f.due_at > now())::text from customer.follow_ups_all f
                                                                 join customer.calls_all c on c.follow_up_id = f.id where c.id = pg_temp.call_id('listcall')), 'none')
             from customer.call_list_items_all where list_id = pg_temp.fid('list') and client_id = pg_temp.fid('meena')),
          'done|1|retry>true', 'not reached: off the list, tried again through a follow-up');
select is((select value #>> '{next,client,name}' from r where label = 'listsave'), 'Zzq Kiran Main', 'the next client comes up for auto-dial');
select is((select i.outcome || '|' || i.process_name from customer.interactions_all i join customer.calls_all c on c.interaction_id = i.id where c.id = pg_temp.call_id('listcall')),
          'No answer|Bridal follow-ups', 'the contact names its calling list');
select pg_temp.sign_in('caller2');
select throws_ok(format($$ select public.crm_v1_call_list_items(%L) $$, pg_temp.fid('list')), 'P0002', 'List not found', 'a list is seen by its callers and managers only');
select pg_temp.sign_in('caller');
select is((public.crm_v1_call_list_items(pg_temp.fid('list')) ->> 'total')::int, 2, 'the caller sees their clients on it');

-- 9. CRM V2 is separate --------------------------------------------------------------------------------------------------
insert into r select 'v2', public.crm_v2_call_start(pg_temp.code('asha'));
select is((select book from customer.calls_all where id = pg_temp.call_id('v2')), 'v2', 'a CRM V2 call is in CRM V2');
select is((public.crm_v1_call_log('{}') ->> 'total')::int, 4, 'CRM V1''s call log has only CRM V1''s calls (the caller''s own three, and since 0592 the call with a number that is not a client)');
select is((public.crm_v2_call_log('{}') ->> 'total')::int, 1, 'CRM V2''s has only its own');

-- 10. Dashboard ----------------------------------------------------------------------------------------------------------
select pg_temp.sign_in('manager');
select is((public.crm_v1_call_dashboard('{}') #>> '{totals,calls}')::int, 5, 'a manager sees everyone''s calls (since 0594 also calls with numbers that are not clients)');
select pg_temp.sign_in('caller2');
select is((public.crm_v1_call_dashboard('{}') #>> '{totals,calls}')::int, 1, 'a caller sees their own');
select pg_temp.sign_in('outsider');
select throws_ok(format($$ select public.crm_v1_call_get(%L) $$, pg_temp.call_id('start')), 'P0002', 'Call not found', 'another company''s calls are not found');

select * from finish();
rollback;
