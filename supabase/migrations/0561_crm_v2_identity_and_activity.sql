-- 0561 CRM V2: who is this person, the full activity record, the family (owner brief 2026-12-15,
-- docs/architecture/crm-v2-identity.md).
--
-- 1. Identity in CRM V2 only (the main database keeps "one number is one client" until it is cleaned).
--    A registered mobile is no longer a person; the billing mobile ties a family (household) together:
--      * billing number known, a member of that family has the same name  -> that member (even on
--        another member's number: Sanket on Sahil's phone stays Sanket);
--      * billing number known, nobody in the family has the name          -> a new member of that family;
--      * no family decision, the number's person has the same name        -> that person;
--      * the number's person has another name                             -> someone who used the number
--        before with that name, else a new person in the same family plus a review case (no merge);
--      * nothing known                                                    -> a new person (and a review
--        case when someone elsewhere has exactly the same name).
--    A number keeps one owner (client_phones stays unique per store): a number a person uses but does
--    not own, and the family's billing number, go in customer.person_phones. Replaying the same
--    submission still makes one interaction (record_interaction is keyed on the source reference).
-- 2. crm_v2_activity: one timeline entry with its whole record: activity, every question and answer of
--    the walk-in or Forms Library / FMS submission (the form as it was when sent), source, record times.
-- 3. The family tab lists each member's number, billing number, numbers used, visits and open checks.
-- Every new staff entry point has the 0557/0558 wrapper (count, keep refusals, mask numbers).

set search_path = '';

-- ---------------------------------------------------------------------------
-- 1. Numbers a person uses that are not theirs alone
-- ---------------------------------------------------------------------------
create table customer.person_phones (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id),
  client_id uuid not null,
  phone text not null,
  -- billing: the family's billing number given for this person; used: a number they gave on a visit
  -- that belongs to someone else (a shared family phone).
  role text not null check (role in ('billing', 'used')),
  source text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  times_seen integer not null default 1,
  unique (client_id, phone, role)
);
create index person_phones_phone_idx on customer.person_phones (tenant_id, phone, role);
alter table customer.person_phones enable row level security;
revoke all on customer.person_phones from public, anon, authenticated, service_role;
comment on table customer.person_phones is
  'CRM V2 (0561): numbers tied to a person without owning them: the family billing number, and numbers used on a visit that belong to another person.';

-- The same-name check reads CRM V2 customers by name; the main database (~128k) is left out of the index.
create index clients_v2_name_key_idx on customer.clients_all (tenant_id, customer.name_key(primary_name)) where book = 'v2';

