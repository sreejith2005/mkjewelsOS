-- 0487: staff names from Users are known spellings; rule engine version 2 (synthetic names only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

create function pg_temp.out(p_field text, p_key text) returns text language sql as $$
  select string_agg(o ->> 'field' || '=' || coalesce(o ->> 'code', o ->> 'text', o -> 'create' ->> 'label', o ->> 'status'), ' + ' order by o ->> 'field', coalesce(o ->> 'code', o ->> 'text'))
    from jsonb_array_elements(customer.std_engine_eval(p_field, customer.std_key(p_key)) -> 'outputs') o $$;
create function pg_temp.outcome(p_field text, p_key text) returns text language sql as $$
  select customer.std_engine_eval(p_field, customer.std_key(p_key)) ->> 'outcome' $$;
create function pg_temp.label(p_field text, p_key text) returns text language sql as $$
  select label from customer.ref_values where domain || ':' || code = customer.std_engine_eval(p_field, customer.std_key(p_key)) -> 'outputs' -> 0 ->> 'code' $$;

-- A value the AI made earlier, named by first name only.
select customer.std_seed('salesperson', 'Zzqtehreen', '{}');

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d_sales uuid; d_crm uuid; d_acc uuid; p record; v_auth uuid;
begin
  insert into tenants(name, slug) values ('0487 test', 'customer-0487') returning id into t;
  insert into branches(tenant_id, name, code) values (t, '0487 Store', 'S0487') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0487S') returning id into d_sales;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'CRM', 'D0487C') returning id into d_crm;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Accounts', 'D0487A') returning id into d_acc;
  insert into fx values ('accounts', d_acc), ('sales', d_sales);
  for p in select * from (values ('Zzqmitu Sharma', d_sales), ('Zzqkarishma Patel', d_crm), ('Zzqanya Rao', d_acc),
                                  ('Zzqpriya Shah', d_sales), ('Zzqpriya Mehta', d_sales), ('Zzqtehreen Khan', d_sales)) as x(name, dept) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', replace(lower(p.name), ' ', '.') || '@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, p.dept, p.name, 'E0487-' || replace(p.name, ' ', ''), replace(lower(p.name), ' ', '.') || '@test.local', 'staff', 'active', 'active', true);
  end loop;
end $$;

-- Staff names.
select is(pg_temp.outcome('salesperson', 'ZZQMITU'), 'resolved', 'a Sales first name is known');
select is(pg_temp.label('salesperson', 'ZZQMITU'), 'Zzqmitu Sharma', '... as the person in Users');
select is(pg_temp.label('salesperson', 'zzqkarishma patel'), 'Zzqkarishma Patel', 'a CRM full name is known');
select is(pg_temp.label('do_not_contact_noted_by', 'Zzqkarishma'), 'Zzqkarishma Patel', '... also for "Do not contact, noted by"');
select isnt(pg_temp.label('salesperson', 'Zzqanya'), 'Zzqanya Rao', 'someone outside Sales and CRM is not added (0502: the name as written becomes its own value)');
select isnt(pg_temp.label('salesperson', 'Zzqpriya'), 'Zzqpriya Shah', 'a first name two people share is not guessed');
select is(pg_temp.label('salesperson', 'Zzqtehreen Khan'), 'Zzqtehreen', 'an existing value of the same first name gains the full name');

-- Users stays in sync.
update user_profiles set department_id = (select id from fx where label = 'sales') where employee_name = 'Zzqanya Rao';
select is(pg_temp.label('salesperson', 'Zzqanya'), 'Zzqanya Rao', 'moving someone to Sales makes their name known');
update user_profiles set employee_name = 'Zzqmitu Sharma Jain' where employee_name = 'Zzqmitu Sharma';
select is(pg_temp.label('salesperson', 'Zzqmitu Sharma Jain'), 'Zzqmitu Sharma', 'a renamed user: the new name is a spelling of the same person');

-- Rule engine version 2.
select ok(customer.std_engine_version() >= 2, 'engine version 2 or later: every spelling is looked at again');
select is(pg_temp.out('beverage', '2COLD COFFEE'), 'beverage=beverage:cold-coffee + std_details=Quantity 2', 'a number stuck to a word is a quantity');
select is(pg_temp.out('beverage', 'Coffee QTY:2'), 'beverage=beverage:coffee + std_details=Quantity 2', '"QTY:2" is a quantity');
select isnt(pg_temp.outcome('lead_source', '1'), 'resolved', 'a quantity alone is never a value');
insert into customer.ref_values (domain, code, label) values ('beverage', 'zzq-tea-coffee', 'Tea,Coffee');
insert into customer.ref_aliases (value_id, domain, alias, alias_key, kind) select id, 'beverage', 'tea coffees', 'tea coffees', 'spelling' from customer.ref_values where code = 'zzq-tea-coffee';
select is(pg_temp.out('beverage', 'tea coffees juice'), 'beverage=beverage:coffee + beverage=beverage:juice + beverage=beverage:tea', 'a list value with a comma is never used');
select is(pg_temp.out('snack', 'Tea'), 'beverage=beverage:tea', '"Tea" written as a snack fills Beverage');
select ok(exists (select 1 from customer.ref_values where domain = 'place' and kind = 'district' and label = 'Vellore')
          and pg_temp.out('city', 'VELLORE') = 'city=Vellore', 'a City named like an India Post district becomes that town');

select * from finish();
rollback;
