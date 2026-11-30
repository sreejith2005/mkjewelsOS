-- 0464: AI clean-up v2. Owner brief examples (synthetic customers only):
-- Coffee, No Sugar / COLD COFFEE / 3 Cold Coffee / Tea, Coffee / MUMBAI in
-- Community / UP in Community / Maharashtra in City / India in State /
-- Kashmiri; partial answers, retries, two AIs, automatic records, re-checks.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(44);

-- Fields are standardized without anyone turning them on; protected ones are not.
select is((select policy from customer.field_catalog where key = 'occupation'), 'reference', 'occupation is cleaned up');
select is((select multi from customer.field_catalog where key = 'beverage'), true, 'a beverage answer can hold several drinks');
select is((select sensitive from customer.field_catalog where key = 'gender'), true, 'gender is sensitive');
select is((select count(*) from customer.field_catalog where key in ('name', 'phone', 'email', 'dob', 'feedback', 'address') and policy <> 'none'),
  0::bigint, 'names, phones, email, dates, notes and addresses are never rewritten');

create temp table fx(label text primary key, id uuid);
insert into tenants(name, slug) values ('0464 test', 'customer-0464');
insert into fx select 'tenant', id from tenants where slug = 'customer-0464';
create function pg_temp.client(p_phone text) returns uuid language sql as $$
  select customer.find_or_create_client((select id from fx where label = 'tenant'), p_phone, 'Synthetic ' || p_phone, 'walkin', now()) $$;
create function pg_temp.answer(p_client uuid, p_field text, p_value text, p_source text default 'walkin') returns void language sql as $$
  select customer.set_field_value(p_client, p_field, p_value, p_source, now()) $$;

insert into fx select 'a', pg_temp.client('9820064001');
insert into fx select 'b', pg_temp.client('9820064002');
insert into fx select 'c', pg_temp.client('9820064003');
insert into fx select 'd', pg_temp.client('9820064004');
select pg_temp.answer((select id from fx where label = 'a'), 'beverage', 'Coffee, No Sugar');
select pg_temp.answer((select id from fx where label = 'b'), 'beverage', 'COLD COFFEE');
select pg_temp.answer((select id from fx where label = 'c'), 'beverage', '3 Cold Coffee');
select pg_temp.answer((select id from fx where label = 'd'), 'beverage', 'Tea, Zzqberry Shake');
select pg_temp.answer((select id from fx where label = 'a'), 'community', 'MUMBAI');
select pg_temp.answer((select id from fx where label = 'b'), 'community', 'Kashmiri');
select pg_temp.answer((select id from fx where label = 'c'), 'community', 'Zzq Pradesh Folk');
select pg_temp.answer((select id from fx where label = 'b'), 'city', 'Maharashtra');
select pg_temp.answer((select id from fx where label = 'c'), 'state', 'India');
select customer.recount_dirty_std_values(60);

-- Two unread parts of one answer are both kept (index fixed).
select is((select count(*) from customer.value_interpretations i join customer.client_field_values v on v.id = i.field_value_id
            where v.client_id = (select id from fx where label = 'd') and v.field_key = 'beverage' and i.status = 'unmapped'), 2::bigint,
  '"Tea, Zzqberry Shake" keeps both unread drinks');
-- Places in the wrong place field are already moved without AI.
select is((select state from customer.clients where id = (select id from fx where label = 'b')), 'Maharashtra', 'Maharashtra written as a city fills State');
select is((select country from customer.clients where id = (select id from fx where label = 'c')), 'India', 'India written as a state fills Country');

-- Open spellings join the queue by themselves.
select ok(exists (select 1 from customer.std_ai_queue where field_key = 'beverage' and input_key = 'cold coffee' and state = 'pending'), 'a new spelling waits for the AI');
select ok(not exists (select 1 from customer.std_ai_queue where field_key = 'city' and input_key = 'maharashtra'), 'a spelling already understood does not');

