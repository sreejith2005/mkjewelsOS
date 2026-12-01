-- 0477: employees of MK Jewels are not customers unless they bought.
--
-- Owner, 2026-12-01: "Many times we call people within the organization. I
-- don't want these to be included inside the customer master database unless
-- and until they have bought a jewellery product from us. Go through the
-- personal and work phone numbers in Users and cross-check them with the
-- customer master database."
--
-- * customer.employee_phones holds every employee's personal and official
--   mobile, normalised the same way as customer numbers. A trigger on
--   public.user_profiles keeps it current: adding, editing or deleting a user,
--   or marking them "left", updates it and re-checks the customers with those
--   numbers. Employees marked "left" are not listed: a former employee can be
--   a real customer.
-- * A customer any of whose numbers is an employee's gets the data problem
--   "employee" unless they are a client (segment buyer). Like every data
--   problem they leave the main list and the Clients / Leads counts, are found
--   by search and under Filters -> Data problems, and can be moved back with
--   "Move to main list" (0452).
-- * Every such customer, buyer or not, carries the "Employee" tag, and the
--   Customer table gains the yes/no column "Employee of MK Jewels".

create table customer.employee_phones (
  tenant_id uuid not null references public.tenants(id),
  phone text not null check (phone ~ '^[1-9][0-9]{7,14}$'),
  user_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  kind text not null check (kind in ('personal', 'official')),
  primary key (tenant_id, phone, user_profile_id, kind)
);
comment on table customer.employee_phones is 'Migration 0477: every current employee''s personal and official mobile (customer.normalize_phone), kept by a trigger on public.user_profiles. Customers with one of these numbers are employees.';
create index employee_phones_user_idx on customer.employee_phones (user_profile_id);
alter table customer.employee_phones enable row level security;
revoke all on customer.employee_phones from public, anon, authenticated;
grant all on customer.employee_phones to service_role;

-- True when one of the customer's numbers belongs to an employee.
create function customer.is_employee(p_client_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from customer.client_phones p
                   join customer.employee_phones e on e.tenant_id = p.tenant_id and e.phone = p.phone
                  where p.client_id = p_client_id);
$$;
revoke all on function customer.is_employee(uuid) from public, anon, authenticated;

-- The data problems, as in 0461, plus "employee" for a non-buyer.
create or replace function customer.client_data_problems(p_client_id uuid) returns text[]
language sql stable set search_path = '' as $$
  with c as (select * from customer.clients where id = p_client_id),
  reasons as (select value, observed_at from customer.client_field_values where client_id = p_client_id and field_key = 'wrong_number_reason'),
  calls as (select outcome, non_contact_reason, successful, occurred_at from customer.interactions where client_id = p_client_id and archived_at is null),
  a as (select upper(btrim(customer.current_answer(p_client_id, 'data_status'))) as data_status,
               upper(customer.current_answer(p_client_id, 'contact_type')) as contact_type),
  marked as (select greatest(
               (select max(observed_at) from reasons),
               (select max(occurred_at) from calls where non_contact_reason ~* '(incorrect|wrong)\s+(number|no)' or outcome ~* 'wrong\s+(number|no)')) as at),
  ok as (select (c.last_purchase_at is not null and c.last_purchase_at > coalesce(m.at, '-infinity'))
             or exists (select 1 from calls where successful and occurred_at > coalesce(m.at, '-infinity')
                          and coalesce(outcome, '') !~* '(wrong|incorrect|invalid|not exist|galat)'
                          and coalesce(non_contact_reason, '') !~* '(wrong|incorrect|invalid|not exist)') as reached
           from c, marked m),
  n as (select
          exists (select 1 from reasons where value ~* '^invalid number \(\d+ digits\)')
            or (not exists (select 1 from customer.client_phones p where p.client_id = p_client_id)
                and exists (select 1 from customer.client_identifiers i where i.client_id = p_client_id and i.id_type = 'unverified_phone')) as invalid,
          exists (select 1 from reasons where value !~* '^invalid number \(\d+ digits\)'
                    and value ~* '((not|n''t)\s+exists?|invalid)') as not_exist,
          exists (select 1 from reasons where value ~* '(wrong|incorrect|galat)'
                    or (value !~* '^invalid number \(\d+ digits\)' and value !~* '((not|n''t)\s+exists?|invalid)'))
            or exists (select 1 from calls where non_contact_reason ~* '^\s*(incorrect|wrong)\s+(number|no)' or outcome ~* '^\s*wrong\s+(number|no)\.?\s*$') as wrong)
  select array_remove(array[
    case when n.invalid and not ok.reached then 'invalid_number' end,
    case when n.not_exist and not ok.reached then 'number_not_exist' end,
    case when n.wrong and not ok.reached then 'wrong_number' end,
    case when a.data_status = 'WRONG DATA' then 'wrong_data' end,
    case when a.data_status = 'STAFF' then 'staff' end,
    case when a.contact_type like 'NON-CLIENT%' then 'not_customer' end,
    -- Owner, 2026-12-01: an employee is not a customer unless they bought.
    case when c.segment is distinct from 'buyer' and customer.is_employee(p_client_id) then 'employee' end
  ], null)
  from n, ok, a, c;
$$;
revoke all on function customer.client_data_problems(uuid) from public, anon, authenticated;
comment on column customer.clients.data_problems is 'Bad-data keys (migrations 0451, 0477): invalid_number, number_not_exist, wrong_number, wrong_data, staff, not_customer, employee.';

