-- 0529 Verified customer data, part 2 (Customer Master Database V2, objective 3).
--
-- Owner, 2026-12-10: "implement the rest which is left".
--
--   * Forms: every form with a customer phone question (Forms Library, task
--     and FMS forms, the CRM walk-in form) offers people allowed to verify a
--     "Verify this customer" box under that question. It shows which customer
--     the number belongs to (name and code; both when the number is known in
--     two franchises) and records the check after the form is saved, with
--     method 'form' and the form it came from. Nothing changes in how forms
--     are submitted, validated or stored.
--       public.customer_verify_lookup(p_phone): the customers holding a number
--       in the asker's franchises, for the box (customers.verify).
--       public.customer_verify gains p_form_template_id: the check is then a
--       form check, tied to a form the asker can see.
--   * Other CRM screens (walk-ins, Not bought, Purchase shifted, referrals,
--     dashboard lists) show the Verified tag through
--     public.customer_verify_statuses(p_codes): status per customer code,
--     at most 200 codes, only customers in the asker's franchises (crm.view).

alter table customer.verifications add column form_template_id uuid;
create index verifications_form_idx on customer.verifications (form_template_id) where form_template_id is not null;

-- ---------------------------------------------------------------------------
-- 1. customer_verify: the same check, recorded as a form check when a form is named
-- ---------------------------------------------------------------------------
drop function public.customer_verify(uuid, text, text, text[], text);
create function public.customer_verify(p_client_id uuid, p_phone text, p_outcome text, p_fields text[] default '{}', p_note text default null,
                                       p_form_template_id uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me public.user_profiles; c customer.clients; v_phone text; v_fields text[]; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_id uuid;
  v_method text := case when p_form_template_id is null then 'employee' else 'form' end;
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.verify')) then
    raise exception 'You cannot verify customers' using errcode = '42501';
  end if;
  select * into v_me from public.current_profile();
  select * into c from customer.clients where id = p_client_id and tenant_id = public.current_tenant_id() for update;
  if c.id is null or not customer.franchise_visible(c.franchise_group_id) then raise exception 'Client not found' using errcode = 'P0002'; end if;
  if c.merged_into_client_id is not null then raise exception 'This customer was joined into another; verify that one' using errcode = '22023'; end if;
  if p_outcome is null or p_outcome not in ('confirmed', 'partial', 'needs_check', 'wrong_number') then
    raise exception 'Choose what the check found' using errcode = '22023';
  end if;
  if length(v_note) > 500 then raise exception 'Keep the note under 500 characters' using errcode = '22023'; end if;
  -- A form check names a form of the asker's company.
  if p_form_template_id is not null and not exists (
       select 1 from public.form_templates t where t.id = p_form_template_id and t.tenant_id = c.tenant_id) then
    raise exception 'Form not found' using errcode = 'P0002';
  end if;

  v_phone := customer.normalize_phone(p_phone);
  if p_phone is not null and btrim(p_phone) <> '' and (v_phone is null or not exists (
       select 1 from customer.client_phones p where p.client_id = c.id and p.phone = v_phone)) then
    raise exception 'That number is not one of this customer''s numbers' using errcode = '22023';
  end if;
  if v_phone is null and exists (select 1 from customer.client_phones p where p.client_id = c.id) then
    raise exception 'Choose the number you checked' using errcode = '22023';
  end if;

  -- Only what was confirmed is recorded: the number with any confirmation, the name only with "Confirmed".
  v_fields := array(select distinct f from unnest(coalesce(p_fields, '{}')) f where f = any (customer.verify_fields()) order by 1);
  v_fields := case p_outcome
    when 'confirmed' then array(select distinct f from unnest(v_fields || array['name', 'phone']) f where v_phone is not null or f <> 'phone' order by 1)
    when 'partial' then array(select distinct f from unnest(array_remove(v_fields, 'name') || array['phone']) f order by 1)
    else '{}'::text[] end;

  -- A double tap records once.
  select v.id into v_id from customer.verifications v
   where v.client_id = c.id and v.method = v_method and v.verified_by = v_me.id and v.withdrawn_at is null
     and v.phone is not distinct from v_phone and v.outcome = p_outcome and v.fields = v_fields
     and v.note is not distinct from v_note and v.form_template_id is not distinct from p_form_template_id
     and v.verified_at > now() - interval '2 minutes';
  if v_id is null then
    insert into customer.verifications (tenant_id, client_id, phone, outcome, fields, method, verified_by, verified_by_name, note, form_template_id)
    values (c.tenant_id, c.id, v_phone, p_outcome, v_fields, v_method, v_me.id, v_me.employee_name, v_note, p_form_template_id)
    returning id into v_id;
    insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
    values (c.tenant_id, v_me.id, 'customer_verified', 'customer', c.id,
            jsonb_build_object('client_code', c.client_code, 'outcome', p_outcome, 'fields', to_jsonb(v_fields), 'verification_id', v_id,
                               'method', v_method, 'form_template_id', p_form_template_id, 'phone_last_digits', right(v_phone, 4)));
  end if;
  return customer.client_verification_json(c.id);
end $$;
revoke all on function public.customer_verify(uuid, text, text, text[], text, uuid) from public, anon;
grant execute on function public.customer_verify(uuid, text, text, text[], text, uuid) to authenticated, service_role;

-- The customer page names the form a check came from.
do $$
declare body text;
  v_old text := $o$          'source_label', st.label,$o$;
  v_new text := $n$          'source_label', coalesce(st.label, ft.name),$n$;
  v_old2 text := $o$        left join customer.source_tables st on st.source = t.source$o$;
  v_new2 text := $n$        left join customer.source_tables st on st.source = t.source
        left join public.form_templates ft on ft.id = v.form_template_id$n$;
begin
  body := replace(pg_get_functiondef('customer.client_verification_json(uuid)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1
     or (length(body) - length(replace(body, v_old2, ''))) / length(v_old2) <> 1 then
    raise exception '0529: client_verification_json has changed';
  end if;
  execute replace(replace(body, v_old, v_new), v_old2, v_new2);
end $$;

-- ---------------------------------------------------------------------------
-- 2. The box in a form: who holds this number
-- ---------------------------------------------------------------------------
create function public.customer_verify_lookup(p_phone text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid; v_phone text := customer.normalize_phone(p_phone); v_home uuid[];
begin
  perform public.assert_module_enabled('crm');
  if not (public.has_permission('crm.view') and public.has_permission('customers.verify')) then
    raise exception 'You cannot verify customers' using errcode = '42501';
  end if;
  if v_phone is null then return '[]'::jsonb; end if;
  v_tenant := public.current_tenant_id();
  v_home := customer.franchises_in_view('home');
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
        'client_id', k.id, 'client_code', k.client_code, 'name', k.primary_name, 'phone', v_phone,
        'franchise', (select fg.name from public.franchise_groups fg where fg.id = k.franchise_group_id),
        'other_names', (select coalesce(jsonb_agg(n.name order by n.last_seen_at desc), '[]'::jsonb) from (
            select n.name, n.last_seen_at from customer.client_names n
             where n.client_id = k.id and n.name_key is distinct from customer.name_key(k.primary_name)
             order by n.last_seen_at desc limit 5) n),
        'status', k.verify_status,
        'phone_outcome', (select v.outcome from customer.verifications v
                           where v.client_id = k.id and v.phone = v_phone and v.withdrawn_at is null
                           order by (v.method <> 'trusted_source') desc, v.verified_at desc, v.created_at desc limit 1))
        order by (k.franchise_group_id = any (coalesce(v_home, '{}'))) desc, k.last_contacted_at desc nulls last), '[]'::jsonb)
      from customer.client_phones p
      join customer.clients k on k.id = p.client_id
     where p.tenant_id = v_tenant and p.phone = v_phone
       and k.merged_into_client_id is null and k.archived_at is null
       and customer.franchise_visible(k.franchise_group_id));
end $$;
revoke all on function public.customer_verify_lookup(text) from public, anon;
grant execute on function public.customer_verify_lookup(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The tag on other CRM screens
-- ---------------------------------------------------------------------------
create function public.customer_verify_statuses(p_codes text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_tenant uuid;
begin
  perform public.assert_module_enabled('crm');
  if not public.has_permission('crm.view') then raise exception 'Section access denied' using errcode = '42501'; end if;
  if cardinality(p_codes) > 200 then raise exception 'Ask for at most 200 customers' using errcode = '22023'; end if;
  v_tenant := public.current_tenant_id();
  return (
    select coalesce(jsonb_object_agg(c.client_code, c.verify_status), '{}'::jsonb)
      from customer.clients c
     where c.tenant_id = v_tenant and c.client_code = any (array(select upper(btrim(x)) from unnest(coalesce(p_codes, '{}')) x))
       and c.verify_status is not null and customer.franchise_visible(c.franchise_group_id));
end $$;
revoke all on function public.customer_verify_statuses(text[]) from public, anon;
grant execute on function public.customer_verify_statuses(text[]) to authenticated, service_role;
