-- 0533: CRM V2, phase 2 (owner, 2026-12-10). See docs/architecture/crm-v2.md.
--
-- Client 360 tabs and the first CRM V2 actions, over the one customer master:
--
--   public.crm_v2_client_tab(code, tab, offset, limit)   one tab of a customer:
--       visits      store and exhibition visits (bought or not)
--       purchases   completed purchases
--       orders      orders placed (purpose order, or a product marked ordered),
--                   kept apart from purchases: an order is not a purchase
--       enquiries   enquiries (Instagram, website, ...) with their stage
--       forms_fms   contacts that came with a form or from an FMS process
--       follow_ups  every follow-up, open first
--       appointments
--       family      household members, who referred them, whom they referred
--       remarks     remarks staff added in CRM V2
--   public.crm_v2_create_follow_up(code, kind, due_at, reason, assigned_to)
--   public.crm_v2_close_follow_up(follow_up_code, status, note)   done / cancelled
--   public.crm_v2_add_remark(code, body, important)
--   public.crm_v2_withdraw_remark(remark_id, reason)
--
-- Reads need the CRM section, crm.view and crm.version_two, like 0532. Writes
-- need the same, check the customer is visible to the person, and write their
-- audit_logs row in the same transaction. Remarks are a new table that only
-- these functions touch (RLS on, no grants); a withdrawn remark is kept.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Remarks
-- ---------------------------------------------------------------------------
create table customer.client_remarks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  client_id uuid not null references customer.clients(id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 1000),
  important boolean not null default false,
  created_by uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  withdrawn_by uuid references public.user_profiles(id) on delete set null,
  withdraw_reason text check (withdraw_reason is null or length(withdraw_reason) <= 500)
);
create index client_remarks_client_idx on customer.client_remarks (client_id, created_at desc) where withdrawn_at is null;
alter table customer.client_remarks enable row level security;
revoke all on customer.client_remarks from public, anon, authenticated;

-- A customer and the records merged into it (merges move interactions and
-- follow-ups; remarks are read across instead, so the merge code stays as it is).
create function public.crm_v2_client_ids(p_client uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select array_agg(id) from customer.clients where id = p_client or merged_into_client_id = p_client;
$$;
revoke all on function public.crm_v2_client_ids(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tabs
-- ---------------------------------------------------------------------------
create function public.crm_v2_contact_json(i customer.interactions) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'interaction_code', i.interaction_code, 'occurred_at', i.occurred_at,
    'date_given', not exists (select 1 from customer.ingest_rows r where r.id = i.source_row and r.received_at = i.occurred_at),
    'channel', i.channel, 'purpose', i.purpose, 'outcome', i.outcome, 'result', i.result, 'notes', i.notes,
    'branch', coalesce((select b.name from public.branches b where b.id = i.branch_id), i.store_name),
    'staff', coalesce((select u.employee_name from public.user_profiles u where u.id = i.staff_user_id), i.staff_name),
    'source_label', coalesce((select so.label from customer.sources so where so.source = i.source), i.source),
    'process_name', i.process_name, 'fms_stage', i.fms_stage, 'has_interaction_form', i.has_interaction_form,
    'bought', i.purpose = 'purchase' or i.channel = 'software'
              or exists (select 1 from customer.interaction_products p where p.interaction_id = i.id and p.interest = 'bought'),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('code', p.product_code, 'category', p.product_category, 'interest', p.interest)
                                           order by p.created_at), '[]'::jsonb)
                   from customer.interaction_products p where p.interaction_id = i.id));
$$;
revoke all on function public.crm_v2_contact_json(customer.interactions) from public, anon, authenticated, service_role;

create function public.crm_v2_client_tab(p_client_code text, p_tab text, p_offset integer default 0, p_limit integer default 30)
returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '15s' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  k customer.clients;
  v_ids uuid[];
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_me public.user_profiles;
  v_total bigint;
  v_rows jsonb;