-- The "Employee" tag, for buyers too.
do $$
declare body text; v_old text := $o$    case when upper(btrim(a.data_status)) = 'STAFF' then 'staff' end,$o$;
begin
  body := replace(pg_get_functiondef('customer.client_tags(uuid)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then
    raise exception '0477: client_tags has changed; expected one staff line';
  end if;
  execute replace(body, v_old, v_old || E'\n    case when customer.is_employee(c.id) then ''employee'' end,');
end $$;

-- The Customer table column.
insert into customer.field_catalog (key, label, card, data_type, kind, expr, sort_order, sortable) values
  ('employee', 'Employee of MK Jewels', 'Customer', 'boolean', 'computed', 'customer.is_employee(c.id)', 18, true);

-- Re-check the data problems of the customers holding the given numbers.
create function customer.recheck_customers_with_phones(p_tenant uuid, p_phones text[]) returns integer
language plpgsql set search_path = '' as $$
declare v_count integer;
begin
  if p_phones is null or cardinality(p_phones) = 0 then return 0; end if;
  with targets as (
    select distinct cl.id from customer.client_phones p
      join customer.clients cl on cl.id = p.client_id and cl.merged_into_client_id is null
     where p.tenant_id = p_tenant and p.phone = any (p_phones))
  update customer.clients c set data_problems = customer.client_data_problems(c.id)
    from targets t
   where c.id = t.id and c.data_problems is distinct from customer.client_data_problems(c.id);
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function customer.recheck_customers_with_phones(uuid, text[]) from public, anon, authenticated;

-- Keep the list current when Users changes.
create function customer.user_profiles_employee_phones() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_old text[] := '{}'; v_new text[] := '{}'; v_id uuid; v_tenant uuid;
begin
  v_id := coalesce(new.id, old.id);
  v_tenant := coalesce(new.tenant_id, old.tenant_id);
  -- The numbers before the change come from the old row: on delete the list rows are already gone.
  if tg_op <> 'INSERT' then
    v_old := array_remove(array[customer.normalize_phone(old.personal_mobile), customer.normalize_phone(old.official_mobile)], null);
  end if;
  if tg_op <> 'DELETE' then
    delete from customer.employee_phones where user_profile_id = v_id;
    if new.account_status is distinct from 'left' then
      insert into customer.employee_phones (tenant_id, phone, user_profile_id, kind)
      select new.tenant_id, x.phone, new.id, x.kind
        from (values (customer.normalize_phone(new.personal_mobile), 'personal'),
                     (customer.normalize_phone(new.official_mobile), 'official')) as x(phone, kind)
       where x.phone is not null
      on conflict do nothing;
    end if;
    select coalesce(array_agg(phone), '{}') into v_new from customer.employee_phones where user_profile_id = v_id;
  end if;
  if tg_op <> 'UPDATE' or v_old is distinct from v_new
     or old.account_status is distinct from new.account_status or old.tenant_id is distinct from new.tenant_id then
    perform customer.recheck_customers_with_phones(v_tenant, array(select unnest(v_old) union select unnest(v_new)));
    if tg_op = 'UPDATE' and old.tenant_id is distinct from new.tenant_id then
      perform customer.recheck_customers_with_phones(old.tenant_id, v_old);
    end if;
  end if;
  return null;
end $$;
revoke all on function customer.user_profiles_employee_phones() from public, anon, authenticated;

create trigger user_profiles_employee_phones
  after insert or update of personal_mobile, official_mobile, account_status, tenant_id or delete on public.user_profiles
  for each row execute function customer.user_profiles_employee_phones();

-- Once: every current employee, then their customers.
insert into customer.employee_phones (tenant_id, phone, user_profile_id, kind)
select u.tenant_id, x.phone, u.id, x.kind
  from public.user_profiles u
  cross join lateral (values (customer.normalize_phone(u.personal_mobile), 'personal'),
                             (customer.normalize_phone(u.official_mobile), 'official')) as x(phone, kind)
 where u.account_status is distinct from 'left' and x.phone is not null
on conflict do nothing;

do $$
declare t record; n integer := 0;
begin
  for t in select tenant_id, array_agg(distinct phone) as phones from customer.employee_phones group by 1 loop
    n := n + customer.recheck_customers_with_phones(t.tenant_id, t.phones);
  end loop;
  raise notice '0477: % customers are employees and not clients', n;
end $$;

-- Yes/no filters in the Customer table (0454) wrote the boolean as "t", which
-- Postgres reads as a column name, so every yes/no filter failed. Found while
-- testing the "Employee of MK Jewels" filter.
do $$
declare body text;
  v_old text := $o$return format('coalesce(%s, false) = %s', v_e, v_op = 'is_true');$o$;
  v_new text := $n$return format('coalesce(%s, false) = %s', v_e, case when v_op = 'is_true' then 'true' else 'false' end);$n$;
begin
  body := replace(pg_get_functiondef('customer.table_condition(jsonb,integer)'::regprocedure), E'\r', '');
  if (length(body) - length(replace(body, v_old, ''))) / length(v_old) <> 1 then
    raise exception '0477: table_condition has changed; expected one yes/no line';
  end if;
  execute replace(body, v_old, v_new);
end $$;
