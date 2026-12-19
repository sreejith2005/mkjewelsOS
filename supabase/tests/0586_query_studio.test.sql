-- 0586: Query Studio: who may run and save, owner-only saved queries, the run log, no SQL text execution (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; t2 uuid; b uuid; b2 uuid; d uuid; d2 uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('QS test', 'qs-test') returning id into t;
  insert into tenants(name, slug) values ('QS other', 'qs-other') returning id into t2;
  insert into branches(tenant_id, name, code) values (t, 'CI Main', 'QS01') returning id into b;
  insert into branches(tenant_id, name, code) values (t, 'CI Second', 'QS02') returning id into b2;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'QSD1') returning id into d;
  insert into fx values ('tenant', t), ('other_tenant', t2);
  for p in select * from (values
      ('owner', 'super_admin', 'active', true, 'QS01'),
      ('owner_other', 'super_admin', 'active', true, 'OTHER'),
      ('admin', 'admin', 'active', true, 'QS01'),
      ('granted', 'manager', 'active', true, 'QS01'),
      ('staff', 'staff', 'active', true, 'QS01')) as x(name, role, status, login, branch) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-qs@test.local', 'x', now(), now())
    returning id into v_auth;
    if p.branch = 'OTHER' then
      insert into branches(tenant_id, name, code) values (t2, 'CI Other', 'QSO1') returning id into v_id;
      insert into departments(tenant_id, branch_id, name, code) values (t2, v_id, 'Other', 'QSD2') returning id into d2;
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t2, v_auth, v_id, d2, 'CI ' || p.name, 'EQS-' || p.name, p.name || '-qs@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    else
      insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
      values (t, v_auth, case when p.branch = 'QS02' then b2 else b end, d, 'CI ' || p.name, 'EQS-' || p.name, p.name || '-qs@test.local', p.role::user_role, p.status::working_status, 'active', p.login) returning id into v_id;
    end if;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  -- Query Studio delegated to one manager through Permission Management.
  insert into user_permission_overrides(user_profile_id, tenant_id, permission_key, effect)
    select (select id from fx where label = 'profile_granted'), t, k, 'grant' from unnest(array['query_studio.run', 'query_studio.save']) k;
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.sign_out() returns void language sql as $$
  select set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true) $$;


-- Grants.
select ok(not has_function_privilege('anon', 'public.query_studio_run(jsonb,uuid)', 'EXECUTE'), 'signed-out callers cannot run');
select ok(not has_table_privilege('authenticated', 'public.query_studio_queries', 'INSERT') and not has_table_privilege('authenticated', 'public.query_studio_queries', 'UPDATE')
      and not has_table_privilege('authenticated', 'public.query_studio_queries', 'DELETE'), 'saved queries change only through the audited functions');
select ok(not has_table_privilege('authenticated', 'public.query_studio_runs', 'SELECT'), 'the run log is not readable from the app');
select ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'query_studio%' and pg_get_functiondef(p.oid) ~* 'execute\s+(format|p_|v_|\$)'), 'no Query Studio function executes text');

-- Who may run.
select pg_temp.sign_in('staff');
set local role authenticated;
select is((public.query_studio_run('{"columns":["name"],"limit":5,"offset":0}'::jsonb))->>'code', '42501', 'staff cannot run (not delegated): a refusal, no rows');
select throws_ok($$ select public.query_studio_save_with_audit(null, 'x', null, null, '{"version":1,"dataset":"customers"}'::jsonb, false) $$, '42501', null, 'staff cannot save');
reset role;
select is((select count(*)::int from query_studio_runs where outcome = 'refused' and actor_profile_id = pg_temp.fid('profile_staff')), 1, 'the refused run is logged (hash only)');

select pg_temp.sign_in('granted');
set local role authenticated;
select throws_ok($$ select public.query_studio_run('{"columns":["name"],"limit":500,"offset":0}'::jsonb) $$, '22023', null, 'at most 100 rows per page');
select lives_ok($$ select public.query_studio_save_with_audit(null, 'Mumbai clients', 'City is Mumbai', 'Mumbai customers', '{"version":1,"dataset":"customers","columns":["name"],"filter":{"match":"all","items":[]},"sort":[],"limit":null}'::jsonb, true) $$, 'a delegated manager can save');
select throws_ok($$ select public.query_studio_save_with_audit(null, 'Bad', null, null, '{"version":1,"dataset":"users"}'::jsonb, false) $$, '22023', null, 'only the client database dataset can be saved');
select throws_ok($$ select public.query_studio_save_with_audit(null, '', null, null, '{"version":1,"dataset":"customers"}'::jsonb, false) $$, '22023', null, 'a name is needed');
select is((select count(*)::int from query_studio_queries), 1, 'the owner sees their saved query');
reset role;

select pg_temp.sign_in('owner');
set local role authenticated;
select is((select count(*)::int from query_studio_queries), 0, 'nobody else sees it, not even the Super Admin');
select throws_ok(format($$ select public.query_studio_delete_with_audit(%L) $$, (select id from query_studio_queries limit 1)), 'P0002', null, 'and nobody else can delete it');
reset role;
select is((select count(*)::int from audit_logs where action = 'query_studio_saved'), 1, 'saving is audited');

select pg_temp.sign_in('owner_other');
set local role authenticated;
select is((select count(*)::int from query_studio_queries), 0, 'another company never sees it');
reset role;

select * from finish();
rollback;
