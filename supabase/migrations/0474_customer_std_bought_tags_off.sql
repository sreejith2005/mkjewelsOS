-- 0474: Bought tags are not cleaned up.
--
-- Owner, 2026-11-30 18:40: "ignore the bought tags because they are too many
-- and all are unique, so dont include these". 0464 turned the field on; the AI
-- worked through it first because it had the most spellings.
-- The field goes back to "as written": no policy, no AI queue, no suggestions;
-- the cleaned values projected onto customers are removed so their answers
-- show what was written again; rules and the values the AI created are kept
-- as history but switched off. Nothing written is changed.
--
-- The first push of this migration (2026-11-30 18:58) hit a deadlock with the
-- standards and AI workers, which were working on this field, and rolled back
-- without changing anything. Every step now runs on its own with retries, and
-- customers are updated one at a time in id order, like the other writers.

set statement_timeout = '30min';

-- Runs one statement, again after a deadlock or a lock wait (up to 10 times).
create function customer._retry_0474(p_sql text) returns void language plpgsql as $$
declare n integer := 0;
begin
  loop
    begin
      execute p_sql;
      return;
    exception when deadlock_detected or lock_not_available then
      n := n + 1;
      if n >= 10 then raise; end if;
      perform pg_sleep(1 + random());
    end;
  end loop;
end $$;

-- 1. Off: no new readings, counts or AI work for the field from here on.
select customer._retry_0474($q$update customer.field_catalog set policy = 'none', ref_domain = null, multi = false, code_expr = null where key = 'bought_tags'$q$);
select customer._retry_0474($q$delete from customer.std_dirty where field_key = 'bought_tags'$q$);
select customer._retry_0474($q$delete from customer.std_ai_queue where field_key = 'bought_tags'$q$);
select customer._retry_0474($q$update customer.std_jobs set status = 'done', finished_at = now() where field_key = 'bought_tags' and status in ('pending', 'running')$q$);
select customer._retry_0474($q$update customer.std_rules set status = 'inactive', ended_at = now(),
       reason = left(coalesce(reason, '') || ' (Bought tags are not cleaned up, owner 2026-11-30)', 240)
 where field_key = 'bought_tags' and status in ('approved', 'draft')$q$);
select customer._retry_0474($q$update customer.ref_values set active = false, updated_at = now() where domain = 'bought_tags' and active$q$);
select customer._retry_0474($q$delete from customer.std_value_stats where field_key = 'bought_tags'$q$);

-- 2. Customers, one at a time in id order: drop the cleaned value; the
--    answer shows what was written again.
do $$
declare v uuid; n integer;
begin
  for v in select c.id from customer.clients c
            where c.std_values ? 'bought_tags' or c.std_codes ? 'bought_tags' or c.std_status ? 'bought_tags'
               or exists (select 1 from customer.client_field_values f join customer.value_interpretations i on i.field_value_id = f.id
                           where f.client_id = c.id and f.field_key = 'bought_tags')
            order by c.id loop
    n := 0;
    loop
      begin
        delete from customer.value_interpretations i using customer.client_field_values f
         where i.field_value_id = f.id and f.client_id = v and f.field_key = 'bought_tags';
        update customer.clients set std_values = std_values - 'bought_tags', std_codes = std_codes - 'bought_tags', std_status = std_status - 'bought_tags'
         where id = v;
        perform customer.refresh_client_answers(v);
        exit;
      exception when deadlock_detected or lock_not_available then
        n := n + 1;
        if n >= 10 then raise; end if;
        perform pg_sleep(1 + random());
      end;
    end loop;
  end loop;
end $$;

drop function customer._retry_0474(text);
reset statement_timeout;
