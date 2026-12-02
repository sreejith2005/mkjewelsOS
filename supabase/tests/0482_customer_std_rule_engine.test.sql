-- 0482: Clean up data works by rules first; the AI only gets what rules cannot do.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(39);

create function pg_temp.e(p_field text, p_key text) returns jsonb language sql as $$ select customer.std_engine_eval(p_field, customer.std_key(p_key)) $$;
create function pg_temp.out(p_field text, p_key text) returns text language sql as $$
  select string_agg(coalesce(o ->> 'field' || '=' || coalesce(o ->> 'code', o ->> 'text', o ->> 'status'), ''), ' + ' order by o ->> 'field', coalesce(o ->> 'code', o ->> 'text'))
    from jsonb_array_elements(pg_temp.e(p_field, p_key) -> 'outputs') o $$;
create function pg_temp.outcome(p_field text, p_key text) returns text language sql as $$ select pg_temp.e(p_field, p_key) ->> 'outcome' $$;

-- Knowledge: the old Apps Script spellings.
select is(pg_temp.out('state', 'MAHARASTRA'), 'state=place:maharashtra', 'MAHARASTRA is Maharashtra');
select is(pg_temp.out('state', 'Gujrat'), 'state=place:gujarat', 'Gujrat is Gujarat');
select is(pg_temp.out('state', 'MH'), 'state=place:maharashtra', 'MH in State is Maharashtra');
select is(pg_temp.out('city', 'Bombay'), 'city=place:mumbai', 'Bombay is Mumbai');
select is(pg_temp.out('city', 'AHEMDABAD'), 'city=place:ahmedabad', 'AHEMDABAD is Ahmedabad');
select is(pg_temp.out('country', 'Bharat'), 'country=place:india', 'Bharat is India');
select ok(not exists (select 1 from customer.ref_values where domain = 'place' and notes = 'Starter value, migration 0482'), 'no place is made up');

-- Spacing, repeated letters, swapped letters, a careful spelling match.
select is(pg_temp.out('city', 'Mumb ai'), 'city=place:mumbai', '"Mumb ai" is Mumbai');
select is(pg_temp.out('city', 'navimumbai'), 'city=place:navi-mumbai', '"navimumbai" is Navi Mumbai');
select is(pg_temp.out('city', 'Navi Mumbai'), 'city=place:navi-mumbai', 'Navi Mumbai stays Navi Mumbai, not Mumbai');
select is(pg_temp.out('beverage', 'Cofffee'), 'beverage=beverage:coffee', '"Cofffee" is Coffee');
select is(pg_temp.out('city', 'Mubmai'), 'city=place:mumbai', '"Mubmai" is Mumbai');
select is(pg_temp.out('city', 'Mumbaii'), 'city=place:mumbai', '"Mumbaii" is Mumbai');
select is(pg_temp.e('city', 'Mumbaii') -> 'evidence' ->> 'rule', 'one_clear_spelling_match', '... with the reason kept');
select is(pg_temp.out('occupation', 'Doctorr'), 'occupation=occupation:doctor', '"Doctorr" is Doctor');
select is(pg_temp.outcome('city', 'Pume'), 'ai', 'a short word is never guessed by spelling ("Pume" is not Pune)');
select is(pg_temp.outcome('city', 'KA'), 'review', 'a state short form in City goes to a person');

-- Several values in one answer.
select is(pg_temp.out('beverage', 'Coffee No Sugar'), 'beverage=beverage:coffee + sugar=sugar:no-sugar', '"Coffee No Sugar" fills Beverage and Sugar');
select is(pg_temp.out('beverage', 'Tea, Coffee'), 'beverage=beverage:coffee + beverage=beverage:tea', '"Tea Coffee" is Tea and Coffee');
select is(pg_temp.out('beverage', '3 Cold Coffee'), 'beverage=beverage:cold-coffee + std_details=Quantity 3', '"3 Cold Coffee" keeps the quantity');
select is(pg_temp.out('beverage', 'Masala Tea'), 'beverage=beverage:masala-tea', 'Masala Tea stays Masala Tea');
select is(pg_temp.out('seen_categories', 'Diamond Ring Gold Chain'), 'seen_categories=seen_categories:diamond-ring + seen_categories=seen_categories:gold-chain', 'two categories are both kept');
select is(pg_temp.out('seen_categories', 'Diamond Rings'), 'seen_categories=seen_categories:diamond-ring', 'a plural is the same value');
select is(pg_temp.out('city', 'Ahmedabad Gujarat'), 'city=place:ahmedabad', 'a place and its state: the place is kept');
select is(pg_temp.outcome('city', 'Thane Mumbai'), 'review', 'two places of different families go to a person');
select is(pg_temp.outcome('beverage', 'Coffee Zzqx'), 'ai', 'one unknown word: not resolved by rules');
select is(pg_temp.out('beverage', 'NA'), 'beverage=missing', 'a blank marker is Missing');

