-- 0546: merge two customers from a customer's page (owner 2026-12-12, Customer 360 brief part B).
--
-- Someone who knows two records are one person can merge them directly, without the pair
-- being in Review duplicates and without AI:
--   * find the other customer by name, any of their numbers, client, family or referral ID;
--   * compare the two side by side: every field, names, numbers, family, referral,
--     verification, client or lead, purchases, contacts, sheets, corrections, data problems;
--     each field marked same, different, or held by one only;
--   * choose which record stays and, for fields that differ, which value stays;
--   * merge: the existing engine (customer.merge_clients) inside the identity journal (0526),
--     so every number, name, identifier, value, sheet row, contact, product, follow-up,
--     appointment, verification and review moves to the record that stays, the other's code
--     stays findable, and the values chosen from the other record become corrections (0545);
--   * undo: customer.reverse_identity_change puts everything back; rows changed since are kept
--     as they are and listed.
-- Refused: a customer with itself, a record already merged, different franchises, the other
-- customer store, another tenant, people without the new permission "Merge customers".

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('customers.merge', 'action', null, '{super_admin,admin}', 1414);
-- permission-catalog:end

alter table customer.manual_corrections add column merge_change uuid, add column value_correction_id uuid;
create index manual_corrections_merge_idx on customer.manual_corrections (merge_change) where merge_change is not null;

-- 1. One correction, as the page's save writes it (shared by merges) -------------------------
create function customer.apply_field_correction(p_client_id uuid, p_key text, p_value text, p_code text, p_reason text, p_actor uuid,
                                                p_version integer, p_merge_change uuid default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare c customer.clients_all; e record; v_value text := nullif(btrim(coalesce(p_value, '')), ''); v_ref uuid; v_prev text; v_obs uuid; v_vc uuid;
begin
  select * into c from customer.clients_all where id = p_client_id;
  select * into e from customer.editable_fields(c.id) f where f.key = p_key;
  if e.key is null then raise exception 'Unknown field %', p_key using errcode = '22023'; end if;
  v_prev := case when e.policy <> 'none' then coalesce(c.std_values ->> e.output_field, nullif(customer.current_answer(c.id, e.key), ''))
                 else nullif(customer.current_answer(c.id, e.key), '') end;
  if e.policy <> 'none' and v_value is not null then
    v_ref := customer.ref_by_code(p_code);
    if v_ref is null then raise exception 'Choose a value of % from its list', e.label using errcode = '22023'; end if;
    v_value := (select label from customer.ref_values where id = v_ref);
  end if;
  update customer.manual_corrections set active = false where client_id = c.id and kind = 'field' and field_key = e.key and active;
  delete from customer.client_field_values where client_id = c.id and field_key = e.key and source = 'manual';
  insert into customer.client_field_values (tenant_id, client_id, field_key, value, source, observed_at)
  values (c.tenant_id, c.id, e.key, coalesce(v_value, ''), 'manual', clock_timestamp()) returning id into v_obs;
  if e.policy <> 'none' then
    update customer.value_corrections set active = false where client_id = c.id and output_field = e.output_field and active;
    insert into customer.value_corrections (tenant_id, client_id, output_field, value_id, cleared, reason, verified_by)
    values (c.tenant_id, c.id, e.output_field, v_ref, v_value is null, coalesce(p_reason, 'Chosen when merging'), p_actor) returning id into v_vc;
    perform customer.project_client_field(c.id, e.key);
  end if;
  perform customer.recompute_profile_field(c.id, e.key);
  insert into customer.manual_corrections (tenant_id, book, client_id, kind, field_key, value, code, cleared, previous_value, reason, made_by, field_value_id, version, merge_change, value_correction_id)
  values (c.tenant_id, c.book, c.id, 'field', e.key, v_value, p_code, v_value is null, v_prev, p_reason, p_actor, v_obs, p_version, p_merge_change, v_vc);
end $$;
revoke all on function customer.apply_field_correction(uuid, text, text, text, text, uuid, integer, uuid) from public, anon, authenticated;

-- 2. Finding the other customer ------------------------------------------------------------
create function public.customer_merge_candidates(p_client_code text, p_q text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare c customer.clients; v_ids uuid[];
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.merge')) then raise exception 'Merging customers is not allowed for you' using errcode = '42501'; end if;
  select * into c from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_client_code, '')))
     and merged_into_client_id is null and customer.franchise_visible(franchise_group_id);
  if c.id is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  if length(btrim(coalesce(p_q, ''))) < 2 then return '[]'::jsonb; end if;
  v_ids := customer.search_client_ids(p_q);
  return coalesce((select jsonb_agg(jsonb_build_object(
             'client_code', o.client_code, 'name', o.primary_name,
             'phone', (select p.phone from customer.client_phones p where p.client_id = o.id and p.kind = 'primary'),
             'city', coalesce(o.std_values ->> 'city', o.city), 'segment', o.segment,
             'household_code', (select h.household_code from customer.households h where h.id = o.household_id),
             'same_family', o.household_id = c.household_id,
             'data_problems', to_jsonb(o.data_problems), 'first_seen_at', o.first_seen_at) order by o.primary_name, o.client_code)
             from (select * from customer.clients o
                    where o.id = any (v_ids) and o.id <> c.id and o.tenant_id = c.tenant_id and o.archived_at is null
                      and o.merged_into_client_id is null and o.franchise_group_id is not distinct from c.franchise_group_id
                      and customer.franchise_visible(o.franchise_group_id)
                    order by o.primary_name limit 30) o), '[]');
