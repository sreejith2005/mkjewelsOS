-- 0547: family and referrals with evidence, edits that hold against sheet imports, and undo (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(29);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; f2 uuid; b uuid; d uuid; v_auth uuid; p record; a uuid; bb uuid; c1 uuid; c2 uuid; sp uuid; r uuid; e uuid; far uuid;
begin
  insert into tenants(name, slug) values ('0547 test', 'customer-0547') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK547');
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'MK547A') returning id into f2;
  insert into branches(tenant_id, name, code) values (t, '0547 Store', 'S0547') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0547') returning id into d;
  insert into fx values ('tenant', t);
  for p in select * from (values ('boss', 'super_admin'), ('crm', 'crm')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0547@test.local', 'x', now(), now())
    returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0547 ' || p.name, 'E0547-' || p.name, p.name || '-0547@test.local', p.role::user_role, 'active', 'active', true);
    insert into fx values (p.name, v_auth);
  end loop;
  a  := customer.find_or_create_client(t, '9820054701', 'Anita Family', 'walkin', now() - interval '30 days');
  bb := customer.find_or_create_client(t, '9820054702', 'Bina Family', 'walkin', now() - interval '29 days');
  c1 := customer.find_or_create_client(t, '9820054703', 'Chitra Elsewhere', 'walkin', now() - interval '28 days');
  c2 := customer.find_or_create_client(t, '9820054704', 'Chetan Elsewhere', 'walkin', now() - interval '28 days');
  sp := customer.find_or_create_client(t, '9820054705', 'Sunil Spouse', 'runo', now() - interval '20 days');
  r  := customer.find_or_create_client(t, '9820054706', 'Rohan Referrer', 'runo', now() - interval '40 days');
  e  := customer.find_or_create_client(t, '9820054707', 'Esha Referred', 'runo', now() - interval '10 days');
  far := customer.find_or_create_client(t, '9820054708', 'Far Franchise', 'walkin', now() - interval '10 days');
  update customer.clients_all set franchise_group_id = f2 where id = far;
  -- C1 and C2 are a family of their own; then A, B, C1 and C2 all carry the sheet Family ID FAM-1.
  update customer.clients_all set household_id = (select household_id from customer.clients_all where id = c1) where id = c2;
  perform customer.link_sheet_family(a, 'FAM-1');
  perform customer.link_sheet_family(bb, 'FAM-1');
  perform customer.link_sheet_family(c1, 'FAM-1');
  perform customer.link_sheet_family(c2, 'FAM-1');
  -- A's sheet row names a spouse by number; the spouse has a family of their own.
  insert into customer.ingest_rows (tenant_id, source, row_key, payload, fingerprint, status, client_id, sheet_row)
  values (t, 'runo', '0547-1', jsonb_build_object('Name', 'Anita Family', 'Spouse Phone', '9820054705', 'Referrer Number', '9820054706'), 'x', 'applied', a, 12);
  perform customer.set_referrer(a, r);
  perform customer.set_referrer(e, a);
  insert into fx values ('a', a), ('b', bb), ('c1', c1), ('c2', c2), ('sp', sp), ('r', r), ('e', e), ('far', far);
end $$;

create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from fx where label = p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', (select id from fx where label = p_who)::text, true),
         set_config('request.jwt.claim.role', 'authenticated', true) $$;
create function pg_temp.code(p text) returns text language sql as $$ select client_code from customer.clients_all where id = (select id from fx where label = p) $$;
create function pg_temp.rel() returns jsonb language sql as $$ select public.customer_relationships(pg_temp.code('a')) $$;
create function pg_temp.member(p text) returns jsonb language sql as $$
  select x from jsonb_array_elements(pg_temp.rel() -> 'members') x where x ->> 'client_code' = pg_temp.code(p) $$;
create function pg_temp.hh(p text) returns uuid language sql as $$ select household_id from customer.clients_all where id = (select id from fx where label = p) $$;
create function pg_temp.edit(p_kind text, p text) returns uuid language sql as $$
  select id from customer.relationship_edits where kind = p_kind and client_id = (select id from fx where label = p) order by made_at desc limit 1 $$;

-- Reading.
select pg_temp.sign_in('crm');
select is((pg_temp.rel() -> 'counts' ->> 'total')::int, 2, 'the family holds the customer and one other member');
select is(pg_temp.member('b') ->> 'status', 'imported', 'a member linked by a sheet is marked imported');
select ok(pg_temp.member('b') -> 'evidence' @> '[{"type": "family_id", "code": "FAM-1"}]', '... with the Family ID as evidence');
select ok(pg_temp.rel() -> 'possible' @> jsonb_build_array(jsonb_build_object('client_code', pg_temp.code('c1'))), 'a customer with the same Family ID in another family is possible');
select ok(pg_temp.rel() -> 'possible' @> jsonb_build_array(jsonb_build_object('client_code', pg_temp.code('sp'), 'why', '[{"type": "sheet", "column": "Spouse Phone"}]'::jsonb)), 'the spouse number on the sheet row makes a possible member, with the column');
select is((pg_temp.rel() -> 'counts' ->> 'possible')::int, 3, 'three possible members');
select is(pg_temp.rel() -> 'family_ids' -> 0, '{"code": "FAM-1", "customers": 4, "in_this_family": 2, "in_other_families": 2, "merged_or_archived": 0}'::jsonb, 'says why a Family ID search finds more than the family');
select ok(pg_temp.rel() -> 'referred_by' @> jsonb_build_array(jsonb_build_object('client_code', pg_temp.code('r'), 'current', true)), 'the referrer is shown');
select ok(pg_temp.rel() -> 'referred_by' -> 0 -> 'evidence' @> '[{"type": "sheet", "column": "Referrer Number", "row": 12}]', '... with the sheet column as evidence');
select ok(pg_temp.rel() -> 'referred' @> jsonb_build_array(jsonb_build_object('client_code', pg_temp.code('e'))), 'whom the customer referred is shown');
select is((pg_temp.rel() ->> 'can_edit')::boolean, false, 'crm cannot edit');
select throws_ok($$ select public.customer_family_change(pg_temp.code('a'), 'confirm', pg_temp.code('b')) $$, '42501', null, 'without the permission family edits are refused');

-- Edits.
select pg_temp.sign_in('boss');
select public.customer_family_change(pg_temp.code('a'), 'confirm', pg_temp.code('b'), 'Spoke to them');
select is(pg_temp.member('b') ->> 'status', 'confirmed', 'a confirmed member is marked so');
select is((pg_temp.rel() -> 'counts' ->> 'confirmed')::int, 1, '... and counted');

select public.customer_family_change(pg_temp.code('a'), 'remove', pg_temp.code('b'), 'Not family');
select isnt(pg_temp.hh('b'), pg_temp.hh('a'), 'a removed member has a family of their own');
select customer.join_household((select id from fx where label = 'b'), pg_temp.hh('a'));
select isnt(pg_temp.hh('b'), pg_temp.hh('a'), 'reading the Family ID again does not put them back');
update customer.clients_all set household_id = pg_temp.hh('a') where id = (select id from fx where label = 'b');
select isnt(pg_temp.hh('b'), pg_temp.hh('a'), 'nor does any other import');
select ok(not pg_temp.rel() -> 'possible' @> jsonb_build_array(jsonb_build_object('client_code', pg_temp.code('b'))), 'a removed member is not offered as possible');
select public.customer_relationship_undo(pg_temp.edit('family_remove', 'b'));
select is(pg_temp.hh('b'), pg_temp.hh('a'), 'undo brings the member back');

select public.customer_family_change(pg_temp.code('a'), 'add', pg_temp.code('c1'));
select is(pg_temp.hh('c1'), pg_temp.hh('a'), 'a customer is added to the family');
select isnt(pg_temp.hh('c2'), pg_temp.hh('a'), '... without the rest of their old family');
select throws_ok($$ select public.customer_family_change(pg_temp.code('a'), 'add', pg_temp.code('c1')) $$, '22023', null, 'adding a member twice is refused');
select throws_ok($$ select public.customer_family_change(pg_temp.code('a'), 'add', pg_temp.code('far')) $$, '22023', null, 'a customer of another franchise is refused');

-- Referrer.
select public.customer_referrer_set(pg_temp.code('a'), null, 'Wrong referrer');
select is((select referred_by_client_id from customer.clients_all where id = (select id from fx where label = 'a')), null, 'the referrer is cleared');
select customer.set_referrer((select id from fx where label = 'a'), (select id from fx where label = 'e'));
select is((select referred_by_client_id from customer.clients_all where id = (select id from fx where label = 'a')), null, 'an import does not set it again');
select public.customer_relationship_undo(pg_temp.edit('referrer_clear', 'a'));
select is((select referred_by_client_id from customer.clients_all where id = (select id from fx where label = 'a')), (select id from fx where label = 'r'), 'undo brings the referrer back');
select throws_ok($$ select public.customer_referrer_set(pg_temp.code('a'), pg_temp.code('a')) $$, '22023', null, 'a customer cannot refer themselves');
select ok(jsonb_array_length(pg_temp.rel() -> 'history') >= 4, 'every edit is listed on the page');
select ok(exists (select 1 from audit_logs where action = 'customer_family_remove') and exists (select 1 from audit_logs where action = 'customer_relationship_undone'), 'edits and undos are recorded');

select * from finish();
rollback;
