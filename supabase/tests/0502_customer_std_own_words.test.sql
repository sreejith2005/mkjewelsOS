-- 0502: status fields keep what the sheets write as their list; decisions are learned (synthetic values only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

create function pg_temp.eval(p_field text, p_written text) returns jsonb language sql as $$
  select customer.std_engine_eval(p_field, customer.std_key(p_written)) $$;
create function pg_temp.stat(p_field text, p_written text[]) returns void language sql as $$
  insert into customer.std_value_stats (field_key, input_key, observations, customers, status, examples)
  values (p_field, customer.std_key(p_written[1]), 3, 3, 'unmapped', to_jsonb(p_written)) on conflict (field_key, input_key) do update set examples = excluded.examples $$;

select ok(customer.std_engine_version() >= 3, 'engine version 3 or later: every spelling is looked at again');

-- Yes / No and months by rule.
select is(pg_temp.eval('google_review', 'NO') -> 'outputs' -> 0 ->> 'code', 'google_review:no', 'Google review "NO" is No by rule');
select is(pg_temp.eval('thank_you_note', 'Done') -> 'outputs' -> 0 ->> 'code', 'thank_you_note:yes', '"Done" is Yes');
select is(pg_temp.eval('wedding_month', '02') -> 'outputs' -> 0 ->> 'code', 'wedding_month:february', 'Wedding month "02" is February');
select is(pg_temp.eval('wedding_month', 'Sept') -> 'outputs' -> 0 ->> 'code', 'wedding_month:september', '"Sept" is September');

-- The list is what the sheets write.
select pg_temp.stat('google_review', array['NOT_INTERESTED']);
select is(pg_temp.eval('google_review', 'NOT_INTERESTED') -> 'outputs' -> 0 -> 'create' ->> 'label', 'Not Interested', 'a new status becomes its own value, named as written');
select is(pg_temp.eval('google_review', 'NOT_INTERESTED') ->> 'outcome', 'resolved', '... by rule');
select pg_temp.stat('contact_type', array['REVIEW - FAMILY / PERSONAL CONTACT']);
select is(pg_temp.eval('contact_type', 'REVIEW - FAMILY / PERSONAL CONTACT') -> 'outputs' -> 0 -> 'create' ->> 'label', 'Review - Family / Personal Contact', 'symbols that are written are kept');
select pg_temp.stat('client_category', array['ZZQ A+', 'ZZQ A']);
select is(pg_temp.eval('client_category', 'ZZQ A') ->> 'outcome', 'review', '"A" and "A+" wait for a person');
select isnt(pg_temp.eval('wrong_number_reason', repeat('zzqword ', 14)) ->> 'outcome', 'ai', 'too long for a list: a person, never the AI');
select is(pg_temp.eval('occupation', 'zzqplumbr xyzzy') ->> 'outcome', 'ai', 'other fields still go to the AI when nothing fits');

-- A store with or without MK; spelling matches are strict.
select pg_temp.stat('store', array['MK ZZQ BAZAAR']);
select is((customer.std_engine_record('store', 'mk zzq bazaar', true) ->> 'rule_id') is not null, true, 'applied: the store is created');
select is(pg_temp.eval('store', 'ZZQ Bazaar') ->> 'method', 'store_prefix', '"ZZQ Bazaar" is the same store as "MK ZZQ Bazaar"');
select is(pg_temp.eval('store', 'MK ZZQ Bazar') ->> 'method', 'spelling', 'a long word with one letter off is the same store');
select pg_temp.stat('google_review', array['NOT CALLED ZZQ']);
select is((customer.std_engine_record('google_review', 'not called zzq', true) ->> 'rule_id') is not null, true, 'a status applied');
select is(pg_temp.eval('google_review', 'NOW CALLED ZZQ') -> 'outputs' -> 0 -> 'create' ->> 'label', 'Now Called Zzq', 'a short word that differs is not a typo');

-- Learn once, then rules.
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, approved_at)
values ('occupation', 'zzqbiz owner', '[{"field": "occupation", "code": "occupation:business"}]', 'approved', 'ai', now());
select is(pg_temp.eval('occupation', 'ZZQBiz Owner') ->> 'outcome', 'resolved', 'an AI decision is learned as a spelling');
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, approved_at)
values ('beverage', 'zzq iced latte', '[{"field": "beverage", "code": "beverage:coffee"}]', 'approved', 'person', now());
select ok(not exists (select 1 from customer.ref_aliases where alias_key = 'zzq iced latte'), 'a decision that drops words is not learned');
update customer.std_rules set status = 'inactive', ended_at = now() where input_key = 'zzqbiz owner';
select ok(not exists (select 1 from customer.ref_aliases where alias_key = 'zzqbiz owner'), 'undoing the decision removes what was learned');

-- The table: a rule fix comes before an AI suggestion.
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by)
values ('google_review', 'not called zzqlater', '[{"field": "google_review", "create": {"label": "Zzq"}}]', 'draft', 'ai');
select pg_temp.stat('google_review', array['NOT CALLED ZZQLATER']);
select customer.std_engine_record('google_review', 'not called zzqlater', false);
select is((select status from customer.std_board_rows where field_key = 'google_review' and input_key = 'not called zzqlater'), 'rule_ready', 'the rule fix is shown, not the AI''s suggestion');

select * from finish();
rollback;
