-- 0483: the AI clean-up uses as little AI as possible.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid;
begin
  insert into tenants(name, slug) values ('0483 test', 'customer-0483') returning id into t;
  insert into branches(tenant_id, name, code) values (t, '0483 Store', 'S0483') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0483') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss-0483@test.local', 'x', now(), now())
  returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0483 boss', 'E0483-boss', 'boss-0483@test.local', 'super_admin', 'active', 'active', true);
  insert into fx values ('boss', v_auth);
end $$;
create function pg_temp.sign_in() returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = 'boss'), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = 'boss')::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

-- Hints: the places a spelling's own words name.
select ok(customer.std_ai_hints('city', 'zzq koliwada mumbai') @> '[{"code": "place:mumbai"}]', 'a spelling''s words bring the place they name');

-- Only spellings the rules could not do, with short requests.
delete from customer.std_ai_queue;
insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources)
values ('beverage', 'zzq shake', 3, 3, 'unmapped', false, '["ZZQ Shake"]', '[]'),
       ('beverage', 'zzq lassi', 2, 2, 'unmapped', false, '["ZZQ Lassi"]', '[]')
on conflict (field_key, input_key) do update set status = 'unmapped', has_rule = false;
insert into customer.std_ai_queue (field_key, input_key) values ('beverage', 'zzq shake'), ('beverage', 'zzq lassi') on conflict do nothing;
update customer.std_ai_settings set enabled = true, daily_calls = 1000, started_at = now() - interval '1 hour', enqueue_requested = false;
create temp table b1 as select public.customer_std_ai_claim(25) as r;
select is((select r ->> 'field' from b1), 'beverage', 'the AI gets the beverage spellings');
select ok((select jsonb_array_length(t -> 'values') > 0 from b1, jsonb_array_elements(r -> 'targets') t where t ->> 'field' = 'sugar'), 'a paired field (Sugar) sends its short list');
select ok((select bool_and(jsonb_array_length(t -> 'values') = 0 and (t ->> 'long')::boolean) from b1, jsonb_array_elements(r -> 'targets') t
            where t ->> 'policy' = 'place' or t ->> 'field' in ('salesperson', 'occupation', 'store')), 'places and unrelated fields are sent by name only');
select ok((select bool_and(i ? 'hints') from b1, jsonb_array_elements(r -> 'items') i), 'each spelling carries its hints');

-- Answers are kept before they are applied; a kept answer is never asked again.
select is(public.customer_std_ai_keep((select (r ->> 'run_id')::uuid from b1),
  '[{"input_key": "zzq shake", "outputs": [{"field": "beverage", "new": {"label": "Zzq Shake"}}], "confidence": 0.97, "reason": "A drink"}]', '{"provider": "anthropic", "model": "test"}'),
  1, 'the answer is kept');
update customer.std_ai_queue set state = 'pending', next_at = now(), run_id = null where state = 'asking';
update customer.std_ai_runs set status = 'failed' where id = (select (r ->> 'run_id')::uuid from b1);
create temp table b2 as select public.customer_std_ai_claim(25) as r;
select is((select r -> 'cached' -> 0 ->> 'input_key' from b2), 'zzq shake', 'after a failed save the kept answer comes back');
select ok(not exists (select 1 from b2, jsonb_array_elements(r -> 'items') i where i ->> 'input_key' = 'zzq shake'), '... and is not asked again');
select public.customer_std_ai_complete((select (r ->> 'run_id')::uuid from b2), (select r -> 'cached' from b2), '[]', '{}');
select ok(not exists (select 1 from customer.std_ai_answers where input_key = 'zzq shake'), 'a kept answer is let go once applied');

-- At most two tries: zzq lassi went unanswered in both batches.
select is((select attempts from customer.std_ai_queue where input_key = 'zzq lassi'), 2, 'an unanswered spelling was tried twice');
select is((select state from customer.std_ai_queue where input_key = 'zzq lassi'), 'failed', '... then waits for a person');

-- Nothing left: the AI stops by itself.
delete from customer.std_ai_queue where state <> 'failed';
select is(public.customer_std_ai_claim(25) ->> 'reason', 'finished', 'nothing left: it says finished');
select ok(not (select enabled from customer.std_ai_settings) and (select finished_at is not null from customer.std_ai_settings), '... and switches itself off');
select is(public.customer_std_ai_claim(25) ->> 'reason', 'paused', 'it does not start again by itself');

-- The page shows what the AI used; starting again clears "finished".
select pg_temp.sign_in();
select ok((public.customer_std_ai_progress() -> 'usage' ->> 'month_batches')::integer >= 2, 'progress shows the batches used this month');
select ok(public.customer_std_ai_progress() ? 'finished_at', '... and when it stopped by itself');
select public.customer_std_ai_auto(true);
select ok((select finished_at is null and enabled from customer.std_ai_settings), 'pressing the button starts it again');

select * from finish();
rollback;
