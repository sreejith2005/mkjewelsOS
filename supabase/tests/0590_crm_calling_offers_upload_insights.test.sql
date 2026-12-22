-- 0590: calling lists from a CSV, offers, WhatsApp, the calling report and the recording reading (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(44);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0590 test', 'crm-0590') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK589') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 589', 'S0589', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0589') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m), ('bandra', b);
  for p in select * from (values ('boss', 'super_admin', 'Zzq Sanket Kadam'), ('manager', 'manager', 'Zzq Manager'), ('caller', 'crm', 'Zzq Asha Caller'),
                                 ('caller2', 'crm', 'Zzq Bina Caller'), ('mis', 'staff', 'Zzq Mis Person')) as x(name, role, full_name) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0590@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, p.full_name, 'E0589-' || p.name, p.name || '-0590@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  -- The MIS person may open CRM and upload calling lists (given person by person here; a department works the same way).
  -- Since 0591 calling lists live in the Calls section, so the MIS person opens it too.
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  select (select id from fx where label = 'profile_mis'), t, k, 'grant' from unnest(array['crm.view', 'crm.upload_calls', 'calls.view']) k;
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.code(p_label text) returns text language sql as $$ select client_code from customer.clients_all where id = pg_temp.fid(p_label) $$;
create temp table r(label text primary key, value jsonb);

select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select set_config('customer.book', 'main', true);
insert into fx select 'ravi', customer.find_or_create_client(pg_temp.fid('tenant'), '9820058901', 'Zzq Ravi Main', 'walkin', now() - interval '50 days');
insert into fx select 'dnc', customer.find_or_create_client(pg_temp.fid('tenant'), '9820058904', 'Zzq Nocall Main', 'walkin', now() - interval '30 days');
update customer.clients_all set do_not_call = true where id = pg_temp.fid('dnc');
select set_config('customer.current_franchise', '', true);

-- 1. Permissions ------------------------------------------------------------------------------------------------------------
select is((select default_roles::text from permission_catalog where key = 'crm.upload_calls'), '{super_admin}', 'Upload calling lists: Super Admin by default');
select is((select default_roles::text from permission_catalog where key = 'crm.call_insights'), '{super_admin}', 'See call insights: Super Admin only by default');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^crm_v[12]_call_'), 64, 'each calling function has a CRM V1 and a CRM V2 entry (22, 28 since 0591, 30 since 0592, 31 since 0595)');
select ok(not has_function_privilege('authenticated', 'public.call_ai_claim(integer,text)', 'EXECUTE')
          and not has_function_privilege('authenticated', 'public.call_ai_finish(uuid,text,jsonb)', 'EXECUTE')
          and has_function_privilege('service_role', 'public.call_ai_claim(integer,text)', 'EXECUTE'), 'only the worker (service role) claims and finishes readings');
select ok(not has_function_privilege('authenticated', 'public.schedule_call_insights_jobs(text)', 'EXECUTE'), 'scheduling the worker is for the owner');
select ok(not has_table_privilege('authenticated', 'customer.call_ai_all', 'SELECT'), 'readings are reached only through the insights function');

-- 2. Upload ---------------------------------------------------------------------------------------------------------------------
create function pg_temp.rows() returns jsonb language sql as $$ select jsonb_build_array(
  jsonb_build_object('name', 'Zzq Ravi Main', 'phone', '9820058901', 'offer', 'Diwali offer', 'user', 'zzq asha caller'),
  jsonb_build_object('name', 'Zzq Ravi Main', 'phone', '+91 98200 58901', 'offer', 'Bridal week', 'user', 'E0589-caller'),
  jsonb_build_object('name', 'Zzq New One', 'phone', '9820058911', 'offer', 'diwali offer', 'user', ''),
  jsonb_build_object('name', 'Zzq New Two', 'phone', '9820058912', 'offer', 'Diwali offer'),
  jsonb_build_object('name', 'Zzq New Three', 'phone', '9820058913', 'offer', 'Diwali offer'),
  jsonb_build_object('name', 'Bad', 'phone', '12345', 'offer', 'Diwali offer'),
  jsonb_build_object('name', 'Nobody', 'phone', '9820058914', 'offer', 'Diwali offer', 'user', 'Zzq Ghost'),
  jsonb_build_object('name', 'Zzq Nocall Main', 'phone', '9820058904', 'offer', 'Diwali offer'),
  jsonb_build_object('name', 'Zzq Ravi Main', 'phone', '9820058901', 'offer', 'Diwali Offer', 'user', 'Zzq Asha Caller')) $$;
select pg_temp.sign_in('caller');
select throws_ok($$ select public.crm_v1_call_upload('{"name": "Diwali calls"}', pg_temp.rows(), null) $$, '42501', NULL, 'a caller without the right cannot upload');
select pg_temp.sign_in('mis');
insert into r select 'up', public.crm_v1_call_upload(jsonb_build_object('name', 'Diwali calls', 'file_name', 'diwali.csv'), pg_temp.rows(),
  array[pg_temp.fid('profile_caller'), pg_temp.fid('profile_caller2')]);
