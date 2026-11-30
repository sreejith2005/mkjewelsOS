-- 0468: an AI answer never loses what was written; every list-like field is cleaned.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

insert into customer.ref_values (domain, code, label) values ('beverage', 'coffee', 'Coffee'), ('beverage', 'tea', 'Tea'), ('beverage', 'tea-coffee', 'Tea,Coffee'),
  ('occupation', 'engineer', 'Engineer'), ('occupation', 'chartered-accountant', 'Chartered Accountant') on conflict do nothing;
insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind)
select id, domain, label, customer.std_key(label), 'label' from customer.ref_values where domain in ('beverage', 'occupation') on conflict do nothing;
create function pg_temp.o(p_code text) returns jsonb language sql as $$ select jsonb_build_array(jsonb_build_object('field', split_part(p_code, ':', 1), 'code', p_code)) $$;

-- Lost words.
select is(customer.std_lost_words('cold coffee', pg_temp.o('beverage:coffee')), array['cold'], '"Cold Coffee" as Coffee loses "cold"');
select is(customer.std_lost_words('masala tea', pg_temp.o('beverage:tea')), array['masala'], '"Masala Tea" as Tea loses "masala"');
select is(customer.std_lost_words('coffee normal sugar', pg_temp.o('beverage:coffee')), array['normal', 'sugar'], '"Coffee, Normal Sugar" as Coffee loses the sugar');
select is(customer.std_lost_words('coffee normal sugar', pg_temp.o('beverage:coffee') || '[{"field": "sugar", "create": {"label": "Normal Sugar"}}]'), '{}'::text[],
  '... Coffee + Normal Sugar keeps everything');
select is(customer.std_lost_words('3 cold coffee', '[{"field": "beverage", "create": {"label": "Cold Coffee"}}, {"field": "std_details", "text": "Quantity 3"}]'), '{}'::text[],
  '"3 Cold Coffee": Cold Coffee + Quantity 3 keeps everything');
select is(customer.std_lost_words('coffe', pg_temp.o('beverage:coffee')), '{}'::text[], 'a typo is not a loss');
select is(customer.std_lost_words('engg', pg_temp.o('occupation:engineer')), '{}'::text[], 'an abbreviation is not a loss');
select is(customer.std_lost_words('ca', pg_temp.o('occupation:chartered-accountant')), '{}'::text[], 'initials are not a loss');
select is(customer.std_lost_words('bombay', pg_temp.o('place:mumbai')), '{}'::text[], 'an old name of the value is not a loss');
select is(customer.std_lost_words('south mumbai', pg_temp.o('place:mumbai')), array['south'], '"South Mumbai" as Mumbai loses "south"');
select is(customer.std_lost_words('kashmiri', '[{"field": "community", "status": "ambiguous"}]'), '{}'::text[], '"can''t tell" keeps nothing by design');

-- Repair: the broader value chosen, its words all written.
select is(customer.std_repair_lossy('beverage', 'cold coffee', 'COLD COFFEE', pg_temp.o('beverage:coffee')) -> 0 -> 'create',
  '{"domain": "beverage", "label": "Cold Coffee", "kind": null, "parent": "beverage:coffee"}'::jsonb, 'COLD COFFEE becomes Cold Coffee under Coffee');
select is(customer.std_repair_lossy('city', 'south mumbai', 'SOUTH MUMBAI', pg_temp.o('place:mumbai')) -> 0 -> 'create' ->> 'kind', 'locality', 'SOUTH MUMBAI becomes an area of Mumbai');
select is(customer.std_repair_lossy('beverage', 'masala tea', 'MASALA TEA', pg_temp.o('beverage:tea-coffee')), null, 'a wrong value is not repaired');

select ok(not (customer.std_ai_values('beverage', 100) @> '[{"label": "Tea,Coffee"}]'), '"Tea,Coffee" is never offered in a list that takes several values');
select is((select policy from customer.field_catalog where key = 'client_category'), 'reference', 'ticket size is cleaned too');
select is((select count(*) from customer.field_catalog where key in ('feedback', 'testimonial', 'address', 'name') and policy <> 'none'), 0::bigint, 'free text is not');

-- The worker's batch.
insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources)
values ('beverage', 'zzq cold coffee', 5, 5, 'unmapped', false, '["ZZQ COLD COFFEE"]', '[]'),
       ('beverage', 'zzq masala tea', 4, 4, 'unmapped', false, '["ZZQ MASALA TEA"]', '[]')
