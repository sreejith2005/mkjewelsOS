-- 0550: the filter-list job counts only lists someone is waiting for (and, at night, lists 3 days old); job history is trimmed.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

do $$
declare t uuid;
begin
  insert into tenants(name, slug) values ('0550 test', 'customer-0550') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK550');
  perform customer.find_or_create_client(t, '9820055001', 'Jobs Test', 'walkin', now());
  -- Every list of every tenant was counted an hour ago; nobody is waiting.
  insert into customer.table_value_fields (tenant_id, field_key, refreshed_at)
  select tt.id, fc.key, now() - interval '1 hour' from public.tenants tt cross join customer.field_catalog fc
   where fc.data_type in ('text', 'list') and fc.filterable
  on conflict (tenant_id, field_key) do update set refreshed_at = excluded.refreshed_at, wanted_at = null;
end $$;

select is(public.customer_table_values_pass() ->> 'fields', '0', 'lists counted an hour ago are not counted again');
update customer.table_value_fields set wanted_at = now()
 where field_key = (select key from customer.field_catalog where data_type in ('text', 'list') and filterable order by key limit 1)
   and tenant_id = (select id from tenants where slug = 'customer-0550');
select is(public.customer_table_values_pass() ->> 'fields', '1', 'a list someone is waiting for is counted');
select ok((select refreshed_at > now() - interval '1 minute' from customer.table_value_fields
            where wanted_at is not null and tenant_id = (select id from tenants where slug = 'customer-0550')), '... and its counts are new');
update customer.table_value_fields set wanted_at = now() where tenant_id = (select id from tenants where slug = 'customer-0550');
select ok((public.customer_table_values_pass() ->> 'fields')::int <= 6, 'a run counts a few lists at most');
select ok(position('interval ''6 hours''' in (select string_agg(prosrc, ' ') from pg_proc where proname in ('customer_table_values', 'customer_table_values__unmasked'))) > 0, 'opening a list asks for new counts only after 6 hours');
select ok(public.customer_trim_job_history() >= 0, 'the job history trim runs');

select * from finish();
rollback;