-- Paused: nothing is handed out.
select is(public.customer_std_ai_claim(40) ->> 'reason', 'paused', 'nothing runs until someone starts it');
update customer.std_ai_settings set enabled = true;
-- Only our spellings in this test.
update customer.std_ai_queue set state = 'done' where not (input_key in ('coffee', 'no sugar', 'cold coffee', '3 cold coffee', 'tea', 'zzqberry shake', 'mumbai', 'kashmiri', 'zzq pradesh folk'));

create temp table b1 as select public.customer_std_ai_claim(40) as r;
select is((select r ->> 'field' from b1), 'beverage', 'the field with most waiting spellings first');
select is((select jsonb_array_length(r -> 'items') from b1), 6, 'all six beverage spellings');
select ok((select r -> 'targets' @> '[{"field": "sugar"}]' and not (r -> 'targets' @> '[{"field": "community"}]') from b1),
  'a beverage answer may fill Sugar, never Community');
select ok((select bool_and(x ->> 'state' = 'asking') from (select to_jsonb(q) x from customer.std_ai_queue q where q.run_id = (select (r ->> 'run_id')::uuid from b1)) t), 'claimed spellings are leased');
select ok(not exists (select 1 from jsonb_array_elements((select r -> 'items' from b1)) i where i ? 'name' or i ? 'phone'), 'no customer details are handed out');

-- Answers: Coffee (new), No Sugar (moves to Sugar), Cold Coffee (new, under
-- Coffee), 3 Cold Coffee (Cold Coffee + Quantity 3), Tea (new), and no answer
-- for Zzqberry Shake.
select ok((select public.customer_std_ai_check((r ->> 'run_id')::uuid, '[{"input_key": "tea", "outputs": [{"field": "beverage", "new": {"label": "Chai"}}], "confidence": 0.95}]') from b1)
           -> 'second' @> '["zzqberry shake"]' and (select public.customer_std_ai_check((r ->> 'run_id')::uuid, '[{"input_key": "tea", "outputs": [{"field": "beverage", "new": {"label": "Chai"}}], "confidence": 0.95}]') from b1)
           -> 'lossy' ? 'tea', 'an unanswered spelling gets a second opinion; an answer that loses words is named (0468)');
create temp table c1 as select public.customer_std_ai_complete((select (r ->> 'run_id')::uuid from b1), jsonb_build_array(
  jsonb_build_object('input_key', 'coffee', 'outputs', jsonb_build_array(jsonb_build_object('field', 'beverage', 'new', jsonb_build_object('label', 'Coffee'))), 'confidence', 0.98, 'reason', 'Coffee'),
  jsonb_build_object('input_key', 'no sugar', 'outputs', jsonb_build_array(jsonb_build_object('field', 'sugar', 'new', jsonb_build_object('label', 'No Sugar'))), 'confidence', 0.97, 'reason', 'A sugar preference'),
  jsonb_build_object('input_key', 'cold coffee', 'outputs', jsonb_build_array(jsonb_build_object('field', 'beverage', 'new', jsonb_build_object('label', 'Cold Coffee', 'parent', null))), 'confidence', 0.97),
  jsonb_build_object('input_key', '3 cold coffee', 'outputs', jsonb_build_array(jsonb_build_object('field', 'beverage', 'new', jsonb_build_object('label', 'Cold Coffee')),
                                                                                  jsonb_build_object('field', 'details', 'text', 'Quantity 3')), 'confidence', 0.95),
  jsonb_build_object('input_key', 'tea', 'outputs', jsonb_build_array(jsonb_build_object('field', 'beverage', 'new', jsonb_build_object('label', 'Chai'))), 'confidence', 0.95)
), jsonb_build_array(
  jsonb_build_object('input_key', 'tea', 'outputs', jsonb_build_array(jsonb_build_object('field', 'beverage', 'new', jsonb_build_object('label', 'Tea'))), 'confidence', 0.99)
), '{"provider": "anthropic", "model": "test", "secondary_provider": "openai", "secondary_model": "test"}') as r;
select is((select r from c1), '{"applied": 5, "review": 0, "unchanged": 0, "retry": 1, "failed": 0}'::jsonb,
  'five applied with evidence (Tea from the second AI, which kept the word), the unanswered one retries');

