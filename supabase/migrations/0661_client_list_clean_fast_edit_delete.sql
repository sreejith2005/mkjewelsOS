-- 0661: the Clients list (owner 2026-12-29).
--   1. A name search and a list with kept-out clients no longer run into the 8-second stop.
--   2. Wrong data stays out of a search in the first box too; only a number or a client ID typed exactly finds it.
--   3. A person can set the status (wrong number, wrong data, not a customer, correct) and the stage of a client.
--   4. Clients can be deleted, one or many, and put back.
-- docs/architecture/client-list.md, client-editing.md, client-delete.md.

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('customers.delete', 'action', null, '{super_admin}', 1780);
-- permission-catalog:end

create function pg_temp.edit(p_name text, p_from text, p_to text) returns void language plpgsql as $$
declare r record; v text; v_hit boolean := false;
begin
  for r in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname || '.' || p.proname = p_name loop
    v := pg_get_functiondef(r.oid);
    if position(p_from in v) > 0 then execute replace(v, p_from, p_to); v_hit := true; end if;
  end loop;
  if not v_hit then raise exception '0661: % has changed; review the patch (%)', p_name, p_from; end if;
end $$;

-- ---------------------------------------------------------------- 1. speed
-- "mumbai" as a name read 154,000 places and jobs to find 56 names. This index holds the names only.
create index search_facts_names_idx on customer.search_facts_all using gin (words) where field_key = 'name';

-- Just after a filter was saved the database does not know yet how many clients it holds, and compared each of 113,000
-- clients with each of them. A list to look up in is read once, whatever the database believes.
select pg_temp.edit('customer.matching_sql',
  $a$' and not exists (select 1 from customer.saved_filter_members m where m.client_id = c.id and m.gen = any (%L::bigint[]) and m.is_out)'$a$,
  $b$' and c.id not in (select m.client_id from customer.saved_filter_members m where m.gen = any (%L::bigint[]) and m.is_out)'$b$);
select pg_temp.edit('public.customer_list_filters__unmasked',
  $a$not exists (select 1 from customer.saved_filter_members m where m.client_id = c.id and m.gen = any (v_gens) and m.is_out)$a$,
  $b$c.id not in (select m.client_id from customer.saved_filter_members m where m.gen = any (v_gens) and m.is_out)$b$);

-- ---------------------------------------------------------------- 2. wrong data stays out of a search
-- A number or a client ID typed exactly, also pasted with dots or odd spaces: what the search itself reads as one (0551).
create or replace function customer.search_is_lookup(p_q text) returns boolean language sql immutable set search_path to '' as $$
  select (coalesce(p_q, '') !~ '[[:alpha:]]' and length(regexp_replace(coalesce(p_q, ''), '\D', '', 'g')) >= 5) or upper(btrim(coalesce(p_q, ''))) ~ '^MK(C|F|REF|V)-[0-9A-Z-]+$' $$;
select pg_temp.edit('customer.matching_sql', $a$elsif v_q = '' and not v_problems_too$a$, $b$elsif not customer.search_is_lookup(v_q) and not v_problems_too$b$);
-- It answered "unknown" for a rule that says nothing about problems, so a chosen saved filter listed them too.
create or replace function customer.saved_rule_with_problems(p_rule jsonb) returns boolean language sql immutable set search_path to '' as $$
  select coalesce((p_rule ->> 'include_data_problems')::boolean, false) or coalesce(customer.search_is_lookup(p_rule ->> 'q'), false)
      or coalesce(jsonb_typeof(p_rule -> 'data_problems') = 'array' and jsonb_array_length(p_rule -> 'data_problems') > 0, false)
      or coalesce(customer.filter_mentions(p_rule -> 'filter', 'data_problems'), false)
      or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_rule -> 'all') = 'array' then p_rule -> 'all' else '[]' end || case when jsonb_typeof(p_rule -> 'any') = 'array' then p_rule -> 'any' else '[]' end) s
                  where customer.saved_rule_with_problems(s)) $$;
