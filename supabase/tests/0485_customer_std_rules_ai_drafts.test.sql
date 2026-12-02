-- 0485: rules also settle spellings whose AI suggestion waits for a person (synthetic spellings).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);

insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources)
values ('beverage', 'cofffee', 4, 4, 'unmapped', false, '["COFFFEE"]', '[]'),
       ('beverage', 'chaai', 2, 2, 'unmapped', false, '["CHAAI"]', '[]')
on conflict (field_key, input_key) do update set status = 'unmapped', has_rule = false;
-- An AI suggestion waits for a person on the first; a person's change waits for approval on the second.
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, confidence)
values ('beverage', 'cofffee', '[{"field": "beverage", "code": "beverage:coffee"}]', 'draft', 'ai', 0.7),
       ('beverage', 'chaai', '[{"field": "beverage", "code": "beverage:tea"}]', 'draft', 'person', 1);
select ok((select has_rule from customer.std_value_stats where field_key = 'beverage' and input_key = 'cofffee'), 'the AI suggestion counts as a decision');

update customer.std_ai_settings set rules_auto = false;
select public.customer_std_rules_pass();
select is((select outcome from customer.std_engine_results where field_key = 'beverage' and input_key = 'cofffee'), 'resolved', 'rules now look at a spelling with a waiting AI suggestion');
select ok(not exists (select 1 from customer.std_engine_results where field_key = 'beverage' and input_key = 'chaai'), '... but not one with a person''s change waiting');
select is((select status from customer.std_rules where field_key = 'beverage' and input_key = 'cofffee' and proposed_by = 'ai'), 'draft', 'while off, the AI suggestion stays');

update customer.std_ai_settings set rules_auto = true;
select public.customer_std_rules_pass();
select is((select proposed_by from customer.std_rules where field_key = 'beverage' and input_key = 'cofffee' and status = 'approved'), 'rule', 'switched on: the rule match is the decision');
select is((select status from customer.std_rules where field_key = 'beverage' and input_key = 'cofffee' and proposed_by = 'ai'), 'inactive', '... and the AI suggestion leaves Needs you');
select is((select status from customer.std_rules where field_key = 'beverage' and input_key = 'chaai' and proposed_by = 'person'), 'draft', 'a person''s change is never touched');

select * from finish();
rollback;
