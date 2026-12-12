-- 0545: corrections made on a customer page stay through re-imports and clean-up, can be cleared, undone and are recorded (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(26);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; v_id uuid; p record; x uuid; y uuid;
begin
  insert into tenants(name, slug) values ('0545 test', 'customer-0545') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK545');
  insert into branches(tenant_id, name, code) values (t, '0545 Store', 'S0545') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0545') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('crm', 'crm'), ('staff', 'staff')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0545@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0545 ' || p.name, 'E0545-' || p.name, p.name || '-0545@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
  x := customer.find_or_create_client(t, '9820054501', 'Rina Edittest', 'walkin', now() - interval '10 days');
  y := customer.find_or_create_client(t, '9820054502', 'Other Person', 'walkin', now() - interval '10 days');
  insert into fx values ('a', x), ('other', y);
  perform customer.set_field_value(x, 'feedback', 'Loved the bangles', 'walkin', now() - interval '9 days');
  perform customer.set_field_value(x, 'address', 'Old flat, Thane', 'walkin', now() - interval '9 days');
  perform customer.set_field_value(x, 'dob', '1990-04-12', 'walkin', now() - interval '9 days');
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.code() returns text language sql as $$ select client_code from customer.clients where id = (select id from fx where label = 'a') $$;
create function pg_temp.v() returns int language sql as $$ select customer.edit_version((select id from fx where label = 'a')) $$;
create function pg_temp.c() returns customer.clients language sql as $$ select * from customer.clients where id = (select id from fx where label = 'a') $$;
create function pg_temp.answer(p text) returns text language sql as $$
  select answers ->> p from customer.client_answers where client_id = (select id from fx where label = 'a') $$;
create function pg_temp.field(p text) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.customer_edit_form(pg_temp.code()) -> 'fields') x where x ->> 'key' = p $$;

-- Who may edit.
select pg_temp.sign_in('staff');
select throws_ok($$ select public.customer_edit_form(pg_temp.code()) $$, '42501', null, 'staff cannot open the edit form');
select pg_temp.sign_in('crm');
select throws_ok($$ select public.customer_save_edits(pg_temp.code(), 0, '[{"type": "field", "key": "feedback", "value": "x"}]') $$, '42501', null, 'nor save edits without Edit customers');

select pg_temp.sign_in('boss');
select is(pg_temp.field('feedback') ->> 'value', 'Loved the bangles', 'the form shows each field with its value now');
select ok(pg_temp.field('city') ->> 'choose' = 'true', '... and says which fields take a value of a list');

-- Several fields in one save.
select is((public.customer_save_edits(pg_temp.code(), 0, '[{"type": "field", "key": "address", "value": "Flat 12, Shanti Niwas, Ulhasnagar 3"},
  {"type": "field", "key": "dob", "value": "12/05/1991"}, {"type": "field", "key": "feedback", "value": null}]', 'Called the customer') ->> 'saved')::int, 3, 'several changes save together');
select is((pg_temp.c()).address, 'Flat 12, Shanti Niwas, Ulhasnagar 3', 'the corrected address is the value');
select is((pg_temp.c()).dob, '1991-05-12'::date, 'the corrected date of birth is the value');
select is(pg_temp.answer('feedback'), null, 'a cleared field is empty');
select is(pg_temp.v(), 1, 'the edit version moved on');

-- Sheets keep arriving: the correction stays.
select customer.set_field_value((select id from fx where label = 'a'), 'address', 'Another flat, Kalyan', 'walkin', now());
select customer.set_field_value((select id from fx where label = 'a'), 'feedback', 'Loved the bangles', 'runo', now());
select is((pg_temp.c()).address, 'Flat 12, Shanti Niwas, Ulhasnagar 3', 'a newer sheet value does not replace a correction');
select is(pg_temp.answer('feedback'), null, 'a field cleared on purpose stays cleared');
select is(pg_temp.field('address') ->> 'sheet_value', 'Another flat, Kalyan', 'the newer sheet value is kept as evidence');

-- Stale edits are refused; nothing is half-saved.
select throws_ok($$ select public.customer_save_edits(pg_temp.code(), 0, '[{"type": "field", "key": "address", "value": "Mine"}]') $$, '40001', null, 'a save from an older version is refused');
select throws_ok($$ select public.customer_save_edits(pg_temp.code(), 1, '[{"type": "field", "key": "address", "value": "Half"}, {"type": "field", "key": "nope", "value": "x"}]') $$, '22023', null, 'one bad change refuses the whole save');
select is((pg_temp.c()).address, 'Flat 12, Shanti Niwas, Ulhasnagar 3', '... and nothing of it was kept');

-- A cleaned field takes a value of its list.
select throws_ok($$ select public.customer_save_edits(pg_temp.code(), 1, '[{"type": "field", "key": "city", "value": "Somewhere"}]') $$, '22023', null, 'a cleaned field needs a value of its list');
select lives_ok($$ select public.customer_save_edits(pg_temp.code(), 1, jsonb_build_array(jsonb_build_object('type', 'field', 'key', 'city', 'value', 'Mumbai',
  'code', (select domain || ':' || code from customer.ref_values where domain = 'place' and kind = 'city' and label = 'Mumbai' limit 1)))) $$, 'choosing Mumbai from the list');
select is((pg_temp.c()).std_values ->> 'city', 'Mumbai', 'the cleaned city is the chosen value');

-- Client or lead: the person's choice beats the billing rule, and can be handed back.
select lives_ok($$ select public.customer_save_edits(pg_temp.code(), 2, '[{"type": "segment", "value": "buyer"}]', 'Bought in cash, not in billing') $$, 'marking a lead as a client');
select is((pg_temp.c()).segment, 'buyer', 'the customer is a client');
select customer.refresh_client_stats((select id from fx where label = 'a'));
select is((pg_temp.c()).segment, 'buyer', '... and stays one when the stats are worked out again');

-- Names and numbers.
select lives_ok($$ select public.customer_save_edits(pg_temp.code(), 3, '[{"type": "name", "value": "Reena Edittest"}, {"type": "add_phone", "phone": "98200 54599", "kind": "billing"}, {"type": "primary_phone", "phone": "9820054599"}]') $$,
  'correcting the name, adding a number and making it the main one');
select ok((pg_temp.c()).primary_name = 'Reena Edittest' and (select kind from customer.client_phones where client_id = (pg_temp.c()).id and phone = '919820054599') = 'primary',
  'the name and the main number are the corrected ones');
select throws_ok($$ select public.customer_save_edits(pg_temp.code(), 4, '[{"type": "add_phone", "phone": "9820054502"}]') $$, '23505', null, 'another customer''s number is refused (merge instead)');

-- Undo: the sheet value is used again; history keeps every change.
select lives_ok($$ select public.customer_revert_edit((select id from customer.manual_corrections where client_id = (pg_temp.c()).id and field_key = 'address' and active), 4) $$, 'use the sheet value again');
select ok((pg_temp.c()).address = 'Another flat, Kalyan' and jsonb_array_length(public.customer_edit_history(pg_temp.code()) -> 'items') >= 8,
  'the sheet value is back and the history lists every change');

select * from finish();
rollback;