select pg_temp.edit('public.customer_list__unmasked', 'v_total bigint;', 'v_total bigint; v_aside bigint := 0;');
-- "3 more are set aside": how many matches of the first box have a data problem and are therefore not listed.
select pg_temp.edit('public.customer_list__unmasked', $a$  return jsonb_build_object('total', v_total,$a$,
$b$  if v_q <> '' and not customer.search_is_lookup(v_q) and not coalesce((f ->> 'include_data_problems')::boolean, false) and jsonb_typeof(f -> 'data_problems') is distinct from 'array' then
    execute 'select count(*) from ' || customer.matching_sql((f - 'sort' - 'columns') || '{"data_problems": ["any"]}') || ' and c.data_review is distinct from ''main''' into v_aside;
  end if;
  return jsonb_build_object('set_aside', v_aside, 'total', v_total,$b$);

-- ---------------------------------------------------------------- 3. status and stage by a person
-- 'ok' = nothing is wrong; otherwise the one problem the person chose. It stands before what the sheets and calls say.
alter function customer.client_data_problems(uuid) rename to data_problems_found;
create function customer.client_data_problems(p_client_id uuid) returns text[] language plpgsql stable set search_path to '' as $$
declare v text := customer.manual_classification(p_client_id, 'status');
begin
  if v is null then return customer.data_problems_found(p_client_id); end if;
  return case when v = 'ok' then '{}'::text[] else array[v] end;
end $$;
alter function customer.client_tags(uuid) rename to tags_found;
create function customer.client_tags(p_client_id uuid) returns text[] language plpgsql stable set search_path to '' as $$
declare v text := customer.manual_classification(p_client_id, 'status'); t text[] := customer.tags_found(p_client_id);
begin
  if v is null then return t; end if;
  return (case when v = 'ok' then '{}'::text[] else array[v] end)
      || array(select x from unnest(t) with ordinality z(x, n) where x not in ('wrong_number', 'number_not_exist', 'invalid_number', 'wrong_data', 'not_customer', 'staff', 'employee') order by n);
end $$;
-- A number a person found correct may be called again; one they found wrong may not.
select pg_temp.edit('customer.callable', $a$and not exists (select 1 from customer.client_field_values v where v.client_id = c.id and v.field_key = 'wrong_number_reason')$a$,
  $b$and case when customer.manual_classification(c.id, 'status') is null
              then not exists (select 1 from customer.client_field_values v where v.client_id = c.id and v.field_key = 'wrong_number_reason')
              else customer.manual_classification(c.id, 'status') not in ('wrong_number', 'number_not_exist', 'invalid_number') end$b$);
-- "Lead", said by a person, is a lead: marks in other lists no longer count them with the clients.
select pg_temp.edit('customer.client_buyer_marks', E'\n  ) x;', E'\n  ) x where customer.manual_classification(p_client_id, ''segment'') is distinct from ''lead'';');
select pg_temp.edit('customer.refresh_client_stats', $a$lifecycle_stage = case when$a$, $b$lifecycle_stage = case when customer.manual_classification(p_client_id, 'lifecycle_stage') is not null then customer.manual_classification(p_client_id, 'lifecycle_stage')
                                when$b$);

-- Works a classification out again after it was set or taken back.
create function customer.settle_classification(p_client_id uuid, p_key text) returns void language plpgsql security definer set search_path to '' as $$
begin
  -- The stage only ever grows from the contacts, so it starts again from the first.
  if p_key = 'lifecycle_stage' then update customer.clients set lifecycle_stage = 'lead' where id = p_client_id; end if;
  -- "Moved into the main list" was about the problem before this one.
  if p_key = 'status' then update customer.clients set data_review = null, data_reviewed_by = null, data_reviewed_at = null where id = p_client_id and data_review is not null
     and customer.manual_classification(p_client_id, 'status') is not null; end if;
  perform customer.refresh_client_stats(p_client_id);
end $$;
revoke all on function customer.settle_classification(uuid, text), customer.client_data_problems(uuid), customer.client_tags(uuid) from public, anon, authenticated;

select pg_temp.edit('public.customer_save_edits__unmasked', $a$    union select d.field_key from jsonb_array_elements(p_changes) x join$a$,
$b$    union select x ->> 'key' from jsonb_array_elements(p_changes) x where x ->> 'type' = 'classify'
    union select d.field_key from jsonb_array_elements(p_changes) x join$b$);
select pg_temp.edit('public.customer_save_edits__unmasked', $a$v_key not in ('segment', 'locality')$a$, $b$v_key not in ('segment', 'locality', 'status', 'lifecycle_stage')$b$);
select pg_temp.edit('public.customer_save_edits__unmasked', $a$    when 'name' then
      v_value := customer.clean_name(ch ->> 'value');$a$,
$b$    when 'classify' then
      -- 0661: the status and the stage, as a person says they are; null gives them back to the records.
      v_key := ch ->> 'key'; v_value := nullif(ch ->> 'value', '');
      if v_key = 'status' then
        if v_value is not null and v_value not in ('ok', 'wrong_number', 'number_not_exist', 'invalid_number', 'wrong_data', 'not_customer', 'staff') then raise exception 'Choose a status from the list' using errcode = '22023'; end if;
        v_prev := coalesce(nullif(array_to_string(c.data_problems, ', '), ''), 'ok');
      elsif v_key = 'lifecycle_stage' then
        if v_value is not null and v_value not in ('lead', 'engaged', 'visited') then raise exception 'Choose a stage from the list' using errcode = '22023'; end if;
        v_prev := c.lifecycle_stage;
      else raise exception 'Unknown field %', coalesce(v_key, '') using errcode = '22023'; end if;
      update customer.manual_corrections set active = false where client_id = c.id and kind = 'classification' and field_key = v_key and active;
      if v_value is not null then
        insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, previous_value, reason, made_by, version)
        values (c.tenant_id, c.book, c.id, 'classification', v_key, v_value, v_prev, v_reason, v_me, v_version);
      end if;
      perform customer.settle_classification(c.id, v_key);
      v_log := v_log || jsonb_build_array(jsonb_build_object('field', v_key, 'from', v_prev, 'to', coalesce(v_value, 'the records decide')));
    when 'name' then
      v_value := customer.clean_name(ch ->> 'value');$b$);
select pg_temp.edit('public.customer_undo_save__unmasked', $a$if v_key = 'segment' then perform customer.refresh_client_stats(c.id);$a$,
  $b$if v_key in ('segment', 'status', 'lifecycle_stage') then perform customer.settle_classification(c.id, v_key);$b$);
select pg_temp.edit('public.customer_edit_form__unmasked', $a$    'billing_purchase', c.last_purchase_at is not null,$a$,
$b$    'status_correction', customer.manual_classification(c.id, 'status'), 'problems', to_jsonb(c.data_problems), 'problems_found', to_jsonb(customer.data_problems_found(c.id)),
    'stage', c.lifecycle_stage, 'stage_correction', customer.manual_classification(c.id, 'lifecycle_stage'),
    'billing_purchase', c.last_purchase_at is not null,$b$);

-- ---------------------------------------------------------------- 4. delete and put back
-- A deleted client is archived with its own reason. The record stays, joined to its number, because the sheets send
-- the same person again every few minutes: erased, they would come back as a new client.
create table customer.client_deletions_all (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  book text not null default customer.current_book(),
  made_by uuid references public.user_profiles(id),
  made_at timestamptz not null default now(),
  reason text check (length(reason) <= 500),
  clients integer not null
);
create table customer.client_deletion_rows (
  deletion_id uuid not null references customer.client_deletions_all(id) on delete cascade,
  client_id uuid not null references customer.clients_all(id) on delete cascade,
  restored_at timestamptz,
  restored_by uuid references public.user_profiles(id),
  -- Why it came back: a person ('put_back') or a new visit or purchase.
  restored_why text,
  primary key (deletion_id, client_id)
);
create index client_deletion_rows_client_idx on customer.client_deletion_rows (client_id) where restored_at is null;
create index client_deletions_list_idx on customer.client_deletions_all (tenant_id, book, made_at desc);
create view customer.client_deletions with (security_invoker = true) as select * from customer.client_deletions_all where book = customer.current_book();
alter table customer.client_deletions_all enable row level security;
alter table customer.client_deletion_rows enable row level security;
revoke all on customer.client_deletions_all, customer.client_deletion_rows, customer.client_deletions from public, anon, authenticated;

create function customer.deletion_actor() returns public.user_profiles language plpgsql stable security definer set search_path to '' as $$
declare a public.user_profiles := public.current_profile();
begin
  perform public.assert_module_enabled('crm');
  if a.id is null or not (public.has_permission('crm.view') and public.has_permission('customers.delete')) then raise exception 'Deleting clients is not allowed for you' using errcode = '42501'; end if;
  return a;
end $$;

-- The clients a request means: ticked ones by code, or every match of the list except the unticked.
create function customer.deletion_ids(p_request jsonb, p_keep_buyers boolean) returns uuid[] language plpgsql stable security definer set search_path to '' as $$
declare v uuid[]; r jsonb := coalesce(p_request, '{}');
begin
  if jsonb_typeof(r) <> 'object' then raise exception 'Choose the clients to delete' using errcode = '22023'; end if;
  -- Never the whole database by accident: ticked clients, or a list narrowed by something.
  if jsonb_typeof(r -> 'codes') is distinct from 'array' and r - 'franchise' - 'sort' - 'columns' - 'except_codes' - 'include_data_problems' - 'show_kept_out' = '{}'::jsonb then
    raise exception 'Search or filter first, or tick single clients' using errcode = '22023';
  end if;
  execute 'select coalesce(array_agg(z.id), ''{}'') from (select c.id from ' || customer.matching_sql(r - 'sort' - 'columns')
       || case when p_keep_buyers then ' and c.segment is distinct from ''buyer'' and c.last_purchase_at is null' else '' end || ' order by c.id limit 2001) z' into v;
  return v;
end $$;

create function public.customer_delete_preview__unmasked(p_request jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare a public.user_profiles := customer.deletion_actor(); v uuid[] := customer.deletion_ids(p_request, false);
begin
  return (select jsonb_build_object('limit', 2000, 'too_many', cardinality(v) > 2000, 'clients', least(cardinality(v), 2000),
    'buyers', count(*) filter (where c.segment = 'buyer' or c.last_purchase_at is not null),
    'visited', count(*) filter (where c.lifecycle_stage = 'visited' and c.segment is distinct from 'buyer' and c.last_purchase_at is null),
    'follow_ups', count(*) filter (where exists (select 1 from customer.follow_ups f where f.client_id = c.id and f.status = 'pending')),
    'names', (select coalesce(jsonb_agg(coalesce(z.primary_name, z.client_code)), '[]') from (select k.primary_name, k.client_code from customer.clients k where k.id = any (v) order by (k.segment = 'buyer' or k.last_purchase_at is not null) nulls first, k.last_contacted_at desc nulls last, k.client_code limit 8) z))
    from customer.clients c where c.id = any (v));
end $$;

create function public.customer_delete_clients__unmasked(p_request jsonb, p_expect integer, p_keep_buyers boolean default true, p_reason text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare a public.user_profiles := customer.deletion_actor(); v uuid[]; v_id uuid; n integer; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if length(v_reason) > 500 then raise exception 'Keep the reason under 500 characters' using errcode = '22023'; end if;
  v := customer.deletion_ids(p_request, coalesce(p_keep_buyers, true));
  if cardinality(v) > 2000 then raise exception 'Delete up to 2,000 clients at a time' using errcode = '22023'; end if;
  if cardinality(v) = 0 then raise exception 'There is nobody to delete' using errcode = '22023'; end if;
  -- The number the person agreed to: a client who joined the list since is not deleted unseen.
  if p_expect is distinct from cardinality(v) then raise exception 'The list changed meanwhile: % clients match now. Check it and press Delete again.', cardinality(v) using errcode = 'PT409'; end if;
  insert into customer.client_deletions (tenant_id, made_by, reason, clients) values (a.tenant_id, a.id, v_reason, cardinality(v)) returning id into v_id;
  insert into customer.client_deletion_rows (deletion_id, client_id) select v_id, x from unnest(v) x;
  update customer.clients set archived_at = now(), archived_by = a.id, archive_reason = 'deleted' where id = any (v) and archived_at is null;
  get diagnostics n = row_count;
  update customer.identity_review set status = 'dismissed', resolved_at = now(), outcome = 'closed: client deleted (0661)' where status = 'open' and (client_a = any (v) or client_b = any (v));
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (a.tenant_id, a.id, 'customers_deleted', 'customer', v_id, jsonb_build_object('clients', n, 'reason', v_reason, 'codes', (select jsonb_agg(c.client_code) from customer.clients c where c.id = any (v))));
  return jsonb_build_object('id', v_id, 'deleted', n);
end $$;

-- Puts back a whole deletion, or only some of its clients; p_codes alone finds the client wherever it was deleted.
create function public.customer_restore_clients__unmasked(p_deletion uuid, p_codes text[] default null) returns jsonb language plpgsql security definer set search_path to '' as $$
declare a public.user_profiles := customer.deletion_actor(); v uuid[];
begin
  if p_deletion is null and coalesce(cardinality(p_codes), 0) = 0 then raise exception 'Choose who to put back' using errcode = '22023'; end if;
  select coalesce(array_agg(distinct c.id), '{}') into v from customer.client_deletion_rows r join customer.client_deletions d on d.id = r.deletion_id join customer.clients c on c.id = r.client_id
   where d.tenant_id = a.tenant_id and r.restored_at is null and c.archive_reason = 'deleted' and customer.franchise_visible(c.franchise_group_id)
     and (p_deletion is null or d.id = p_deletion) and (p_codes is null or c.client_code = any (array(select upper(btrim(x)) from unnest(p_codes) x)));
  if cardinality(v) = 0 then raise exception 'They are already back' using errcode = '22023'; end if;
  perform customer.undelete(v, 'put_back', a.id);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (a.tenant_id, a.id, 'customers_put_back', 'customer', p_deletion, jsonb_build_object('clients', cardinality(v), 'codes', (select jsonb_agg(c.client_code) from customer.clients c where c.id = any (v))));
  return jsonb_build_object('restored', cardinality(v));
end $$;

create function customer.undelete(p_ids uuid[], p_why text, p_by uuid) returns void language plpgsql security definer set search_path to '' as $$
begin
  update customer.clients_all set archived_at = null, archived_by = null, archive_reason = null where id = any (p_ids) and archive_reason = 'deleted';
  update customer.client_deletion_rows set restored_at = now(), restored_by = p_by, restored_why = p_why where client_id = any (p_ids) and restored_at is null;
  update customer.identity_review_all r set status = 'open', resolved_at = null, outcome = null where r.status = 'dismissed' and r.outcome = 'closed: client deleted (0661)' and (r.client_a = any (p_ids) or r.client_b = any (p_ids))
     and not exists (select 1 from customer.clients_all c where c.id in (r.client_a, r.client_b) and (c.archived_at is not null or c.merged_into_client_id is not null));
end $$;

create function public.customer_deletions__unmasked() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare a public.user_profiles := customer.deletion_actor();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'at', d.made_at, 'by', (select p.employee_name from public.user_profiles p where p.id = d.made_by), 'reason', d.reason, 'clients', d.clients, 'still_deleted', z.n, 'people', z.people) order by d.made_at desc), '[]')
    from (select * from customer.client_deletions x where x.tenant_id = a.tenant_id order by x.made_at desc limit 50) d
    cross join lateral (select count(*) as n, coalesce(jsonb_agg(jsonb_build_object('code', c.client_code, 'name', c.primary_name) order by c.primary_name) filter (where c.rn <= 100), '[]') as people
      from (select k.client_code, k.primary_name, row_number() over (order by k.primary_name, k.client_code) as rn from customer.client_deletion_rows r join customer.clients k on k.id = r.client_id
             where r.deletion_id = d.id and r.restored_at is null and k.archive_reason = 'deleted' and customer.franchise_visible(k.franchise_group_id)) c) z
   where z.n > 0);
