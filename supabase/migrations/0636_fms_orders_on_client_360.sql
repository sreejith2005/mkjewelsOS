-- FMS orders on the client (owner 2026-12-26, docs/FMS_SHEET_WORKFLOWS.md "The client of an order").
--
-- An uploaded record's phone columns say whose order it is. Nothing is copied: Client 360 finds the orders by the
-- client's numbers when it is opened, so a number added to a client later finds its earlier orders too, and the
-- order's step is always the present one. No client is created or changed by an upload, and an order is not counted as
-- a contact with the client.
set search_path = public, extensions;

alter table fms_upload_private.records add column phones text[] not null default '{}';
create index records_phones on fms_upload_private.records using gin (phones);

create function fms_upload_private.record_phones(p_trigger jsonb, p_payload jsonb) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct n.phone), '{}')
    from jsonb_array_elements(p_trigger -> 'fields') f(field)
    cross join lateral (select customer.normalize_phone(p_payload ->> (f.field ->> 'id')) as phone) n
   where f.field ->> 'type' = 'phone' and n.phone is not null
$$;
create function fms_upload_private.set_record_phones() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.phones := fms_upload_private.record_phones(
    (select f.start_trigger from fms_upload_private.batches b join public.fms_flows f on f.id = b.flow_id where b.id = new.batch_id), new.payload);
  return new;
end $$;
create trigger records_phones before insert or update of payload on fms_upload_private.records
  for each row execute function fms_upload_private.set_record_phones();
update fms_upload_private.records set payload = payload;
revoke all on function fms_upload_private.record_phones(jsonb, jsonb), fms_upload_private.set_record_phones() from public, anon, authenticated, service_role;

-- The client's orders, open ones first. Whoever may open the client sees them, with the columns the workflow shows to
-- users; `can_open` says whether they may also open the work itself.
create function public.crm_client_orders__v2(p_client_code text, p_offset integer default 0, p_limit integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid := public.crm_v2_assert_access(); k customer.clients; v_phones text[]; v jsonb;
begin
  k := public.crm_v2_client_by_code(v_tenant, p_client_code);
  if not public.module_enabled('fms_builder') then return jsonb_build_object('total', 0, 'open', 0, 'rows', '[]'::jsonb); end if;
  v_phones := array(select p.phone from customer.client_phones p where p.client_id = k.id);
  with orders as materialized (
      select r.payload, r.imported_at, i.id, i.title, i.reference_number, i.status::text as status, i.completed_at, f.name as workflow, f.start_trigger, b.name as branch
        from fms_upload_private.records r
        join public.fms_instances i on i.id = r.instance_id
        join public.fms_flows f on f.id = i.fms_flow_id
        left join public.branches b on b.id = r.branch_id
       where r.tenant_id = v_tenant and r.phones && v_phones
         and (k.franchise_group_id is null or b.franchise_group_id is null or b.franchise_group_id = k.franchise_group_id)),
    page as (select *, row_number() over (order by status in ('active', 'overdue', 'on_hold') desc, imported_at desc, id) as n from orders
              order by n offset greatest(0, coalesce(p_offset, 0)) limit greatest(1, least(coalesce(p_limit, 25), 50)))
  select jsonb_build_object('total', (select count(*) from orders),
      'open', (select count(*) from orders where status in ('active', 'overdue', 'on_hold')),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'reference', p.reference_number, 'workflow', p.workflow,
          'status', p.status, 'branch', p.branch, 'imported_at', p.imported_at, 'completed_at', p.completed_at,
          'stage', step.name, 'assignee', step.assignee, 'due_at', step.due_at, 'late', step.due_at < now(),
          'can_open', public.can_read_fms_instance(p.id),
          'values', fms_upload_private.read_values(p.start_trigger, p.payload)) order by p.n)
        from page p left join lateral (
          select string_agg(distinct s.name, ', ') as name, min(w.planned_datetime) as due_at,
                 string_agg(distinct u.employee_name, ', ') as assignee
            from public.fms_instance_stages w join public.fms_stages s on s.id = w.fms_stage_id
            left join public.user_profiles u on u.id = any (w.assigned_to)
           where w.fms_instance_id = p.id and p.status in ('active', 'overdue', 'on_hold')
             and w.status in ('pending', 'in_progress', 'in_review', 'overdue')) step on true), '[]'::jsonb))
    into v;
  return v;