end $$;
revoke all on function public.customer_merge_candidates(text, text) from public, anon;
grant execute on function public.customer_merge_candidates(text, text) to authenticated;

-- 3. The two side by side --------------------------------------------------------------------
create function customer.merge_side(p_client_id uuid, p_sens boolean) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'client_code', c.client_code, 'name', c.primary_name, 'first_seen_at', c.first_seen_at,
    'names', coalesce((select jsonb_agg(n.name order by n.last_seen_at desc) from customer.client_names n where n.client_id = c.id), '[]'),
    'phones', coalesce((select jsonb_agg(jsonb_build_object('phone', p.phone, 'kind', p.kind) order by p.kind = 'primary' desc) from customer.client_phones p where p.client_id = c.id), '[]'),
    'segment', c.segment, 'verify_status', c.verify_status, 'data_problems', to_jsonb(c.data_problems),
    'household_code', (select h.household_code from customer.households h where h.id = c.household_id),
    'family_others', (select count(*) from customer.clients x where x.household_id = c.household_id and x.id <> c.id and x.merged_into_client_id is null and x.archived_at is null),
    'referred_by', (select r.client_code from customer.clients r where r.id = c.referred_by_client_id),
    'referrals_given', (select count(*) from customer.clients x where x.referred_by_client_id = c.id and x.merged_into_client_id is null),
    'interactions', c.interaction_count, 'purchases', (select count(*) from customer.interactions i where i.client_id = c.id and i.archived_at is null and i.purpose = 'purchase'),
    'last_purchase_at', c.last_purchase_at,
    'sheets', coalesce((select jsonb_agg(distinct coalesce(s.label, r.source)) from customer.ingest_rows r left join customer.sources s on s.source = r.source
                         where r.client_id = c.id and r.removed_at is null), '[]'),
    'corrections', (select count(*) from customer.manual_corrections m where m.client_id = c.id and m.active),
    'fields', coalesce((select jsonb_object_agg(e.key, jsonb_build_object(
                          'value', case when e.policy <> 'none' then coalesce(c.std_values ->> e.output_field, nullif(customer.current_answer(c.id, e.key), ''))
                                        else nullif(customer.current_answer(c.id, e.key), '') end,
                          'code', case when e.policy <> 'none' then (select string_agg(x, ',') from unnest(customer.search_codes(c.std_codes -> e.output_field)) x) end))
                         from customer.editable_fields(c.id) e where not e.sensitive or p_sens), '{}'))
    from customer.clients c where c.id = p_client_id;
$$;
revoke all on function customer.merge_side(uuid, boolean) from public, anon, authenticated;

