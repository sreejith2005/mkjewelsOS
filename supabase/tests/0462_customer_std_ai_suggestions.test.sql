-- 0462: AI suggestions are drafts checked by the database; a person approves.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0462 test', 'customer-0462') returning id into t;
  insert into branches(tenant_id, name, code) values (t, '0462 Store', 'S0462') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0462') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0462@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0462 ' || p.name, 'E0462-' || p.name, p.name || '-0462@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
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

select pg_temp.sign_in('staff');
select throws_ok($$select public.customer_std_ai_start('city')$$, '42501', null, 'staff cannot ask for suggestions');

select pg_temp.sign_in('boss');
create temp table run as select public.customer_std_ai_start('city', 4) as r;
select is(jsonb_array_length((select r -> 'items' from run)), 4, 'the four open spellings are handed out, most customers first');
select is((select r -> 'items' -> 0 ->> 'input_key' from run), 'zzq mumbaii', '... most customers first');
select ok((select r -> 'values' @> '[{"code": "place:mumbai"}]' from run), 'the correct values include the big cities');
select ok(not exists (select 1 from jsonb_array_elements((select r -> 'items' from run)) i where i ? 'name' or i ? 'phone'), 'no customer details are handed out');
select ok(not exists (select 1 from jsonb_array_elements(public.customer_std_ai_start('city', 60) -> 'items') i where i ->> 'input_key' like 'zzq %'),
  'a spelling already given is not handed out again');

select is(public.customer_std_ai_finish((select (r ->> 'run_id')::uuid from run), jsonb_build_array(
  jsonb_build_object('input_key', 'zzq mumbaii', 'action', 'map', 'code', 'place:mumbai', 'confidence', 0.97, 'reason', 'Mumbai with an extra i'),
  jsonb_build_object('input_key', 'zzq sion mumbai', 'action', 'new', 'label', 'Zzq Sion', 'kind', 'locality', 'parent', 'place:mumbai', 'confidence', 0.92, 'reason', 'Sion is an area of Mumbai'),
  jsonb_build_object('input_key', 'zzq paris', 'action', 'new', 'label', 'Zzq Paris', 'kind', 'city', 'parent', null, 'confidence', 0.9),
  jsonb_build_object('input_key', 'zzq test', 'action', 'status', 'status', 'invalid', 'confidence', 0.6, 'reason', 'Test entry'),
  jsonb_build_object('input_key', 'not given', 'action', 'map', 'code', 'place:mumbai', 'confidence', 1),
  jsonb_build_object('input_key', 'zzq mumbaii', 'action', 'map', 'code', 'place:nowhere', 'confidence', 1)
), '{"provider": "anthropic", "model": "test"}'), '{"proposed": 3, "skipped": 3, "applied": 0}'::jsonb,
  'checked answers become drafts; a city without a country, a spelling not given and a second answer are dropped');

select is((select count(*) from customer.std_rules where field_key = 'city' and input_key like 'zzq %' and status = 'draft' and proposed_by = 'ai'), 3::bigint, '... as AI drafts');
select ok(not exists (select 1 from customer.ref_values where label = 'Zzq Sion'), 'a suggested new value is not created yet');
select is((select has_rule from customer.std_value_stats where field_key = 'city' and input_key = 'zzq mumbaii'), true, 'a suggested spelling leaves Spellings to check');
select throws_ok($$select public.customer_std_ai_finish((select (r ->> 'run_id')::uuid from run), '[]')$$, 'P0002', null, 'a finished run takes no more answers');

create temp table s as select public.customer_std_ai_suggestions('city') as r;
select is((select (r ->> 'sure')::int from s), 2, 'two sure suggestions');
select is((select (r ->> 'check')::int from s), 1, 'one to check');
select is((select r -> 'items' -> 0 -> 'outputs' -> 0 -> 'value' ->> 'label' from s), 'Mumbai', 'the surest first, with the value it means');
select ok((select r -> 'items' -> 1 -> 'outputs' -> 0 -> 'create' ->> 'label' = 'Zzq Sion' and r -> 'items' -> 1 -> 'outputs' -> 0 -> 'parent' ->> 'label' = 'Mumbai' from s),
  'a new area shows the city it is in');

select pg_temp.sign_in('staff');
select throws_ok($$select public.customer_std_ai_review(array(select (x ->> 0)::uuid from jsonb_array_elements((select r -> 'sure_ids' from s)) x), true)$$, '42501', null, 'staff cannot approve');

select pg_temp.sign_in('boss');
select is(public.customer_std_ai_review(array(select (x #>> '{}')::uuid from jsonb_array_elements((select r -> 'sure_ids' from s)) x), true) ->> 'done', '2', 'approve all sure ones');
select is((select outputs -> 0 ->> 'code' from customer.std_rules where field_key = 'city' and input_key = 'zzq sion mumbai' and status = 'approved'), 'place:mumbai-zzq-sion',
  'approving a new area creates it under its city and maps the spelling to it');
select ok(exists (select 1 from customer.std_jobs where field_key = 'city' and input_key = 'zzq mumbaii'), 'approved suggestions are applied to customers');
select is(public.customer_std_ai_review(array(select id from customer.std_rules where input_key = 'zzq test' and status = 'draft'), false) ->> 'done', '1', 'reject one');

select * from finish();
rollback;
