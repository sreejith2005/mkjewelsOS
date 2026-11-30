-- 0474: Bought tags are not cleaned up.
--
-- Owner, 2026-11-30 18:40: "ignore the bought tags because they are too many
-- and all are unique, so dont include these". 0464 turned the field on; the AI
-- worked through it first because it had the most spellings.
-- The field goes back to "as written": no policy, no AI queue, no suggestions;
-- the cleaned values projected onto customers are removed so their answers
-- show what was written again; rules and the values the AI created are kept
-- as history but switched off. Nothing written is changed.

set statement_timeout = '30min';

update customer.field_catalog set policy = 'none', ref_domain = null, multi = false, code_expr = null where key = 'bought_tags';

delete from customer.std_ai_queue where field_key = 'bought_tags';
update customer.std_rules set status = 'inactive', ended_at = now(),
       reason = left(coalesce(reason, '') || ' (Bought tags are not cleaned up, owner 2026-11-30)', 240)
 where field_key = 'bought_tags' and status in ('approved', 'draft');
update customer.ref_values set active = false, updated_at = now() where domain = 'bought_tags' and active;
delete from customer.std_value_stats where field_key = 'bought_tags';
delete from customer.std_dirty where field_key = 'bought_tags';
update customer.std_jobs set status = 'done', finished_at = now() where field_key = 'bought_tags' and status in ('pending', 'running');

-- Customers: drop the cleaned value; their answer shows what was written again.
delete from customer.value_interpretations i using customer.client_field_values v
 where i.field_value_id = v.id and v.field_key = 'bought_tags';
create table customer._bought_tags_clients as
select distinct c.id from customer.clients c
 where c.std_values ? 'bought_tags' or c.std_codes ? 'bought_tags' or c.std_status ? 'bought_tags';
update customer.clients c
   set std_values = c.std_values - 'bought_tags', std_codes = c.std_codes - 'bought_tags', std_status = c.std_status - 'bought_tags'
  from customer._bought_tags_clients b where c.id = b.id;
do $$
declare v uuid;
begin
  for v in select id from customer._bought_tags_clients loop
    perform customer.refresh_client_answers(v);
  end loop;
end $$;
drop table customer._bought_tags_clients;

reset statement_timeout;
