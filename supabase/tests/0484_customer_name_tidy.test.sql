-- 0484: customer names: safe fixes by rule, doubts to a person (synthetic names only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

create function pg_temp.t(p text) returns jsonb language sql as $$ select customer.name_tidy(p) $$;

-- Safe fixes.
select is(pg_temp.t('Zzq Shah 12/03/2024') ->> 'name', 'Zzq Shah', 'a date is removed');
select is(pg_temp.t('Zzq Jain 5th March 2024') ->> 'name', 'Zzq Jain', 'a written date is removed');
select is(pg_temp.t('ZZQ SHAH INSTA') ->> 'name', 'ZZQ SHAH', 'INSTA is removed, case kept');
select is(pg_temp.t('Zzq Mehta - Walk-in') ->> 'name', 'Zzq Mehta', 'WALK-IN is removed');
select is(pg_temp.t('Zzq Shah, Zzq Shah') ->> 'name', 'Zzq Shah', 'a name written twice is kept once');
select is(pg_temp.t('ZZQ SHAH ZZQ SHAH') ->> 'name', 'ZZQ SHAH', '... also without a comma');
select is(pg_temp.t('D''Zzq Mary') ->> 'changed', 'false', 'a normal name is not touched');
select is(pg_temp.t('Mariam Zzq') ->> 'changed', 'false', 'a name that starts like a month is not a date');

-- Doubts: not changed, a person checks.
select is(pg_temp.t('Zzq & Priya Shah') ->> 'review', 'two_people', 'two people');
select is(pg_temp.t('Zzq and Priya') ->> 'review', 'two_people', '... written with and');
select is(pg_temp.t('Anand Zzq') ->> 'review', null, '"Anand" is not "and"');
select is(pg_temp.t('Zzq Classic Heights') ->> 'review', 'address_or_shop', 'a building in the name');
select is(pg_temp.t('Zzq 98200') ->> 'review', 'digits', 'digits');
select is(pg_temp.t('Zzq A B C D E') ->> 'review', 'too_long', 'more than four words');
select is(pg_temp.t('INSTA') ->> 'review', 'nothing_left', 'nothing but a tag');
select is(pg_temp.t('Zzq Shah Andheri 12/03/2024') ->> 'name', 'Zzq Shah Andheri 12/03/2024', 'a doubtful name is not changed at all');
select is(pg_temp.t('Zzq Shah Andheri 12/03/2024') ->> 'suggestion', 'Zzq Shah Andheri', '... the safe part is offered as a suggestion');

-- The main name shows the tidy name; what was written is kept.
insert into tenants(name, slug) values ('0484 test', 'customer-0484');
create temp table c as select customer.find_or_create_client((select id from tenants where slug = 'customer-0484'), '9820084001', 'ZZQ PATEL INSTA', 'walkin', now()) as id;
select is((select primary_name from customer.clients where id = (select id from c)), 'ZZQ PATEL', 'the main name is tidy');
select ok(exists (select 1 from customer.client_names where client_id = (select id from c) and name = 'ZZQ PATEL INSTA'), '... and the written name is kept');

-- Existing names: the minute job does them.
update customer.client_names set tidy_version = null, tidy_name = null where client_id = (select id from c);
update customer.clients set primary_name = 'ZZQ PATEL INSTA' where id = (select id from c);
select ok((public.customer_name_tidy_pass() ->> 'tidied')::integer >= 1, 'the minute job tidies existing names');
select is((select primary_name from customer.clients where id = (select id from c)), 'ZZQ PATEL', '... and the main name follows');

-- A person's correction wins over later imports, and is audited.
create temp table fx(label text primary key, id uuid);
do $$
declare t uuid := (select id from tenants where slug = 'customer-0484'); b uuid; d uuid; v_auth uuid;
begin
  insert into branches(tenant_id, name, code) values (t, '0484 Store', 'S0484') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0484') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss-0484@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0484 boss', 'E0484-boss', 'boss-0484@test.local', 'super_admin', 'active', 'active', true);
  insert into fx values ('boss', v_auth);
end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx), 'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub', (select id from fx)::text, true), set_config('request.jwt.claim.role', 'authenticated', true);
select customer.add_client_name((select id from c), 'Zzq & Rina Patel', 'walkin', now() + interval '1 minute');
select ok(public.customer_name_review() -> 'items' @> jsonb_build_array(jsonb_build_object('name', 'Zzq & Rina Patel', 'reason', 'two_people')), 'a doubtful main name is listed to check');
select public.customer_name_decide((select id from customer.client_names where client_id = (select id from c) and name = 'Zzq & Rina Patel'), 'Zzq Patel');
select customer.add_client_name((select id from c), 'ZZQ PATEL WALKIN', 'walkin', now() + interval '1 hour');
select is((select primary_name from customer.clients where id = (select id from c)), 'Zzq Patel', 'the name a person chose stays the main name');
select ok(exists (select 1 from public.audit_logs where action = 'customer_name_corrected' and record_id = (select id from c)), '... and the change is audited');

select * from finish();
rollback;
