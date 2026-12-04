-- 0503: places, how they came, categories, phone numbers and word forms by rule (synthetic values only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

create function pg_temp.means(p_field text, p_written text) returns text language sql as $$
  select customer.std_outputs_text(p_field, customer.std_engine_eval(p_field, customer.std_key(p_written)) -> 'outputs') $$;
create function pg_temp.how(p_field text, p_written text) returns text language sql as $$
  select customer.std_engine_eval(p_field, customer.std_key(p_written)) ->> 'outcome' $$;

select ok(customer.std_engine_version() >= 4, 'engine version 4 or later: every spelling is looked at again');
select is(pg_temp.means('country', 'PAKISTAN'), 'Pakistan', 'a country of the world by rule');
select is(pg_temp.means('country', 'RUSSIAN FEDERATION'), 'Russia', '... also by another name');
select is(pg_temp.means('state', 'NEW SOUTH WALES'), 'New South Wales', 'a state abroad');
select is(pg_temp.means('state', 'FLORIDA'), 'Florida', '... of the United States');
select is(pg_temp.means('city', 'BRAMPTON'), 'Brampton', 'a city abroad');
select is((select p.label from customer.ref_values v join customer.ref_values p on p.id = v.parent_id where v.domain = 'place' and v.kind = 'city' and v.label = 'Brampton'),
  'Ontario', '... in its province');
select is(pg_temp.how('city', 'Nellore'), 'resolved', 'an Indian city whose district has another name');
select is(pg_temp.means('first_interaction_source', 'Call'), 'Calling', 'How they came "Call" is Calling');
select is(pg_temp.means('lead_source', 'Web-site'), 'Website', '"Web-site" is Website');
select is(pg_temp.means('lead_source', 'REF'), 'Referral', '"REF" is Referral');
select is(pg_temp.means('bought_categories', 'REPAIR'), 'Repair', 'Bought categories "REPAIR" is Repair');
select is(customer.std_engine_eval('buyer_status', '6414236111') -> 'outputs' -> 0 ->> 'status', 'invalid', 'a phone number is not a value');
select is(pg_temp.how('wedding_month', '12'), 'resolved', '... but a month number still is');
select is(pg_temp.means('occupation', 'Teachers'), 'Teacher', 'another form of one word');
select is(customer.std_engine_eval('city', '9820012345') -> 'outputs' -> 0 ->> 'status', 'invalid', '... nor a place, never sent to the AI');

select * from finish();
rollback;