select ok(exists (select 1 from customer.ref_values where domain = 'beverage' and label = 'Cold Coffee'), 'Cold Coffee is a value of its own');
select is((select count(*) from customer.ref_values where domain = 'beverage' and label = 'Cold Coffee'), 1::bigint, '... created once for two spellings');
select is((select approved_by from customer.std_rules where field_key = 'beverage' and input_key = 'cold coffee' and status = 'approved'), null::uuid,
  'an automatic decision has no person as approver');
select ok((select auto_applied and (evidence ->> 'why') ~ '(as written|matches)' from customer.std_rules where field_key = 'beverage' and input_key = 'cold coffee' and status = 'approved'),
  '... is marked automatic, with its evidence');
select ok(exists (select 1 from audit_logs where action = 'customer_std_rule_auto_applied' and new_value ->> 'input_key' = 'cold coffee'), '... and audited as automatic');
select is((select outputs -> 0 ->> 'code' from customer.std_rules where field_key = 'beverage' and input_key = 'tea' and status = 'approved'), 'beverage:tea',
  'when only the second AI keeps the written word, its answer is used (0468)');
select is((select state from customer.std_ai_queue where field_key = 'beverage' and input_key = 'tea'), 'done', '... and it is done');
select ok((select state = 'pending' and attempts = 1 and next_at > now() from customer.std_ai_queue where field_key = 'beverage' and input_key = 'zzqberry shake'),
  'an unanswered spelling goes back to the queue for later');

-- The rules reach the customers.
select customer.process_std_jobs(30);
select ok((select std_values -> 'beverage' @> '["Coffee"]' from customer.clients where id = (select id from fx where label = 'a')), '"Coffee, No Sugar": Coffee');
select is((select sugar from customer.clients where id = (select id from fx where label = 'a')), 'No Sugar', '... and No Sugar in Sugar');
select is((select beverage from customer.clients where id = (select id from fx where label = 'b')), 'Cold Coffee', '"COLD COFFEE": Cold Coffee, not Coffee');
select ok((select std_values -> 'beverage' @> '["Cold Coffee"]' from customer.clients where id = (select id from fx where label = 'c')), '"3 Cold Coffee": Cold Coffee');
select ok(exists (select 1 from customer.client_field_values where client_id = (select id from fx where label = 'c') and field_key = 'std_details'
                    and value = 'Beverage: Quantity 3' and source = 'std_derived'), '... and its quantity kept as a detail');
select is((select count(*) from customer.client_field_values where client_id = (select id from fx where label = 'c') and field_key = 'beverage' and value = '3 Cold Coffee'),
  1::bigint, 'what was written is kept');

-- Next batch: Community.
create temp table b2 as select public.customer_std_ai_claim(40) as r;
select is((select r ->> 'field' from b2), 'community', 'then Community');
select ok(not (select r -> 'targets' @> '[{"field": "gender"}]' from b2), 'a community answer may not fill Gender');
create temp table c2 as select public.customer_std_ai_complete((select (r ->> 'run_id')::uuid from b2), jsonb_build_array(
  jsonb_build_object('input_key', 'mumbai', 'outputs', jsonb_build_array(jsonb_build_object('field', 'city', 'code', 'place:mumbai')), 'confidence', 0.97, 'reason', 'A city, not a community'),
  jsonb_build_object('input_key', 'kashmiri', 'outputs', jsonb_build_array(jsonb_build_object('field', 'community', 'new', jsonb_build_object('label', 'Kashmiri'))), 'confidence', 0.96),
  jsonb_build_object('input_key', 'zzq pradesh folk', 'outputs', jsonb_build_array(jsonb_build_object('field', 'gender', 'code', 'gender:female')), 'confidence', 0.99)
), '[]', '{"provider": "anthropic", "model": "test"}') as r;
select is((select r ->> 'applied' from c2), '2', 'MUMBAI and Kashmiri applied');
select is((select state from customer.std_ai_queue where field_key = 'community' and input_key = 'zzq pradesh folk'), 'pending', 'an answer that moves anything into a sensitive field is refused');
select customer.process_std_jobs(30);
select is((select city from customer.clients where id = (select id from fx where label = 'a')), 'Mumbai', 'MUMBAI written in Community fills City');
select ok(coalesce((select std_codes -> 'community' from customer.clients where id = (select id from fx where label = 'a')), 'null') = 'null'
          or not ((select std_codes -> 'community' from customer.clients where id = (select id from fx where label = 'a')) @> '"place:mumbai"'),
  '... and is not a community');