select is((select value ->> 'rows' from r where label = 'up')::int, 9, 'every row was read');
select is((select value ->> 'added' from r where label = 'up')::int, 5, 'five calls were given out');
select is((select value ->> 'new_clients' from r where label = 'up')::int, 3, 'three numbers became new clients');
select is((select value ->> 'skipped' from r where label = 'up')::int, 4, 'four rows were left out');
select is((select string_agg(p ->> 'problem', ' | ' order by (p ->> 'row')::int) from r, jsonb_array_elements(value -> 'problems') p where label = 'up'),
          'Not a valid mobile number | No single active employee has this name | Marked Do not call | Already on this list for this offer', '... each with its reason');
select is((select count(*)::int from customer.call_list_items_all where client_id = pg_temp.fid('ravi') and assigned_to_user_id = pg_temp.fid('profile_caller')), 2,
          'a named person gets the row, by name or employee code, and a client may be on one list for two offers');
select is((select string_agg(u.employee_name || ':' || n, ', ' order by u.employee_name) from (
            select assigned_to_user_id, count(*) n from customer.call_list_items_all i join customer.clients_all k on k.id = i.client_id
             where k.first_source = 'call_list_upload' group by 1) x join user_profiles u on u.id = x.assigned_to_user_id),
          'Zzq Asha Caller:2, Zzq Bina Caller:1', 'rows naming nobody are shared in turn');
select is((select count(*)::int from customer.call_offers_all where tenant_id = pg_temp.fid('tenant')), 2, 'offers are matched by name whatever the case');
select ok((select bool_and(book = 'main' and franchise_group_id = pg_temp.fid('mumbai')) from customer.clients_all where first_source = 'call_list_upload'),
          'new clients are in this CRM and the uploader''s franchise');
select is((select rows_added from customer.call_uploads_all where id = (select (value ->> 'upload_id')::uuid from r where label = 'up')), 5, 'the upload is recorded');
select ok(exists (select 1 from audit_logs where action = 'crm_call_list_uploaded' and actor_user_id = pg_temp.fid('profile_mis')), 'and audited');
select is((select jsonb_array_length(value -> 'by_person') from r where label = 'up'), 2, 'the answer says how many each person got');

