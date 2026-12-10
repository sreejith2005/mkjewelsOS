-- 0530: every sheet tab carries its spreadsheet and tab name; Trusted sheets shows them (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);

select is((select count(*)::int from customer.source_tables where sheet_name is null or tab_name is null), 0, 'every sheet tab has its spreadsheet and tab');
select is((select tab_name from customer.source_tables where source = 'master_sheet'), 'MASTER DATABASE', 'MASTER DATABASE is named as itself');
select is((select sheet_name from customer.source_tables where source = 'master_sheet'), 'MK CENTRALIZED CLIENT DATABASE', '... in MK CENTRALIZED CLIENT DATABASE');

select * from finish();
rollback;