on conflict (field_key, input_key) do update set status = 'unmapped', has_rule = false;
update customer.std_ai_settings set enabled = true;
update customer.std_ai_queue set state = 'done';
insert into customer.std_ai_queue (field_key, input_key) values ('beverage', 'zzq cold coffee'), ('beverage', 'zzq masala tea')
on conflict (field_key, input_key) do update set state = 'pending', attempts = 0, next_at = now();
insert into customer.ref_values (domain, code, label) values ('beverage', 'zzq-coffee', 'Zzq Coffee'), ('beverage', 'zzq-tea', 'Zzq Tea');
insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind)
select id, domain, label, customer.std_key(label), 'label' from customer.ref_values where code in ('zzq-coffee', 'zzq-tea');

create temp table b as select public.customer_std_ai_claim(40) as r;
create temp table answers as select jsonb_build_array(
  jsonb_build_object('input_key', 'zzq cold coffee', 'outputs', pg_temp.o('beverage:zzq-coffee'), 'confidence', 0.85),
  jsonb_build_object('input_key', 'zzq masala tea', 'outputs', pg_temp.o('beverage:tea-coffee'), 'confidence', 0.8)) as a;
select is((public.customer_std_ai_check((select (r ->> 'run_id')::uuid from b), (select a from answers)) -> 'lossy' -> 'zzq masala tea'),
  '["zzq", "masala"]'::jsonb, 'the worker is told what an answer lost, to ask again at once');
select public.customer_std_ai_complete((select (r ->> 'run_id')::uuid from b), (select a from answers), '[]', '{}');
select ok((select status = 'approved' and auto_applied and outputs -> 0 ->> 'code' = customer.ref_code(
             (select id from customer.ref_values where domain = 'beverage' and label = 'Zzq Cold Coffee'))
           from customer.std_rules where input_key = 'zzq cold coffee' and status = 'approved'),
  '"ZZQ COLD COFFEE" is applied as Zzq Cold Coffee, not Zzq Coffee');
select is((select parent_id from customer.ref_values where label = 'Zzq Cold Coffee'), customer.ref_by_code('beverage:zzq-coffee'), '... under Zzq Coffee');
select ok((select state = 'pending' and last_error like 'Lost: %masala%' from customer.std_ai_queue where input_key = 'zzq masala tea'),
  'an answer that loses words goes back to the AI, not to a person');
create temp table b2 as select public.customer_std_ai_claim(40) as r where false;
update customer.std_ai_queue set next_at = now() - interval '1 minute' where input_key = 'zzq masala tea';
insert into b2 select public.customer_std_ai_claim(40);
select ok((select r -> 'items' -> 0 ->> 'earlier_problem' like '%masala%' from b2), '... with the lost words named');
-- The third time, a person sees it, marked.
update customer.std_ai_queue set attempts = 3 where input_key = 'zzq masala tea';
select public.customer_std_ai_complete((select (r ->> 'run_id')::uuid from b2),
  jsonb_build_array(jsonb_build_object('input_key', 'zzq masala tea', 'outputs', pg_temp.o('beverage:zzq-coffee'), 'confidence', 0.95)), '[]', '{}');
select ok((select evidence ->> 'why' like 'Would lose:%masala%' from customer.std_rules where input_key = 'zzq masala tea' and status = 'draft'),
  'after three tries a person sees it, marked "Would lose"');
-- Had the AI said Zzq Tea, it would have been kept as Zzq Masala Tea under Zzq Tea.
select ok((customer.std_repair_lossy('beverage', 'zzq masala tea', 'ZZQ MASALA TEA', pg_temp.o('beverage:zzq-tea')) -> 0 -> 'create' ->> 'label') = 'Zzq Masala Tea',
  '"MASALA TEA" chosen as Tea becomes Masala Tea under Tea');

-- Two answers that both keep every word but disagree: a person decides.
insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources)
values ('beverage', 'zzq latte', 2, 2, 'unmapped', false, '["ZZQ Latte"]', '[]') on conflict (field_key, input_key) do update set status = 'unmapped', has_rule = false;
update customer.std_ai_queue set state = 'done' where input_key <> 'zzq latte';
insert into customer.std_ai_queue (field_key, input_key) values ('beverage', 'zzq latte') on conflict (field_key, input_key) do update set state = 'pending', attempts = 0, next_at = now();
create temp table b3 as select public.customer_std_ai_claim(40) as r;
select public.customer_std_ai_complete((select (r ->> 'run_id')::uuid from b3),
  '[{"input_key": "zzq latte", "outputs": [{"field": "beverage", "new": {"label": "Zzq Latte", "parent": "beverage:zzq-coffee"}}], "confidence": 0.95}]',
  '[{"input_key": "zzq latte", "outputs": [{"field": "beverage", "new": {"label": "Zzq Latte", "parent": "beverage:zzq-tea"}}], "confidence": 0.95}]', '{}');
select is((select evidence ->> 'why' from customer.std_rules where input_key = 'zzq latte' and status = 'draft'), 'The two AIs disagree', 'two AIs that disagree leave it to a person');

select * from finish();
rollback;