end $$;

-- Someone who comes to the store or buys after they were deleted is a client again.
create function customer.deleted_client_returns() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if exists (select 1 from customer.clients_all c where c.id = new.client_id and c.archive_reason = 'deleted' and c.archived_at < new.occurred_at) then
    perform customer.undelete(array[new.client_id], new.purpose, null);
  end if;
  return null;
end $$;
create trigger deleted_client_returns after insert on customer.interactions_all for each row when (new.channel = 'walk_in' or new.purpose = 'purchase') execute function customer.deleted_client_returns();

-- The masked functions people call.
do $wrap$ declare r record; begin
  for r in select * from (values
    ('customer_delete_preview', 'p_request jsonb', '$1'), ('customer_delete_clients', 'p_request jsonb, p_expect integer, p_keep_buyers boolean default true, p_reason text default null', '$1, $2, $3, $4'),
    ('customer_restore_clients', 'p_deletion uuid, p_codes text[] default null', '$1, $2'), ('customer_deletions', '', '')) v(name, args, pass) loop
    execute format($f$create function public.%1$I(%2$s) returns jsonb language plpgsql security definer set search_path to '' as $body$
declare v_result jsonb;
begin
  begin
    perform customer.count_access(%1$L);
    v_result := public.%3$I(%4$s);
  exception when insufficient_privilege or sqlstate '53400' then return customer.refuse(%1$L, sqlstate, sqlerrm); end;
  return customer.mask_out(v_result, '{}'::text[]);
end $body$$f$, r.name, r.args, r.name || '__unmasked', r.pass);
  end loop;
  for r in select p.oid::regprocedure as f, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'public' and p.proname ~ '^customer_(delete_preview|delete_clients|restore_clients|deletions)(__unmasked)?$')
               or (n.nspname = 'customer' and p.proname in ('deletion_actor', 'deletion_ids', 'undelete', 'deleted_client_returns')) loop
    execute format('revoke all on function %s from public, anon, authenticated', r.f);
    if r.nspname = 'public' and r.proname !~ '__unmasked$' then execute format('grant execute on function %s to authenticated', r.f); end if;
  end loop;
end $wrap$;
