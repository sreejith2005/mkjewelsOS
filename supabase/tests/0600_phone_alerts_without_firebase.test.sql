-- 0600: phone notifications without Firebase (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('60000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated', 'pha-' || n || '@example.invalid', now(), now()
from generate_series(1, 3) n;
insert into tenants(id, name, slug) values ('60010000-0000-4000-8000-000000000001', 'Phone alerts', 'phone-alerts-0600');
insert into branches(id, tenant_id, name, code) values ('60020000-0000-4000-8000-000000000001', '60010000-0000-4000-8000-000000000001', 'Head office', 'PHA-HO');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('60030000-0000-4000-8000-000000000001', '60010000-0000-4000-8000-000000000001', '60020000-0000-4000-8000-000000000001', 'Sales', 'PHA-SAL');
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, working_status, account_status, is_login_enabled, week_off)
select ('60040000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, ('60000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
  '60010000-0000-4000-8000-000000000001', '60020000-0000-4000-8000-000000000001', '60030000-0000-4000-8000-000000000001',
  'PHA ' || n, '00060000' || lpad(n::text, 2, '0'), 'pha-' || n || '@example.invalid', 'PHA-' || n, 'staff', 'active', 'active', true, '{}'
from generate_series(1, 2) n;

create temp table dev(label text primary key, id uuid, secret text);
grant all on dev to authenticated, anon;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000001',true);
select throws_ok($$select register_push_device_v1('not-an-id')$$, '22023', null, 'a malformed installation id is refused');
insert into dev select 'one', (r->>'device_id')::uuid, r->>'secret' from (select register_push_device_v1('11111111-1111-4111-8111-111111111111') r) x;
select ok((select secret ~ '^[0-9a-f]{64}$' from dev where label = 'one'), 'the phone gets a random secret once');
reset role;
select ok((select secret_hash = digest((select secret from dev where label = 'one'), 'sha256') from push_devices where id = (select id from dev where label = 'one')),
  'only the secret''s hash is stored');
select ok(exists(select 1 from audit_logs where action = 'push_device_registered'), 'registration is audited');
-- These registration tests run inside the delivery window. Boundary coverage is in 0663.
insert into notification_policies(tenant_id,alerts_from,alerts_until)
values ('60010000-0000-4000-8000-000000000001',time '00:00',time '23:59:59')
on conflict (tenant_id) do update set alerts_from=excluded.alerts_from,alerts_until=excluded.alerts_until;
update push_devices set delivered_until = now() - interval '2 seconds' where tenant_id='60010000-0000-4000-8000-000000000001';
-- A notification for person 1 after registration, and one for person 2.
insert into notifications(tenant_id, user_profile_id, event_type, title, message, link_url, created_at) values
  ('60010000-0000-4000-8000-000000000001', '60040000-0000-4000-8000-000000000001', 'system_alert', 'Task overdue', 'Send quotation is overdue', '/tasks?task_id=x', now() - interval '1 second'),
  ('60010000-0000-4000-8000-000000000001', '60040000-0000-4000-8000-000000000002', 'system_alert', 'Not yours', 'Someone else', null, now() - interval '1 minute');

set local role anon;
select set_config('request.jwt.claim.role','anon',true);
select set_config('request.jwt.claim.sub','',true);
select throws_ok($$select pull_push_notifications_v1((select id from dev where label = 'one'), repeat('0', 64))$$, '28000', null, 'a wrong secret is refused');
select is(jsonb_array_length(pull_push_notifications_v1((select id from dev where label = 'one'), (select secret from dev where label = 'one'))), 1,
  'the phone gets the person''s new notification');
select is((select pull_push_notifications_v1((select id from dev where label = 'one'), (select secret from dev where label = 'one'))), '[]'::jsonb,
  'a pull within 20 seconds gets nothing');
reset role;
update push_devices set last_pulled_at = now() - interval '1 minute' where id = (select id from dev where label = 'one');
set local role anon;
select is((select pull_push_notifications_v1((select id from dev where label = 'one'), (select secret from dev where label = 'one'))), '[]'::jsonb,
  'a notification is delivered once');
select throws_ok($$select register_push_device_v1('11111111-1111-4111-8111-111111111111')$$, '42501', null, 'the public key cannot register a phone');
select throws_ok($$select * from push_devices$$, '42501', null, 'the table cannot be read directly');

-- Another person signs in on the same phone: the first registration stops working.
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000002',true);
insert into dev select 'two', (r->>'device_id')::uuid, r->>'secret' from (select register_push_device_v1('11111111-1111-4111-8111-111111111111') r) x;
set local role anon;
select throws_ok($$select pull_push_notifications_v1((select id from dev where label = 'one'), (select secret from dev where label = 'one'))$$, '28000', null,
  'a new sign-in on the phone replaces the old one');
select is(jsonb_array_length(pull_push_notifications_v1((select id from dev where label = 'two'), (select secret from dev where label = 'two'))), 0,
  'the new person gets only what arrives after they registered');

-- Signing out stops it; so does an inactive account.
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000002',true);
select is(unregister_push_device_v1('11111111-1111-4111-8111-111111111111'), 1, 'signing out unregisters the phone');
set local role anon;
select throws_ok($$select pull_push_notifications_v1((select id from dev where label = 'two'), (select secret from dev where label = 'two'))$$, '28000', null,
  'an unregistered phone gets nothing');
set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000001',true);
insert into dev select 'three', (r->>'device_id')::uuid, r->>'secret' from (select register_push_device_v1('22222222-2222-4222-8222-222222222222') r) x;
reset role;
update user_profiles set account_status = 'inactive' where id = '60040000-0000-4000-8000-000000000001';
set local role anon;
select throws_ok($$select pull_push_notifications_v1((select id from dev where label = 'three'), (select secret from dev where label = 'three'))$$, '28000', null,
  'an inactive account gets nothing');

reset role;
select ok(not has_function_privilege('anon', 'register_push_device_v1(text,text)', 'execute'), 'anon cannot register');
select ok(has_function_privilege('anon', 'pull_push_notifications_v1(uuid,text)', 'execute'), 'the phone pulls with the public key');

select * from finish();
rollback;