-- ---------------------------------------------------------------------------
-- 2. Names
-- ---------------------------------------------------------------------------
-- The same person's name: equal after tidying, or every word of the shorter name is in the longer one
-- ("Sanket" and "Sanket Kadam"); "Sahil Kadam" and "Sanket Kadam" are different people.
create function customer.same_person_name(p_a text, p_b text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare a text[] := string_to_array(customer.name_key(p_a), ' '); b text[] := string_to_array(customer.name_key(p_b), ' '); s text[]; l text[];
begin
  if a is null or b is null then return false; end if;
  if a = b then return true; end if;
  if cardinality(a) <= cardinality(b) then s := a; l := b; else s := b; l := a; end if;
  -- One short word alone ("A", "MR") says nothing.
  if cardinality(s) = 1 and length(s[1]) < 3 then return false; end if;
  return s <@ l;
end $$;

create function customer.person_has_name(p_client_id uuid, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from customer.clients c where c.id = p_client_id and customer.same_person_name(c.primary_name, p_name))
      or exists (select 1 from customer.client_names n where n.client_id = p_client_id and customer.same_person_name(n.name, p_name));
$$;

create function customer.note_person_phone(p_tenant uuid, p_client uuid, p_phone text, p_role text, p_source text, p_at timestamptz)
returns void language sql security definer set search_path = '' as $$
  insert into customer.person_phones as x (tenant_id, client_id, phone, role, source, first_seen_at, last_seen_at)
  values (p_tenant, p_client, p_phone, p_role, p_source, p_at, p_at)
  on conflict (client_id, phone, role) do update
     set first_seen_at = least(x.first_seen_at, excluded.first_seen_at), last_seen_at = greatest(x.last_seen_at, excluded.last_seen_at),
         times_seen = x.times_seen + 1;
$$;

-- ---------------------------------------------------------------------------
-- 3. The CRM V2 person resolver
-- ---------------------------------------------------------------------------
create function customer.v2_person(p_tenant uuid, p_phone text, p_name text, p_billing text, p_source text, p_at timestamptz,
                                   p_other_phones text[], p_actor uuid, p_source_row uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_phone text := customer.normalize_phone(p_phone);
  v_billing text := customer.normalize_phone(p_billing);
  v_name text := customer.clean_name(p_name);
  v_at timestamptz := coalesce(p_at, now());
  v_owner uuid; v_household uuid; v_new_household boolean := false;
  v_client uuid; v_ids uuid[]; v_decision text; v_review text; v_other uuid; v_holder uuid; v_extra text;
begin
  if customer.current_book() <> 'v2' then raise exception 'v2_person is for CRM V2 only' using errcode = '42501'; end if;
  if v_phone is null then raise exception 'Not a valid phone number' using errcode = '22023'; end if;

  -- Whose number this is (this store, this franchise).
  select customer.current_client(p.client_id) into v_owner from customer.client_phones p
   where p.tenant_id = p_tenant and customer.same_franchise(p.franchise_group_id) and p.phone = v_phone;

  -- The family of the billing number: its owner's, else the family it was last given for.
  if v_billing is not null then
    select c.household_id into v_household from customer.client_phones p join customer.clients c on c.id = customer.current_client(p.client_id)
     where p.tenant_id = p_tenant and customer.same_franchise(p.franchise_group_id) and p.phone = v_billing and c.archived_at is null;
    if v_household is null then
      select c.household_id into v_household from customer.person_phones x join customer.clients c on c.id = customer.current_client(x.client_id)
       where x.tenant_id = p_tenant and x.phone = v_billing and x.role = 'billing' and c.archived_at is null
         and customer.same_franchise(c.franchise_group_id)
       order by x.last_seen_at desc limit 1;
    end if;
  end if;

  -- Rules 1, 2, 4, 8: the family decides, by name.
  if v_household is not null and v_name is not null then
    select array_agg(c.id order by (c.id = v_owner) desc, c.first_seen_at, c.id) into v_ids from customer.clients c
     where c.household_id = v_household and c.tenant_id = p_tenant and c.merged_into_client_id is null and c.archived_at is null
       and customer.person_has_name(c.id, v_name);
    if cardinality(v_ids) = 1 then
      v_client := v_ids[1]; v_decision := 'family_name';
    elsif cardinality(v_ids) > 1 then
      -- More than one member could be meant: the likeliest, and a check for a person to decide.
      v_client := v_ids[1]; v_decision := 'family_name_unclear'; v_review := 'ambiguous'; v_other := v_ids[2];
    else
      v_decision := 'new_family_member';
    end if;
  end if;

  -- Rules 3, 5, 6: no family decision; the number, then the name.
  if v_client is null and v_decision is null then
    if v_owner is not null and (v_name is null or customer.person_has_name(v_owner, v_name)) then
      v_client := v_owner; v_decision := 'number';
    elsif v_name is not null then
      select array_agg(distinct c.id) into v_ids from (
          select customer.current_client(x.client_id) as id from customer.person_phones x
           where x.tenant_id = p_tenant and x.phone = v_phone and x.role = 'used'
          union
          select customer.current_client(r.client_id) from customer.phone_name_routes r
           where r.tenant_id = p_tenant and customer.same_franchise(r.franchise_group_id) and r.phone = v_phone) u
        join customer.clients c on c.id = u.id
       where c.archived_at is null and customer.person_has_name(c.id, v_name);
      if cardinality(v_ids) = 1 then
        v_client := v_ids[1]; v_decision := 'number_used_before';
      elsif v_owner is not null then
        -- Rule 3: a shared number with another name is a different person until someone decides.
        v_decision := 'shared_number_new_name'; v_review := 'shared_phone_check'; v_other := v_owner;
        select household_id into v_household from customer.clients where id = v_owner;
      else
        v_decision := 'new';
      end if;
    else
      v_decision := 'new';
    end if;
  end if;

  if v_client is null then
    if v_household is null then
      insert into customer.households (tenant_id) values (p_tenant) returning id into v_household;
      v_new_household := true;
    end if;
    insert into customer.clients (tenant_id, household_id, primary_name, first_source, first_seen_at)
    values (p_tenant, v_household, v_name, p_source, v_at) returning id into v_client;
    if v_new_household then update customer.households set main_client_id = v_client where id = v_household; end if;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (p_tenant, p_actor, 'customer_client_created', 'customer', v_client,
            jsonb_build_object('source', p_source, 'source_row', p_source_row, 'decision', v_decision, 'book', 'v2'));
    -- Rule 5: exactly the same name elsewhere is a possible duplicate, never a merge.
    if v_decision = 'new' and v_name is not null then
      select c.id into v_other from customer.clients c
       where c.tenant_id = p_tenant and c.id <> v_client and c.merged_into_client_id is null and c.archived_at is null
         and customer.name_key(c.primary_name) = customer.name_key(v_name) and c.book = 'v2' and customer.same_franchise(c.franchise_group_id)
       order by c.first_seen_at limit 1;
      if v_other is not null then v_review := 'same_name_check'; end if;
    end if;
  else
    update customer.clients set first_source = p_source, first_seen_at = v_at
     where id = v_client and (first_seen_at is null or v_at < first_seen_at);
    if v_decision not in ('number', 'family_name') then
      insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
      values (p_tenant, p_actor, 'customer_identity_matched', 'customer', v_client,
              jsonb_build_object('source', p_source, 'source_row', p_source_row, 'decision', v_decision, 'book', 'v2'));
    end if;
  end if;
  perform customer.add_client_name(v_client, v_name, p_source, v_at);

  -- The number given: theirs if free, else a number they used (it stays its owner's).
  select customer.current_client(p.client_id) into v_holder from customer.client_phones p
   where p.tenant_id = p_tenant and customer.same_franchise(p.franchise_group_id) and p.phone = v_phone;
  if v_holder is null then
    begin
      insert into customer.client_phones (tenant_id, client_id, phone, kind, source, first_seen_at, last_seen_at)
      values (p_tenant, v_client, v_phone,
              case when exists (select 1 from customer.client_phones x where x.client_id = v_client and x.kind = 'primary') then 'other' else 'primary' end,
              p_source, v_at, v_at);
    exception when unique_violation then
      perform customer.note_person_phone(p_tenant, v_client, v_phone, 'used', p_source, v_at);
    end;
  elsif v_holder = v_client then
    update customer.client_phones set first_seen_at = least(first_seen_at, v_at), last_seen_at = greatest(last_seen_at, v_at)
     where tenant_id = p_tenant and customer.same_franchise(franchise_group_id) and phone = v_phone;
  else
    perform customer.note_person_phone(p_tenant, v_client, v_phone, 'used', p_source, v_at);
  end if;

  -- The family billing number, and any other numbers given.
  if v_billing is not null then
    perform customer.note_person_phone(p_tenant, v_client, v_billing, 'billing', p_source, v_at);
    if not exists (select 1 from customer.client_phones p where p.tenant_id = p_tenant and customer.same_franchise(p.franchise_group_id) and p.phone = v_billing) then
      insert into customer.client_phones (tenant_id, client_id, phone, kind, source, first_seen_at, last_seen_at)
      values (p_tenant, v_client, v_billing, 'billing', p_source, v_at, v_at)
      on conflict do nothing;
    end if;
  end if;
  foreach v_extra in array coalesce(p_other_phones, '{}') loop
    v_extra := customer.normalize_phone(v_extra);
    continue when v_extra is null or v_extra = v_phone or v_extra = v_billing;
    insert into customer.client_phones (tenant_id, client_id, phone, kind, source, first_seen_at, last_seen_at)
    values (p_tenant, v_client, v_extra, 'other', p_source, v_at, v_at)
    on conflict do nothing;
  end loop;

  if v_review is not null then
    insert into customer.identity_review (tenant_id, reason, client_a, client_b, phone, source, source_row, other_name)
    values (p_tenant, v_review, coalesce(v_other, v_client), case when v_other is null then null else v_client end,
            v_phone, p_source, p_source_row, case when v_review = 'shared_phone_check' then v_name end)
    on conflict do nothing;
  end if;
  return v_client;
end $$;
revoke all on function customer.v2_person(uuid, text, text, text, text, timestamptz, text[], uuid, uuid) from public, anon, authenticated, service_role;

-- Exact-text patch of an existing function; fails unless the text is found exactly as expected.
create function customer._patch_0561(p_function regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare body text := replace(pg_get_functiondef(p_function), E'\r', ''); found integer;
begin
  found := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  if found <> 1 then raise exception '0561: expected 1 match in %, found %', p_function, found; end if;
  execute replace(body, p_old, p_new);
end $$;

-- Every CRM V2 capture (walk-in, Forms Library / FMS forms, referrals, gifts) finds people this way.
select customer._patch_0561('customer.find_or_create_client(uuid,text,text,text,timestamptz,text[],text,uuid,uuid)'::regprocedure,
$old$  if v_phone is null then raise exception 'Not a valid phone number' using errcode = '22023'; end if;
$old$,
$new$  if v_phone is null then raise exception 'Not a valid phone number' using errcode = '22023'; end if;
  -- CRM V2 (0561): family-aware matching; the main database keeps one number = one client.
  if customer.current_book() = 'v2' then
    return customer.v2_person(p_tenant_id, v_phone, p_name, p_billing_phone, p_source, v_at, p_other_phones, p_actor_user_id, p_source_row);
  end if;
$new$);

-- A Forms Library / FMS form's billing number question reaches the resolver too.
create function customer.is_billing_phone_question(p_type text, p_label text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('phone', 'text') and coalesce(customer.question_words(p_label), '') ~ 'billing';
$$;

select customer._patch_0561('customer.v2_capture_submission(uuid)'::regprocedure,
$old$customer.find_or_create_client(s.tenant_id, v_phone, v_name, v_source, v_at, '{}'::text[], null, s.submitted_by, null)$old$,
$new$customer.find_or_create_client(s.tenant_id, v_phone, v_name, v_source, v_at, '{}'::text[],
    (select nullif(btrim(s.data ->> ff.field_key), '') from public.form_fields ff
      where ff.form_template_id = s.form_template_id and customer.is_billing_phone_question(ff.field_type, ff.field_name)
      order by ff.sort_order, ff.created_at limit 1),
    s.submitted_by, null)$new$);

-- A visit's form is prefilled only with the details of the person whose name was registered:
-- Sanket on Sahil's phone does not get Sahil's details.
create or replace function customer.walkin_prefill(q customer.walkin_queue)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform set_config('customer.book', 'v2', true);
  begin
    v_result := public.customer_form_lookup__unmasked(q.phone);
  exception when others then v_result := null;
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  if v_result is not null and q.client_name is not null and v_result ->> 'primary_name' is not null
     and not customer.same_person_name(v_result ->> 'primary_name', q.client_name) then
    return null;
  end if;
  return v_result;
end $$;

-- ---------------------------------------------------------------------------
-- 4. One activity's whole record
-- ---------------------------------------------------------------------------
-- A form answer as the staff screen shows it; lists and people become their names.
create function customer.form_answer_names(p_tenant uuid, p_type text, p_value jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(v.id, v.name), '{}'::jsonb) from (
    select x.id, case p_type
             when 'user_dropdown' then (select u.employee_name from public.user_profiles u where u.id::text = x.id and u.tenant_id = p_tenant)
             when 'branch_dropdown' then (select b.name from public.branches b where b.id::text = x.id and b.tenant_id = p_tenant)
             when 'department_dropdown' then (select d.name from public.departments d where d.id::text = x.id)
           end as name
      from (select e #>> '{}' as id from jsonb_array_elements(case jsonb_typeof(p_value) when 'array' then p_value else jsonb_build_array(p_value) end) e) x
     where p_type in ('user_dropdown', 'branch_dropdown', 'department_dropdown') and x.id ~ '^[0-9a-f-]{36}$') v
   where v.name is not null;
$$;

create function public.crm_v2_activity__v2(p_client_code text, p_interaction_code text) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '10s' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  k customer.clients;
  i customer.interactions;
  q customer.walkin_queue;
  s public.form_submissions;
  v_fms jsonb; v_fields jsonb; v_answers jsonb; v_template jsonb; v_live_version integer;
begin
  k := public.crm_v2_client_by_code(v_tenant, p_client_code);
  select * into i from customer.interactions x
   where x.interaction_code = p_interaction_code and x.tenant_id = v_tenant and x.client_id = any (public.crm_v2_client_ids(k.id));
  if i.id is null then raise exception 'That activity is not on this customer' using errcode = 'P0002'; end if;

  -- The submission behind it: a walk-in's saved form, or the Forms Library / FMS submission itself.
  if i.source = 'crm_walkin' and i.external_ref ~ '^[0-9a-f-]{36}$' then
    select * into q from customer.walkin_queue w where w.id = i.external_ref::uuid and w.tenant_id = v_tenant;
    if q.form_submission_id is not null then
      select * into s from public.form_submissions f where f.id = q.form_submission_id and f.tenant_id = v_tenant;
    end if;
  elsif i.external_ref ~ '^[0-9a-f-]{36}$' then
    select * into s from public.form_submissions f where f.id = i.external_ref::uuid and f.tenant_id = v_tenant;
  end if;

  if i.fms_instance_id is not null or s.linked_module in ('fms_stage', 'fms_entry') then
    select jsonb_build_object('name', fl.name, 'reference', fi.reference_number, 'title', fi.title, 'status', fi.status,
             'stage', coalesce(i.fms_stage, (select st.name from public.fms_instance_stages ist join public.fms_stages st on st.id = ist.fms_stage_id
                                              where ist.id = s.linked_record_id and s.linked_module = 'fms_stage')))
      into v_fms
      from public.fms_instances fi left join public.fms_flows fl on fl.id = fi.fms_flow_id
     where fi.tenant_id = v_tenant
       and fi.id = coalesce(i.fms_instance_id, (select ist.fms_instance_id from public.fms_instance_stages ist
                                                  where ist.id = s.linked_record_id and s.linked_module = 'fms_stage'));
  end if;

  if s.id is not null then
    v_template := s.template_snapshot -> 'template';
    v_fields := coalesce(s.template_snapshot -> 'fields', '[]'::jsonb);
    select t.version into v_live_version from public.form_templates t where t.id = s.form_template_id;
    -- Questions only (no section titles or dividers); each with what was answered, in the form's order.
    select coalesce(jsonb_agg(jsonb_build_object(
             'key', f ->> 'field_key', 'label', f ->> 'field_name', 'type', f ->> 'field_type', 'section', f ->> 'group_name',
             'value', s.data -> (f ->> 'field_key'),
             'options', coalesce(f -> 'dropdown_option_snapshot', f -> 'options'),
             'validation', f -> 'validation',
             'names', customer.form_answer_names(v_tenant, f ->> 'field_type', s.data -> (f ->> 'field_key')))
             order by (f ->> 'sort_order')::numeric nulls last, f ->> 'id'), '[]'::jsonb)
      into v_answers
      from jsonb_array_elements(v_fields) f
     where coalesce(f ->> 'field_type', '') not in ('section_header', 'divider');
  end if;

  return jsonb_build_object(
    'activity', jsonb_build_object(
      'interaction_code', i.interaction_code, 'kind', customer.interaction_kind(i.channel, i.purpose),
      'occurred_at', i.occurred_at,
      'date_given', not exists (select 1 from customer.ingest_rows r where r.id = i.source_row and r.received_at = i.occurred_at),
      'channel', i.channel, 'direction', i.direction, 'purpose', i.purpose, 'outcome', i.outcome, 'result', i.result,
      'successful', i.successful, 'non_contact_reason', i.non_contact_reason, 'notes', i.notes,
      'branch', coalesce((select b.name from public.branches b where b.id = i.branch_id), i.store_name),
      'staff', coalesce((select u.employee_name from public.user_profiles u where u.id = i.staff_user_id), i.staff_name),
      'attended_by', coalesce((select u.employee_name from public.user_profiles u where u.id = i.attended_by_user_id), i.attended_by_name),
      'recorded_by', coalesce((select u.employee_name from public.user_profiles u where u.id = i.recorded_by_user_id), i.recorded_by_name),
      'assigned_by', i.assigned_by_name, 'process_name', i.process_name, 'contact_role', i.contact_role,
      'call', case when i.call_started_at is not null or i.call_duration_seconds is not null then jsonb_build_object(
                'started_at', i.call_started_at, 'duration_seconds', i.call_duration_seconds, 'type', i.call_type,
                'status', i.call_status, 'tag', i.call_tag) end,
      'products', (select coalesce(jsonb_agg(jsonb_build_object('code', p.product_code, 'category', p.product_category, 'interest', p.interest)
                                             order by p.created_at), '[]'::jsonb)
                     from customer.interaction_products p where p.interaction_id = i.id),
      'follow_ups', (select coalesce(jsonb_agg(jsonb_build_object('code', f.follow_up_code, 'kind', f.kind, 'due_at', f.due_at, 'status', f.status, 'reason', f.reason)
                                               order by f.due_at), '[]'::jsonb)
                       from customer.follow_ups f where f.origin_interaction_id = i.id),
      'appointments', (select coalesce(jsonb_agg(jsonb_build_object('code', a.appointment_code, 'type', a.type, 'scheduled_at', a.scheduled_at, 'status', a.status)
                                                 order by a.scheduled_at), '[]'::jsonb)
                         from customer.appointments a where a.origin_interaction_id = i.id),
      'parent_interaction_code', (select p.interaction_code from customer.interactions p where p.id = i.parent_interaction_id)),
    'source', jsonb_build_object(
      'source', i.source,
      'label', coalesce((select so.label from customer.sources so where so.source = i.source), i.source),
      'module', case when i.source = 'crm_walkin' then 'walk_in' when v_fms is not null then 'fms'
                     when s.id is not null then 'form' when i.source_row is not null then 'sheet' else 'other' end,
      'reference', i.external_ref,
      'walkin_token', q.token, 'walkin_registered_at', q.registered_at, 'walkin_registered_by', q.registered_by_name,
      'fms', v_fms,
      'submission', case when s.id is not null then jsonb_build_object(
          'id', s.id, 'form_name', coalesce(v_template ->> 'name', (select t.name from public.form_templates t where t.id = s.form_template_id)),
          'version', (v_template ->> 'version')::integer, 'current_version', v_live_version,
          'submitted_at', s.submitted_at, 'status', s.status,
          'submitted_by', (select u.employee_name from public.user_profiles u where u.id = s.submitted_by),
          'branch', (select b.name from public.branches b where b.id = s.branch_id),
          'sections', coalesce(v_template -> 'sections', '[]'::jsonb)) end),
    'answers', coalesce(v_answers, '[]'::jsonb),
    'record', jsonb_build_object('created_at', i.created_at, 'updated_at', i.updated_at, 'origin', i.origin,
                                 'archived_at', i.archived_at));
end $$;
revoke all on function public.crm_v2_activity__v2(text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. The family tab: each member's numbers and visits, and open checks
-- ---------------------------------------------------------------------------
create function customer.family_member_json(p_member customer.clients, p_household customer.households, p_this uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'client_code', p_member.client_code, 'name', p_member.primary_name,
    'is_main', p_member.id = p_household.main_client_id, 'is_this', p_member.id = p_this,
    'phone', (select p.phone from customer.client_phones p where p.client_id = p_member.id order by p.kind = 'primary' desc, p.first_seen_at limit 1),
    'billing_phone', coalesce(
        (select x.phone from customer.person_phones x where x.client_id = p_member.id and x.role = 'billing' order by x.last_seen_at desc limit 1),
        (select p.phone from customer.client_phones p where p.client_id = p_member.id and p.kind = 'billing' order by p.first_seen_at limit 1)),
    'used_phones', (select coalesce(jsonb_agg(x.phone order by x.last_seen_at desc), '[]'::jsonb)
                      from customer.person_phones x where x.client_id = p_member.id and x.role = 'used'),
    'visits', (select count(*) from customer.interactions i
                where i.client_id = p_member.id and i.archived_at is null and i.channel in ('walk_in', 'exhibition')),
    'last_visit_at', (select max(i.occurred_at) from customer.interactions i
                       where i.client_id = p_member.id and i.archived_at is null and i.channel in ('walk_in', 'exhibition')),
    'segment', p_member.segment);
$$;

select customer._patch_0561('public.crm_v2_client_tab__v2(text,text,integer,integer)'::regprocedure,
$old$                        select coalesce(jsonb_agg(jsonb_build_object('client_code', m.client_code, 'name', m.primary_name, 'is_main', m.id = h.main_client_id, 'is_this', m.id = k.id)
                                                  order by (m.id = h.main_client_id) desc, m.primary_name), '[]'::jsonb)$old$,
$new$                        select coalesce(jsonb_agg(customer.family_member_json(m, h, k.id)
                                                  order by (m.id = h.main_client_id) desc, m.primary_name), '[]'::jsonb)$new$);

select customer._patch_0561('public.crm_v2_client_tab__v2(text,text,integer,integer)'::regprocedure,
$old$  elsif p_tab = 'family' then
    v_total := null;
    v_rows := jsonb_build_object($old$,
$new$  elsif p_tab = 'family' then
    v_total := null;
    v_rows := jsonb_build_object(
      -- Who-is-who checks this person is in (0561): never merged without a person deciding.
      'checks', (select coalesce(jsonb_agg(jsonb_build_object(
                     'reason', r.reason, 'created_at', r.created_at,
                     'other_code', (select o.client_code from customer.clients o where o.id = case when r.client_a = k.id then r.client_b else r.client_a end),
                     'other_name', coalesce((select o.primary_name from customer.clients o where o.id = case when r.client_a = k.id then r.client_b else r.client_a end), r.other_name))
                     order by r.created_at desc), '[]'::jsonb)
                   from customer.identity_review r
                  where r.status = 'open' and (r.client_a = k.id or r.client_b = k.id)
                    and r.reason in ('ambiguous', 'shared_phone_check', 'same_name_check')),$new$);

drop function customer._patch_0561(regprocedure, text, text);

-- ---------------------------------------------------------------------------
-- 6. The staff entry point, with the 0557/0558 wrapper
-- ---------------------------------------------------------------------------
create function public.crm_v2_activity(p_client_code text, p_interaction_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_book text := current_setting('customer.book', true); v_result jsonb;
begin
  perform set_config('customer.book', 'v2', true);
  begin
    perform customer.count_access('crm_v2_activity');
    v_result := public.crm_v2_activity__v2($1, $2);
  exception when insufficient_privilege or sqlstate '53400' then
    perform set_config('customer.book', coalesce(v_book, ''), true);
    return customer.refuse('crm_v2_activity', sqlstate, sqlerrm);
  end;
  perform set_config('customer.book', coalesce(v_book, ''), true);
  return customer.mask_out(v_result, '{}'::text[]);
end $$;
revoke all on function public.crm_v2_activity(text, text) from public, anon;
grant execute on function public.crm_v2_activity(text, text) to authenticated;

notify pgrst, 'reload schema';
