-- 0507: Remarks are not cleaned up (owner, 2026-12-04: "'Do not contact,
-- why', 'Why not bought', 'Wrong number, why' ... these are type of remarks
-- only. so remove these from the clean up data as well. and remove any such
-- remarks type of fields").
--
-- Every cleaned field was checked: these three are free-text remarks; the
-- others hold statuses, names or list values (Script status, Data status,
-- Buyer status, Ticket size, Wrong number call status, Do not contact noted
-- by, yes/no answers, places, categories, drinks ...) and stay.
--
-- As 0474/0481 did for the tags: the fields go back to "as written" at once
-- (no counting, rules or AI for them; Clean up data no longer lists them; their
-- rules and values are switched off and kept as history). Removing the cleaned
-- values from each customer is a background job (customer-std-remarks-off,
-- every minute, about 40 seconds at a time, waits while the app is busy, one
-- customer at a time, removes itself when done), so the migration itself is
-- quick and nothing times out.
--
-- (Merged first as 0505, never applied: production's 0505 and 0506 were
-- taken by a parallel session, so this is 0507.)

create table customer.std_off_fields (
  field_key text primary key,
  off_at timestamptz not null default now(),
  last_value_id uuid,
  values_done boolean not null default false
);
comment on table customer.std_off_fields is 'Migration 0507: fields taken out of the clean-up; the background job removes their cleaned values customer by customer (last_value_id is how far it got).';
alter table customer.std_off_fields enable row level security;
revoke all on customer.std_off_fields from public, anon, authenticated;
grant all on customer.std_off_fields to service_role;

insert into customer.std_off_fields (field_key)
select key from customer.field_catalog where key in ('do_not_contact_reason', 'not_bought_reasons', 'wrong_number_reason') and policy <> 'none';

-- 1. Off at once: no counts, rules or AI work for them from here on.
update customer.field_catalog set policy = 'none', ref_domain = null, multi = false, code_expr = null, std_own_words = false
 where key in (select field_key from customer.std_off_fields);
delete from customer.std_cross_fields where source_field in (select field_key from customer.std_off_fields) or target_field in (select field_key from customer.std_off_fields);
delete from customer.std_dirty where field_key in (select field_key from customer.std_off_fields);
delete from customer.std_ai_queue where field_key in (select field_key from customer.std_off_fields);
delete from customer.std_engine_results where field_key in (select field_key from customer.std_off_fields);
update customer.std_jobs set status = 'done', finished_at = now() where field_key in (select field_key from customer.std_off_fields) and status in ('pending', 'running');
update customer.std_rules set status = 'inactive', ended_at = now(),
       reason = left(coalesce(reason, '') || ' (a remark, not cleaned up: owner 2026-12-04)', 240)
 where field_key in (select field_key from customer.std_off_fields) and status in ('approved', 'draft');
-- A suggestion for another field that would write into a remark ("REPAIR" in Bought categories -> Why not bought) is set aside too.
update customer.std_rules r set status = 'inactive', ended_at = now(),
       reason = left(coalesce(r.reason, '') || ' (writes into a remark that is not cleaned up: owner 2026-12-04)', 240)
 where r.status = 'draft' and exists (select 1 from jsonb_array_elements(r.outputs) o where o ->> 'field' in (select field_key from customer.std_off_fields));
update customer.ref_values set active = false, updated_at = now()
 where domain in ('do_not_contact_reason', 'not_bought_reasons', 'wrong_number_reason') and active;
delete from customer.std_value_stats where field_key in (select field_key from customer.std_off_fields);
delete from customer.std_field_stats where field_key in (select field_key from customer.std_off_fields);

-- 2. One customer: the remarks' cleaned values go; each answer shows what was written.
create function customer.std_off_client(p_client uuid, p_keys text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from customer.value_interpretations i using customer.client_field_values f
   where i.field_value_id = f.id and f.client_id = p_client and f.field_key = any (p_keys);
  delete from customer.value_interpretations where client_id = p_client and output_field = any (p_keys);
  -- Values the clean-up wrote into a remark from another field.
  delete from customer.client_field_values where client_id = p_client and source = 'std_derived' and field_key = any (p_keys);
  update customer.clients set std_values = std_values - p_keys, std_codes = std_codes - p_keys, std_status = std_status - p_keys
   where id = p_client and (std_values ?| p_keys or std_codes ?| p_keys or std_status ?| p_keys);
  perform customer.refresh_client_answers(p_client);
end $$;

-- 3. The background job.
create function public.customer_std_remarks_off_pass() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_until timestamptz := clock_timestamp() + interval '35 seconds'; v_keys text[]; f record; v uuid; v_last uuid; v_rows integer; n integer := 0;
begin
  if customer.app_busy(1) then return jsonb_build_object('skipped', 'app_busy'); end if;
  select array_agg(field_key) into v_keys from customer.std_off_fields;
  if v_keys is null then return jsonb_build_object('done', true); end if;

  -- Every answer of each field, in id order, a slice at a time.
  for f in select * from customer.std_off_fields where not values_done order by field_key loop
    exit when clock_timestamp() > v_until;
    select count(*), max(x.id::text)::uuid into v_rows, v_last
      from (select id from customer.client_field_values where field_key = f.field_key and (f.last_value_id is null or id > f.last_value_id)
             order by id limit 2000) x;
    for v in select distinct client_id from customer.client_field_values
              where field_key = f.field_key and (f.last_value_id is null or id > f.last_value_id) and id <= v_last loop
      begin
        perform customer.std_off_client(v, v_keys);
        n := n + 1;
      exception when deadlock_detected or lock_not_available then
        -- A busy customer is done by the last sweep.
        null;
      end;
    end loop;
    update customer.std_off_fields set last_value_id = coalesce(v_last, last_value_id), values_done = v_rows < 2000 where field_key = f.field_key;
  end loop;

  -- Last sweep: any customer still holding a cleaned value of these fields.
  if not exists (select 1 from customer.std_off_fields where not values_done) then
    for v in select c.id from customer.clients c where c.std_values ?| v_keys or c.std_codes ?| v_keys or c.std_status ?| v_keys limit 300 loop
      exit when clock_timestamp() > v_until;
      begin
        perform customer.std_off_client(v, v_keys);
        n := n + 1;
      exception when deadlock_detected or lock_not_available then null;
      end;
    end loop;
    if not exists (select 1 from customer.clients c where c.std_values ?| v_keys or c.std_codes ?| v_keys or c.std_status ?| v_keys) then
      if to_regnamespace('cron') is not null and exists (select 1 from cron.job where jobname = 'customer-std-remarks-off') then
        perform cron.unschedule('customer-std-remarks-off');
      end if;
      return jsonb_build_object('customers', n, 'done', true);
    end if;
  end if;
  return jsonb_build_object('customers', n, 'done', false);
end $$;
revoke all on function customer.std_off_client(uuid, text[]), public.customer_std_remarks_off_pass() from public, anon, authenticated;
grant execute on function public.customer_std_remarks_off_pass() to service_role;

do $$
begin
  if to_regnamespace('cron') is not null and exists (select 1 from customer.std_off_fields) then
    perform cron.schedule('customer-std-remarks-off', '* * * * *', $j$set statement_timeout = '50s'; select public.customer_std_remarks_off_pass();$j$);
  end if;
end $$;