begin
  if p_tab is null or p_tab not in ('visits', 'purchases', 'orders', 'enquiries', 'forms_fms', 'follow_ups', 'appointments', 'family', 'remarks') then
    raise exception 'Unknown tab' using errcode = '22023';
  end if;
  k := public.crm_v2_client_by_code(v_tenant, p_client_code);
  if k.merged_into_client_id is not null then
    return jsonb_build_object('merged_into', (select m.client_code from customer.clients m where m.id = k.merged_into_client_id));
  end if;

  if p_tab in ('visits', 'purchases', 'orders', 'forms_fms') then
    with picked as (
      select i.* from customer.interactions i
       where i.client_id = k.id and i.tenant_id = v_tenant and i.archived_at is null
         and case p_tab
               when 'visits' then i.channel in ('walk_in', 'exhibition')
               when 'purchases' then customer.interaction_kind(i.channel, i.purpose) = 'purchase'
               when 'orders' then customer.interaction_kind(i.channel, i.purpose) <> 'purchase'
                                  and (i.purpose = 'order' or exists (select 1 from customer.interaction_products p where p.interaction_id = i.id and p.interest = 'ordered'))
               else i.has_interaction_form or i.fms_instance_id is not null or nullif(i.process_name, '') is not null or nullif(i.fms_stage, '') is not null
             end)
    select (select count(*) from picked),
           (select coalesce(jsonb_agg(public.crm_v2_contact_json(x) order by x.occurred_at desc, x.created_at desc), '[]'::jsonb)
              from (select * from picked order by occurred_at desc, created_at desc offset v_offset limit v_limit) x)
      into v_total, v_rows;

  elsif p_tab = 'enquiries' then
    select count(*) into v_total from customer.enquiries e where e.client_id = k.id and e.archived_at is null;
    select coalesce(jsonb_agg(jsonb_build_object(
        'enquiry_code', e.enquiry_code, 'received_at', e.received_at,
        'source_label', coalesce((select so.label from customer.sources so where so.source = e.source), e.source),
        'channel', e.channel, 'lead_source', e.lead_source, 'product_number', e.product_number,
        'current_stage', e.current_stage, 'current_status', e.current_status, 'outcome', e.outcome,
        'next_stage', e.next_stage, 'next_due_at', e.next_due_at, 'next_doer_name', e.next_doer_name,
        'step_count', e.step_count, 'closed_at', e.closed_at, 'last_activity_at', e.last_activity_at)
        order by e.received_at desc nulls last, e.created_at desc), '[]'::jsonb)
      into v_rows
      from (select * from customer.enquiries e where e.client_id = k.id and e.archived_at is null
             order by e.received_at desc nulls last, e.created_at desc offset v_offset limit v_limit) e;

  elsif p_tab = 'follow_ups' then
    select count(*) into v_total from customer.follow_ups f where f.client_id = k.id;
    select coalesce(jsonb_agg(jsonb_build_object(
        'code', f.follow_up_code, 'kind', f.kind, 'due_at', f.due_at, 'status', f.status, 'reason', f.reason,
        'assigned_to', u.employee_name, 'overdue', f.status = 'pending' and f.due_at < now(),
        'origin_interaction_code', (select i.interaction_code from customer.interactions i where i.id = f.origin_interaction_id),
        'closed_at', f.closed_at, 'created_at', f.created_at)
        order by (f.status = 'pending') desc, case when f.status = 'pending' then f.due_at end asc, f.due_at desc), '[]'::jsonb)
      into v_rows
      from (select * from customer.follow_ups f where f.client_id = k.id
             order by (f.status = 'pending') desc, case when f.status = 'pending' then f.due_at end asc, f.due_at desc
             offset v_offset limit v_limit) f
      left join public.user_profiles u on u.id = f.assigned_to_user_id;

  elsif p_tab = 'appointments' then
    select count(*) into v_total from customer.appointments a where a.client_id = k.id;
    select coalesce(jsonb_agg(jsonb_build_object(
        'code', a.appointment_code, 'type', a.type, 'scheduled_at', a.scheduled_at, 'status', a.status,
        'branch', (select b.name from public.branches b where b.id = a.branch_id))
        order by a.scheduled_at desc), '[]'::jsonb)
      into v_rows
      from (select * from customer.appointments a where a.client_id = k.id order by a.scheduled_at desc offset v_offset limit v_limit) a;

  elsif p_tab = 'family' then
    v_total := null;
    v_rows := jsonb_build_object(
      'household', (select jsonb_build_object('household_code', h.household_code, 'members', (
                        select coalesce(jsonb_agg(jsonb_build_object('client_code', m.client_code, 'name', m.primary_name, 'is_main', m.id = h.main_client_id, 'is_this', m.id = k.id)
                                                  order by (m.id = h.main_client_id) desc, m.primary_name), '[]'::jsonb)
                          from customer.clients m
                         where m.household_id = h.id and m.merged_into_client_id is null and m.archived_at is null
                           and customer.franchise_visible(m.franchise_group_id)))
                      from customer.households h where h.id = k.household_id),
      'referred_by', (select jsonb_build_object('client_code', g.client_code, 'name', g.primary_name, 'relation', k.referral_relation)
                        from customer.clients g where g.id = k.referred_by_client_id and customer.franchise_visible(g.franchise_group_id)),
      'referred_by_entries', (select coalesce(jsonb_agg(jsonb_build_object(
                                  'name', coalesce(g.primary_name, r.giver_name_captured), 'client_code', g.client_code, 'created_at', r.created_at)
                                  order by r.created_at desc), '[]'::jsonb)
                                from customer.referrals r left join customer.clients g on g.id = r.giver_client_id
                               where r.referral_client_id = k.id),
      'referrals_given', (select coalesce(jsonb_agg(jsonb_build_object(
                              'name', coalesce(c.primary_name, r.referral_name_captured), 'client_code', c.client_code,
                              'phone', r.referral_phone, 'created_at', r.created_at,
                              'branch', (select b.name from public.branches b where b.id = r.branch_id))
                              order by r.created_at desc), '[]'::jsonb)
                            from customer.referrals r left join customer.clients c on c.id = r.referral_client_id
                           where r.giver_client_id = k.id));

  else -- remarks
    v_me := public.current_profile();
    v_ids := public.crm_v2_client_ids(k.id);
    select count(*) into v_total from customer.client_remarks r where r.client_id = any (v_ids) and r.withdrawn_at is null;
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'body', r.body, 'important', r.important, 'created_at', r.created_at, 'created_by', u.employee_name,
        'can_withdraw', r.created_by = v_me.id or public.has_permission('crm.manage_queue'))
        order by r.important desc, r.created_at desc), '[]'::jsonb)
      into v_rows
      from (select * from customer.client_remarks r where r.client_id = any (v_ids) and r.withdrawn_at is null
             order by r.important desc, r.created_at desc offset v_offset limit v_limit) r
      left join public.user_profiles u on u.id = r.created_by;
  end if;

  return jsonb_build_object('tab', p_tab, 'total', v_total, 'rows', v_rows);
