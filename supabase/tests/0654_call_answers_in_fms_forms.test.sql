-- 0654: the call just made with a run's client, for the form of its FMS step (synthetic data only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, aud, role, email, created_at, updated_at)
select ('65400000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated', 'fca-' || n || '@example.invalid', now(), now() from generate_series(1, 5) n;
insert into tenants(id, name, slug) values ('65410000-0000-4000-8000-000000000001', 'Call answers', 'call-answers-0654'), ('65410000-0000-4000-8000-000000000002', 'Other company', 'call-answers-0654-b');
insert into customer.ingest_settings(tenant_id) values ('65410000-0000-4000-8000-000000000001') on conflict do nothing;
insert into branches(id, tenant_id, name, code) values ('65420000-0000-4000-8000-000000000001', '65410000-0000-4000-8000-000000000001', 'Head office', 'FCA-HO'), ('65420000-0000-4000-8000-000000000002', '65410000-0000-4000-8000-000000000002', 'Elsewhere', 'FCA-EL');
insert into departments(id, tenant_id, branch_id, name, code) values ('65430000-0000-4000-8000-000000000001', '65410000-0000-4000-8000-000000000001', null, 'Zzq Desk', 'FCA-DSK'), ('65430000-0000-4000-8000-000000000002', '65410000-0000-4000-8000-000000000002', null, 'Elsewhere', 'FCA-OTH');
-- 1 does the step, 2 does it with them, 3 is a colleague with no part in it, 4 the owner, 5 another company's owner.
insert into user_profiles(id, auth_user_id, tenant_id, branch_id, department_id, employee_name, personal_mobile, email, employee_code, user_role, working_status, account_status, is_login_enabled)
select ('65440000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('65400000-0000-4000-8000-0000000000' || lpad(f.n::text, 2, '0'))::uuid, ('65410000-0000-4000-8000-00000000000' || f.t)::uuid,
  ('65420000-0000-4000-8000-00000000000' || f.t)::uuid, ('65430000-0000-4000-8000-00000000000' || f.t)::uuid, f.name, '00065400' || lpad(f.n::text, 2, '0'), 'fca-' || f.n || '@example.invalid', 'FCA-' || f.n, f.role::user_role, 'active', 'active', true
from (values (1, 'ZZQASHA CALLER', 'staff', 1), (2, 'ZZQBINA CALLER', 'staff', 1), (3, 'ZZQCHIRAG DESK', 'staff', 1), (4, 'ZZQ OWNER', 'super_admin', 1), (5, 'ZZQ ELSEWHERE', 'super_admin', 2)) as f(n, name, role, t);
create function pg_temp.person(n int) returns uuid language sql as $$ select ('65440000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;

-- Forms: 1 starts the run (the client's number), 2 the step's form, 3 the form filled after a call.
insert into form_templates(id, tenant_id, name, family_id, lifecycle)
select ('65450000-0000-4000-8000-00000000000' || n)::uuid, '65410000-0000-4000-8000-000000000001', 'Zzq Form ' || n, ('65460000-0000-4000-8000-00000000000' || n)::uuid, 'published' from generate_series(1, 3) n;
insert into form_fields(form_template_id, field_name, field_type, field_key, sort_order, options) values
  ('65450000-0000-4000-8000-000000000001', 'Customer contact number', 'phone', 'mobile', 1, null),
  ('65450000-0000-4000-8000-000000000002', 'STATUS', 'select', 'status', 1, '[{"value":"a","label":"CALL NOT CONNECTED"},{"value":"b","label":"DONE"}]'),
  ('65450000-0000-4000-8000-000000000003', 'Client number', 'phone', 'number', 1, null),
  ('65450000-0000-4000-8000-000000000003', 'Reason', 'select', 'reason', 2, '[{"value":"r1","label":"Wants a ring"}]'),
  ('65450000-0000-4000-8000-000000000003', 'Remark', 'text', 'remark', 3, null);
insert into fms_flows(id, tenant_id, name, status, family_id, version, is_active, created_by) values ('65470000-0000-4000-8000-000000000001', '65410000-0000-4000-8000-000000000001', 'Zzq Flow', 'draft', '65470000-0000-4000-8000-000000000001', 1, true, pg_temp.person(4));
insert into fms_stages(id, fms_flow_id, name, step_type, sort_order, stage_key, form_template_id) values
  ('65480000-0000-4000-8000-000000000001', '65470000-0000-4000-8000-000000000001', 'Start', 'task', 1, 'start', '65450000-0000-4000-8000-000000000001'),
  ('65480000-0000-4000-8000-000000000002', '65470000-0000-4000-8000-000000000001', 'Call the client', 'task', 2, 'call', '65450000-0000-4000-8000-000000000002');
update fms_flows set status = 'published' where id = '65470000-0000-4000-8000-000000000001';
insert into form_submissions(id, tenant_id, branch_id, form_template_id, data, submitted_by) values
  ('65490000-0000-4000-8000-000000000001', '65410000-0000-4000-8000-000000000001', '65420000-0000-4000-8000-000000000001', '65450000-0000-4000-8000-000000000001', '{"mobile":"+919820065401"}', pg_temp.person(4)),
  ('65490000-0000-4000-8000-000000000003', '65410000-0000-4000-8000-000000000001', '65420000-0000-4000-8000-000000000001', '65450000-0000-4000-8000-000000000003', '{"number":"+919820065401","reason":"r1","remark":"Asked for a ring"}', pg_temp.person(1));
insert into fms_instances(id, tenant_id, branch_id, fms_flow_id, flow_family_id, reference_number, title, started_by, context) values
  ('654a0000-0000-4000-8000-000000000001', '65410000-0000-4000-8000-000000000001', '65420000-0000-4000-8000-000000000001', '65470000-0000-4000-8000-000000000001', '65470000-0000-4000-8000-000000000001', 'ZZQ-1', 'Zzq run', pg_temp.person(4), '{}'),
  ('654a0000-0000-4000-8000-000000000002', '65410000-0000-4000-8000-000000000001', '65420000-0000-4000-8000-000000000001', '65470000-0000-4000-8000-000000000001', '65470000-0000-4000-8000-000000000001', 'ZZQ-2', 'Zzq run without a number', pg_temp.person(4), '{}');
-- The run's first step was done two days ago; the call step has been open since. Run 2 has no number at all.
insert into fms_instance_stages(id, fms_instance_id, fms_stage_id, status, assigned_to, form_submission_id, activated_at, actual_datetime) values
  ('654b0000-0000-4000-8000-000000000001', '654a0000-0000-4000-8000-000000000001', '65480000-0000-4000-8000-000000000001', 'completed', array[pg_temp.person(4)], '65490000-0000-4000-8000-000000000001', now() - interval '49 hours', now() - interval '48 hours'),
  ('654b0000-0000-4000-8000-000000000002', '654a0000-0000-4000-8000-000000000001', '65480000-0000-4000-8000-000000000002', 'in_progress', array[pg_temp.person(1), pg_temp.person(2)], null, now() - interval '48 hours', null),
  ('654b0000-0000-4000-8000-000000000003', '654a0000-0000-4000-8000-000000000002', '65480000-0000-4000-8000-000000000002', 'in_progress', array[pg_temp.person(1)], null, now() - interval '48 hours', null);

create function pg_temp.act(n int) returns text language sql as $$ select set_config('request.jwt.claim.sub', '65400000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'), true) $$;
create function pg_temp.call(p_who int, p_phone text, p_ago interval, p_answered boolean default false, p_status text default 'ended', p_book text default 'main') returns uuid language sql security definer as $$
  insert into customer.calls_all(tenant_id, book, phone, direction, staff_user_id, status, dialed_at, started_at, answered, duration_seconds, from_phone)
  values ('65410000-0000-4000-8000-000000000001', p_book, p_phone, 'outbound', pg_temp.person(p_who), p_status, now() - p_ago, now() - p_ago, p_answered, case when p_answered then 60 else 0 end, true) returning id $$;
create function pg_temp.step(n int default 2) returns jsonb language sql as $$ select fms_step_call_v1(('654b0000-0000-4000-8000-00000000000' || n)::uuid) $$;
create temp table made(label text primary key, id uuid);
grant select on made to authenticated;
grant execute on function pg_temp.act(int), pg_temp.step(int), pg_temp.person(int) to authenticated, anon;

select set_config('request.jwt.claim.role', 'authenticated', true);
select is(fms_run_phones('654a0000-0000-4000-8000-000000000001'), array['919820065401'], 'the run''s number is the one typed in its form');
insert into made select 'old', pg_temp.call(1, '919820065401', interval '50 hours');
insert into made select 'other', pg_temp.call(1, '919820065499', interval '1 hour');
insert into made select 'outsider', pg_temp.call(3, '919820065401', interval '30 minutes');
set local role authenticated;
select pg_temp.act(1);
select is(pg_temp.step(), null, 'no call yet: one before the last step was done, one to another number and an outsider''s do not count');
reset role;
insert into made select 'missed', pg_temp.call(1, '919820065401', interval '20 minutes');
set local role authenticated;
select is(pg_temp.step() ->> 'id', (select id::text from made where label = 'missed'), 'the person''s own call to the client is found');
select is((pg_temp.step() ->> 'answered') || ' ' || (pg_temp.step() ->> 'mine') || ' ' || coalesce(pg_temp.step() ->> 'outcome', '-') || ' ' || (pg_temp.step() ->> 'direction'), 'false true - outbound', '... with what the phone knows');
select ok(pg_temp.step()::text !~ '9820065401', 'the answer never carries the number');
select is(pg_temp.step(3), null, 'a run without a number has no call');
reset role;
insert into made select 'dialing', pg_temp.call(1, '919820065401', interval '1 minute', false, 'dialing');
insert into made select 'colleague', pg_temp.call(2, '919820065401', interval '10 minutes', true, 'ended', 'v2');
select set_config('customer.book', 'main', true);
insert into made select 'client', customer.find_or_create_client('65410000-0000-4000-8000-000000000001', '9820065402', 'Zzq Client', 'walkin', now() - interval '50 days');
insert into customer.follow_ups_all(id, tenant_id, book, client_id, kind, due_at) select '654d0000-0000-4000-8000-000000000001', '65410000-0000-4000-8000-000000000001', 'main', id, 'hot', '2030-01-05 05:30+00' from made where label = 'client';
update customer.calls_all set status = 'saved', outcome = 'connected', interest = 'hot', notes = 'Wants a ring', form_submission_id = '65490000-0000-4000-8000-000000000003', follow_up_id = '654d0000-0000-4000-8000-000000000001'
  where id = (select id from made where label = 'colleague');
set local role authenticated;
select is(pg_temp.step() ->> 'id', (select id::text from made where label = 'colleague'), 'the newest call of somebody the step is assigned to, in either CRM; one still being dialled waits');
select is((pg_temp.step() ->> 'mine') || ' ' || (pg_temp.step() ->> 'staff') || ' ' || (pg_temp.step() ->> 'outcome') || ' ' || (pg_temp.step() ->> 'interest') || ' ' || (pg_temp.step() ->> 'notes'), 'false ZZQBINA CALLER connected hot Wants a ring', '... with what the caller saved');
select is((pg_temp.step() ->> 'follow_up_at')::timestamptz, '2030-01-05 05:30+00'::timestamptz, '... the next follow-up');
select is((select string_agg((a ->> 'label') || '=' || (a ->> 'text') || '/' || (a ->> 'value'), ', ' order by a ->> 'label') from jsonb_array_elements(pg_temp.step() -> 'answers') a), 'Reason=Wants a ring/r1, Remark=Asked for a ring/Asked for a ring',
  '... and the call form''s answers as people read them, without the number');

-- ------------------------------------------------------------------ who may ask
select pg_temp.act(3);
select throws_ok($$select pg_temp.step()$$, '42501', null, 'a colleague with no part in the step is refused');
select pg_temp.act(5);
select throws_ok($$select pg_temp.step()$$, '42501', null, 'so is another company');
select pg_temp.act(4);
select is(pg_temp.step() ->> 'mine', 'false', 'the owner, who can see all work, reads it too');
select throws_ok($$select fms_run_phones('654a0000-0000-4000-8000-000000000001')$$, '42501', null, 'the numbers themselves cannot be asked for');
reset role;
update user_profiles set account_status = 'suspended' where id = pg_temp.person(2);
set local role authenticated;
select pg_temp.act(2);
select throws_ok($$select pg_temp.step()$$, '42501', null, 'a suspended person is refused');
set local role anon;
select throws_ok($$select pg_temp.step()$$, '42501', null, 'and so is somebody signed out');
reset role;

-- ------------------------------------------------------------------ which calls count
delete from customer.calls_all where id in (select id from made where label in ('missed', 'dialing', 'colleague'));
update fms_instance_stages set activated_at = now() where id = '654b0000-0000-4000-8000-000000000002';
update fms_instance_stages set actual_datetime = now() - interval '40 days' where id = '654b0000-0000-4000-8000-000000000001';
insert into made select 'today', pg_temp.call(1, '919820065401', least(interval '1 minute', now() - date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'));
set local role authenticated;
select pg_temp.act(1);
select is(pg_temp.step() ->> 'id', (select id::text from made where label = 'today'), 'a call earlier the same day counts for a step that was only just given');
reset role;
update fms_instance_stages set actual_datetime = now() where id = '654b0000-0000-4000-8000-000000000001';
set local role authenticated;
select is(pg_temp.step(), null, '... unless a step of the run was done after it: that call was already used');
reset role;
insert into tenant_section_controls(tenant_id, section_availability) values ('65410000-0000-4000-8000-000000000001', '{"calls": false}') on conflict (tenant_id) do update set section_availability = excluded.section_availability;
update fms_instance_stages set actual_datetime = null where id = '654b0000-0000-4000-8000-000000000001';
set local role authenticated;
select is(pg_temp.step(), null, 'with Calls switched off nothing is offered');
select * from finish();
rollback;
