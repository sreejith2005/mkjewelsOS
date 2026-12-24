-- 0592: every phone call in the caller's own Call log (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0592 test', 'calls-0592') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK592') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 592', 'S0592', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0592') returning id into d;
  for p in select * from (values ('caller', 'crm', 'Zzq Asha Caller', '9820059290'), ('boss', 'super_admin', 'Zzq Sanket Boss', '9820059299')) as x(name, role, full_name, mobile) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0592@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile)
    values (t, v_auth, b, d, p.full_name, 'E0592-' || p.name, p.name || '-0592@test.local', p.role::user_role, 'active', 'active', true, p.mobile) returning id into v_id;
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
insert into fx select 'ravi', customer.find_or_create_client(pg_temp.fid('tenant'), '9820059201', 'Zzq Ravi Main', 'walkin', now() - interval '50 days');
select set_config('customer.current_franchise', '', true);
create temp table r(label text primary key, value jsonb);
create function pg_temp.row_of(p_label text, p_entry text) returns jsonb language sql as $$
  select x from r, jsonb_array_elements(value -> 'results') x where label = p_label and x ->> 'entry_id' = p_entry $$;

select pg_temp.sign_in('caller');
insert into r select 'rep', public.crm_v1_call_report(jsonb_build_array(
  -- Dialled from the phone's own dialler to a client.
  jsonb_build_object('entry_id', 'd-1', 'direction', 'outbound', 'phone', '+919820059201', 'started_at', now() - interval '20 minutes',
                     'ended_at', now() - interval '19 minutes', 'duration_seconds', 48, 'answered', true),
  -- Dialled to a number that is nobody's, with a recording found on the phone.
  jsonb_build_object('entry_id', 'd-2', 'direction', 'outbound', 'phone', '+919820000000', 'duration_seconds', 30, 'answered', true,
                     'recording', jsonb_build_object('mime', 'audio/mp4', 'bytes', 1000)),
  -- A colleague called and the caller rejected it.
  jsonb_build_object('entry_id', 'i-3', 'direction', 'inbound', 'phone', '+919820059299', 'duration_seconds', 0, 'answered', false, 'rejected', true),
  jsonb_build_object('entry_id', 'i-4', 'direction', 'inbound', 'phone', null)));
select is(pg_temp.row_of('rep', 'd-1') ->> 'action', 'done', 'a call to a client dialled outside JewelOS is kept');
select is((select direction || '|' || status || '|' || duration_seconds || '|' || answered from customer.calls_all where device_entry_id = 'd-1'),
          'outbound|ended|48|true', '... as an outgoing call with its talk time');
select is((pg_temp.row_of('rep', 'd-1') ->> 'needs_outcome')::boolean, true, '... that asks for its sheet');
select is((select count(*)::int from customer.calls_all c join customer.interactions_all i on i.id = c.interaction_id where c.device_entry_id = 'd-1'), 1, '... on the client''s Timeline');
select is(pg_temp.row_of('rep', 'd-2') ->> 'action', 'upload', 'a call with a number that is not a client is kept too (with its recording since 0594)');
select is((select coalesce(client_id::text, 'none') || '|' || coalesce(interaction_id::text, 'none') || '|' || recording_status from customer.calls_all where device_entry_id = 'd-2'),
          'none|none|pending', '... with no client and no Timeline');
select is((pg_temp.row_of('rep', 'd-2') ->> 'needs_outcome')::boolean, false, '... and asks for no sheet');
select is((select direction || '|' || answered || '|' || rejected from customer.calls_all where device_entry_id = 'i-3'), 'inbound|false|true', 'a rejected call is missed and rejected');
select is(pg_temp.row_of('rep', 'i-4') ->> 'reason', 'no_number', 'a call the phone gave no number for is not kept');

insert into r select 'log', public.crm_v1_call_log('{"direction": "rejected"}', 0, 50);
select is((select value #>> '{rows,0,contact,staff}' from r where label = 'log'), 'Zzq Sanket Boss', 'the Call log names a colleague''s number (Rejected)');
select is((public.crm_v1_call_log('{"direction": "missed"}', 0, 50) ->> 'total')::int, 1, '... and counts the rejected call as missed too');
select is((public.crm_v1_call_log('{}', 0, 50) ->> 'total')::int, 3, 'the caller''s Call log has every call');
select is(jsonb_array_length(public.crm_v1_call_allocations('{}') -> 'unsaved'), 1, 'To fill in has the client''s call only');

select pg_temp.sign_in('boss');
select is((public.crm_v1_call_log(jsonb_build_object('staff', pg_temp.fid('profile_caller')), 0, 50) ->> 'total')::int, 3, 'someone who reviews calls sees every call of the person (0594)');
select is(public.crm_v1_call_get((select id from customer.calls_all where device_entry_id = 'd-2')) ->> 'client', null, '... and opens a call with a number that is not a client');

select pg_temp.sign_in('caller');
insert into r select 'made', public.crm_v1_call_make_client((select id from customer.calls_all where device_entry_id = 'd-2'), 'Zzq Walk New');
select is((select (value #>> '{client,code}') ~ '^MKC-' from r where label = 'made'), true, 'Save as client makes the number a CRM V1 client');
select is((select count(*)::int from customer.calls_all where device_entry_id = 'd-2' and client_id is not null and interaction_id is not null), 1, '... and puts the call on its Timeline');

insert into r select 'wa', public.crm_v1_call_whatsapp_open((select client_code from customer.clients_all where id = pg_temp.fid('ravi')));
select is((select value ->> 'dial' from r where label = 'wa'), '+919820059201', 'opening WhatsApp gives the number');
select is((select count(*)::int from customer.calls_all where channel = 'whatsapp' and staff_user_id = pg_temp.fid('profile_caller')), 0, '... and logs no call');

insert into r select 'out', public.crm_v1_call_dial('9820059201', null, 'log_out', 'phone');
select is((select direction || '|' || answered from customer.calls_all where id = (select (value #>> '{call,id}')::uuid from r where label = 'out')),
          'outbound|true', 'Log a call takes a call the person made outside JewelOS');

select * from finish();
rollback;
