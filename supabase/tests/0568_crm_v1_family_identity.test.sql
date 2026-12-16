-- 0568: who is who, the same in CRM V1 and CRM V2: the billing mobile ties a family, the name says which person (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(50);

create temp table fx(label text primary key, id uuid);
create temp table res(label text primary key, v jsonb);
do $$
declare t uuid; m uuid; a uuid; b uuid; d uuid; f uuid; v_auth uuid; v_id uuid; p record;
begin
  insert into tenants(name, slug) values ('0568 test', 'crm-0568') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK568') returning id into m;
  insert into franchise_groups (tenant_id, name, code) values (t, 'Ahmedabad', 'MA568') returning id into a;
  insert into branches(tenant_id, name, code, franchise_group_id) values (t, 'Zzq Bandra 568', 'S0568', m) returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0568') returning id into d;
  insert into fx values ('tenant', t), ('mumbai', m), ('ahd', a), ('bandra', b);
  for p in select * from (values ('crm', 'crm'), ('super', 'super_admin')) as x(name, role) loop
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p.name || '-0568@test.local', 'x', now(), now()) returning id into v_auth;
    insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
    values (t, v_auth, b, d, '0568 ' || p.name, 'E0568-' || p.name, p.name || '-0568@test.local', p.role::user_role, 'active', 'active', true) returning id into v_id;
    insert into fx values (p.name, v_auth);
  end loop;
  insert into form_templates(tenant_id, name, version, lifecycle, is_active, permissions, created_by, updated_by)
  values (t, 'Zzq walk-in 0568', 1, 'draft', true, '{"roles":["crm","super_admin"]}', v_id, v_id) returning id into f;
  insert into form_fields(form_template_id, field_key, field_name, field_type, sort_order, is_required, options) values
    (f, 'nm', 'Client name', 'text', 0, true, '[]'), (f, 'mob', 'Mobile', 'text', 1, true, '[]'), (f, 'bill', 'Billing mobile', 'text', 2, false, '[]'),
    (f, 'st', 'Bought?', 'select', 3, true, '[{"value":"yes","label":"YES"},{"value":"no","label":"NO"}]');
  update form_templates set lifecycle = 'published', published_at = now() where id = f;
  insert into fx values ('form', f);
  insert into customer.crm_form_bindings (tenant_id, purpose, form_family_id, field_map, store)
  select t, 'walkin', (select family_id from form_templates where id = f), '{"primary_name":"nm","primary_phone":"mob","billing_phone":"bill","visit_status":"st"}', x from unnest(array['main', 'v2']) x;