create function public.customer_merge_compare(p_code_a text, p_code_b text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare a customer.clients; b customer.clients; v_sens boolean := public.has_permission('customers.view_sensitive'); sa jsonb; sb jsonb; v_rows jsonb;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.merge')) then raise exception 'Merging customers is not allowed for you' using errcode = '42501'; end if;
  select * into a from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_code_a, '')))
     and merged_into_client_id is null and customer.franchise_visible(franchise_group_id);
  select * into b from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_code_b, '')))
     and merged_into_client_id is null and customer.franchise_visible(franchise_group_id);
  if a.id is null or b.id is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  if a.id = b.id then raise exception 'Choose another customer' using errcode = '22023'; end if;
  sa := customer.merge_side(a.id, v_sens); sb := customer.merge_side(b.id, v_sens);
  select coalesce(jsonb_agg(jsonb_build_object('key', e.key, 'label', e.label, 'card', e.card, 'choose', e.policy <> 'none',
           'a', sa -> 'fields' -> e.key -> 'value', 'b', sb -> 'fields' -> e.key -> 'value',
           'a_code', sa -> 'fields' -> e.key -> 'code', 'b_code', sb -> 'fields' -> e.key -> 'code',
           'match', case when (sa -> 'fields' -> e.key ->> 'value') is null and (sb -> 'fields' -> e.key ->> 'value') is null then 'empty'
                         when (sa -> 'fields' -> e.key ->> 'value') is null then 'only_b'
                         when (sb -> 'fields' -> e.key ->> 'value') is null then 'only_a'
                         when customer.std_key(sa -> 'fields' -> e.key ->> 'value') = customer.std_key(sb -> 'fields' -> e.key ->> 'value') then 'same'
                         else 'different' end) order by e.card, e.label), '[]')
    into v_rows
    from (select distinct on (x.key) x.* from (select * from customer.editable_fields(a.id) union all select * from customer.editable_fields(b.id)) x order by x.key) e
   where not e.sensitive or v_sens;
  return jsonb_build_object('a', sa - 'fields', 'b', sb - 'fields', 'fields', v_rows,
    'same_franchise', a.franchise_group_id is not distinct from b.franchise_group_id,
    'same_family', a.household_id = b.household_id,
    'both_have_family', (sa ->> 'family_others')::int > 0 and (sb ->> 'family_others')::int > 0 and a.household_id <> b.household_id,
    'stays', case when coalesce(a.first_seen_at, 'infinity') <= coalesce(b.first_seen_at, 'infinity') then a.client_code else b.client_code end);
end $$;
revoke all on function public.customer_merge_compare(text, text) from public, anon;
grant execute on function public.customer_merge_compare(text, text) to authenticated;

-- 4. Merging ----------------------------------------------------------------------------------
-- p_take: field keys whose value comes from the record that goes; every other differing field keeps the staying record's value.
create function public.customer_merge(p_keep_code text, p_remove_code text, p_take text[] default '{}', p_reason text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  k customer.clients; r customer.clients; v_actor uuid; v_change uuid; v_record uuid; v_key text; v_side jsonb; v_version integer;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_first uuid; v_second uuid;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.merge')) then raise exception 'Merging customers is not allowed for you' using errcode = '42501'; end if;
  if coalesce(cardinality(p_take), 0) > 200 then raise exception 'Too many fields' using errcode = '22023'; end if;
  select id into v_first from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_keep_code, '')));
  select id into v_second from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_remove_code, '')));
  if v_first is null or v_second is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  if v_first = v_second then raise exception 'A customer cannot be merged with itself' using errcode = '22023'; end if;
  -- Both rows locked in one order, so two people merging the same pair cannot deadlock.
  perform 1 from customer.clients where id in (v_first, v_second) order by id for update;
  select * into k from customer.clients where id = v_first;
  select * into r from customer.clients where id = v_second;
  if k.merged_into_client_id is not null or r.merged_into_client_id is not null then raise exception 'One of them is already merged into another customer' using errcode = '22023'; end if;
  if not customer.franchise_visible(k.franchise_group_id) or not customer.franchise_visible(r.franchise_group_id) then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  if k.franchise_group_id is distinct from r.franchise_group_id then raise exception 'Customers of different franchises are kept apart' using errcode = '22023'; end if;
  if exists (select 1 from unnest(coalesce(p_take, '{}')) t where not exists (select 1 from customer.editable_fields(r.id) e where e.key = t)) then
    raise exception 'Unknown field to take' using errcode = '22023';
  end if;
  v_side := customer.merge_side(r.id, public.has_permission('customers.view_sensitive'));
  select id into v_actor from public.current_profile();

  v_change := customer.identity_change_begin('merge', 'manual', v_actor, coalesce('Merged from the customer page: ' || v_reason, 'Merged from the customer page'), k.tenant_id);
  perform customer.merge_clients(k.id, r.id, 'manual_merge', v_actor);
  -- The values chosen from the record that goes become corrections of the one that stays (undone with the merge).
  insert into customer.client_edit_versions (client_id, version) values (k.id, 0) on conflict do nothing;
  update customer.client_edit_versions set version = version + 1 where client_id = k.id returning version into v_version;
  foreach v_key in array coalesce(p_take, '{}') loop
    perform customer.apply_field_correction(k.id, v_key, v_side -> 'fields' -> v_key ->> 'value', split_part(coalesce(v_side -> 'fields' -> v_key ->> 'code', ''), ',', 1),
                                            coalesce(v_reason, 'Chosen when merging ' || r.client_code), v_actor, v_version, v_change);
  end loop;
  perform customer.refresh_client_answers(k.id);
  perform customer.identity_change_end();
  select m.id into v_record from customer.merge_records m where m.keep_id = k.id and m.removed_id = r.id order by m.created_at desc limit 1;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (k.tenant_id, v_actor, 'customer_merged_by_hand', 'customer', k.id,
          jsonb_build_object('kept', k.client_code, 'merged', r.client_code, 'taken', to_jsonb(coalesce(p_take, '{}')), 'reason', v_reason, 'change', v_change));
  return jsonb_build_object('kept', k.client_code, 'merged', r.client_code, 'change', v_change, 'merge_record', v_record);
