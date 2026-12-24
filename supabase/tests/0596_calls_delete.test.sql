-- 0596: deleting calls (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0596 test', 'calls-0596') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK596') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 596', 'S0596', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0596') returning id into d;
  for p in select * from (values ('caller', 'crm', 'Zzq Asha Caller', '9820059690'), ('mate', 'crm', 'Zzq Mate Caller', '9820059691'), ('boss', 'super_admin', 'Zzq Sanket Boss', '9820059699')) as x(name, role, full_name, mobile) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0596@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled, personal_mobile)
    values (t, v_auth, b, d, p.full_name, 'E0596-' || p.name, p.name || '-0596@test.local', p.role::user_role, 'active', 'active', true, p.mobile) returning id into v_id;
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
insert into fx select 'ravi', customer.find_or_create_client(pg_temp.fid('tenant'), '9820059601', 'Zzq Ravi Main', 'walkin', now() - interval '50 days');
select set_config('customer.current_franchise', '', true);
create temp table r(label text primary key, value jsonb);
create function pg_temp.row_of(p_label text, p_entry text) returns jsonb language sql as $$
  select x from r, jsonb_array_elements(value -> 'results') x where label = p_label and x ->> 'entry_id' = p_entry $$;

-- A list call that was saved (with its Timeline entry and follow-up), and a call with another number.
select pg_temp.sign_in('boss');
insert into fx select 'list', (public.crm_v1_call_list_save('{"name": "Zzq Demo list"}') ->> 'id')::uuid;
select public.crm_v1_call_list_add(pg_temp.fid('list'), array[(select client_code from customer.clients_all where id = pg_temp.fid('ravi'))], array[pg_temp.fid('profile_caller')]);
select pg_temp.sign_in('caller');
insert into r select 'start', public.crm_v1_call_start((select client_code from customer.clients_all where id = pg_temp.fid('ravi')), null,
  (select id from customer.call_list_items_all where client_id = pg_temp.fid('ravi')));
select public.crm_v1_call_save((select (value #>> '{call,id}')::uuid from r where label = 'start'),
  jsonb_build_object('outcome', 'connected', 'interest', 'hot', 'notes', 'Zzq demo', 'follow_up', jsonb_build_object('kind', 'hot', 'due_at', now() + interval '1 day')));
insert into r select 'other', public.crm_v1_call_report(jsonb_build_array(jsonb_build_object('entry_id', 'l-601', 'direction', 'outbound',
  'phone', '+919820000096', 'started_at', now(), 'duration_seconds', 20, 'answered', true)));
insert into fx select 'call', (value #>> '{call,id}')::uuid from r where label = 'start';
insert into fx select 'interaction', interaction_id from customer.calls_all where id = pg_temp.fid('call');
select isnt(pg_temp.fid('interaction'), null, 'the saved call is on the Timeline');

-- Only people given "Delete calls".
select throws_ok(format($$ select public.crm_v1_call_delete(array[%L]::uuid[]) $$, pg_temp.fid('call')), '42501', NULL, 'a caller cannot delete calls');
select is((public.crm_v1_call_options() ->> 'can_delete')::boolean, false, '... and is not offered it');
select pg_temp.sign_in('boss');
select is((public.crm_v1_call_options() ->> 'can_delete')::boolean, true, 'Super Admin may delete calls');
select throws_ok($$ select public.crm_v1_call_delete(array[]::uuid[]) $$, '22023', NULL, 'at least one call');

insert into r select 'deleted', public.crm_v1_call_delete(array[pg_temp.fid('call'), (select id from customer.calls_all where device_entry_id = 'l-601'), gen_random_uuid()]);
select is((select (value ->> 'deleted')::int from r where label = 'deleted'), 2, 'the calls are deleted (an unknown id is ignored)');
select is((select count(*)::int from customer.interactions_all where id = pg_temp.fid('interaction')), 0, '... with the Timeline entry');
select is((select count(*)::int from customer.follow_ups_all where client_id = pg_temp.fid('ravi') and status = 'open'), 0, '... and the follow-up it opened');
select is((select status || '|' || coalesce(last_call_id::text, 'none') from customer.call_list_items_all where client_id = pg_temp.fid('ravi')), 'pending|none',
          'the list client goes back to its list');
select is((select count(*)::int from public.audit_logs where action = 'crm_call_deleted' and tenant_id = pg_temp.fid('tenant')), 2, 'each deletion is audited');
select is((select count(*)::int from public.audit_logs where action = 'crm_call_deleted' and tenant_id = pg_temp.fid('tenant') and old_value::text like '%9820000096%'), 0,
          '... without the number');

select * from finish();
rollback;
