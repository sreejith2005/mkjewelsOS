-- 0664: the CRM Dashboard's clients, read fast. Same clients, labels and filters (synthetic only).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);

create temp table fx(label text primary key, id uuid);
do $$
declare t uuid; i integer; c uuid;
begin
  insert into tenants(name, slug) values ('0664 test', 'speed-0664') returning id into t;
  insert into customer.ingest_settings(tenant_id) values (t);
  insert into fx values ('tenant', t);
  for i in 1..4 loop
    perform customer.find_or_create_client(t, '98200664' || lpad(i::text, 2, '0'), 'Zzq Dash ' || i, 'walkin', now() - make_interval(days => i));
    select id into c from customer.clients_all where tenant_id = t and primary_name = 'Zzq Dash ' || i;
    insert into fx values ('c' || i, c);
  end loop;
  update customer.clients_all set state = ' maharashtra', city = case when id in (select id from fx where label in ('c1', 'c2')) then '  mumbai ' else 'PUNE' end, first_source = 'runo' where tenant_id = t;
  update customer.clients_all set referred_by_client_id = (select id from fx where label = 'c1') where id = (select id from fx where label = 'c2');
end $$;
create function pg_temp.who(p_filters jsonb, p_to date default null) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('customer.visit_filters', coalesce(p_filters::text, ''), true);
  select string_agg(right(client_name, 1), ',' order by client_name) into v from customer.crm_analytics_clients((select id from fx where label = 'tenant'), null, p_to, null, null, null);
  perform set_config('customer.visit_filters', '', true);
  return v;
end $$;

select is(pg_temp.who(null), '1,2,3,4', 'everyone, each once');
select is(pg_temp.who(null, (now() at time zone 'Asia/Kolkata')::date - 3), '3,4', 'up to a day');
select is(pg_temp.who('{"cities": ["MUMBAI"]}'), '1,2', 'one place, however it was written');
select is(pg_temp.who('{"cities": ["MUMBAI"], "sources": ["REFERRAL"]}'), '2', 'two filters together');
select is(pg_temp.who('{"referred": "yes"}'), '2', 'referred clients');
select is(pg_temp.who('{"referred": "no"}'), '1,3,4', '... and the others, nobody missing');
select is((select count(*)::int from customer.clients_all c where c.tenant_id = (select id from fx where label = 'tenant') and customer.client_was_referred(c.id)), 1, 'the same answer as for one client');
select is(pg_temp.who('{"buyer": "buyer"}'), null, 'a filter on visits leaves out those without one');
-- What made it slow: the lookup of places joined to the clients, so every row carried all of it.
select unalike((select prosrc from pg_proc where oid = 'customer.crm_analytics_clients(uuid,uuid[],date,uuid[],text,text)'::regprocedure), '%join names%', 'the lookup of places is never joined to the clients');

select * from finish();
rollback;
