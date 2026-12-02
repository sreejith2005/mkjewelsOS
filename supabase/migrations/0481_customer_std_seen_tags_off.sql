-- 0481: Seen tags are not cleaned up either, and saving AI answers waits for
-- a busy customer instead of failing.
--
-- Owner, 2026-12-01 17:08: "remove 'seen tags' from the 'clean up with ai' as
-- well, because they are just like the other tags we had removed." Done exactly
-- as 0474 did for Bought tags: the field goes back to "as written", nothing is
-- queued or counted for it, the AI's rules and values for it are switched off
-- (kept as history), and each customer's answer shows what was written again.
-- Every step retries after a deadlock or a lock wait; customers are updated
-- one at a time in id order.
--
-- Same day: "Recent problems: The database: busy or timed out, saving the
-- answers failed (55P03)". 55P03 is a lock wait that ran out: saving a batch
-- had to wait for a customer row another job (a sheet import, the standards
-- worker) was writing, and gave up at once, so the AI's answers were thrown
-- away and paid for again. customer_std_ai_complete may now wait up to 30
-- seconds for such a row (inside its own 2-minute limit, 0471), and the
-- worker retries a failed save itself before giving the spellings back.

set statement_timeout = '30min';

-- Runs one statement, again after a deadlock or a lock wait (up to 10 times).
create function customer._retry_0481(p_sql text) returns void language plpgsql as $$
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
select customer._retry_0481($q$update customer.field_catalog set policy = 'none', ref_domain = null, multi = false, code_expr = null where key = 'seen_tags'$q$);
select customer._retry_0481($q$delete from customer.std_dirty where field_key = 'seen_tags'$q$);
select customer._retry_0481($q$delete from customer.std_ai_queue where field_key = 'seen_tags'$q$);
select customer._retry_0481($q$update customer.std_jobs set status = 'done', finished_at = now() where field_key = 'seen_tags' and status in ('pending', 'running')$q$);
select customer._retry_0481($q$update customer.std_rules set status = 'inactive', ended_at = now(),
       reason = left(coalesce(reason, '') || ' (Seen tags are not cleaned up, owner 2026-12-01)', 240)
 where field_key = 'seen_tags' and status in ('approved', 'draft')$q$);
select customer._retry_0481($q$update customer.ref_values set active = false, updated_at = now() where domain = 'seen_tags' and active$q$);
select customer._retry_0481($q$delete from customer.std_value_stats where field_key = 'seen_tags'$q$);

-- 2. Customers, one at a time in id order: drop the cleaned value; the
--    answer shows what was written again.
do $$
declare v uuid; n integer;
begin
  for v in select c.id from customer.clients c
            where c.std_values ? 'seen_tags' or c.std_codes ? 'seen_tags' or c.std_status ? 'seen_tags'
               or exists (select 1 from customer.client_field_values f join customer.value_interpretations i on i.field_value_id = f.id
                           where f.client_id = c.id and f.field_key = 'seen_tags')
            order by c.id loop
    n := 0;
    loop
      begin
        delete from customer.value_interpretations i using customer.client_field_values f
         where i.field_value_id = f.id and f.client_id = v and f.field_key = 'seen_tags';
        update customer.clients set std_values = std_values - 'seen_tags', std_codes = std_codes - 'seen_tags', std_status = std_status - 'seen_tags'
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

drop function customer._retry_0481(text);
reset statement_timeout;

alter function public.customer_std_ai_complete(uuid, jsonb, jsonb, jsonb) set lock_timeout = '30s';
alter function public.customer_std_ai_abandon(uuid, text) set lock_timeout = '30s';

-- Owner, same day: "if they ever come up in the database, they should be shown
-- as staff and not as customer." The Users match (0479, live through the
-- user_profiles trigger) is labelled Staff in the app; the table column follows.
update customer.field_catalog set label = 'Staff (in Users)' where key = 'employee';