select is((select community from customer.clients where id = (select id from fx where label = 'b')), 'Kashmiri', 'Kashmiri stays Kashmiri (a new value, nothing chosen for the person)');

-- Five failed tries: failed, and counted.
update customer.std_ai_queue set attempts = 5, next_at = now() where field_key = 'beverage' and input_key = 'zzqberry shake';
create temp table b3 as select public.customer_std_ai_claim(40) as r;
select public.customer_std_ai_complete((select (r ->> 'run_id')::uuid from b3), '[]', '[]', '{}');
select is((select state from customer.std_ai_queue where field_key = 'beverage' and input_key = 'zzqberry shake'), 'failed', 'after 5 tries without an answer it is failed, not done');

-- A provider outage gives the batch back.
update customer.std_ai_queue set state = 'pending', attempts = 0, next_at = now() where field_key = 'community' and input_key = 'zzq pradesh folk';
create temp table b4 as select public.customer_std_ai_claim(40) as r;
select public.customer_std_ai_abandon((select (r ->> 'run_id')::uuid from b4), 'provider down');
select is((select state from customer.std_ai_queue where field_key = 'community' and input_key = 'zzq pradesh folk'), 'pending', 'an outage returns the batch to the queue');

-- Re-checking earlier decisions: a person mapped "zzq iced latte" to Coffee
-- (fewer words than written).
insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources)
values ('beverage', 'zzq iced latte', 3, 3, 'standardized', true, '["ZZQ Iced Latte"]', '[]') on conflict do nothing;
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, approved_at)
values ('beverage', 'zzq iced latte', jsonb_build_array(jsonb_build_object('field', 'beverage', 'code', 'beverage:coffee')), 'approved', 'person', now());
select ok(customer.std_ai_queue_rechecks() >= 1, 'a decision that dropped words is queued for a re-check');
update customer.std_ai_queue set next_at = now() - interval '1 minute' where input_key = 'zzq iced latte';
update customer.std_ai_queue set state = 'done' where field_key <> 'beverage' or input_key <> 'zzq iced latte';
create temp table b5 as select public.customer_std_ai_claim(40) as r;
select ok((select r -> 'items' -> 0 -> 'current' ->> 'decided_by' = 'person' from b5), 'the AI sees the earlier decision');
select public.customer_std_ai_complete((select (r ->> 'run_id')::uuid from b5), jsonb_build_array(
  jsonb_build_object('input_key', 'zzq iced latte', 'outputs', jsonb_build_array(jsonb_build_object('field', 'beverage', 'new', jsonb_build_object('label', 'ZZQ Iced Latte', 'parent', 'beverage:coffee'))), 'confidence', 0.97)),
  '[]', '{}');
select ok((select state = 'review' and last_error = 'Changes a decision a person made' from customer.std_ai_queue where input_key = 'zzq iced latte'),
  'a person''s decision is never replaced without a person');
select ok(exists (select 1 from customer.std_rules where input_key = 'zzq iced latte' and status = 'approved' and proposed_by = 'person'), '... it stays until then');

select * from finish();
rollback;
