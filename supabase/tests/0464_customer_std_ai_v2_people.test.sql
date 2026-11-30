-- 0464p: AI suggestions are drafts checked by the database; a person approves.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0464p test', 'customer-0464p') returning id into t;
  insert into branches(tenant_id, name, code) values (t, '0464p Store', 'S464P') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D464P') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0464p@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0464p ' || p.name, 'E0464p-' || p.name, p.name || '-0464p@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
end $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;

insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources)
values ('occupation', 'zzq enginer', 4, 4, 'unmapped', false, '["ZZQ Enginer"]', '[]')
on conflict (field_key, input_key) do update set status = 'unmapped', has_rule = false;

select pg_temp.sign_in('staff');
select throws_ok($$select public.customer_std_ai_auto(true)$$, '42501', null, 'staff cannot start the AI clean-up');
select throws_ok($$select public.customer_std_ai_progress()$$, '42501', null, '... or see its progress');

select pg_temp.sign_in('boss');
select ok((public.customer_std_ai_auto(true) ->> 'enabled')::boolean, 'a super admin starts it');
select ok((select enabled from customer.std_ai_settings), '... it runs on the server');
-- 0467: the queue fills in the minute job, not in the button's request.
select customer.std_ai_prepare();
select ok(exists (select 1 from customer.std_ai_queue where field_key = 'occupation' and input_key = 'zzq enginer' and state = 'pending'), '... every open spelling is queued');
select ok(exists (select 1 from audit_logs where action = 'customer_std_ai_started'), '... audited');
select ok((public.customer_std_ai_progress() ->> 'waiting')::integer >= 1, 'progress counts what waits');

-- The worker (service role) asks; the AI is unsure; a person edits.
update customer.std_ai_queue set state = 'done' where not (field_key = 'occupation' and input_key = 'zzq enginer');
create temp table b as select public.customer_std_ai_claim(40) as r;
select public.customer_std_ai_complete((select (r ->> 'run_id')::uuid from b), jsonb_build_array(
  jsonb_build_object('input_key', 'zzq enginer', 'outputs', jsonb_build_array(jsonb_build_object('field', 'occupation', 'new', jsonb_build_object('label', 'Zzq Engineer'))), 'confidence', 0.7)),
  '[]', '{}');
select is((select state from customer.std_ai_queue where input_key = 'zzq enginer'), 'review', 'an unsure answer waits for a person');
select is((public.customer_std_ai_suggestions('occupation') -> 'items' -> 0 ->> 'why_review'), 'The AI was not sure', '... and says why');
select ok((public.customer_std_ai_edit((select id from customer.std_rules where input_key = 'zzq enginer' and status = 'draft'),
           '{"create": {"label": "Zzq Engineer"}}') ->> 'status') = 'approved', 'Edit: the person decides instead');
select is((select status || '/' || proposed_by from customer.std_rules where input_key = 'zzq enginer' and status = 'approved'), 'approved/person',
  '... recorded as the person''s decision');

select ok(not (public.customer_std_ai_auto(false) ->> 'enabled')::boolean, 'Pause stops it');

select * from finish();
rollback;
