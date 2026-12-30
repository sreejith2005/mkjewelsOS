begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(19);

create temp table employee_fixture(label text primary key, profile_id uuid, auth_id uuid);
grant select on employee_fixture to authenticated;
do $fixture$
declare
  tenant uuid;
  branch uuid;
  department uuid;
  auth_id uuid;
  profile_id uuid;
  person record;
begin
  insert into tenants(name, slug) values ('Employee identity fixture', 'employee-identity-fixture') returning id into tenant;
  insert into branches(tenant_id, name, code) values (tenant, 'Fixture store', 'IDENT') returning id into branch;
  insert into departments(tenant_id, branch_id, name, code)
    values (tenant, branch, 'Fixture department', 'IDENT') returning id into department;
  for person in select * from (values
    ('admin', 'Fixture Admin', '900', 'super_admin', 'active', 'active', false),
    ('keeper', 'Fixture Coordinator', '76', 'staff', 'active', 'active', false),
    ('archived', 'Fixture Coordinator', 'MK0016', 'staff', 'inactive', 'resigned', true),
    ('plain', 'Fixture Employee', '12', 'staff', 'active', 'active', false),
    ('conflict', 'Fixture Colleague', 'MK0012', 'staff', 'active', 'active', false),
    ('prefix', 'Fixture Prefix', 'MK0034', 'staff', 'active', 'active', false),
    ('source1', 'Fixture Alpha', 'MK0022', 'staff', 'inactive', 'resigned', false),
    ('canonical1', 'Fixture Alpha', 'MK0077', 'staff', 'inactive', 'resigned', false),
    ('source2', 'Fixture Beta', 'MK0024', 'staff', 'inactive', 'resigned', false),
    ('canonical2', 'Fixture Beta', 'MK0078', 'staff', 'inactive', 'resigned', false)
  ) as p(label, name, code, role_name, status, work_status, archived)
  loop
    insert into auth.users(id, aud, role, email)
    values (gen_random_uuid(), 'authenticated', 'authenticated', person.label || '-identity@example.invalid') returning id into auth_id;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, first_name, last_name,
      employee_code, email, user_role, account_status, working_status, is_login_enabled, removed_at)
    values (tenant, auth_id, branch, department, person.name, 'FIXTURE', upper(split_part(person.name, ' ', 2)),
      person.code, person.label || '-identity@example.invalid', person.role_name::user_role,
      person.status::user_account_status, person.work_status::working_status, person.status = 'active',
      case when person.archived then now() end)
    returning id into profile_id;
    insert into employee_fixture values (person.label, profile_id, auth_id);
  end loop;

  insert into user_organization_history(tenant_id, user_profile_id, old_reports_to_user_id, new_reports_to_user_id, changed_by)
  select tenant, (select f.profile_id from employee_fixture f where label = 'plain'),
    (select f.profile_id from employee_fixture f where label = 'source1'),
    (select f.profile_id from employee_fixture f where label = 'source2'),
    (select f.profile_id from employee_fixture f where label = 'admin');
end
$fixture$;

\ir ../migrations/0672_canonical_employee_permissions.sql
\ir ../migrations/0673_plain_employee_codes.sql

select is((select count(*)::integer from user_profiles p join employee_fixture f on f.profile_id = p.id
    where f.label in ('source1', 'source2') and p.removed_at is not null), 2, 'verified duplicate records are archived');
select is((select count(*)::integer from user_profiles p join employee_fixture f on f.profile_id = p.id
    where f.label in ('canonical1', 'canonical2') and p.removed_at is null), 2, 'canonical inactive records stay in the roster');
select ok(exists (select 1 from user_organization_history h
  where h.old_reports_to_user_id = (select profile_id from employee_fixture where label = 'canonical1')
    and h.new_reports_to_user_id = (select profile_id from employee_fixture where label = 'canonical2')),
  'both historical manager links resolve to the canonical records');
select is((select count(*)::integer from audit_logs a join employee_fixture f on f.profile_id = a.record_id
    where f.label in ('source1', 'source2') and a.action = 'employee_duplicate_merged'), 2, 'both merges are audited');
select is((select employee_code from user_profiles join employee_fixture on id = profile_id where label = 'plain'),
  '12', 'an existing plain ID keeps its number');
select is((select employee_code from user_profiles join employee_fixture on id = profile_id where label = 'prefix'),
  '34', 'a prefixed ID is shortened when its number is available');
select ok((select employee_code::bigint > 900 from user_profiles join employee_fixture on id = profile_id where label = 'conflict'),
  'a conflicting prefixed ID gets a fresh number');
select is((select count(*)::integer from user_profiles join employee_fixture on id = profile_id
    where employee_code !~ '^[1-9][0-9]*$' or auth_user_id <> auth_id), 0, 'all fixture IDs are numeric and Auth links stay intact');
select ok(exists (select 1 from audit_logs a join employee_fixture f on f.profile_id = a.record_id
    where f.label = 'conflict' and a.action = 'employee_code_standardized' and a.old_value->>'employee_code' = 'MK0012'),
  'the old employee ID is recoverable through the audit');
select ok(next_employee_code()::bigint > (select max(employee_code::bigint) from user_profiles),
  'future IDs are numeric and start above all assigned numbers');

set local role authenticated;
select set_config('request.jwt.claim.sub', auth_id::text, true) from employee_fixture where label = 'admin';
select is((select count(*)::integer from jsonb_array_elements(get_permission_admin_context()->'users') u
    where u->>'employee_name' = 'FIXTURE COORDINATOR' and u->>'employee_code' = '76'), 1,
  'Open permission management shows the active coordinator once');
select is((select count(*)::integer from jsonb_array_elements(get_permission_admin_context()->'users') u
    where u->>'employee_name' = 'FIXTURE COORDINATOR'), 1, 'the archived duplicate does not appear');
select throws_ok($$select get_user_access_breakdown((select profile_id from employee_fixture where label = 'archived'))$$,
  '42501', null, 'an archived profile cannot be opened directly');
select throws_ok($$select save_user_access_with_audit((select profile_id from employee_fixture where label = 'archived'), '{}', null)$$,
  '42501', null, 'an archived profile cannot be changed directly');
select throws_ok($$select update_user_profile_with_audit((select profile_id from employee_fixture where label = 'keeper'),
  '{"employee_code":"ABC"}')$$, '22023', null, 'the profile editor refuses nonnumeric IDs');
select throws_ok($$select update_user_profile_with_audit((select profile_id from employee_fixture where label = 'keeper'),
  '{"employee_code":"MK0012"}')$$, '23505', null, 'a legacy prefix cannot bypass the employee ID uniqueness rule');
select is((update_user_profile_with_audit((select profile_id from employee_fixture where label = 'keeper'),
  '{"employee_code":"MK0042"}')).employee_code, '42', 'old web clients still save a normalized ID');
select set_config('request.jwt.claim.sub', auth_id::text, true) from employee_fixture where label = 'plain';
select throws_ok($$select get_permission_admin_context()$$, '42501', null, 'ordinary staff still cannot open Permission management');

reset role;
select set_config('request.jwt.claim.role', 'service_role', true);
select throws_ok($$select reconcile_employee_roster_with_audit(
  '[{"profile_id":"one","work_email":"one@example.invalid","username":"one","employee_code":"MK0012"},
    {"profile_id":"two","work_email":"two@example.invalid","username":"two","employee_code":"12"}]',
  '[]')$$, '22023', 'Roster contains duplicate profiles, work emails, usernames or employee codes',
  'the roster importer checks duplicates after normalizing old code formats');

select * from finish();
rollback;
