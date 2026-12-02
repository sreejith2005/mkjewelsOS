-- 0489: the rules look at unread answers too; bulk approve in the one-page table (synthetic spellings).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid;
begin
  insert into tenants(name, slug) values ('0489 test', 'customer-0489') returning id into t;
  insert into branches(tenant_id, name, code) values (t, '0489 Store', 'S0489') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Accounts', 'D0489') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss-0489@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0489 boss', 'E0489-boss', 'boss-0489@test.local', 'super_admin', 'active', 'active', true);
  insert into fx values ('boss', v_auth);
end $$;

delete from customer.std_value_stats where field_key = 'beverage';
delete from customer.std_engine_results where field_key = 'beverage';
insert into customer.std_value_stats (field_key, input_key, observations, customers, status, has_rule, examples, sources)
values ('beverage', 'cofffee', 9, 9, 'pending', false, '["COFFFEE"]', '[]'),
       ('beverage', 'chaai', 4, 4, 'unmapped', false, '["CHAAI"]', '[]'),
       ('beverage', 'zzq lassi', 2, 2, 'unmapped', false, '["ZZQ Lassi"]', '[]');
insert into customer.std_rules (field_key, input_key, outputs, status, proposed_by, confidence)
values ('beverage', 'zzq lassi', '[{"field": "beverage", "create": {"label": "Zzq Lassi"}}]', 'draft', 'ai', 0.8);
update customer.std_ai_settings set rules_auto = false;
select public.customer_std_rules_pass();
select is((select outcome from customer.std_engine_results where field_key = 'beverage' and input_key = 'cofffee'), 'resolved', 'the rules look at answers not read yet');
select ok(not exists (select 1 from customer.std_ai_queue where field_key = 'beverage' and input_key = 'cofffee'), '... which never go to the AI');

select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx), 'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub', (select id from fx)::text, true), set_config('request.jwt.claim.role', 'authenticated', true);
select is((public.customer_std_board('todo', 'beverage') ->> 'approvable')::integer, 3, 'three rows can be approved');
create temp table k as select public.customer_std_board_keys('todo', 'beverage') as r;
select is((select jsonb_array_length(r) from k), 3, 'the bulk list has every approvable row');
select ok((select r @> '[{"input_key": "zzq lassi", "draft_id": null}]' is false from k) and (select r @> '[{"input_key": "zzq lassi", "by": "ai"}]' from k), '... a suggestion with its id');
select is(public.customer_std_rules_apply_many('[{"field": "beverage", "input_key": "cofffee"}, {"field": "beverage", "input_key": "chaai"}, {"field": "beverage", "input_key": "zzq nothing"}]'),
  '{"done": 2, "skipped": 1}'::jsonb, 'many rule fixes at once; what cannot be applied is counted');
select is((select count(*)::integer from customer.std_rules where field_key = 'beverage' and input_key in ('cofffee', 'chaai') and status = 'approved' and proposed_by = 'rule'), 2, '... applied as rules');
select ok(exists (select 1 from public.audit_logs where action = 'customer_std_rule_matches_applied'), '... and recorded');

select * from finish();
rollback;
