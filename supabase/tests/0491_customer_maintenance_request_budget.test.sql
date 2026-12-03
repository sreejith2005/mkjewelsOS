begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

insert into customer.std_jobs (field_key, input_key, reason)
values ('city', 'synthetic request budget test', 'request budget test');

select is(customer.run_std_job_batch(
  (select id from customer.std_jobs where reason = 'request budget test'), 25
), 0, 'an empty batch finishes without processing observations');
select is((select status from customer.std_jobs where reason = 'request budget test'), 'done',
  'completing the job commits its progress independently of the recount');
select ok(exists (select 1 from customer.std_dirty
  where field_key = 'city' and input_key = 'synthetic request budget test'), 'completion queues a recount');
select customer.recount_dirty_std_values(60);
select ok(not exists (select 1 from customer.std_dirty
  where field_key = 'city' and input_key = 'synthetic request budget test'), 'the recount still drains queued work');

select ok(not has_function_privilege('authenticated', 'public.customer_process_std_jobs()', 'execute'),
  'the reading job stays unavailable to signed-in users');
select ok(not has_function_privilege('anon', 'public.customer_recount_dirty_std_values()', 'execute'),
  'the recount stays unavailable to anonymous users');

create temporary table maintenance_schedules (jobname text, schedule text);
do $$
begin
  if to_regnamespace('cron') is not null then
    insert into maintenance_schedules
    select jobname, schedule from cron.job where jobname in ('customer-standards-jobs', 'customer-standards-recount');
  end if;
end $$;
select case when to_regnamespace('cron') is not null then
  is((select schedule from maintenance_schedules where jobname = 'customer-standards-jobs'), '*/2 * * * *',
    'reading jobs run on even minutes') end
where to_regnamespace('cron') is not null;
select case when to_regnamespace('cron') is not null then
  is((select schedule from maintenance_schedules where jobname = 'customer-standards-recount'), '1-59/2 * * * *',
    'recounts run on odd minutes') end
where to_regnamespace('cron') is not null;
select * from skip(2, 'pg_cron is unavailable') where to_regnamespace('cron') is null;

select * from finish();
rollback;
