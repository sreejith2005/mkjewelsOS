-- 0488: one table of every spelling with its step and who fixed it (synthetic spellings).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; p record;
begin
  insert into tenants(name, slug) values ('0488 test', 'customer-0488') returning id into t;
  insert into branches(tenant_id, name, code) values (t, '0488 Store', 'S0488') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Accounts', 'D0488') returning id into d;
  for p in select * from (values ('boss', 'super_admin'), ('staff', 'staff')) x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0488@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0488 ' || p.name, 'E0488-' || p.name, p.name || '-0488@test.local', p.role::user_role, 'active', 'active', true);
    insert into fx values (p.name, v_auth);
  end loop;
end $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.row(p_key text) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.customer_std_board('all', 'beverage') -> 'items') x where x ->> 'input_key' = p_key $$;

delete from customer.std_value_stats where field_key = 'beverage';
insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources)
values ('beverage', 'cofffee', 9, 9, 'unmapped', false, '["COFFFEE"]', '[]'),
       ('beverage', 'zzq shake', 7, 7, 'unmapped', false, '["ZZQ Shake"]', '[]'),
       ('beverage', 'zzq lassi', 5, 5, 'unmapped', false, '["ZZQ Lassi"]', '[]'),
       ('beverage', 'zzq done', 3, 3, 'unmapped', false, '["ZZQ Done"]', '[]'),
       ('beverage', 'zzq new', 1, 1, 'unmapped', false, '["ZZQ New"]', '[]');
insert into customer.std_engine_results (field_key, input_key, version, outcome, method, outputs)
values ('beverage', 'cofffee', customer.std_engine_version(), 'resolved', 'repeated_letters', '[{"field": "beverage", "code": "beverage:coffee"}, {"field": "sugar", "code": "sugar:no-sugar"}]'),
       ('beverage', 'zzq shake', customer.std_engine_version(), 'ai', 'none', null),
       ('beverage', 'zzq lassi', customer.std_engine_version(), 'ai', 'none', null)
on conflict (field_key, input_key) do update set outcome = excluded.outcome, outputs = excluded.outputs, version = excluded.version;
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, confidence)
values ('beverage', 'zzq lassi', '[{"field": "beverage", "create": {"label": "Lassi"}}]', 'draft', 'ai', 0.8);
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, approved_at)
values ('beverage', 'zzq done', '[{"field": "beverage", "code": "beverage:tea"}]', 'approved', 'person', now());

select pg_temp.sign_in('staff');
select throws_ok($$select public.customer_std_board()$$, null, null, 'someone without data standards cannot see the table');

select pg_temp.sign_in('boss');
select is(pg_temp.row('cofffee') ->> 'status', 'rule_ready', 'a rule fix is ready');
select is(pg_temp.row('cofffee') ->> 'means', 'Coffee + No Sugar (Sugar)', '... with what it means, in words');
select is(pg_temp.row('zzq shake') ->> 'status', 'ai', 'only the AI can try this one');
select is(pg_temp.row('zzq lassi') ->> 'status', 'check', 'an AI suggestion waits for a person');
select is(pg_temp.row('zzq lassi') ->> 'by', 'ai', '... suggested by the AI');
select is(pg_temp.row('zzq done') ->> 'status', 'done', 'a decision in force is done');
select is(pg_temp.row('zzq done') ->> 'by', 'person', '... by a person');
select is(pg_temp.row('zzq new') ->> 'status', 'waiting', 'not looked at by the rules yet');
select ok(not ((public.customer_std_board('todo', 'beverage', 'zzq') -> 'items') @> '[{"input_key": "zzq done"}]'), '"To do" leaves out what is done');

select public.customer_std_rules_apply_one('beverage', 'cofffee');
select is(pg_temp.row('cofffee') ->> 'by', 'rule', 'one rule fix applied: done by a rule');
select ok(exists (select 1 from public.audit_logs where action = 'customer_std_rule_match_applied'), '... and recorded');

select * from finish();
rollback;