-- Sensitive fields are never guessed and never go to the AI.
select is(pg_temp.outcome('community', 'Jian'), 'review', 'community: a person decides');
select is(pg_temp.outcome('gender', 'Femal'), 'review', 'gender: a person decides');

-- The pass and the AI gate.
insert into tenants(name, slug) values ('0482 test', 'customer-0482');
create temp table c as select customer.find_or_create_client((select id from tenants where slug = 'customer-0482'), '9820082001', 'Synthetic', 'walkin', now()) as id;
select customer.set_field_value((select id from c), 'beverage', 'Coffee No Sugar', 'walkin', now());
select customer.set_field_value((select id from c), 'occupation', 'Zzqx Qqzv', 'walkin', now());
select customer.set_field_value((select id from c), 'community', 'Zzq Jian', 'walkin', now());
select customer.recount_dirty_std_values(60);
update customer.std_ai_settings set rules_auto = false;
select public.customer_std_rules_pass();
select is((select outcome from customer.std_engine_results where field_key = 'beverage' and input_key = 'coffee no sugar'), 'resolved', 'the pass records what rules found');
select ok(not exists (select 1 from customer.std_rules where field_key = 'beverage' and input_key = 'coffee no sugar'), '... but while off nothing is applied (preview)');
select customer.std_ai_enqueue(null);
select customer.std_engine_check_queue();
select ok(not exists (select 1 from customer.std_ai_queue where input_key in ('coffee no sugar', 'zzq jian')), 'what rules can do, or a person must decide, leaves the AI queue');
select ok(exists (select 1 from customer.std_ai_queue where field_key = 'occupation' and input_key = 'zzqx qqzv'), '... only what rules cannot do');

-- A spelling queued earlier is removed when picked up.
insert into customer.std_ai_queue (field_key, input_key) values ('beverage', 'coffee no sugar') on conflict (field_key, input_key) do update set state = 'pending', next_at = now();
update customer.std_ai_settings set enabled = true, daily_calls = 1000;
select public.customer_std_ai_claim(40);
select ok(not exists (select 1 from customer.std_ai_queue where field_key = 'beverage' and input_key = 'coffee no sugar'), 'picking up AI work first drops what rules resolved');
update customer.std_ai_queue set state = 'pending', run_id = null, next_at = now() where state = 'asking';

-- Switched on: the rule is applied with its evidence.
update customer.std_ai_settings set rules_auto = true;
select public.customer_std_rules_pass();
select is((select proposed_by from customer.std_rules where field_key = 'beverage' and input_key = 'coffee no sugar' and status = 'approved'), 'rule', 'switched on: an approved rule by the rule engine');
select is((select evidence ->> 'engine_version' from customer.std_rules where field_key = 'beverage' and input_key = 'coffee no sugar' and status = 'approved'), customer.std_engine_version()::text, '... with its evidence');
select customer.process_std_jobs(10000);
select customer.refresh_client_answers((select id from c));
select ok((select answers ->> 'sugar' from customer.client_answers where client_id = (select id from c)) ilike '%no sugar%', 'the customer now shows No Sugar');
select ok((select count(*) from customer.client_field_values where client_id = (select id from c) and field_key = 'beverage' and value = 'Coffee No Sugar') = 1, 'what was written is kept');

select throws_ok($$select public.customer_std_rules_auto(true)$$, null, null, 'switching rule matches needs a signed-in person who may approve');
select * from finish();
rollback;