end $$;
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.sign_in(p_who text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.fx(p_who), 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', pg_temp.fx(p_who)::text, true), set_config('request.jwt.claim.role', 'authenticated', true) $$;
-- Someone given to a CRM: by the app's walk-in form unless another source is named.
create function pg_temp.came(p_book text, p_label text, p_name text, p_phone text, p_billing text default null, p_source text default 'crm_walkin', p_city text default 'mumbai') returns uuid language plpgsql as $$
declare v uuid;
begin
  perform set_config('customer.book', p_book, true), set_config('customer.current_franchise', pg_temp.fx(p_city)::text, true);
  v := customer.find_or_create_client(pg_temp.fx('tenant'), p_phone, p_name, p_source, clock_timestamp(), '{}'::text[], p_billing, null, null);
  perform set_config('customer.book', '', true), set_config('customer.current_franchise', '', true);
  insert into fx values (p_book || '_' || p_label, v) on conflict (label) do update set id = excluded.id;
  return v;
end $$;
create function pg_temp.family(p uuid) returns uuid language sql as $$ select household_id from customer.clients_all where id = p $$;
create function pg_temp.people(p_book text) returns integer language sql as $$ select count(*)::int from customer.clients_all where tenant_id = pg_temp.fx('tenant') and book = p_book and merged_into_client_id is null $$;

-- 1. The owner's cases, alike in both CRMs --------------------------------------------------------------------------------
select is(pg_temp.came(b, 'a', 'Anil Zzq Shah', '8080568144', '8080568144') is not null, true, b || ': A comes with a mobile that is also the billing mobile') from unnest(array['main', 'v2']) b;
select is(pg_temp.came(b, 'a2', 'Anil Zzq Shah', '9004568520', '8080568144'), pg_temp.fx(b || '_a'), b || ': the same name with another mobile and that billing mobile is the same client') from unnest(array['main', 'v2']) b;
select is((select string_agg(phone || ':' || kind, ' ' order by phone) from customer.client_phones_all where client_id = pg_temp.fx(b || '_a')), '918080568144:primary 919004568520:other', b || ': ... with both mobiles') from unnest(array['main', 'v2']) b;
select isnt(pg_temp.came(b, 'b', 'Bhavna Zzq Shah', '9104568520', '8080568144'), pg_temp.fx(b || '_a'), b || ': another name with that billing mobile is another client') from unnest(array['main', 'v2']) b;
select is(pg_temp.family(pg_temp.fx(b || '_b')), pg_temp.family(pg_temp.fx(b || '_a')), b || ': ... in A''s family') from unnest(array['main', 'v2']) b;
select is(pg_temp.came(b, 'b2', 'Bhavna Zzq Shah', '8080568144', '9104568520'), pg_temp.fx(b || '_b'), b || ': B on A''s mobile, with B''s own as billing, is B') from unnest(array['main', 'v2']) b;
select is(pg_temp.came(b, 'b3', 'Bhavna Zzq Shah', '8080568144'), pg_temp.fx(b || '_b'), b || ': ... also without a billing mobile') from unnest(array['main', 'v2']) b;
select ok((select client_id from customer.client_phones_all where phone = '918080568144' and book = b and tenant_id = pg_temp.fx('tenant')) = pg_temp.fx(b || '_a')
      and exists (select 1 from customer.person_phones where client_id = pg_temp.fx(b || '_b') and phone = '918080568144' and role = 'used'), b || ': ... the mobile stays A''s; B is noted as using it') from unnest(array['main', 'v2']) b;
select ok(pg_temp.came(b, 'c', 'Chirag Zzq Patel', '8080568144', '9204568520') not in (pg_temp.fx(b || '_a'), pg_temp.fx(b || '_b')) and pg_temp.family(pg_temp.fx(b || '_c')) = pg_temp.family(pg_temp.fx(b || '_a')),
          b || ': a new name on A''s mobile with a new billing mobile is a new person in A''s family, never A') from unnest(array['main', 'v2']) b;
select is(pg_temp.came(b, 'a3', 'Anil Zzq', '8080568144', '8080568144'), pg_temp.fx(b || '_a'), b || ': a shorter form of A''s name is still A') from unnest(array['main', 'v2']) b;
select is(pg_temp.people(b), 3, b || ': three people after eight visits') from unnest(array['main', 'v2']) b;

-- 2. Someone who is already a client gives a known billing mobile ---------------------------------------------------------------
select pg_temp.came(b, 'd', 'Deepa Zzq Shah', '9304568520') is not null from unnest(array['main', 'v2']) b;
select is(pg_temp.came(b, 'd2', 'Deepa Zzq Shah', '9304568520', '8080568144'), pg_temp.fx(b || '_d'), b || ': they are the same client, not made twice') from unnest(array['main', 'v2']) b;
select is(pg_temp.family(pg_temp.fx(b || '_d')), pg_temp.family(pg_temp.fx(b || '_a')), b || ': ... and join that family') from unnest(array['main', 'v2']) b;
select pg_temp.came('main', 'e', 'Esha Zzq Rao', '9404568520', '9404568520') is not null, pg_temp.came('main', 'e_son', 'Eshan Zzq Rao', '9404568521', '9404568520') is not null;
select is(pg_temp.came('main', 'e2', 'Esha Zzq Rao', '9404568520', '8080568144'), pg_temp.fx('main_e'), 'someone with a family of their own is still the same client');
select isnt(pg_temp.family(pg_temp.fx('main_e')), pg_temp.family(pg_temp.fx('main_a')), '... two families are never joined by one number');
select pg_temp.came('main', 'f', 'Farah Zzq Khan', '9504568520') is not null;
insert into customer.relationship_edits (tenant_id, client_id, other_client_id, kind, household_id, reason) select pg_temp.fx('tenant'), pg_temp.fx('main_f'), pg_temp.fx('main_a'), 'family_remove', pg_temp.family(pg_temp.fx('main_a')), 'Not related';
select is(pg_temp.came('main', 'f2', 'Farah Zzq Khan', '9504568520', '8080568144') = pg_temp.fx('main_f') and pg_temp.family(pg_temp.fx('main_f')) <> pg_temp.family(pg_temp.fx('main_a')), true, 'someone a person took out of the family is not put back');

-- 3. CRM V1's old records --------------------------------------------------------------------------------------------------------------
select pg_temp.came('main', 'bare', null, '9604568520', null, 'runo') is not null;
select is(pg_temp.came('main', 'bare2', 'Gauri Zzq Iyer', '9604568520', '9604568520'), pg_temp.fx('main_bare'), 'a number without a name takes the first name given');
-- Two people on one sheet client: the sheets' rule keeps both names on the number.
select pg_temp.came('main', 'h', 'Harsh Zzq Vora', '9704568520', null, 'walkin') is not null;
select is(pg_temp.came('main', 'h2', 'Hetal Zzq Vora', '9704568520', null, 'walkin'), pg_temp.fx('main_h'), 'a sheet row still goes to the number''s client, whatever its name');
select ok((select count(*) from customer.client_names_all where client_id = pg_temp.fx('main_h')) = 2, '... which then has two names');
select isnt(pg_temp.came('main', 'harsh', 'Jiten Zzq Vora', '9704568520'), pg_temp.fx('main_h'), 'in the app, a third name on it is another person');
select pg_temp.came('main', 'p', 'Pooja Zzq Test', '9804568520', null, 'walkin') is not null, pg_temp.came('main', 'p2', 'Rahul Zzq Test', '9804568520', null, 'walkin') is not null;
select isnt(pg_temp.came('main', 'pooja', 'Pooja Zzq Test', '9804568520'), pg_temp.fx('main_p'), 'a name that only sits on someone else''s record does not make them that person');
select is(pg_temp.came('main', 'rahul', 'Rahul Zzq Test', '9804568520'), pg_temp.fx('main_p'), '... the record''s own name does');
select is(pg_temp.came('main', 'pooja_sheet', 'Pooja Zzq Test', '9804568520', null, 'walkin'), pg_temp.fx('main_pooja'), 'a later sheet row with that number and name follows the person');
select set_config('customer.book', 'main', true);
select is(customer.split_shared_phone_name(pg_temp.fx('main_p'), 'Pooja Zzq Test', null), pg_temp.fx('main_pooja'), '"Different people" in the review gives the old name to that person, not to a third record');
select set_config('customer.book', '', true);

-- 4. What a person should decide ------------------------------------------------------------------------------------------------------------
create function pg_temp.asked(a uuid, b uuid) returns integer language sql as $$ select count(*)::int from customer.identity_review_all where status = 'open' and reason = 'possible_same_person' and least(client_a, client_b) = least(a, b) and greatest(client_a, client_b) = greatest(a, b) $$;
select is((select count(*)::int from customer.identity_review_all r where r.book = 'main' and r.reason = 'possible_same_person' and r.client_a in (pg_temp.fx('main_a'), pg_temp.fx('main_b'), pg_temp.fx('main_c')) and r.client_b in (pg_temp.fx('main_a'), pg_temp.fx('main_b'), pg_temp.fx('main_c'))), 0, 'clearly different family members raise no question');
select isnt(pg_temp.came('main', 'typo', 'Anill Zzq Shah', '9014568520', '8080568144'), pg_temp.fx('main_a'), 'a name spelled a little differently is kept apart');
select is(pg_temp.asked(pg_temp.fx('main_typo'), pg_temp.fx('main_a')), 1, '... and asked about in "Possibly same person"');
-- The same person twice in the sheets, under two mobiles; then both mobiles in one visit.
select pg_temp.came('main', 'k1', 'Kiran Zzq Desai', '9024568520', null, 'walkin') is not null, pg_temp.came('main', 'k2', 'Kiran Zzq Desai', '9024568521', null, 'walkin') is not null;
select is(pg_temp.came('main', 'k3', 'Kiran Zzq Desai', '9024568521', '9024568520'), pg_temp.fx('main_k1'), 'an old duplicate: the visit goes to the billing mobile''s client with that name');
select is(pg_temp.asked(pg_temp.fx('main_k1'), pg_temp.fx('main_k2')), 1, '... and the two records are asked about, not merged');
update customer.identity_review_all set status = 'dismissed', decision = 'different' where client_a in (pg_temp.fx('main_k1'), pg_temp.fx('main_k2'));
select pg_temp.came('main', 'k4', 'Kiran Zzq Desai', '9024568521', '9024568520') is not null;
select is(pg_temp.asked(pg_temp.fx('main_k1'), pg_temp.fx('main_k2')), 0, '... once decided, not again');
select isnt(pg_temp.came('main', 'city', 'Anil Zzq Shah', '8080568144', '8080568144', 'crm_walkin', 'ahd'), pg_temp.fx('main_a'), 'Mumbai and Ahmedabad stay apart');

-- 5. Through the walk-in form, and CRM V2's walk-ins in CRM V1 ----------------------------------------------------------------------------------
select pg_temp.sign_in('crm');
create function pg_temp.walk(p_crm text, p_label text, p_name text, p_phone text, p_billing text) returns void language plpgsql as $$
declare q jsonb; r jsonb; req jsonb := jsonb_build_object('branch_id', pg_temp.fx('bandra'), 'client_name', p_name, 'phone', p_phone, 'idempotency_key', gen_random_uuid()); a jsonb := jsonb_build_object('nm', p_name, 'mob', p_phone, 'bill', p_billing, 'st', 'no');
begin
  q := case p_crm when 'v1' then crm_v1_walkin_register(req) else crm_walkin_register(req) end;
  if q ->> 'result' = 'needs_confirmation' then
    req := req || jsonb_build_object('idempotency_key', gen_random_uuid(), 'confirmation_key', q ->> 'confirmation_key');
    q := case p_crm when 'v1' then crm_v1_walkin_register(req) else crm_walkin_register(req) end;
  end if;
  r := case p_crm when 'v1' then crm_v1_walkin_submit((q #>> '{entry,id}')::uuid, pg_temp.fx('form'), a, gen_random_uuid()) else crm_walkin_submit((q #>> '{entry,id}')::uuid, pg_temp.fx('form'), a, gen_random_uuid()) end;
  insert into res values (p_label, r);
end $$;
select pg_temp.walk('v2', 'm1', 'Meera Zzq Nair', '9034568520', '9034568520'), pg_temp.walk('v2', 'm2', 'Nikhil Zzq Nair', '9034568520', '9034568521');
select is((select string_agg(book || ':' || people || '/' || families, ' ' order by book) from (select c.book, count(*) as people, count(distinct c.household_id) as families from customer.clients_all c where c.tenant_id = pg_temp.fx('tenant') and c.primary_name in ('Meera Zzq Nair', 'Nikhil Zzq Nair') group by 1) x), 'main:2/1 v2:2/1',
  'a CRM V2 walk-in by a family member makes two people in one family, in both CRMs');
select pg_temp.walk('v1', 'o1', 'Om Zzq Joshi', '9044568520', '9044568520'), pg_temp.walk('v1', 'o2', 'Om Zzq Joshi', '9044568521', '9044568520'), pg_temp.walk('v1', 'p1', 'Priti Zzq Joshi', '9044568520', '9044568521');
select is(pg_temp.r, 2, 'CRM V1''s form: three walk-ins, two people') from (select count(distinct v ->> 'client_code')::int as r from res where label in ('o1', 'o2', 'p1')) pg_temp;
select is(crm_v1_client_360((select v ->> 'client_code' from res where label = 'o1')) #>> '{journey,total}', '2', '... Om has his two visits only');
insert into res select 'fam', crm_v1_client_tab((select v ->> 'client_code' from res where label = 'o1'), 'family');
select is((select string_agg(x ->> 'name', ', ' order by x ->> 'name') from jsonb_array_elements((select v from res where label = 'fam') #> '{rows,household,members}') x), 'Om Zzq Joshi, Priti Zzq Joshi', '... and Family & referrals lists both');
select is((crm_v1_client_tab((select client_code from customer.clients_all where id = pg_temp.fx('main_typo')), 'family') #>> '{rows,checks,0,reason}'), 'possible_same_person', 'the question shows on the client''s family too');
select ok(not has_function_privilege('authenticated', 'customer.v2_person(uuid,text,text,text,text,timestamptz,text[],uuid,uuid)', 'EXECUTE') and not has_function_privilege('authenticated', 'customer.note_possible_same(uuid,uuid,uuid,text,text,uuid,text)', 'EXECUTE')
      and not has_function_privilege('authenticated', 'customer.owner_is(uuid,text)', 'EXECUTE') and not has_function_privilege('anon', 'customer.household_of(uuid)', 'EXECUTE'), 'none of this can be called directly');

select * from finish();
rollback;
