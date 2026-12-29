-- 0603: a coordinator's reminder reaches the person: notification, Home, email, browser alerts (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('60300000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated',
  'pcr-' || n || '@example.invalid', now(), now()
from generate_series(1, 5) n;
insert into tenants(id, name, slug) values ('60310000-0000-4000-8000-000000000001', 'PC reminders', 'pc-reminders-0603');
insert into branches(id, tenant_id, name, code) values
  ('60320000-0000-4000-8000-000000000001', '60310000-0000-4000-8000-000000000001', 'Head office', 'PCR-HO');
insert into departments(id, tenant_id, branch_id, name, code) values
  ('60330000-0000-4000-8000-000000000001', '60310000-0000-4000-8000-000000000001', '60320000-0000-4000-8000-000000000001', 'Sales', 'PCR-SAL'),
  ('60330000-0000-4000-8000-000000000002', '60310000-0000-4000-8000-000000000001', '60320000-0000-4000-8000-000000000001', 'Office', 'PCR-OFF');
insert into dropdown_masters(id, tenant_id, master_type, label, value, is_active) values
  ('60350000-0000-4000-8000-000000000001', '60310000-0000-4000-8000-000000000001', 'designation', 'Process Coordinator', 'process_coordinator', true);
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, designation_id, working_status, account_status, is_login_enabled, week_off)
select ('60340000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('60300000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid,
  '60310000-0000-4000-8000-000000000001', '60320000-0000-4000-8000-000000000001', f.department::uuid, f.name, '00060300' || lpad(f.n::text, 2, '0'),
  'pcr-' || f.n || '@example.invalid', 'PCR-' || f.n, f.role::user_role, f.designation::uuid, 'active', 'active', true, '{}'
from (values
  (1, 'PCR Super Admin', 'super_admin', '60330000-0000-4000-8000-000000000002', null),
  (2, 'PCR Coordinator', 'staff', '60330000-0000-4000-8000-000000000002', '60350000-0000-4000-8000-000000000001'),
  (3, 'PCR Sales Staff', 'staff', '60330000-0000-4000-8000-000000000001', null),
  (4, 'PCR Manager', 'manager', '60330000-0000-4000-8000-000000000002', null)
) as f(n, name, role, department, designation);

create temp table ids(kind text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.task_for(p_doer uuid, p_title text, p_type text, p_watchers uuid[] default '{}') returns uuid
language plpgsql security definer set search_path = public as $$
declare u user_profiles;
begin
  select * into u from user_profiles where id = p_doer;
  return create_manual_task_with_mode_with_audit(jsonb_build_object('title', p_title, 'planned_datetime', now() + interval '2 days', 'priority', 'medium',
    'branch_id', u.branch_id, 'department_id', u.department_id, 'task_type', p_type), array[p_doer], p_watchers,
    case when p_type = 'checklist' then '[{"item_text":"Check","is_required":true,"sort_order":0}]'::jsonb else '[]'::jsonb end);
end $$;
grant execute on function pg_temp.task_for(uuid, text, text, uuid[]) to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000001',true);
select lives_ok($$select pc_save_department_responsibilities_v1('60340000-0000-4000-8000-000000000002', null,
  '[{"department_id":"60330000-0000-4000-8000-000000000001","responsibility":"primary"}]')$$, 'the coordinator covers Sales');


-- One official address, one unusable address; the personal address is never used.
reset role;
update user_profiles set official_email = 'Sales.Staff@pcr-shop.in', personal_email = 'private@pcr-home.in' where id = '60340000-0000-4000-8000-000000000003';
select is(notification_email_address('60340000-0000-4000-8000-000000000003'), 'sales.staff@pcr-shop.in', 'the official address is used');
select is(notification_email_address('60340000-0000-4000-8000-000000000004'), null, 'an address that cannot receive email is not used');
update user_profiles set personal_email = 'private@pcr-home.in' where id = '60340000-0000-4000-8000-000000000004';
select is(notification_email_address('60340000-0000-4000-8000-000000000004'), null, 'the personal address is never used');

set local role authenticated;
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000004',true);
insert into ids values ('quote', pg_temp.task_for('60340000-0000-4000-8000-000000000003', 'PCR Send quotation', 'delegation')),
  ('cash', pg_temp.task_for('60340000-0000-4000-8000-000000000003', 'PCR Daily cash', 'checklist'));
reset role;
update task_instances set planned_datetime = now() - interval '1 day', due_datetime = now() - interval '1 day', description = 'Call 98765 43210 about ring 12345' where id = (select id from ids where kind = 'quote');

-- ------------------------------------------------------------------- 1. the bell
set local role authenticated;
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000003',true);
select throws_ok($$select pc_record_activity_v1((select id from ids where kind = 'quote'), null, null, 'reminder')$$, '42501', null, 'the doer cannot send a reminder');
select is(get_my_pc_reminders_v1(), '[]'::jsonb, 'nothing on Home before a reminder');
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000002',true);
select is(pc_record_activity_v1((select id from ids where kind = 'quote'), null, null, 'reminder'), 1, 'the coordinator presses the bell');
select throws_ok($$select pc_record_activity_v1((select id from ids where kind = 'quote'), null, null, 'reminder')$$, '22023', null, 'not twice within ten minutes');
reset role;
select is((select count(*)::int from notifications where user_profile_id = '60340000-0000-4000-8000-000000000003' and title = 'Reminder from PCR Coordinator: PCR Send quotation'), 1,
  'the notification is there at once, without the minute job');
select ok((select message like 'Overdue: was due % Please complete this work.' from notifications where title = 'Reminder from PCR Coordinator: PCR Send quotation'), 'it says when the work was due');
select is((select link_url from notifications where title = 'Reminder from PCR Coordinator: PCR Send quotation'), '/tasks?task_id=' || (select id from ids where kind = 'quote'), 'it opens the exact task');
select is((select count(*)::int from notification_deliveries d join notification_events e on e.id = d.event_id where e.source_record_id = (select id from ids where kind = 'quote') and d.channel = 'email'), 1, 'one email is queued');
select process_notification_events(100, null);
select deliver_in_app_notifications(100);
select is((select count(*)::int from notifications where title = 'Reminder from PCR Coordinator: PCR Send quotation'), 1, 'the minute job adds no second notification');
select ok(exists(select 1 from audit_logs where action = 'supervision_reminder' and record_id = (select id from ids where kind = 'quote')), 'the reminder is audited');

-- ------------------------------------------------------------------- 2. Home
set local role authenticated;
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000003',true);
select is(get_my_pc_reminders_v1()->0->>'title', 'PCR Send quotation', 'the person sees the reminder on Home');
select is(get_my_pc_reminders_v1()->0->>'from_name', 'PCR Coordinator', 'with who sent it');
select is(jsonb_array_length(get_my_pc_reminders_v1()), 1, 'once per task');
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000004',true);
select is(get_my_pc_reminders_v1(), '[]'::jsonb, 'other people do not see it');
set local role anon;
select throws_ok($$select get_my_pc_reminders_v1()$$, '42501', null, 'signed-out callers are refused');
set local role authenticated;
select throws_ok($$select notification_email_payload(gen_random_uuid())$$, '42501', null, 'staff cannot read email contents');
select throws_ok($$select web_push_claim(10)$$, '42501', null, 'staff cannot claim alerts');
select throws_ok($$select notification_sender_vapid()$$, '42501', null, 'staff cannot read the signing key');
select throws_ok($$select pc_deliver_reminder(null,null,null,null,'a','b',null,'k',null,true)$$, '42501', null, 'staff cannot write reminders directly');
select throws_ok($$select * from web_push_subscriptions$$, '42501', null, 'the browser table cannot be read');

-- ------------------------------------------------------------------- 3. the email
reset role;
create temp table mail as select d.id from notification_deliveries d join notification_events e on e.id = d.event_id where e.source_record_id = (select id from ids where kind = 'quote') and d.channel = 'email';
select is(notification_sender_has_work(), false, 'nothing is called before email is set up');
update notification_sender_config set email_ready_at = now() where singleton;
select is(notification_sender_has_work(), true, 'a waiting email is work');
select is(notification_email_payload((select id from mail))->>'to', 'sales.staff@pcr-shop.in', 'it goes to the official address');
select is(notification_email_payload((select id from mail))->>'title', 'PCR Send quotation', 'with the task');
select is(notification_email_payload((select id from mail))->>'description', 'Call ••••••3210 about ring 12345', 'a mobile number in the text is masked');
select is(notification_email_payload((select id from mail))->>'assigned_by', 'PCR Manager', 'and who gave it');
select is(notification_email_payload((select id from mail))->>'coordinator', 'PCR Coordinator', 'and who reminded');
insert into notification_policies(tenant_id, delivery_paused) values ('60310000-0000-4000-8000-000000000001', true) on conflict (tenant_id) do update set delivery_paused = true;
select is(notification_email_payload((select id from mail)), null, 'Pause all reminders stops the email');
update notification_policies set delivery_paused = false where tenant_id = '60310000-0000-4000-8000-000000000001';
create temp table claimed as select * from claim_notification_deliveries(20, '60300000-0000-4000-8000-0000000000aa', 5, array['email']);
select is((select count(*)::int from claimed where id = (select id from mail)), 1, 'the sender claims it');
select is(notification_sender_has_work(), false, 'a claimed email is not sent by a second run');
select is(finish_notification_delivery((select id from mail), 'delivered', 'smtp', null, false, '60300000-0000-4000-8000-0000000000aa'), 'delivered', 'and records it as sent');
update task_instances set status = 'completed', actual_datetime = now() where id = (select id from ids where kind = 'quote');
select is(notification_email_payload((select id from mail)), null, 'finished work is not emailed');
set local role authenticated;
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000003',true);
select is(get_my_pc_reminders_v1(), '[]'::jsonb, 'and leaves Home by itself');

-- ------------------------------------------------------------------- 4. an FMS step
reset role;
insert into fms_flows(id, tenant_id, name, created_by) values
  ('60360000-0000-4000-8000-000000000001', '60310000-0000-4000-8000-000000000001', 'PCR Repair', '60340000-0000-4000-8000-000000000001');
insert into fms_stages(id, fms_flow_id, name, sort_order, stage_key) values
  ('60370000-0000-4000-8000-000000000001', '60360000-0000-4000-8000-000000000001', 'Collect piece', 1, 'collect');
insert into fms_instances(id, tenant_id, fms_flow_id, reference_number, title, started_by, flow_family_id, flow_version) values
  ('60380000-0000-4000-8000-000000000001', '60310000-0000-4000-8000-000000000001', '60360000-0000-4000-8000-000000000001', 'R-1', 'Ring repair',
   '60340000-0000-4000-8000-000000000001', (select family_id from fms_flows where id = '60360000-0000-4000-8000-000000000001'), 1);
insert into fms_instance_stages(id, fms_instance_id, fms_stage_id, status, planned_datetime, assigned_to) values
  ('60390000-0000-4000-8000-000000000001', '60380000-0000-4000-8000-000000000001', '60370000-0000-4000-8000-000000000001', 'pending',
   now() - interval '3 hours', array['60340000-0000-4000-8000-000000000003'::uuid]);
insert into work_supervisions(tenant_id, fms_instance_stage_id, doer_id, coordinator_id, department_id, origin)
select '60310000-0000-4000-8000-000000000001', '60390000-0000-4000-8000-000000000001', '60340000-0000-4000-8000-000000000003',
  '60340000-0000-4000-8000-000000000002', '60330000-0000-4000-8000-000000000001', 'department'
where not exists (select 1 from work_supervisions w where w.fms_instance_stage_id = '60390000-0000-4000-8000-000000000001'
  and w.coordinator_id = '60340000-0000-4000-8000-000000000002' and w.ended_at is null);

set local role authenticated;
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000002',true);
select is(pc_record_activity_v1(null, '60390000-0000-4000-8000-000000000001', null, 'reminder', 'Piece is ready, collect it today'), 1, 'a reminder on an FMS step');
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000003',true);
select is(get_my_pc_reminders_v1()->0->>'title', 'PCR Repair · Collect piece', 'shows on Home');
select is(get_my_pc_reminders_v1()->0->>'link', '/tasks/fms?instance=60380000-0000-4000-8000-000000000001&stage=60390000-0000-4000-8000-000000000001', 'and opens the step');
select is(get_my_pc_reminders_v1()->0->>'remark', 'Piece is ready, collect it today', 'with the note');
reset role;
select is((select notification_email_payload(d.id)->>'reference' from notification_deliveries d join notification_events e on e.id = d.event_id where e.source_record_id = '60390000-0000-4000-8000-000000000001' and d.channel = 'email'), 'R-1', 'and the email has the reference');

-- ------------------------------------------------------------------- 5. browser alerts
create temp table k as select 'https://web.push.apple.com/QTest1' as endpoint, repeat('A', 87) as p, repeat('B', 22) as a;
grant all on k to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000003',true);
select throws_ok($$select register_web_push_v1('https://evil.example.com/x', repeat('A', 87), repeat('B', 22))$$, '22023', null, 'only the browsers'' own alert services');
select throws_ok($$select register_web_push_v1('http://web.push.apple.com/x', repeat('A', 87), repeat('B', 22))$$, '22023', null, 'and only over https');
select lives_ok($$select register_web_push_v1(endpoint, p, a) from k$$, 'the person turns on alerts in a browser');
select lives_ok($$select register_web_push_v1(endpoint, p, a) from k$$, 'again is fine');
reset role;
select is((select count(*)::int from web_push_subscriptions where revoked_at is null), 1, 'and stays one registration');
-- These registration tests run inside the delivery window. Boundary coverage is in 0663.
insert into notification_policies(tenant_id,alerts_from,alerts_until)
values ('60310000-0000-4000-8000-000000000001',time '00:00',time '23:59:59')
on conflict (tenant_id) do update set alerts_from=excluded.alerts_from,alerts_until=excluded.alerts_until;
update web_push_subscriptions set delivered_until = now() - interval '2 seconds' where tenant_id='60310000-0000-4000-8000-000000000001';
insert into notifications(tenant_id, user_profile_id, event_type, title, message, link_url, created_at) values
  ('60310000-0000-4000-8000-000000000001', '60340000-0000-4000-8000-000000000003', 'system_alert', 'PCR alert', 'For you', '/tasks', now() - interval '1 second'),
  ('60310000-0000-4000-8000-000000000001', '60340000-0000-4000-8000-000000000004', 'system_alert', 'PCR other', 'Not yours', '/tasks', now() - interval '1 second');
create temp table c1 as select web_push_claim(10) v;
select is((select jsonb_array_length(v) from c1), 1, 'one browser has something new');
select is((select v->0->'notifications'->0->>'title' from c1), 'PCR alert', 'only the person''s own notification');
select is(web_push_claim(10), '[]'::jsonb, 'each alert is sent once');
set local role authenticated;
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000004',true);
select lives_ok($$select register_web_push_v1(endpoint, p, a) from k$$, 'someone else signs in on that browser');
reset role;
select is((select array_agg(user_profile_id) from web_push_subscriptions where revoked_at is null), array['60340000-0000-4000-8000-000000000004'::uuid], 'the first person stops getting alerts there');
set local role authenticated;
select is(unregister_web_push_v1('https://web.push.apple.com/QTest1'), 1, 'signing out stops the alerts');

-- ------------------------------------------------------------------- 6. starting the sender
select throws_ok($$select notification_sender_setup_actor_v1()$$, '42501', null, 'a manager cannot start sending');
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000003',true);
select throws_ok($$select get_notification_sender_v1()$$, '42501', null, 'staff cannot see the sending status');
select throws_ok($$select notification_sender_setup('x','x','x',true)$$, '42501', null, 'staff cannot reach the setup');
select set_config('request.jwt.claim.sub','60300000-0000-4000-8000-000000000001',true);
select is(notification_sender_setup_actor_v1()->>'name', 'PCR Super Admin', 'the Super Admin can');
select is(get_web_push_key_v1(), null, 'no key before it is started');
select is(get_notification_sender_v1()->>'started', 'false', 'status says not started');
select is(get_notification_sender_v1()->>'emails_sent', '1', 'and counts what was sent');
reset role;
select throws_ok($$select notification_sender_setup('https://evil.example.com/functions/v1/notification-sender', repeat('A', 87), repeat('C', 43), true)$$, '22023', null, 'only our own function address');
select is(notification_sender_authorized(repeat('0', 64)), false, 'a wrong job secret is refused');
select is(notification_sender_authorized(null), false, 'a missing one too');

select * from finish();
rollback;
