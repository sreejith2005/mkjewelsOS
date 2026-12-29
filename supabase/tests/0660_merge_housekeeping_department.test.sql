begin;
set local search_path = public, extensions;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into tenants(id,name,slug) values ('66010000-0000-4000-8000-000000000001','Merge fixture','merge-fixture');
insert into branches(id,tenant_id,name,code) values
  ('66020000-0000-4000-8000-000000000001','66010000-0000-4000-8000-000000000001','BANDRA','M1'),
  ('66020000-0000-4000-8000-000000000002','66010000-0000-4000-8000-000000000001','Other','M2');

-- Recreate the legacy state within this transaction.
drop trigger enforce_department_name_uniqueness_before_write on departments;
insert into departments(id,tenant_id,branch_id,name,code) values
  ('66030000-0000-4000-8000-000000000001','66010000-0000-4000-8000-000000000001','66020000-0000-4000-8000-000000000001','HOUSE KEEPING','HOUSE_KEEPING'),
  ('66030000-0000-4000-8000-000000000002','66010000-0000-4000-8000-000000000001',null,'HOUSEKEEPING','HSK');

insert into auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) values
  ('66000000-0000-4000-8000-000000000001','authenticated','authenticated','merge-worker@example.invalid',now(),'{}','{}'),
  ('66000000-0000-4000-8000-000000000002','authenticated','authenticated','merge-coordinator@example.invalid',now(),'{}','{}');
insert into user_profiles(id,auth_user_id,tenant_id,branch_id,department_id,employee_name,personal_mobile,email,employee_code,user_role,working_status,account_status,is_login_enabled) values
  ('66040000-0000-4000-8000-000000000001','66000000-0000-4000-8000-000000000001','66010000-0000-4000-8000-000000000001','66020000-0000-4000-8000-000000000001','66030000-0000-4000-8000-000000000001','Fixture Worker','0000660001','merge-worker@example.invalid','MERGE-1','staff','active','active',true),
  ('66040000-0000-4000-8000-000000000002','66000000-0000-4000-8000-000000000002','66010000-0000-4000-8000-000000000001','66020000-0000-4000-8000-000000000002','66030000-0000-4000-8000-000000000002','Fixture Coordinator','0000660002','merge-coordinator@example.invalid','MERGE-2','staff','active','active',true);

insert into pc_responsibilities(id,tenant_id,coordinator_id,scope_kind,department_id,responsibility,starts_on,created_by) values
  ('66050000-0000-4000-8000-000000000001','66010000-0000-4000-8000-000000000001','66040000-0000-4000-8000-000000000002','department','66030000-0000-4000-8000-000000000001','primary',current_date,'66040000-0000-4000-8000-000000000002'),
  ('66050000-0000-4000-8000-000000000002','66010000-0000-4000-8000-000000000001','66040000-0000-4000-8000-000000000002','department','66030000-0000-4000-8000-000000000002','primary',current_date,'66040000-0000-4000-8000-000000000002');
insert into user_organization_history(tenant_id,user_profile_id,old_department_id,new_department_id,changed_by)
values ('66010000-0000-4000-8000-000000000001','66040000-0000-4000-8000-000000000001','66030000-0000-4000-8000-000000000001','66030000-0000-4000-8000-000000000002','66040000-0000-4000-8000-000000000002');

\ir ../migrations/0660_merge_housekeeping_department.sql

select is((select array_agg(code) from departments where tenant_id='66010000-0000-4000-8000-000000000001'),
  array['HSK'], 'only the canonical department remains');
select is((select department_id from user_profiles where employee_code='MERGE-1'),
  '66030000-0000-4000-8000-000000000002'::uuid,'employee now belongs to the shared department');
select is((select branch_id from user_profiles where employee_code='MERGE-1'),
  '66020000-0000-4000-8000-000000000001'::uuid,'employee keeps their Bandra branch');
select is((select array_agg(id) from pc_responsibilities where tenant_id='66010000-0000-4000-8000-000000000001' and revoked_at is null),
  array['66050000-0000-4000-8000-000000000002'::uuid],'the existing canonical coordinator rule stays active');
select ok(exists(select 1 from pc_responsibilities where id='66050000-0000-4000-8000-000000000001' and revoked_at is not null
  and department_id='66030000-0000-4000-8000-000000000002'),'duplicate coordinator rule is retained for history');
select is((select old_department_id from user_organization_history where user_profile_id='66040000-0000-4000-8000-000000000001'),
  '66030000-0000-4000-8000-000000000002'::uuid,'historical department links resolve to the canonical record');
select ok(exists(select 1 from audit_logs where action='department_duplicate_merged'
  and record_id='66030000-0000-4000-8000-000000000002' and old_value->'source_department'->>'code'='HOUSE_KEEPING'),
  'original department identity is captured in the merge audit');
select throws_ok($$insert into departments(tenant_id,branch_id,name,code) values
  ('66010000-0000-4000-8000-000000000001','66020000-0000-4000-8000-000000000001','House-Keeping','M3')$$,
  '23505','An active department with this name already exists in the selected branch scope','spacing and punctuation do not recreate the duplicate');
select lives_ok($$insert into departments(tenant_id,branch_id,name,code) values
  ('66010000-0000-4000-8000-000000000001','66020000-0000-4000-8000-000000000001','Store Operations','M4'),
  ('66010000-0000-4000-8000-000000000001','66020000-0000-4000-8000-000000000002','Store Operations','M5')$$,
  'separate branches may have their own local department of the same name');

select * from finish();
rollback;
