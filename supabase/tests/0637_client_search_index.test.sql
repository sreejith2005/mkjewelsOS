-- 0637: edited clients are indexed first, unchanged clients are not queued, and the nightly rebuild changes nothing (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; b uuid; d uuid; v_auth uuid; k text; n integer := 0;
begin
  insert into tenants(name, slug) values ('0637 test', 'customer-0637') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into franchise_groups (tenant_id, name, code) values (t, 'Mumbai', 'MK635');
  insert into branches(tenant_id, name, code) values (t, '0637 Store', 'S0637') returning id into b;
  insert into departments(tenant_id, branch_id, name, code) values (t, b, 'Sales', 'D0637') returning id into d;
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss-0637@test.local', 'x', now(), now()) returning id into v_auth;
  insert into user_profiles(tenant_id, auth_user_id, branch_id, department_id, employee_name, employee_code, email, user_role, working_status, account_status, is_login_enabled)
  values (t, v_auth, b, d, '0637 boss', 'E0637-boss', 'boss-0637@test.local', 'super_admin', 'active', 'active', true);
  insert into fx values ('boss', v_auth);
  foreach k in array array['a', 'b', 'c'] loop
    n := n + 1;
    insert into fx values (k, customer.find_or_create_client(t, '982006370' || n, 'Zqy Client ' || k, 'walkin', now()));
    perform customer.set_field_value((select id from fx where label = k), 'feedback', 'zqyfeedback ' || k, 'walkin', now());
    perform customer.set_field_value((select id from fx where label = k), 'store', 'zqyraw store', 'walkin', now());
    update customer.clients set std_values = std_values || '{"store": "Zqy Clean Store"}' where id = (select id from fx where label = k);
    perform customer.refresh_client_answers((select id from fx where label = k));
  end loop;
end $$;
create function pg_temp.id(p text) returns uuid language sql as $$ select id from fx where label = p $$;
create function pg_temp.queued() returns text[] language sql as $$ select coalesce(array_agg(f.label || ':' || q.priority order by f.label), '{}') from customer.search_queue q join fx f on f.id = q.client_id $$;

delete from customer.search_queue where client_id not in (select id from fx);
update customer.search_state set batch_size = 200, paused = false, reindex_paused = false, backfill_done_at = now();
select ok((public.customer_search_index_pass() ->> 'done')::int >= 3, 'the clients are indexed');
select is(pg_temp.queued(), '{}'::text[], 'nothing waits');

-- The nightly rebuild gives the same answers as the refresh.
select is((select answers ->> 'store' from customer.client_answers where client_id = pg_temp.id('a')), 'Zqy Clean Store', 'the refresh keeps the cleaned value');
select public.customer_rebuild_table();
select is((select answers ->> 'store' from customer.client_answers where client_id = pg_temp.id('a')), 'Zqy Clean Store', 'the nightly rebuild keeps it too');
select is(pg_temp.queued(), '{}'::text[], '... so it queues nobody');

-- An update that changes nothing the search reads.
update customer.clients_all set city = city, last_contacted_at = now(), std_status = '{"x": "y"}' where id = pg_temp.id('a');
update customer.client_answers_all set updated_at = now() where client_id = pg_temp.id('a');
select is(pg_temp.queued(), '{}'::text[], 'an unchanged client is not queued');
update customer.clients_all set city = 'Zqytown' where id = pg_temp.id('a');
select is(pg_temp.queued(), array['a:5'], 'a changed one is');

-- A person's change goes first; the gradual reindex goes last and can be paused alone.
insert into customer.search_queue (client_id, priority, queued_at) values (pg_temp.id('b'), 9, now() - interval '1 day');
select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.id('boss'), 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', pg_temp.id('boss')::text, true);
update customer.clients_all set address = 'Zqy road' where id = pg_temp.id('c');
select is(pg_temp.queued(), array['a:5', 'b:9', 'c:0'], 'an edit by a person has the first place');
update customer.search_state set batch_size = 1;
select public.customer_search_index_pass();
select is(pg_temp.queued(), array['a:5', 'b:9'], 'the edited client is indexed before one waiting for a day');
update customer.clients_all set address = 'Zqy lane' where id = pg_temp.id('b');
select is(pg_temp.queued(), array['a:5', 'b:0'], 'a waiting client moves up when a person edits it');
update customer.search_queue set priority = 9 where client_id = pg_temp.id('b');
update customer.search_state set batch_size = 200, reindex_paused = true;
select public.customer_search_index_pass();
select is(pg_temp.queued(), array['b:9'], 'pausing the reindex leaves changed clients going');
update customer.search_state set reindex_paused = false;

-- One client at once, for a profile save.
update customer.clients_all set address = 'Zqyinstant street' where id = pg_temp.id('c');
select customer.search_index_now(pg_temp.id('c'));
select ok(pg_temp.id('c') = any (customer.search_data_client_ids('[{"q": "zqyinstant"}]')) and not 'c:0' = any (pg_temp.queued()), 'one client can be reindexed at once');

-- Columns: technical ones by heading, topics by heading, both as data.
select is((select array_agg(h order by h) from unnest(array['Customer Id', 'callId', 'CLIENT ID', 'CITY', 'REMARK', 'WORK UPLOAD FORM LINK', 'Recording URL', 'PRODUCT CATEGORY', 'INSTAGRAM ID']) h where (customer.search_column_defaults(h)).technical),
  array['CLIENT ID', 'Customer Id', 'Recording URL', 'WORK UPLOAD FORM LINK', 'callId'], 'ids, links and recordings are technical');
insert into customer.source_columns (source, header, column_name, position) values ('runo_old', 'OCCUPATION (NEW)', 'c0637_1', 9001), ('runo_old', 'Zqy Unknown', 'c0637_2', 9002);
select is((select array_agg(coalesce(topics::text, 'anything') order by header) from customer.source_columns where source = 'runo_old' and column_name like 'c0637%'), array['{occupation}', 'anything'], 'a new column gets its topic by itself; an unknown one is found under Anything');

-- The proposed occupation words are off until applied, and can be taken back.
select is((select count(*)::int from customer.ref_values where domain = 'occupation' and code = 'accounts-and-finance'), 0, 'the proposed occupation words are not in use');
select customer.occupation_words_apply();
select ok((select p.code from customer.ref_values v join customer.ref_values p on p.id = v.parent_id where v.domain = 'occupation' and v.code = 'chartered-accountant') = 'accounts-and-finance'
  and not exists (select 1 from customer.ref_aliases a join customer.ref_values v on v.id = a.value_id where v.code = 'chartered-accountant' and v.domain = 'occupation' and a.alias_key = 'cfa'), 'applied: CA is under Accounts and Finance, and CFA is not a spelling of it');
select customer.occupation_words_undo();
select is((select count(*)::int from customer.ref_values v where v.domain = 'occupation' and ((v.code = 'accounts-and-finance' and v.active) or (v.code = 'chartered-accountant' and v.parent_id is not null))), 0, 'undone: as before');

select * from finish();
rollback;
