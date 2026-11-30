-- 0467: the start button is light; the minute job queues and counts; one list
-- of doubts for all fields, sensitive ones only for those allowed.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; p record;
begin
  insert into tenants(name, slug) values ('0467 test', 'customer-0467') returning id into t;
  insert into branches(tenant_id, name, code) values (t, '0467 Store', 'S0467') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0467') returning id into d;
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0467@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0467 ' || p.name, 'E0467-' || p.name, p.name || '-0467@test.local', p.role::user_role, 'active', 'active', true);
    insert into fx values (p.name, v_auth);
  end loop;
end $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources)
values ('occupation', 'zzq teacherr', 5, 5, 'unmapped', false, '["ZZQ Teacherr"]', '[]'),
       ('community', 'zzq kashmiri', 2, 2, 'unmapped', false, '["ZZQ Kashmiri"]', '[]')
on conflict (field_key, input_key) do update set status = 'unmapped', has_rule = false;
delete from customer.std_ai_queue where input_key in ('zzq teacherr', 'zzq kashmiri');
-- A suggestion of the first (browser) AI.
insert into customer.std_ai_runs (id, field_key, mode, status) values ('00000000-0000-0000-0000-000000000467', 'community', 'person', 'done');
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, confidence, ai_run_id)
values ('community', 'zzq kashmiri', '[{"field": "community", "status": "ambiguous"}]', 'draft', 'ai', 0.7, '00000000-0000-0000-0000-000000000467');

select pg_temp.sign_in('boss');
select is(public.customer_std_ai_auto(true), '{"enabled": true, "preparing": true}'::jsonb, 'the button only switches it on');
select ok(not exists (select 1 from customer.std_ai_queue where input_key = 'zzq teacherr'), '... nothing heavy in the request');
select ok((public.customer_std_ai_progress() ->> 'preparing')::boolean, 'progress says it is preparing');

reset role;
select customer.std_ai_prepare();
select ok(exists (select 1 from customer.std_ai_queue where input_key = 'zzq teacherr' and state = 'pending'), 'the minute job queues the spellings');
select is((select status from customer.std_rules where input_key = 'zzq kashmiri' and ai_run_id = '00000000-0000-0000-0000-000000000467'), 'rejected',
  'a suggestion of the first AI is set aside');
select ok(exists (select 1 from customer.std_ai_queue where input_key = 'zzq kashmiri' and state = 'pending'), '... and read again by the server AI');
select ok(not (select enqueue_requested from customer.std_ai_settings), '... once');
select ok((select counts -> 'fields' ? 'occupation' from customer.std_ai_settings), 'counts are stored');

select pg_temp.sign_in('boss');
select ok((public.customer_std_ai_progress('occupation') ->> 'answers')::integer >= 5, 'progress per field from the stored counts');

-- One list for all fields.
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, confidence)
values ('occupation', 'zzq teacherr', '[{"field": "occupation", "create": {"label": "Teacher"}}]', 'draft', 'ai', 0.8),
       ('community', 'zzq kashmiri', '[{"field": "community", "create": {"label": "Kashmiri"}}]', 'draft', 'ai', 0.8);
select ok((select count(*) from jsonb_array_elements(public.customer_std_ai_suggestions(null, 'all', 0, 'zzq', 100) -> 'items') x
            where x ->> 'field_label' in ('Occupation', 'Community')) = 2, 'every field''s doubts in one list, searchable');
select is(jsonb_array_length(public.customer_std_ai_suggestion_ids(null, 'all', 'zzq')), 2, 'Approve all gets every id the list shows');
select pg_temp.sign_in('staff');
select throws_ok($$select public.customer_std_ai_suggestion_ids(null, 'all', null)$$, '42501', null, 'staff cannot approve anything');

select * from finish();
rollback;