end $$;
revoke all on function public.crm_v2_client_tab(text, text, integer, integer) from public, anon;
grant execute on function public.crm_v2_client_tab(text, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Writes
-- ---------------------------------------------------------------------------
-- The visible, unmerged customer a write is for, locked.
create function public.crm_v2_client_for_write(p_tenant uuid, p_client_code text) returns customer.clients
language plpgsql volatile security definer set search_path = '' as $$
declare v customer.clients;
begin
  select * into v from customer.clients k
   where k.tenant_id = p_tenant and k.client_code = upper(btrim(coalesce(p_client_code, '')))
     and customer.franchise_visible(k.franchise_group_id)
   for update;
  if v.id is null then raise exception 'Client not found' using errcode = 'P0002'; end if;
  if v.merged_into_client_id is not null then raise exception 'This customer was joined into another; open that one' using errcode = '22023'; end if;
  return v;
end $$;
revoke all on function public.crm_v2_client_for_write(uuid, text) from public, anon, authenticated, service_role;

create function public.crm_v2_create_follow_up(p_client_code text, p_kind text, p_due_at timestamptz, p_reason text default null, p_assigned_to uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_me public.user_profiles := public.current_profile();
  k customer.clients;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_assignee uuid := p_assigned_to;
  v_id uuid;
  f customer.follow_ups;
begin
  k := public.crm_v2_client_for_write(v_tenant, p_client_code);
  if p_kind is null or p_kind not in ('hot', 'cold', 'three_month', 'call_later', 'retry', 'no_show', 'not_bought', 'other') then
    raise exception 'Choose the kind of follow-up' using errcode = '22023';
  end if;
  if p_due_at is null or p_due_at < now() - interval '1 day' or p_due_at > now() + interval '2 years' then
    raise exception 'Choose a follow-up date from today up to two years ahead' using errcode = '22023';
  end if;
  if v_reason is null then raise exception 'Say what the follow-up is for' using errcode = '22023'; end if;
  if length(v_reason) > 500 then raise exception 'Keep the reason under 500 characters' using errcode = '22023'; end if;
  if v_assignee is null then v_assignee := v_me.id; end if;
  if not exists (select 1 from public.user_profiles u where u.id = v_assignee and u.tenant_id = v_tenant
                   and u.account_status = 'active') then
    raise exception 'Choose an active employee for the follow-up' using errcode = '22023';
  end if;

  v_id := customer.create_follow_up(k.id, p_kind, p_due_at, null, v_assignee, v_reason);
  select * into f from customer.follow_ups where id = v_id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_tenant, v_me.id, 'crm_v2_follow_up_created', 'customer', k.id,
          jsonb_build_object('client_code', k.client_code, 'follow_up_code', f.follow_up_code, 'kind', f.kind, 'due_at', f.due_at,
                             'assigned_to', f.assigned_to_user_id));
  return jsonb_build_object('code', f.follow_up_code, 'kind', f.kind, 'due_at', f.due_at, 'status', f.status, 'reason', f.reason,
    'assigned_to', (select u.employee_name from public.user_profiles u where u.id = f.assigned_to_user_id));
end $$;
revoke all on function public.crm_v2_create_follow_up(text, text, timestamptz, text, uuid) from public, anon;
grant execute on function public.crm_v2_create_follow_up(text, text, timestamptz, text, uuid) to authenticated;

create function public.crm_v2_close_follow_up(p_follow_up_code text, p_status text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_me public.user_profiles := public.current_profile();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  f customer.follow_ups;
  k customer.clients;
begin
  if p_status is null or p_status not in ('done', 'cancelled') then raise exception 'Choose done or cancelled' using errcode = '22023'; end if;
  if length(v_note) > 500 then raise exception 'Keep the note under 500 characters' using errcode = '22023'; end if;
  select * into f from customer.follow_ups where tenant_id = v_tenant and follow_up_code = upper(btrim(coalesce(p_follow_up_code, ''))) for update;
  if f.id is null then raise exception 'Follow-up not found' using errcode = 'P0002'; end if;
  select * into k from customer.clients where id = f.client_id;
  if not customer.franchise_visible(k.franchise_group_id) then raise exception 'Follow-up not found' using errcode = 'P0002'; end if;
  if f.status <> 'pending' then raise exception 'This follow-up is already closed' using errcode = '22023'; end if;
  update customer.follow_ups set status = p_status, closed_at = now(), updated_at = now() where id = f.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (v_tenant, v_me.id, 'crm_v2_follow_up_closed', 'customer', k.id,
          jsonb_build_object('follow_up_code', f.follow_up_code, 'status', f.status),
          jsonb_build_object('client_code', k.client_code, 'status', p_status, 'note', v_note));
  return jsonb_build_object('code', f.follow_up_code, 'status', p_status);
end $$;
revoke all on function public.crm_v2_close_follow_up(text, text, text) from public, anon;
grant execute on function public.crm_v2_close_follow_up(text, text, text) to authenticated;

create function public.crm_v2_add_remark(p_client_code text, p_body text, p_important boolean default false)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_me public.user_profiles := public.current_profile();
  v_body text := btrim(coalesce(p_body, ''));
  k customer.clients;
  r customer.client_remarks;
begin
  k := public.crm_v2_client_for_write(v_tenant, p_client_code);
  if v_body = '' then raise exception 'Write the remark' using errcode = '22023'; end if;
  if length(v_body) > 1000 then raise exception 'Keep the remark under 1,000 characters' using errcode = '22023'; end if;
  insert into customer.client_remarks (tenant_id, client_id, body, important, created_by)
  values (v_tenant, k.id, v_body, coalesce(p_important, false), v_me.id)
  returning * into r;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, new_value)
  values (v_tenant, v_me.id, 'crm_v2_remark_added', 'customer', k.id,
          jsonb_build_object('client_code', k.client_code, 'remark_id', r.id, 'important', r.important, 'length', length(r.body)));
  return jsonb_build_object('id', r.id, 'body', r.body, 'important', r.important, 'created_at', r.created_at,
                            'created_by', v_me.employee_name, 'can_withdraw', true);
end $$;
revoke all on function public.crm_v2_add_remark(text, text, boolean) from public, anon;
grant execute on function public.crm_v2_add_remark(text, text, boolean) to authenticated;

create function public.crm_v2_withdraw_remark(p_remark_id uuid, p_reason text default null)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_tenant uuid := public.crm_v2_assert_access();
  v_me public.user_profiles := public.current_profile();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  r customer.client_remarks;
  k customer.clients;
begin
  if length(v_reason) > 500 then raise exception 'Keep the reason under 500 characters' using errcode = '22023'; end if;
  select * into r from customer.client_remarks where id = p_remark_id and tenant_id = v_tenant for update;
  if r.id is null or r.withdrawn_at is not null then raise exception 'Remark not found' using errcode = 'P0002'; end if;
  select * into k from customer.clients where id = r.client_id;
  if not customer.franchise_visible(k.franchise_group_id) then raise exception 'Remark not found' using errcode = 'P0002'; end if;
  if not (r.created_by = v_me.id or public.has_permission('crm.manage_queue')) then
    raise exception 'Only the person who wrote it, or a CRM manager, can withdraw a remark' using errcode = '42501';
  end if;
  update customer.client_remarks set withdrawn_at = now(), withdrawn_by = v_me.id, withdraw_reason = v_reason where id = r.id;
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
  values (v_tenant, v_me.id, 'crm_v2_remark_withdrawn', 'customer', k.id,
          jsonb_build_object('remark_id', r.id, 'by', r.created_by), jsonb_build_object('client_code', k.client_code, 'reason', v_reason));
end $$;
revoke all on function public.crm_v2_withdraw_remark(uuid, text) from public, anon;
grant execute on function public.crm_v2_withdraw_remark(uuid, text) to authenticated;

notify pgrst, 'reload schema';