-- 3. The caller sees the client database before calling ------------------------------------------------------------------------
select pg_temp.sign_in('caller');
insert into r select 'q', public.crm_v1_call_queue(null);
select is((select value #>> '{next,client,name}' from r where label = 'q'), 'Zzq Ravi Main', 'the first client comes first');
select ok((select value #>> '{next,offer,name}' from r where label = 'q') in ('Diwali offer', 'Bridal week'), '... with the offer to talk about');
select ok((select value #> '{next,client}' from r where label = 'q') ?& array['segment', 'last_purchase_at', 'interaction_count', 'first_source', 'birthday'],
          '... and the client database''s facts');
select is((select jsonb_typeof(value #> '{next,recent}') from r where label = 'q'), 'array', '... and the last contacts');

-- 4. WhatsApp ------------------------------------------------------------------------------------------------------------------------
insert into r select 'wa', public.crm_v1_call_start(pg_temp.code('ravi'), null, (select (value #>> '{next,id}')::uuid from r where label = 'q'), 'whatsapp');
select is((select channel from customer.calls_all where id = (select (value #>> '{call,id}')::uuid from r where label = 'wa')), 'whatsapp', 'a call can be made on WhatsApp');
select is((select value #>> '{call,device_outcome}' from r where label = 'wa'), 'Called on WhatsApp', '... and says so until it is saved');
select throws_ok($$ select public.crm_v1_call_start(pg_temp.code('ravi'), null, null, 'telegram') $$, '22023', 'Choose phone or WhatsApp', 'only phone or WhatsApp');
insert into r select 'wasave', public.crm_v1_call_save((select (value #>> '{call,id}')::uuid from r where label = 'wa'), '{"outcome": "connected", "interest": "not_interested"}');
select ok((select i.outcome like 'WhatsApp call · Connected · Not interested' and i.channel = 'call' and i.purpose = 'offer' and i.process_name like '%Diwali calls%'
             from customer.interactions_all i join customer.calls_all c on c.interaction_id = i.id where c.id = (select (value #>> '{call,id}')::uuid from r where label = 'wa')),
          'the WhatsApp call is on the Timeline with its offer and list');
insert into r select 'msg', public.crm_v1_call_message(pg_temp.code('ravi'), 'Thank you for your time, we look forward to seeing you.', (select (value #>> '{call,id}')::uuid from r where label = 'wa'));
select is((select value ->> 'dial' from r where label = 'msg'), '+919820058901', 'the message opens WhatsApp on the client''s number');
select is((select outcome || '|' || channel || '|' || customer.interaction_kind(channel, purpose) from customer.interactions_all where source = 'app_whatsapp' and client_id = pg_temp.fid('ravi')),
          'WhatsApp message sent|whatsapp|message', 'the thank-you message is a message on the Timeline');

-- 5. Calling report ---------------------------------------------------------------------------------------------------------------------
-- The client walked in the next day.
insert into customer.interactions_all (tenant_id, client_id, occurred_at, channel, direction, purpose, source, book)
values (pg_temp.fid('tenant'), pg_temp.fid('ravi'), now() + interval '1 day', 'walk_in', 'in_person', 'visit', 'walkin', 'main');
insert into r select 'perf', public.crm_v1_call_performance('{}');
select is((select (p ->> 'given')::int from r, jsonb_array_elements(value -> 'people') p where label = 'perf'), 4, 'the report counts the clients given to the caller');
select is((select (p ->> 'calls')::int || '/' || (p ->> 'list_calls') || '/' || (p ->> 'connected') || '/' || (p ->> 'visited') from r, jsonb_array_elements(value -> 'people') p where label = 'perf'),
          '1/1/1/1', '... calls from the list, connected, and clients who came in after');
select ok((select count(*) from r, jsonb_array_elements(value -> 'offers') o where label = 'perf' and o ->> 'offer' in ('Diwali offer', 'Bridal week')) = 2, 'and counts by offer');
select pg_temp.sign_in('manager');
select ok((select jsonb_array_length(value -> 'people') from (select public.crm_v1_call_performance('{}') as value) x) >= 2, 'a manager sees everyone''s line');

-- 6. Recording reading -----------------------------------------------------------------------------------------------------------------
select throws_ok($$ select public.crm_v1_call_insights_setup(true) $$, '42501', NULL, 'a manager cannot switch reading on (Super Admin only by default)');
select throws_ok($$ select public.crm_v1_call_insights('{}') $$, '42501', NULL, '... nor see readings');
select pg_temp.sign_in('boss');
select is((public.crm_v1_call_insights_setup(true)) ->> 'enabled', 'true', 'Super Admin switches reading on');
-- The caller's next phone call, answered for 70 seconds, with its recording uploaded.
select pg_temp.sign_in('caller');
insert into r select 'call', public.crm_v1_call_start(pg_temp.code('ravi'));
create function pg_temp.cid() returns uuid language sql as $$ select (value #>> '{call,id}')::uuid from r where label = 'call' $$;
select public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'dev-89', 'call_id', pg_temp.cid(), 'direction', 'outbound',
  'duration_seconds', 70, 'answered', true, 'recording', jsonb_build_object('mime', 'audio/mp4', 'bytes', 90000))));
insert into storage.objects (bucket_id, name, owner_id, metadata) select 'call-recordings', recording_path, pg_temp.fid('caller')::text, '{"size": 90000}' from customer.calls_all where id = pg_temp.cid();
select public.crm_v1_call_recording_done(pg_temp.cid(), true);
select public.crm_v1_call_save(pg_temp.cid(), '{"outcome": "connected", "interest": "not_interested"}');
select is((select status from customer.call_ai_all where call_id = pg_temp.cid()), 'pending', 'an uploaded recording waits to be read');
reset role;
select set_config('request.jwt.claims', '', true);
insert into r select 'claim', public.call_ai_claim(5, 'worker-1');
select ok((select value -> 'calls' from r where label = 'claim') @> jsonb_build_array(jsonb_build_object('call_id', pg_temp.cid())), 'the worker claims it');
select lives_ok(format($$ select public.call_ai_finish(%L, 'worker-1', '{"status": "done", "engine": "self_hosted", "audio_seconds": 70, "transcript": "Haan ji, main kal aaunga.", "interest": "hot", "outcome": "connected", "visit_intent": true, "visit_when": "kal", "summary": "Plans to visit (kal).", "evidence": ["Haan ji, main kal aaunga."], "signals": ["visit"]}') $$, pg_temp.cid()), 'and gives its reading');
select pg_temp.sign_in('boss');
insert into r select 'ins', public.crm_v1_call_insights('{}');
select ok((select value #>> '{counts,differs}' from r where label = 'ins')::int >= 1, 'a reading that differs from the caller''s sheet is highlighted');
select ok(exists (select 1 from r, jsonb_array_elements(value -> 'rows') x where label = 'ins' and x #>> '{ai,interest}' = 'hot' and (x ->> 'differs')::boolean
                    and x #>> '{call,interest}' = 'not_interested'), '... showing both');
select is((select interest from customer.calls_all where id = pg_temp.cid()), 'not_interested', 'the reading never changes the caller''s sheet');
select ok((select i.outcome not like '%kal%' from customer.interactions_all i join customer.calls_all c on c.interaction_id = i.id where c.id = pg_temp.cid()),
          '... nor the Timeline');
select pg_temp.sign_in('caller');
select throws_ok($$ select public.crm_v1_call_insights('{}') $$, '42501', NULL, 'the caller cannot see readings');

select * from finish();
rollback;