end $$;
revoke all on function public.customer_merge(text, text, text[], text) from public, anon;
grant execute on function public.customer_merge(text, text, text[], text) to authenticated;

-- 5. Merges of a customer, and undoing one ---------------------------------------------------------
create function public.customer_merges(p_client_code text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare c customer.clients;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  select * into c from customer.clients where tenant_id = public.current_tenant_id() and client_code = upper(btrim(coalesce(p_client_code, '')))
     and customer.franchise_visible(franchise_group_id);
  if c.id is null then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
             'merged_code', o.client_code, 'merged_name', m.removed_primary_name, 'at', m.created_at, 'reason', m.reason,
             'change', ch.id, 'by', (select p.employee_name from public.user_profiles p where p.id = ch.actor_user_id),
             'undone_at', coalesce(ch.reversed_at, m.separated_at),
             'can_undo', ch.id is not null and ch.reversed_at is null and m.separated_at is null and public.has_permission('customers.merge'))
             order by m.created_at desc)
             from customer.merge_records m
             join customer.clients_all o on o.id = m.removed_id
             left join lateral (select x.* from customer.identity_change_rows rr join customer.identity_changes x on x.id = rr.change_id
                                 where rr.table_name = 'merge_records' and rr.row_id = m.id and rr.op = 'INSERT' limit 1) ch on true
            where m.keep_id = c.id), '[]');
end $$;
revoke all on function public.customer_merges(text) from public, anon;
grant execute on function public.customer_merges(text) to authenticated;

create function public.customer_merge_undo(p_change uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare ch customer.identity_changes; v_actor uuid; v_keep uuid; v_out jsonb; m record;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.merge')) then raise exception 'Merging customers is not allowed for you' using errcode = '42501'; end if;
  select * into ch from customer.identity_changes where id = p_change and tenant_id = public.current_tenant_id() for update;
  if ch.id is null or ch.kind <> 'merge' then raise exception 'Merge not found' using errcode = 'P0002'; end if;
  if ch.reversed_at is not null then raise exception 'This merge was already undone' using errcode = '22023'; end if;
  select (rr.new_row ->> 'keep_id')::uuid into v_keep from customer.identity_change_rows rr
   where rr.change_id = ch.id and rr.table_name = 'merge_records' and rr.op = 'INSERT' limit 1;
  if v_keep is null or not exists (select 1 from customer.clients where id = v_keep and customer.franchise_visible(franchise_group_id)) then
    raise exception 'Merge not found' using errcode = 'P0002';
  end if;
  select id into v_actor from public.current_profile();
  -- Corrections chosen during the merge end with it (their values are removed by the journal).
  for m in select * from customer.manual_corrections where merge_change = ch.id and active loop
    update customer.manual_corrections set active = false, reverted_by = v_actor, reverted_at = now() where id = m.id;
    if m.value_correction_id is not null then update customer.value_corrections set active = false where id = m.value_correction_id; end if;
  end loop;
  v_out := customer.reverse_identity_change(ch.id, v_actor);
  -- Cleaned fields are worked out again now that their corrections ended.
  for m in select distinct field_key from customer.manual_corrections where merge_change = ch.id loop
    perform customer.project_client_field(v_keep, m.field_key);
  end loop;
  perform customer.refresh_client_answers(v_keep);
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (ch.tenant_id, v_actor, 'customer_merge_undone', 'customer', v_keep, jsonb_build_object('change', ch.id, 'result', v_out));
  return v_out;
end $$;
revoke all on function public.customer_merge_undo(uuid) from public, anon;
grant execute on function public.customer_merge_undo(uuid) to authenticated;
