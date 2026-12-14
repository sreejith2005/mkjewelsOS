-- 0558: customer searches and page opens are limited per person; refusals and
-- exports are kept as security events (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; m uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0558 test', 'crm-0558') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK558') returning id into m;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 558', 'S0558', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0558') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m);
  for p in select * from (values ('crm', 'crm'), ('sales', 'staff'), ('boss', 'admin')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0558@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0558 ' || p.name, 'E0558-' || p.name, p.name || '-0558@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth), ('profile_' || p.name, v_id);
  end loop;
  insert into user_permission_overrides (user_profile_id, tenant_id, permission_key, effect)
  values ((select id from fx where label = 'profile_boss'), t, 'customers.export', 'grant');
end $$;
create function pg_temp.fid(p_label text) returns uuid language sql as $$ select id from fx where label = p_label $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fid(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fid(p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.as_app(p_on boolean) returns void language sql as $$
  select set_config('request.headers', case when p_on then '{"x-client-info": "supabase-js-web/2.49.0"}' else '{"x-client-info": "supabase-js-deno/2.49.0"}' end, true) $$;
create function pg_temp.events(p_who text, p_kind text) returns integer language sql as $$
  select count(*)::int from customer.security_events where user_profile_id = pg_temp.fid('profile_' || p_who) and kind = p_kind $$;

select set_config('customer.current_franchise', pg_temp.fid('mumbai')::text, true);
select set_config('customer.book', 'v2', true);
insert into fx select 'v2_asha', customer.find_or_create_client(pg_temp.fid('tenant'), '9820058011', 'Zzq Asha Secret', 'crm_walkin', now() - interval '3 days');
select set_config('customer.book', 'main', true);
select set_config('customer.current_franchise', '', true);

-- Structure.
select ok((select bool_and(c.relrowsecurity) from pg_class c where c.oid in ('customer.security_events'::regclass, 'customer.access_counts'::regclass, 'customer.security_limits'::regclass)),
          'the new tables have row security');
select ok(not has_table_privilege('authenticated', 'customer.security_events', 'SELECT') and not has_table_privilege('authenticated', 'customer.access_counts', 'INSERT'),
          'staff cannot read or write them directly');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(crm|customer)_' and p.proname !~ '__'
            and p.prosrc ~ 'customer\.mask_out\(v_result' and p.prosrc !~ 'customer\.refuse\('), 0, 'every masking wrapper keeps refusals and counts');
select ok(position('customer.refuse' in (select prosrc from pg_proc where proname = 'crm_v2_walkin_lookup' and pronamespace = 'public'::regnamespace)) > 0,
          'the walk-in lookup is counted too');

-- Searches: 30 a minute.
select pg_temp.sign_in('crm');
select pg_temp.as_app(false);
select lives_ok($$ select public.crm_v2_clients('Zzq', 5, 0) from generate_series(1, 30) $$, '30 searches in a minute are fine');
select throws_ok($$ select public.crm_v2_clients('Zzq', 5, 0) $$, '53400', 'Too many customer searches (30 a minute). Wait a minute and try again.',
                 'the 31st is refused');
select is(pg_temp.events('crm', 'rate_limited'), 0, 'outside the web app (SQL, Edge Functions) the refusal is raised, and rolls back with the request');
select pg_temp.as_app(true);
select is(public.crm_v2_clients('Zzq', 5, 0) ->> 'code', '53400', 'from the app the refusal comes back as an answer');
select is(public.crm_v2_clients('Zzq', 5, 0) ->> 'jewelos_refused', 'true', '... marked for the app to turn into an error');
select is(pg_temp.events('crm', 'rate_limited'), 2, '... and each refusal is kept');
select ok((select bool_and(coalesce(message, '') || detail::text !~ 'Secret|9820058011') from customer.security_events where user_profile_id = pg_temp.fid('profile_crm')),
          'a security event holds no searched text and no number');
select is(current_setting('customer.book', true), 'main', 'the caller is left in its own store after a refusal');

-- Page opens: the tenant's setting.
insert into customer.security_limits (tenant_id, profiles_per_hour, reveals_per_day) values (pg_temp.fid('tenant'), 10, 2);
select lives_ok($$ select public.crm_v2_client_360((select client_code from customer.clients_all where id = pg_temp.fid('v2_asha'))) from generate_series(1, 10) $$,
                '10 customer pages in an hour, the tenant''s limit');
select is(public.crm_v2_client_360((select client_code from customer.clients_all where id = pg_temp.fid('v2_asha'))) ->> 'code', '53400', 'the 11th is refused');

-- Reveals follow the setting.
select lives_ok($$ select public.customer_reveal_phone((select client_code from customer.clients_all where id = pg_temp.fid('v2_asha'))) from generate_series(1, 2) $$, 'two reveals');
select throws_ok($$ select public.customer_reveal_phone((select client_code from customer.clients_all where id = pg_temp.fid('v2_asha'))) $$, '42501',
                 'Daily limit of 2 numbers reached', 'the reveal limit is the tenant''s setting');

-- No permission: refused and kept.
select pg_temp.sign_in('sales');
select is(public.crm_v2_clients('Zzq', 5, 0) ->> 'code', '42501', 'someone without CRM V2 is refused');
select is(pg_temp.events('sales', 'refused'), 1, '... and the refusal is kept');

-- People who may export are not limited; an export needs a reason.
select pg_temp.sign_in('boss');
select pg_temp.as_app(false);
select lives_ok($$ select public.customer_list('{}'::jsonb, 5, 0) from generate_series(1, 40) $$, 'people who may export customers are not limited');
select throws_ok($$ select public.customer_export_start('{"columns": ["name"], "file_type": "csv"}'::jsonb) $$, '22023',
                 'Say why this export is needed (5 to 300 characters)', 'an export needs a reason');
select lives_ok($$ select public.customer_export_start('{"columns": ["name"], "file_type": "csv", "reason": "Diwali calling list for Bandra"}'::jsonb) $$,
                'with a reason it starts');
select is((select reason from customer.exports where requested_by = pg_temp.fid('profile_boss') limit 1), 'Diwali calling list for Bandra',
          'the reason is kept on the export');
select is((select detail ->> 'reason' from customer.security_events where user_profile_id = pg_temp.fid('profile_boss') and kind = 'export_started'),
          'Diwali calling list for Bandra', '... and in the security events');
select ok(not exists (select 1 from customer.access_counts where user_profile_id = pg_temp.fid('profile_boss')), '... and their searches are not counted');

select * from finish();
rollback;