end $$;

-- How many of an upload's phone numbers are clients in the main client database, for the person who uploads.
create function public.fms_upload_client_matches(p_batch_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b fms_upload_private.batches := fms_upload_private.get_batch(p_batch_id, false); v jsonb;
begin
  if not (public.has_permission('crm.view') and public.module_enabled('crm')) then return null; end if;
  with numbers as (
    select r.row_number, coalesce(x.phones, fms_upload_private.record_phones(f.start_trigger, r.payload)) as phones, coalesce(x.branch_id, r.branch_id) as branch_id
      from fms_upload_private.rows r join public.fms_flows f on f.id = b.flow_id
      left join fms_upload_private.records x on x.tenant_id = b.tenant_id and x.instance_id = r.instance_id
     where r.batch_id = b.id and (r.payload is not null or r.instance_id is not null))
  select jsonb_build_object('with_phone', count(*) filter (where cardinality(n.phones) > 0),
      'without_phone', count(*) filter (where cardinality(n.phones) = 0),
      'clients', count(*) filter (where exists (
        select 1 from customer.client_phones_all p join customer.clients_all k on k.id = p.client_id
          left join public.branches o on o.id = n.branch_id
         where p.tenant_id = b.tenant_id and p.book = 'main' and p.phone = any (n.phones) and k.merged_into_client_id is null
           and customer.franchise_visible(k.franchise_group_id)
           and (k.franchise_group_id is null or o.franchise_group_id is null or k.franchise_group_id = o.franchise_group_id))))
    into v from numbers n;
  return v;
end $$;
revoke all on function public.fms_upload_client_matches(uuid) from public, anon, service_role;
grant execute on function public.fms_upload_client_matches(uuid) to authenticated;

do $$
declare v_store text; v_name text; v_switch text; v_back text;
begin
  foreach v_store in array array['v2', 'v1'] loop
    v_name := 'crm_' || v_store || '_client_orders';
    v_switch := case when v_store = 'v2' then E'  perform set_config(''customer.book'', ''v2'', true);\n'
                     else E'  perform set_config(''customer.crm'', ''v1'', true); perform set_config(''customer.book'', ''main'', true);\n' end;
    v_back := 'perform set_config(''customer.book'', coalesce(v_book, ''''), true);'
           || case when v_store = 'v1' then ' perform set_config(''customer.crm'', '''', true);' else '' end;
    execute format('create function public.%I(p_client_code text, p_offset integer default 0, p_limit integer default 25) returns jsonb language plpgsql volatile security definer set search_path = '''' as %L', v_name,
      'declare v_book text := current_setting(''customer.book'', true); v_result jsonb;' || E'\nbegin\n' || v_switch || E'  begin\n'
      || format(E'    perform customer.count_access(%L);\n', v_name) || E'    v_result := public.crm_client_orders__v2($1, $2, $3);\n'
      || E'  exception when insufficient_privilege or sqlstate ''53400'' then\n    ' || v_back || E'\n'
      || format(E'    return customer.refuse(%L, sqlstate, sqlerrm);\n', v_name) || E'  end;\n  ' || v_back || E'\n'
      || E'  return customer.mask_out(v_result, customer.typed_phones(array[$1]::text[]));\nend');
    execute format('revoke all on function public.%I(text, integer, integer) from public, anon', v_name);
    execute format('grant execute on function public.%I(text, integer, integer) to authenticated', v_name);
  end loop;
end $$;
revoke all on function public.crm_client_orders__v2(text, integer, integer) from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
