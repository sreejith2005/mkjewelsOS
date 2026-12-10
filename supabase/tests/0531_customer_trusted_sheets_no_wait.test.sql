-- 0531: staff checks and trusted sheets verify customers number by number; staff decisions win; nothing else changes (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0531 test', 'customer-0531') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK531') returning id into m;
  insert into branches(tenant_id, name, code) values (t, '0531 Store', 'S0531') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0531') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('crm', 'crm'), ('crm2', 'crm'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0531@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0531 ' || p.name, 'E0531-' || p.name, p.name || '-0531@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), (p.name || '_profile', v_id);
  end loop;
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
select pg_temp.sign_in('boss');
select public.customer_trusted_source_preview('master_sheet');
create temp table first_ask as select wanted_at from customer.trusted_source_previews where tenant_id = (select id from fx where label = 'tenant') and source = 'master_sheet';
select public.customer_trusted_source_preview('master_sheet');
select is((select wanted_at from customer.trusted_source_previews where tenant_id = (select id from fx where label = 'tenant') and source = 'master_sheet'),
  (select wanted_at from first_ask), 'asking again while a preview is waiting writes nothing (it cannot wait behind the background job)');
select is((public.customer_trusted_source_preview('master_sheet') ->> 'ready')::boolean, false, '... and says it is not ready');
reset role;
select public.customer_verify_pass();
select pg_temp.sign_in('boss');
select is((public.customer_trusted_source_preview('master_sheet') ->> 'ready')::boolean, true, 'the background job counts it');
select lives_ok($$ select public.customer_trusted_source_set('master_sheet', '{}', 'both') $$, 'then the tab can be trusted');

select * from finish();
rollback;
