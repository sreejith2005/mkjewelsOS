-- 0561 Customer numbers: who sees them (owner, 2026-12-15).
--
-- * CRM staff and salespeople (role staff) see customers' full numbers and
--   sensitive fields, and may search the main client database from CRM V2,
--   like Super Admin, Admin and Manager. Anyone else gets them only when the
--   owner grants them in Settings > Permission Management (role, department,
--   designation or person), and a grant or deny there wins as before.
-- * "Show number" (reveal for 30 seconds, 0557) is removed: access is simply
--   on or off per person. The permission customers.reveal_phone, its grants
--   and the customer_reveal_phone function go; past reveals stay in
--   customer.phone_reveals as history.
-- * Add walk-in for someone found with a masked number now needs full-number
--   access; others type the customer's full number (the customer is present).

set search_path = '';

-- permission-catalog:begin
insert into public.permission_catalog (key, kind, page_id, default_roles, sort_order) values
('customers.view_sensitive', 'action', null, '{super_admin,admin,manager,crm,staff}', 1400),
('customers.view_full_phone', 'action', null, '{super_admin,admin,manager,crm,staff}', 1416),
('customers.lookup_main', 'action', null, '{super_admin,admin,manager,crm,staff}', 1418)
on conflict (key) do update set default_roles = excluded.default_roles;
-- permission-catalog:end

-- Removing the reveal permission removes its role, department, designation and person settings with it.
-- permission-catalog:removed customers.reveal_phone
delete from public.permission_catalog where key = 'customers.reveal_phone';
drop function public.customer_reveal_phone(text);

create or replace function customer.unmask_walkin_request(p_request jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c customer.clients_all;
begin
  if not customer.is_masked(p_request ->> 'phone') then return p_request; end if;
  c := customer.client_by_code(p_request ->> 'client_code');
  if c.id is null or not customer.phone_full_allowed()
     or (c.book <> 'v2' and customer.integration_mode() <> 'linked') then
    raise exception 'Type the client''s full mobile number' using errcode = '22023';
  end if;
  return p_request || jsonb_build_object('phone', customer.unmask_for_client(c.id, p_request ->> 'phone'));
end $$;

create or replace function customer.mask_exempt() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'crm_walkin_entry', 'crm_walkin_save_draft', 'crm_walkin_submit', 'crm_walkin_take_over',
    'customer_dup_ai_start', 'customer_dup_ai_finish',
    'customer_std_ai_start', 'customer_std_ai_finish', 'customer_std_ai_edit', 'customer_std_ai_review',
    'customer_std_ai_auto', 'customer_std_ai_progress', 'customer_std_ai_suggestions', 'customer_std_ai_suggestion_ids'];
$$;

notify pgrst, 'reload schema';
