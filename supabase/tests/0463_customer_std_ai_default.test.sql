-- 0463: AI suggestions are drafts checked by the database; a person approves.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0463 test', 'customer-0463') returning id into t;
  insert into branches(tenant_id, name, code) values (t, '0463 Store', 'S0463') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0463') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0463@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0463 ' || p.name, 'E0463-' || p.name, p.name || '-0463@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
end $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- Four open spellings of city.
insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources)
values ('city', 'zzq mumbaii', 9, 9, 'unmapped', false, '["ZZQ MUMBAII"]', '["Master sheet"]'),
       ('city', 'zzq sion mumbai', 5, 5, 'unmapped', false, '["ZZQ SION, MUMBAI"]', '[]'),
       ('city', 'zzq paris', 2, 2, 'unmapped', false, '["ZZQ Paris"]', '[]'),
       ('city', 'zzq test', 1, 1, 'unmapped', false, '["ZZQ Test"]', '[]')
on conflict (field_key, input_key) do update set status = 'unmapped', has_rule = false;
-- Other open city spellings (from the local seed) do not take this run's places.
update customer.std_value_stats set customers = 0 where field_key = 'city' and input_key not like 'zzq %';

insert into customer.std_ref_counts (value_id, customers) values (customer.ref_by_code('place:mumbai'), 100000)
on conflict (value_id) do update set customers = 100000;

select pg_temp.sign_in('boss');
create temp table run as select public.customer_std_ai_start('city', 4) as r;
select is(public.customer_std_ai_finish((select (r ->> 'run_id')::uuid from run), jsonb_build_array(
  jsonb_build_object('input_key', 'zzq mumbaii', 'action', 'map', 'code', 'place:mumbai', 'confidence', 0.97, 'reason', 'Mumbai with an extra i'),
  jsonb_build_object('input_key', 'zzq sion mumbai', 'action', 'new', 'label', 'Zzq Sion', 'kind', 'locality', 'parent', 'place:mumbai', 'confidence', 0.92),
  jsonb_build_object('input_key', 'zzq test', 'action', 'status', 'status', 'invalid', 'confidence', 0.6)
), '{"provider": "anthropic", "model": "test"}', null, true) ->> 'applied', '1', 'sure suggestions with evidence are applied at once (0464)');
select is((select status from customer.std_rules where input_key = 'zzq sion mumbai' and proposed_by = 'ai'), 'approved', '... a new area written with its city');
select ok(exists (select 1 from customer.ref_values where label = 'Zzq Sion'), '... is created');
select is((select status from customer.std_rules where input_key = 'zzq mumbaii' and proposed_by = 'ai'), 'draft', 'sure but not matching what was written: a person decides (0464)');
create temp table s as select public.customer_std_ai_suggestions('city') as r;
select is((select (r ->> 'applied')::int from s), 1, 'the page counts what the AI applied');
select is((select (r ->> 'total')::int from s), 2, '... and what waits');
select ok(exists (select 1 from public.audit_logs where action = 'customer_std_rule_auto_applied' and new_value ->> 'input_key' = 'zzq sion mumbai')
          and (select approved_by is null and auto_applied from customer.std_rules where input_key = 'zzq sion mumbai' and status = 'approved'),
  'an automatic approval is recorded as the AI''s, not the person''s (0464)');

select * from finish();
rollback;
