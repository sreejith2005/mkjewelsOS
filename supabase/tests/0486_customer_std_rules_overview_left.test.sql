-- 0486: the rules box lists what is left for the AI, biggest first, and who decided what (synthetic spellings).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid;
begin
  insert into tenants(name, slug) values ('0486 test', 'customer-0486') returning id into t;
  insert into branches(tenant_id, name, code) values (t, '0486 Store', 'S0486') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0486') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss-0486@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0486 boss', 'E0486-boss', 'boss-0486@test.local', 'super_admin', 'active', 'active', true);
  insert into fx values ('boss', v_auth);
end $$;

delete from customer.std_engine_results;
insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources)
values ('store', 'zzq big store', 900, 900, 'unmapped', false, '["ZZQ Big Store"]', '[]'),
       ('store', 'zzq small store', 3, 3, 'unmapped', false, '["ZZQ small store"]', '[]'),
       ('store', 'zzq decided store', 50, 50, 'unmapped', false, '["ZZQ decided store"]', '[]')
on conflict (field_key, input_key) do update set status = 'unmapped', has_rule = false, customers = excluded.customers;
insert into customer.std_engine_results (field_key, input_key, version, outcome, method)
select 'store', k, customer.std_engine_version(), 'ai', 'none' from unnest(array['zzq big store', 'zzq small store', 'zzq decided store']) k;
-- A person decided one of them since.
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, approved_at)
values ('store', 'zzq decided store', '[{"field": "store", "status": "invalid"}]', 'approved', 'person', now());

select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx), 'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub', (select id from fx)::text, true), set_config('request.jwt.claim.role', 'authenticated', true);
create temp table o as select x from jsonb_array_elements(public.customer_std_rules_overview() -> 'fields') x where x ->> 'field' = 'store';
select is((select x -> 'ai_examples' -> 0 ->> 'spelling' from o), 'zzq big store', 'the biggest spelling left for the AI comes first');
select is((select x -> 'ai_examples' -> 0 ->> 'written' from o), 'ZZQ Big Store', '... as it was written');
select ok(not ((select x -> 'ai_examples' from o) @> '[{"spelling": "zzq decided store"}]'), 'a spelling decided since is not listed');
select is((select (x ->> 'ai')::integer from o), 2, '... nor counted as left for the AI');
select ok((select (x -> 'decided' ->> 'person')::integer >= 1 from o), 'who decided what is counted');

select * from finish();
rollback;
