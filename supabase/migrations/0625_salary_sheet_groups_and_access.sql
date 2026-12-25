-- 0625: The company's salary sheet, PF / PT / ESIC groups, and who may see salary (owner 2026-12-25).
--
--  * One amount per person: the monthly gross, by days or by hours. The rate per day and per hour is worked out.
--    Part A is what is paid by cheque (all of it unless set lower), Part B the rest. Deductions are on Part A only.
--  * A pay group holds the PF, PT and ESIC rules; people are put into one group.
--  * Salary amounts have their own access list, apart from Permission management: Directors, and the people, departments and
--    designations on the list. Until a salary master is chosen the Super Admins look after the list; from then on a Super
--    Admin sees no salary but their own unless they are on it. Everyone sees their own published slips.
--  * Pay moves out of attendance.people and out of the general audit log, which Super Admins read, into tables of its own.
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0625: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------------------------------------------
create table attendance.pay_groups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  basic_percent numeric(5,2) not null default 50 check (basic_percent between 0 and 100),
  pf_percent numeric(5,2) not null default 0 check (pf_percent between 0 and 100),
  pf_cap numeric(12,2) check (pf_cap > 0),
  pt_amount numeric(10,2) not null default 0 check (pt_amount between 0 and 100000),
  pt_february numeric(10,2) not null default 0 check (pt_february between 0 and 100000),
  esic_percent numeric(5,2) not null default 0 check (esic_percent between 0 and 100),
  esic_limit numeric(12,2) check (esic_limit > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id),
  removed_at timestamptz
);
create index pay_groups_tenant_idx on attendance.pay_groups (tenant_id) where removed_at is null;

create table attendance.pay (
  user_profile_id uuid primary key references public.user_profiles (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id),
  unit text not null default 'days' check (unit in ('days', 'hours')),
  monthly_gross numeric(12,2) check (monthly_gross between 0 and 100000000),
  cheque_amount numeric(12,2) check (cheque_amount >= 0),
  joined_on date,
  group_id uuid references attendance.pay_groups (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id),
  check (cheque_amount is null or cheque_amount <= coalesce(monthly_gross, 0))
);
comment on column attendance.pay.cheque_amount is 'Part A of the monthly gross; null means all of it.';
create index pay_group_idx on attendance.pay (group_id);

create table attendance.pay_adjustments (
  user_profile_id uuid not null references public.user_profiles (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  tenant_id uuid not null references public.tenants (id),
  arrears_a numeric(12,2) not null default 0, arrears_b numeric(12,2) not null default 0,
  voucher_a numeric(12,2) not null default 0, voucher_b numeric(12,2) not null default 0,
  ot_a numeric(12,2) not null default 0, ot_b numeric(12,2) not null default 0,
  balance_a numeric(12,2) not null default 0, balance_b numeric(12,2) not null default 0,
  other_deduction numeric(12,2) not null default 0 check (other_deduction >= 0),
  note text check (char_length(note) <= 300),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id),
  primary key (user_profile_id, month)
);

create table attendance.pay_settings (
  tenant_id uuid primary key references public.tenants (id),
  leave_credit numeric(4,2) not null default 1 check (leave_credit between 0 and 10),
  leave_credit_part_b boolean not null default true,
  late_count integer not null default 0 check (late_count between 0 and 31),
  late_days numeric(4,2) not null default 0.5 check (late_days between 0 and 5),
  letterhead jsonb not null default '{}',
  directors boolean not null default true,
  directors_change boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.user_profiles (id)
);
comment on column attendance.pay_settings.late_count is 'Every so many late days cost late_days; 0 never.';

create table attendance.salary_access (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  user_profile_id uuid references public.user_profiles (id) on delete cascade,
  department_id uuid references public.departments (id),
  designation_id uuid references public.dropdown_masters (id),
  branch_id uuid references public.branches (id),
  can_change boolean not null default false,
  is_master boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid references public.user_profiles (id),
  check (num_nonnulls(user_profile_id, department_id, designation_id) = 1),
  check (not is_master or (user_profile_id is not null and can_change and branch_id is null))
);
create unique index salary_access_one_idx on attendance.salary_access (tenant_id, coalesce(user_profile_id, department_id, designation_id), coalesce(branch_id, '00000000-0000-0000-0000-000000000000'));

create table attendance.salary_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  at timestamptz not null default now(),
  actor_id uuid references public.user_profiles (id) on delete set null,
  person_id uuid references public.user_profiles (id) on delete cascade,
  action text not null,
  old_value jsonb,
  new_value jsonb
);
create index salary_log_person_idx on attendance.salary_log (person_id, at desc);
create index salary_log_tenant_idx on attendance.salary_log (tenant_id, at desc);

alter table attendance.pay_groups enable row level security;
alter table attendance.pay enable row level security;
alter table attendance.pay_adjustments enable row level security;
alter table attendance.pay_settings enable row level security;
alter table attendance.salary_access enable row level security;
alter table attendance.salary_log enable row level security;
revoke all on attendance.pay_groups, attendance.pay, attendance.pay_adjustments, attendance.pay_settings, attendance.salary_access, attendance.salary_log from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. What is there already
-- ---------------------------------------------------------------------------------------------------------------
-- The sheet divides by 30, as the company's own one does.
alter table attendance.settings alter column month_days set default 'fixed_30';
update attendance.settings set month_days = 'fixed_30', version = version + 1 where month_days = 'calendar';
select pg_temp.swap('attendance.settings_for(uuid)', '''12:00'', ''calendar'', true', '''12:00'', ''fixed_30'', true');

-- A rate per day or hour becomes the monthly amount it stands for.
insert into attendance.pay (user_profile_id, tenant_id, unit, monthly_gross, updated_at, updated_by)
select p.user_profile_id, p.tenant_id, case when p.pay_basis = 'hourly' then 'hours' else 'days' end,
  round(p.pay_rate * case p.pay_basis when 'daily' then 30 when 'hourly' then 30 * (attendance.settings_for(p.tenant_id)).full_day_minutes / 60.0 else 1 end, 2), p.updated_at, p.updated_by
  from attendance.people p where p.pay_basis is not null;

insert into attendance.pay_settings (tenant_id, letterhead)
select t.id, case when exists (select 1 from public.branches b where b.tenant_id = t.id and upper(btrim(b.name)) = 'BANDRA') then jsonb_build_object(
    'company', 'M. K. Sons Fine Jewels Ltd.', 'cin', 'U27310MH2012FLC225971', 'address', '1&2, A.N. Chambers, Turner Road, Bandra West, Mumbai : 400 050',
    'phone', '9297555000 / 666000', 'email', 'contactus@mkjewels.in', 'website', 'www.mkjewels.in', 'instagram', 'mkjewels_india', 'facebook', 'MKJewels99') else '{}'::jsonb end
  from public.tenants t;

-- Whoever could run salary until now, other than Super Admins, keeps it as a name on the list.
insert into attendance.salary_access (tenant_id, user_profile_id, can_change)
select u.tenant_id, u.id, true from public.user_profiles u left join public.user_access_profiles x on x.user_profile_id = u.id
 where u.removed_at is null and u.account_status = 'active' and coalesce(x.dashboard_authority, u.user_role) <> 'super_admin' and u.user_role <> 'super_admin'
   and public.permission_effective_for(u.id, 'attendance.payroll');

-- Amounts recorded in the general audit log move to the salary history.
insert into attendance.salary_log (tenant_id, at, actor_id, person_id, action, old_value, new_value)
select l.tenant_id, l.created_at, (select id from public.user_profiles where id = l.actor_user_id), l.record_id, 'pay_changed',
  nullif(jsonb_strip_nulls(jsonb_build_object('basis', l.old_value -> 'pay_basis', 'rate', l.old_value -> 'pay_rate')), '{}'), nullif(jsonb_strip_nulls(jsonb_build_object('basis', l.new_value -> 'pay_basis', 'rate', l.new_value -> 'pay_rate')), '{}')
  from public.audit_logs l where l.module = 'attendance' and l.action = 'attendance_person_saved' and exists (select 1 from public.user_profiles u where u.id = l.record_id)
   and (l.old_value ->> 'pay_rate', l.old_value ->> 'pay_basis') is distinct from (l.new_value ->> 'pay_rate', l.new_value ->> 'pay_basis');
update public.audit_logs set old_value = old_value - array['pay_rate', 'pay_basis'], new_value = new_value - array['pay_rate', 'pay_basis']
 where module = 'attendance' and action = 'attendance_person_saved' and (old_value ?| array['pay_rate', 'pay_basis'] or new_value ?| array['pay_rate', 'pay_basis']);

-- The access list takes the place of the permission.
-- permission-catalog:removed attendance.payroll
delete from public.permission_catalog where key = 'attendance.payroll';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Who may see and change salary
-- ---------------------------------------------------------------------------------------------------------------
create function attendance.is_director(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.org_is_director(p_user) or exists (select 1 from public.user_profiles u join public.dropdown_masters m on m.id = u.designation_id
    where u.id = p_user and upper(btrim(m.label)) in ('DIRECTOR', 'DIRECTORS', 'MANAGING DIRECTOR'))
$$;

create function attendance.has_salary_master(p_tenant uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from attendance.salary_access r join public.user_profiles u on u.id = r.user_profile_id
    where r.tenant_id = p_tenant and r.is_master and u.removed_at is null and u.account_status = 'active' and u.is_login_enabled)
$$;

-- 0 nothing, 1 sees, 2 sees and changes, 3 also decides who does. For one person; without one, the most anywhere; with
-- p_all what holds for every store.
create function attendance.salary_level(p_actor uuid, p_target uuid default null, p_all boolean default false) returns integer
language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles; t public.user_profiles; f uuid[]; s attendance.pay_settings; v integer := 0;
begin
  select * into a from public.user_profiles where id = p_actor;
  if a.id is null or a.account_status <> 'active' or a.removed_at is not null or a.is_login_enabled is not true then return 0; end if;
  if p_target is not null then
    select * into t from public.user_profiles where id = p_target and tenant_id = a.tenant_id;
    if t.id is null then return 0; end if;
  end if;
  if a.user_role = 'super_admin' and not attendance.has_salary_master(a.tenant_id) then return 3; end if;
  select coalesce(max(case when r.is_master then 3 when r.can_change then 2 else 1 end), 0) into v from attendance.salary_access r
   where r.tenant_id = a.tenant_id and (r.user_profile_id = a.id or r.department_id = a.department_id or r.designation_id = a.designation_id)
     and (r.branch_id is null or (not p_all and (p_target is null or r.branch_id = t.branch_id)));
  if v < 2 and attendance.is_director(a.id) then
    select * into s from attendance.pay_settings where tenant_id = a.tenant_id;
    if coalesce(s.directors, true) then
      -- A Director of some franchises or stores sees those.
      f := case when public.org_is_director(a.id) then public.org_branch_filter_for(a.tenant_id, a.id) end;
      if f is null or (not p_all and (p_target is null or t.branch_id = any (f))) then v := greatest(v, case when coalesce(s.directors_change, true) then 2 else 1 end); end if;
    end if;
  end if;
  return v;
end $$;

create function attendance.salary_actor(p_level integer default 1, p_all boolean default false) returns public.user_profiles language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor();
begin
  perform public.assert_feature_enabled('attendance.salary');
  if attendance.salary_level(a.id, null, p_all) < p_level then raise exception 'Salary is not available to you' using errcode = '42501'; end if;
  return a;
end $$;

create function attendance.salary_log_add(a public.user_profiles, p_person uuid, p_action text, p_old jsonb, p_new jsonb) returns void language sql security definer set search_path = public as $$
  insert into attendance.salary_log (tenant_id, actor_id, person_id, action, old_value, new_value) values (a.tenant_id, a.id, p_person, p_action, p_old, p_new);
  -- The general log says that and by whom, never how much.
  insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id) values (a.tenant_id, a.id, 'attendance_salary_' || p_action, 'attendance', p_person);
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. The sheet of one person and month
-- ---------------------------------------------------------------------------------------------------------------
create or replace function attendance.slip(p_tenant uuid, p_user uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s attendance.settings := attendance.settings_for(p_tenant); x attendance.pay_settings; pp attendance.pay; g attendance.pay_groups; adj attendance.pay_adjustments; u public.user_profiles;
  v_from date := date_trunc('month', p_month)::date; v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; c record;
  h numeric; k numeric; v_div numeric; v_days integer; ra numeric; rb numeric; v_present numeric; v_late numeric; v_eff numeric; v_credit numeric; v_leave_paid boolean;
  ea numeric; eb numeric; la numeric; lb numeric; oa numeric; ob numeric; v_pt numeric := 0; v_pf numeric := 0; v_esic numeric := 0; v_ded numeric; aa numeric; ab numeric; pa numeric; pb numeric; v_notes jsonb := '[]';
begin
  select * into u from public.user_profiles where id = p_user and tenant_id = p_tenant;
  select * into x from attendance.pay_settings where tenant_id = p_tenant;
  if x.tenant_id is null then x.leave_credit := 1; x.leave_credit_part_b := true; x.late_count := 0; x.late_days := 0; end if;
  select * into pp from attendance.pay where user_profile_id = p_user;
  select * into g from attendance.pay_groups where id = pp.group_id and removed_at is null;
  select * into adj from attendance.pay_adjustments where user_profile_id = p_user and month = v_from;
  v_days := v_to - v_from + 1;
  h := round(s.full_day_minutes / 60.0, 4);
  -- One unit is a day, or for someone paid by the hour an hour; k is a full day in units.
  k := case when pp.unit = 'hours' then h else 1 end;
  v_div := case when s.month_days = 'fixed_30' then 30 else v_days end * k;
  -- A leave day credited every month takes the place of paid leave days.
  v_leave_paid := x.leave_credit = 0 and s.paid_leave;
  select
    coalesce(sum(case
      -- Paid whatever was worked: week offs and holidays, tour, and days without a record (before attendance, or no check-in needed).
      when r.status = 'not_joined' then 0 when r.off_kind is not null or r.status in ('on_duty', 'no_record', 'before_start') then k
      when r.status = 'leave' then case when v_leave_paid then k else 0 end
      when r.status = 'half_leave' then k * case when v_leave_paid then 1 else 0.5 end
      when r.status = 'missing_out' then k / 2
      when pp.unit = 'hours' then coalesce(r.worked_minutes, 0) / 60.0
      when r.status = 'present' then 1 when r.status = 'half_day' then 0.5 else 0 end) filter (where r.status not in ('upcoming', 'not_yet', 'working', 'not_joined')), 0) as present,
    -- Work on a week off or holiday, paid on top.
    coalesce(sum(case when pp.unit = 'hours' then coalesce(r.worked_minutes, 0) / 60.0 when r.status = 'present' then 1 when r.status in ('half_day', 'missing_out') then 0.5 else 0 end)
      filter (where r.off_kind is not null and r.first_in is not null), 0) as extra,
    count(*) filter (where r.status in ('upcoming', 'not_yet', 'working')) as open_days,
    count(*) filter (where r.late) as late, count(*) filter (where r.status = 'absent') as absent, count(*) filter (where r.status in ('leave', 'half_leave')) as leave,
    count(*) filter (where r.status = 'missing_out') as missing_out, count(*) filter (where r.status in ('no_record', 'before_start')) as no_record, count(*) filter (where r.status = 'not_joined') as not_joined,
    count(*) filter (where r.status in ('week_off', 'holiday')) as off_days, coalesce(sum(r.worked_minutes), 0) as minutes
    -- The joining date decides who was there, once it is set; until then the day the account was made.
    into c from (select d.day, d.off_kind, d.first_in, d.worked_minutes, d.late, case when d.first_in is null and d.day < pp.joined_on then 'not_joined'
        when d.status = 'not_joined' and pp.joined_on is not null then 'no_record' else d.status end as status from attendance.day_rows(p_tenant, array[p_user], v_from, v_to) d) r;
  v_present := round(c.present, 2);
  v_late := case when x.late_count > 0 then least(floor(c.late::numeric / x.late_count) * x.late_days * k, v_present) else 0 end;
  v_eff := v_present - v_late;
  ra := coalesce(pp.cheque_amount, pp.monthly_gross, 0) / v_div;
  rb := (coalesce(pp.monthly_gross, 0) - coalesce(pp.cheque_amount, pp.monthly_gross, 0)) / v_div;
  ea := ra * v_eff; eb := rb * v_eff;
  v_credit := case when v_eff > 0 then x.leave_credit * k else 0 end;
  -- As on the company's sheet the credited day is paid at the Part B rate; without a Part B, at the full one.
  la := case when x.leave_credit_part_b and rb > 0 then 0 else ra * v_credit end; lb := rb * v_credit;
  oa := coalesce(adj.ot_a, 0) + case when s.pay_off_day_work then ra * c.extra else 0 end;
  ob := coalesce(adj.ot_b, 0) + case when s.pay_off_day_work then rb * c.extra else 0 end;
  if g.id is not null and ea > 0 then
    v_pf := round(least(ea * g.basic_percent / 100, coalesce(g.pf_cap, ea)) * g.pf_percent / 100);
    if g.esic_limit is null or pp.monthly_gross <= g.esic_limit then v_esic := ceil(round(ea * g.esic_percent / 100, 4)); end if;
    v_pt := least(case when extract(month from v_from) = 2 then g.pt_february else g.pt_amount end, floor(ea));
  end if;
  v_ded := v_pt + v_pf + v_esic + coalesce(adj.other_deduction, 0);
  aa := coalesce(adj.arrears_a, 0) + coalesce(adj.voucher_a, 0) + oa + la; ab := coalesce(adj.arrears_b, 0) + coalesce(adj.voucher_b, 0) + ob + lb;
  pa := round(ea - v_ded + aa + coalesce(adj.balance_a, 0), 2); pb := round(eb + ab + coalesce(adj.balance_b, 0), 2);
  if pp.monthly_gross is null then v_notes := v_notes || to_jsonb('The monthly salary is not set yet.'::text); end if;
  if c.open_days > 0 then v_notes := v_notes || to_jsonb('The month is not over: ' || c.open_days || ' day(s) still open.'); end if;
  if c.no_record > 0 then v_notes := v_notes || to_jsonb(c.no_record || ' day(s) without a check-in record count as present (before attendance started, or no check-in needed).'); end if;
  if c.not_joined > 0 then v_notes := v_notes || to_jsonb(c.not_joined || ' day(s) before joining are not paid.'); end if;
  if c.missing_out > 0 then v_notes := v_notes || to_jsonb(c.missing_out || ' day(s) without check-out count as half days until corrected.'); end if;
  if pa < 0 then v_notes := v_notes || to_jsonb('Deductions are higher than Part A.'::text); end if;
  return jsonb_build_object('sheet', 1, 'user_id', p_user, 'name', u.employee_name, 'code', u.employee_code, 'month', v_from, 'unit', coalesce(pp.unit, 'days'),
    'designation', (select label from public.dropdown_masters where id = u.designation_id), 'department', (select name from public.departments where id = u.department_id), 'joined_on', pp.joined_on,
    'ready', pp.monthly_gross is not null, 'complete', c.open_days = 0, 'group', g.name, 'full_day_hours', h, 'divisor', round(v_div, 2),
    'units', jsonb_build_object('total', round(v_days * k, 2), 'present', v_present, 'late', round(v_late, 2), 'effective', round(v_eff, 2), 'credit', round(v_credit, 2),
      'absent', greatest(round(v_days * k - v_present - c.open_days * k, 2), 0), 'open', round(c.open_days * k, 2)),
    'counts', jsonb_build_object('late', c.late, 'absent', c.absent, 'leave', c.leave, 'missing_out', c.missing_out, 'no_record', c.no_record, 'not_joined', c.not_joined, 'off', c.off_days, 'extra', round(c.extra, 2), 'hours', round(c.minutes / 60.0, 2)),
    'gross', coalesce(pp.monthly_gross, 0), 'salary', jsonb_build_array(coalesce(pp.cheque_amount, pp.monthly_gross, 0), coalesce(pp.monthly_gross, 0) - coalesce(pp.cheque_amount, pp.monthly_gross, 0)),
    'rate', jsonb_build_array(round(ra, 2), round(rb, 2), round(ra + rb, 2)),
    'deductions', jsonb_build_object('pt', v_pt, 'pf', v_pf, 'esic', v_esic, 'other', coalesce(adj.other_deduction, 0), 'total', v_ded, 'pf_percent', coalesce(g.pf_percent, 0), 'esic_percent', coalesce(g.esic_percent, 0)),
    'additions', jsonb_build_object('arrears', jsonb_build_array(coalesce(adj.arrears_a, 0), coalesce(adj.arrears_b, 0)), 'voucher', jsonb_build_array(coalesce(adj.voucher_a, 0), coalesce(adj.voucher_b, 0)),
      'ot', jsonb_build_array(round(oa, 2), round(ob, 2)), 'leave', jsonb_build_array(round(la, 2), round(lb, 2)), 'total', jsonb_build_array(round(aa, 2), round(ab, 2))),
    'earned', jsonb_build_array(round(ea, 2), round(eb, 2), round(ea + eb, 2)), 'balance', jsonb_build_array(coalesce(adj.balance_a, 0), coalesce(adj.balance_b, 0)),
    'payable', jsonb_build_array(pa, pb), 'net', pa + pb, 'note', adj.note, 'notes', v_notes,
    'adjust', jsonb_build_object('arrears_a', coalesce(adj.arrears_a, 0), 'arrears_b', coalesce(adj.arrears_b, 0), 'voucher_a', coalesce(adj.voucher_a, 0), 'voucher_b', coalesce(adj.voucher_b, 0), 'ot_a', coalesce(adj.ot_a, 0),
      'ot_b', coalesce(adj.ot_b, 0), 'balance_a', coalesce(adj.balance_a, 0), 'balance_b', coalesce(adj.balance_b, 0), 'other_deduction', coalesce(adj.other_deduction, 0), 'note', coalesce(adj.note, '')));
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Payroll, slips
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.attendance_salary(p_month date, p_branch uuid default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(); v_month date := date_trunc('month', p_month)::date;
begin
  if v_month > date_trunc('month', attendance.today()) then raise exception 'Choose this month or an earlier one' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(attendance.slip(a.tenant_id, u.id, v_month) || jsonb_build_object('branch', b.name, 'can_change', u.level >= 2 and (u.id <> a.id or u.level = 3),
      'published', (select jsonb_build_object('at', ps.published_at, 'net', ps.net, 'version', ps.version) from attendance.payslips ps where ps.user_profile_id = u.id and ps.month = v_month)) order by u.employee_name)
    from (select w.*, attendance.salary_level(a.id, w.id) as level from public.user_profiles w where w.tenant_id = a.tenant_id and w.removed_at is null and w.account_status = 'active' and w.working_status = 'active'
      and (p_branch is null or w.branch_id = p_branch)) u left join public.branches b on b.id = u.branch_id where u.level >= 1), '[]'::jsonb);
end $$;

create or replace function public.attendance_salary_publish(p_month date, p_users uuid[]) returns integer language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2); v_month date := date_trunc('month', p_month)::date; v_user uuid; v_slip jsonb; v_count integer := 0;
begin
  if v_month >= date_trunc('month', attendance.today()) then raise exception 'Slips are published after the month ends' using errcode = '22023'; end if;
  if coalesce(array_length(p_users, 1), 0) = 0 or array_length(p_users, 1) > 2000 then raise exception 'Choose who to publish for' using errcode = '22023'; end if;
  foreach v_user in array p_users loop
    if attendance.salary_level(a.id, v_user) < 2 or not exists (select 1 from attendance.pay where user_profile_id = v_user and monthly_gross is not null) then
      raise exception 'A chosen person has no salary set or is not yours to publish' using errcode = '42501';
    end if;
    v_slip := (attendance.slip(a.tenant_id, v_user, v_month) - 'adjust') || jsonb_build_object('prepared_by', a.employee_name,
      'approved_by', (select letterhead ->> 'approved_by' from attendance.pay_settings where tenant_id = a.tenant_id));
    insert into attendance.payslips as t (tenant_id, user_profile_id, month, slip, gross, net, published_by)
    values (a.tenant_id, v_user, v_month, v_slip, (v_slip ->> 'gross')::numeric, (v_slip ->> 'net')::numeric, a.id)
    on conflict (user_profile_id, month) do update set slip = excluded.slip, gross = excluded.gross, net = excluded.net, version = t.version + 1, published_at = now(), published_by = a.id;
    v_count := v_count + 1;
  end loop;
  perform attendance.audit(a, 'attendance_salary_published', null, null, jsonb_build_object('month', v_month, 'people', v_count));
  insert into public.notifications (tenant_id, user_profile_id, event_type, title, message, link_url)
  select a.tenant_id, x, 'attendance_payslip', 'Salary slip ready', 'Your salary slip for ' || to_char(v_month, 'Mon YYYY') || ' is ready.', '/attendance?tab=salary' from unnest(p_users) x;
  return v_count;
end $$;

select pg_temp.swap('public.attendance_payslips(uuid)', $o$not attendance.can_see(a, v_user, 'attendance.payroll')$o$, $n$attendance.salary_level(a.id, v_user) < 1$n$);

-- Name, address and signature lines of the slip: no amounts, for anyone with a slip.
create function public.salary_letterhead() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.actor();
begin
  return coalesce((select letterhead from attendance.pay_settings where tenant_id = a.tenant_id), '{}'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Monthly salary, this month's changes
-- ---------------------------------------------------------------------------------------------------------------
create function public.salary_people() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(); s attendance.settings := attendance.settings_for(a.tenant_id);
begin
  return jsonb_build_object('level', attendance.salary_level(a.id), 'all', attendance.salary_level(a.id, null, true), 'full_day_hours', round(s.full_day_minutes / 60.0, 4), 'month_days', s.month_days,
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name) order by g.name) from attendance.pay_groups g where g.tenant_id = a.tenant_id and g.removed_at is null), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name, 'code', u.employee_code, 'branch', b.name, 'department', d.name, 'designation', m.label,
        'unit', coalesce(pp.unit, 'days'), 'gross', pp.monthly_gross, 'cheque', pp.cheque_amount, 'joined_on', pp.joined_on, 'group_id', g.id, 'can_change', u.level >= 2 and (u.id <> a.id or u.level = 3)) order by u.employee_name)
      from (select w.*, attendance.salary_level(a.id, w.id) as level from public.user_profiles w where w.tenant_id = a.tenant_id and w.removed_at is null and w.account_status = 'active' and w.working_status = 'active') u
        left join attendance.pay pp on pp.user_profile_id = u.id left join attendance.pay_groups g on g.id = pp.group_id and g.removed_at is null
        left join public.branches b on b.id = u.branch_id left join public.departments d on d.id = u.department_id left join public.dropdown_masters m on m.id = u.designation_id
     where u.level >= 1), '[]'::jsonb));
end $$;

create function public.salary_pay_save(p_rows jsonb) returns integer language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2); r jsonb; v_user uuid; v_old attendance.pay; v_new attendance.pay; v_level integer; v_count integer := 0;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Nothing to save' using errcode = '22023'; end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    perform public.assert_json_keys(r, array['user_id', 'unit', 'gross', 'cheque', 'joined_on', 'group_id'], 'salary');
    v_user := (r ->> 'user_id')::uuid; v_level := attendance.salary_level(a.id, v_user);
    if v_level < 2 then raise exception 'This salary is not yours to change' using errcode = '42501'; end if;
    if v_user = a.id and v_level < 3 then raise exception 'Someone else must change your own salary' using errcode = '42501'; end if;
    if (r ->> 'gross')::numeric < 0 or (r ->> 'cheque')::numeric < 0 or (r ->> 'cheque')::numeric > coalesce((r ->> 'gross')::numeric, 0) then raise exception 'Part A cannot be more than the monthly salary' using errcode = '22023'; end if;
    if coalesce(r ->> 'unit', 'days') not in ('days', 'hours') then raise exception 'Choose days or hours' using errcode = '22023'; end if;
    if nullif(r ->> 'group_id', '') is not null and not exists (select 1 from attendance.pay_groups where id = (r ->> 'group_id')::uuid and tenant_id = a.tenant_id and removed_at is null) then raise exception 'Unknown group' using errcode = '22023'; end if;
    v_old := null; select * into v_old from attendance.pay where user_profile_id = v_user for update;
    insert into attendance.pay as t (user_profile_id, tenant_id, unit, monthly_gross, cheque_amount, joined_on, group_id, updated_by)
    values (v_user, a.tenant_id, coalesce(r ->> 'unit', 'days'), (r ->> 'gross')::numeric, (r ->> 'cheque')::numeric, nullif(r ->> 'joined_on', '')::date, nullif(r ->> 'group_id', '')::uuid, a.id)
    on conflict (user_profile_id) do update set unit = excluded.unit, monthly_gross = excluded.monthly_gross, cheque_amount = excluded.cheque_amount, joined_on = excluded.joined_on, group_id = excluded.group_id,
      updated_at = now(), updated_by = a.id returning * into v_new;
    if (v_old.unit, v_old.monthly_gross, v_old.cheque_amount, v_old.joined_on, v_old.group_id) is distinct from (v_new.unit, v_new.monthly_gross, v_new.cheque_amount, v_new.joined_on, v_new.group_id) then
      perform attendance.salary_log_add(a, v_user, 'pay_changed', case when v_old.user_profile_id is not null then jsonb_build_object('unit', v_old.unit, 'gross', v_old.monthly_gross, 'cheque', v_old.cheque_amount, 'joined_on', v_old.joined_on,
          'group', (select name from attendance.pay_groups where id = v_old.group_id)) end,
        jsonb_build_object('unit', v_new.unit, 'gross', v_new.monthly_gross, 'cheque', v_new.cheque_amount, 'joined_on', v_new.joined_on, 'group', (select name from attendance.pay_groups where id = v_new.group_id)));
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end $$;

create function public.salary_history(p_user uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor();
begin
  if attendance.salary_level(a.id, p_user) < 1 then raise exception 'This salary is not available to you' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'actor', w.employee_name, 'action', l.action, 'old', l.old_value, 'new', l.new_value) order by l.at desc)
    from (select * from attendance.salary_log where person_id = p_user and tenant_id = a.tenant_id order by at desc limit 50) l left join public.user_profiles w on w.id = l.actor_id), '[]'::jsonb);
end $$;

create function public.salary_adjust_save(p_user uuid, p_month date, p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2); v_month date := date_trunc('month', p_month)::date; v_level integer := attendance.salary_level(a.id, p_user); v_old attendance.pay_adjustments; v_new attendance.pay_adjustments; k text;
begin
  if v_level < 2 or (p_user = a.id and v_level < 3) then raise exception 'This salary is not yours to change' using errcode = '42501'; end if;
  perform public.assert_json_keys(p, array['arrears_a', 'arrears_b', 'voucher_a', 'voucher_b', 'ot_a', 'ot_b', 'balance_a', 'balance_b', 'other_deduction', 'note'], 'changes');
  foreach k in array array['arrears_a', 'arrears_b', 'voucher_a', 'voucher_b', 'ot_a', 'ot_b', 'other_deduction'] loop
    if (p ->> k)::numeric < 0 then raise exception 'Amounts cannot be below zero' using errcode = '22023'; end if;
  end loop;
  select * into v_old from attendance.pay_adjustments where user_profile_id = p_user and month = v_month for update;
  insert into attendance.pay_adjustments as t (user_profile_id, month, tenant_id, arrears_a, arrears_b, voucher_a, voucher_b, ot_a, ot_b, balance_a, balance_b, other_deduction, note, updated_by)
  values (p_user, v_month, a.tenant_id, coalesce((p ->> 'arrears_a')::numeric, 0), coalesce((p ->> 'arrears_b')::numeric, 0), coalesce((p ->> 'voucher_a')::numeric, 0), coalesce((p ->> 'voucher_b')::numeric, 0),
    coalesce((p ->> 'ot_a')::numeric, 0), coalesce((p ->> 'ot_b')::numeric, 0), coalesce((p ->> 'balance_a')::numeric, 0), coalesce((p ->> 'balance_b')::numeric, 0), coalesce((p ->> 'other_deduction')::numeric, 0), nullif(btrim(p ->> 'note'), ''), a.id)
  on conflict (user_profile_id, month) do update set arrears_a = excluded.arrears_a, arrears_b = excluded.arrears_b, voucher_a = excluded.voucher_a, voucher_b = excluded.voucher_b, ot_a = excluded.ot_a, ot_b = excluded.ot_b,
    balance_a = excluded.balance_a, balance_b = excluded.balance_b, other_deduction = excluded.other_deduction, note = excluded.note, updated_at = now(), updated_by = a.id returning * into v_new;
  perform attendance.salary_log_add(a, p_user, 'month_changed', case when v_old.user_profile_id is not null then to_jsonb(v_old) - array['tenant_id', 'user_profile_id', 'updated_at', 'updated_by'] end, to_jsonb(v_new) - array['tenant_id', 'user_profile_id', 'updated_at', 'updated_by']);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 7. PF and PT groups, slip settings
-- ---------------------------------------------------------------------------------------------------------------
create function public.salary_groups() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2, true);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'basic_percent', g.basic_percent, 'pf_percent', g.pf_percent, 'pf_cap', g.pf_cap, 'pt_amount', g.pt_amount, 'pt_february', g.pt_february,
      'esic_percent', g.esic_percent, 'esic_limit', g.esic_limit, 'members', coalesce((select jsonb_agg(p.user_profile_id) from attendance.pay p join public.user_profiles u on u.id = p.user_profile_id
        where p.group_id = g.id and u.removed_at is null and u.account_status = 'active'), '[]'::jsonb)) order by g.name)
    from attendance.pay_groups g where g.tenant_id = a.tenant_id and g.removed_at is null), '[]'::jsonb);
end $$;

create function public.salary_group_save(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2, true); v_id uuid := nullif(p ->> 'id', '')::uuid; v_old attendance.pay_groups; g attendance.pay_groups; v_members uuid[]; v_user uuid; v_was text;
begin
  perform public.assert_json_keys(p, array['id', 'name', 'basic_percent', 'pf_percent', 'pf_cap', 'pt_amount', 'pt_february', 'esic_percent', 'esic_limit', 'members'], 'group');
  if char_length(btrim(coalesce(p ->> 'name', ''))) < 2 then raise exception 'Give the group a name' using errcode = '22023'; end if;
  if v_id is not null then
    select * into v_old from attendance.pay_groups where id = v_id and tenant_id = a.tenant_id and removed_at is null for update;
    if v_old.id is null then raise exception 'This group was removed' using errcode = 'P0002'; end if;
    update attendance.pay_groups set name = btrim(p ->> 'name'), basic_percent = coalesce((p ->> 'basic_percent')::numeric, 0), pf_percent = coalesce((p ->> 'pf_percent')::numeric, 0), pf_cap = (p ->> 'pf_cap')::numeric,
      pt_amount = coalesce((p ->> 'pt_amount')::numeric, 0), pt_february = coalesce((p ->> 'pt_february')::numeric, 0), esic_percent = coalesce((p ->> 'esic_percent')::numeric, 0), esic_limit = (p ->> 'esic_limit')::numeric,
      updated_at = now(), updated_by = a.id where id = v_id returning * into g;
  else
    insert into attendance.pay_groups (tenant_id, name, basic_percent, pf_percent, pf_cap, pt_amount, pt_february, esic_percent, esic_limit, updated_by)
    values (a.tenant_id, btrim(p ->> 'name'), coalesce((p ->> 'basic_percent')::numeric, 0), coalesce((p ->> 'pf_percent')::numeric, 0), (p ->> 'pf_cap')::numeric, coalesce((p ->> 'pt_amount')::numeric, 0),
      coalesce((p ->> 'pt_february')::numeric, 0), coalesce((p ->> 'esic_percent')::numeric, 0), (p ->> 'esic_limit')::numeric, a.id) returning * into g;
  end if;
  perform attendance.salary_log_add(a, null, 'group_changed', case when v_old.id is not null then to_jsonb(v_old) end, to_jsonb(g));
  if p ? 'members' then
    select coalesce(array_agg(distinct x::uuid), '{}') into v_members from jsonb_array_elements_text(p -> 'members') x;
    if exists (select 1 from unnest(v_members) m where not exists (select 1 from public.user_profiles u where u.id = m and u.tenant_id = a.tenant_id and u.removed_at is null)) then raise exception 'Unknown person' using errcode = '42501'; end if;
    for v_user in select x.id from (select user_profile_id as id from attendance.pay where group_id = g.id union select unnest(v_members)) x
        where (x.id = any (v_members)) is distinct from exists (select 1 from attendance.pay where user_profile_id = x.id and group_id = g.id) loop
      select (select name from attendance.pay_groups where id = q.group_id) into v_was from attendance.pay q where q.user_profile_id = v_user;
      insert into attendance.pay as t (user_profile_id, tenant_id, group_id, updated_by) values (v_user, a.tenant_id, case when v_user = any (v_members) then g.id end, a.id)
      on conflict (user_profile_id) do update set group_id = excluded.group_id, updated_at = now(), updated_by = a.id;
      perform attendance.salary_log_add(a, v_user, 'pay_changed', jsonb_build_object('group', v_was), jsonb_build_object('group', case when v_user = any (v_members) then g.name end));
    end loop;
  end if;
  return g.id;
end $$;

create function public.salary_group_remove(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2, true); g attendance.pay_groups;
begin
  update attendance.pay_groups set removed_at = now(), updated_by = a.id where id = p_id and tenant_id = a.tenant_id and removed_at is null returning * into g;
  if g.id is null then raise exception 'This group was removed' using errcode = 'P0002'; end if;
  update attendance.pay set group_id = null, updated_at = now(), updated_by = a.id where group_id = g.id;
  perform attendance.salary_log_add(a, null, 'group_removed', to_jsonb(g), null);
end $$;

create function public.salary_settings() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2, true);
begin
  return (select jsonb_build_object('leave_credit', leave_credit, 'leave_credit_part_b', leave_credit_part_b, 'late_count', late_count, 'late_days', late_days, 'letterhead', letterhead, 'month_days', (attendance.settings_for(a.tenant_id)).month_days)
    from (select * from attendance.pay_settings where tenant_id = a.tenant_id union all select a.tenant_id, 1, true, 0, 0.5, '{}'::jsonb, true, true, now(), null where not exists (select 1 from attendance.pay_settings where tenant_id = a.tenant_id)) x);
end $$;

create function public.salary_settings_save(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2, true); v_old attendance.pay_settings; v_new attendance.pay_settings;
begin
  perform public.assert_json_keys(p, array['leave_credit', 'leave_credit_part_b', 'late_count', 'late_days', 'letterhead'], 'salary settings');
  perform public.assert_json_keys(p -> 'letterhead', array['company', 'cin', 'address', 'phone', 'email', 'website', 'instagram', 'facebook', 'approved_by', 'logo'], 'letterhead');
  if octet_length((p -> 'letterhead')::text) > 300000 then raise exception 'The logo is too large' using errcode = '22023'; end if;
  if nullif(p #>> '{letterhead,logo}', '') is not null and p #>> '{letterhead,logo}' !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' then raise exception 'Choose a PNG or JPG logo' using errcode = '22023'; end if;
  select * into v_old from attendance.pay_settings where tenant_id = a.tenant_id for update;
  insert into attendance.pay_settings as t (tenant_id, leave_credit, leave_credit_part_b, late_count, late_days, letterhead, updated_by)
  values (a.tenant_id, (p ->> 'leave_credit')::numeric, (p ->> 'leave_credit_part_b')::boolean, (p ->> 'late_count')::integer, (p ->> 'late_days')::numeric, p -> 'letterhead', a.id)
  on conflict (tenant_id) do update set leave_credit = excluded.leave_credit, leave_credit_part_b = excluded.leave_credit_part_b, late_count = excluded.late_count, late_days = excluded.late_days, letterhead = excluded.letterhead,
    updated_at = now(), updated_by = a.id returning * into v_new;
  perform attendance.salary_log_add(a, null, 'settings_changed', to_jsonb(v_old) #- '{letterhead,logo}', to_jsonb(v_new) #- '{letterhead,logo}');
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 8. The access list
-- ---------------------------------------------------------------------------------------------------------------
create function public.salary_access_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(3); s attendance.pay_settings;
begin
  select * into s from attendance.pay_settings where tenant_id = a.tenant_id;
  return jsonb_build_object('has_master', attendance.has_salary_master(a.tenant_id), 'directors', coalesce(s.directors, true), 'directors_change', coalesce(s.directors_change, true),
    'director_names', coalesce((select jsonb_agg(u.employee_name order by u.employee_name) from public.user_profiles u where u.tenant_id = a.tenant_id and u.account_status = 'active' and u.removed_at is null and attendance.is_director(u.id)), '[]'::jsonb),
    'rules', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', case when r.user_profile_id is not null then 'person' when r.department_id is not null then 'department' else 'designation' end,
        'name', coalesce(u.employee_name, d.name, m.label), 'of', db.name, 'branch', b.name, 'can_change', r.can_change, 'is_master', r.is_master,
        'people', case when r.user_profile_id is null then (select count(*) from public.user_profiles w where w.tenant_id = a.tenant_id and w.account_status = 'active' and w.removed_at is null and (w.department_id = r.department_id or w.designation_id = r.designation_id)) end)
        order by r.is_master desc, r.user_profile_id is null, coalesce(u.employee_name, d.name, m.label))
      from attendance.salary_access r left join public.user_profiles u on u.id = r.user_profile_id left join public.departments d on d.id = r.department_id left join public.branches db on db.id = d.branch_id
        left join public.dropdown_masters m on m.id = r.designation_id left join public.branches b on b.id = r.branch_id where r.tenant_id = a.tenant_id), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.employee_name) order by u.employee_name) from public.user_profiles u where u.tenant_id = a.tenant_id and u.account_status = 'active' and u.removed_at is null), '[]'::jsonb),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name || coalesce(' · ' || b.name, '')) order by d.name, b.name) from public.departments d left join public.branches b on b.id = d.branch_id where d.tenant_id = a.tenant_id and d.is_active), '[]'::jsonb),
    'designations', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.label) order by m.label) from public.dropdown_masters m where exists (select 1 from public.user_profiles w where w.tenant_id = a.tenant_id and w.designation_id = m.id and w.account_status = 'active' and w.removed_at is null)), '[]'::jsonb),
    'branches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name) from public.branches b where b.tenant_id = a.tenant_id and b.is_active), '[]'::jsonb));
end $$;

create function public.salary_access_save(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(3); v_id uuid := (p ->> 'id')::uuid; v_kind text := p ->> 'kind'; v_master boolean := coalesce((p ->> 'is_master')::boolean, false); v_branch uuid := nullif(p ->> 'branch_id', '')::uuid; r attendance.salary_access;
begin
  perform public.assert_json_keys(p, array['kind', 'id', 'branch_id', 'can_change', 'is_master'], 'access');
  if v_kind is null or v_kind not in ('person', 'department', 'designation')
    or v_kind = 'person' and not exists (select 1 from public.user_profiles where id = v_id and tenant_id = a.tenant_id and account_status = 'active' and removed_at is null and is_login_enabled)
    or v_kind = 'department' and not exists (select 1 from public.departments where id = v_id and tenant_id = a.tenant_id)
    or v_kind = 'designation' and not exists (select 1 from public.dropdown_masters where id = v_id and master_type = 'designation' and (tenant_id = a.tenant_id or tenant_id is null)) then
    raise exception 'Choose an active person, department or designation' using errcode = '22023';
  end if;
  if v_master and v_kind <> 'person' then raise exception 'A salary master is one person' using errcode = '22023'; end if;
  if v_branch is not null and not exists (select 1 from public.branches where id = v_branch and tenant_id = a.tenant_id) then raise exception 'Unknown store' using errcode = '22023'; end if;
  if v_master then v_branch := null; delete from attendance.salary_access where user_profile_id = v_id; end if;
  insert into attendance.salary_access as t (tenant_id, user_profile_id, department_id, designation_id, branch_id, can_change, is_master, created_by)
  values (a.tenant_id, case when v_kind = 'person' then v_id end, case when v_kind = 'department' then v_id end, case when v_kind = 'designation' then v_id end, v_branch, v_master or coalesce((p ->> 'can_change')::boolean, false), v_master, a.id)
  on conflict (tenant_id, coalesce(user_profile_id, department_id, designation_id), coalesce(branch_id, '00000000-0000-0000-0000-000000000000')) do update set can_change = excluded.can_change, is_master = excluded.is_master, created_at = now(), created_by = a.id
  returning * into r;
  perform attendance.audit(a, 'attendance_salary_access_changed', r.id, null, to_jsonb(r) - 'tenant_id');
end $$;

create function public.salary_access_remove(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(3); r attendance.salary_access;
begin
  delete from attendance.salary_access where id = p_id and tenant_id = a.tenant_id returning * into r;
  if r.id is null then raise exception 'This is no longer on the list' using errcode = 'P0002'; end if;
  perform attendance.audit(a, 'attendance_salary_access_removed', r.id, to_jsonb(r) - 'tenant_id', null);
end $$;

create function public.salary_directors_save(p_see boolean, p_change boolean) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(3); v_old jsonb;
begin
  if p_see is null or p_change is null then raise exception 'Choose on or off' using errcode = '22023'; end if;
  select jsonb_build_object('directors', directors, 'directors_change', directors_change) into v_old from attendance.pay_settings where tenant_id = a.tenant_id;
  insert into attendance.pay_settings (tenant_id, directors, directors_change, updated_by) values (a.tenant_id, p_see, p_change and p_see, a.id)
  on conflict (tenant_id) do update set directors = excluded.directors, directors_change = excluded.directors_change, updated_at = now(), updated_by = a.id;
  perform attendance.audit(a, 'attendance_salary_access_changed', null, v_old, jsonb_build_object('directors', p_see, 'directors_change', p_change and p_see));
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 9. Nothing else holds or shows pay
-- ---------------------------------------------------------------------------------------------------------------
select pg_temp.swap('public.attendance_home()', $o$'payroll', public.has_permission('attendance.payroll')$o$, $n$'payroll', attendance.salary_level(a.id) >= 1, 'salary', attendance.salary_level(a.id), 'salary_all', attendance.salary_level(a.id, null, true)$n$);
select pg_temp.swap('public.attendance_history(date,date,uuid,uuid,integer)', $o$; v_pay boolean := public.has_permission('attendance.payroll');$o$, ';');
select pg_temp.swap('public.attendance_history(date,date,uuid,uuid,integer)', $o$if not v_pay then v_hidden := v_hidden || array['pay_rate', 'pay_basis', 'slip', 'gross', 'net']; end if;$o$, $n$v_hidden := v_hidden || array['pay_rate', 'pay_basis', 'slip', 'gross', 'net'];$n$);
select pg_temp.swap('public.attendance_people(uuid)', $o$; v_pay boolean := public.has_permission('attendance.payroll');$o$, ';');
select pg_temp.swap('public.attendance_people(uuid)', $o$'location_ids', coalesce((select jsonb_agg(pl.location_id) from attendance.person_locations pl where pl.user_profile_id = u.id), '[]'::jsonb),
      'pay_basis', case when v_pay then pp.pay_basis end, 'pay_rate', case when v_pay then pp.pay_rate end)$o$, $n$'location_ids', coalesce((select jsonb_agg(pl.location_id) from attendance.person_locations pl where pl.user_profile_id = u.id), '[]'::jsonb))$n$);
-- An older page may still send the two pay fields; they are not taken from there any more.
select pg_temp.swap('public.attendance_person_save(uuid,jsonb)', $o$  if (p ? 'pay_basis' or p ? 'pay_rate') and not public.has_permission('attendance.payroll') then raise exception 'Pay is set by payroll' using errcode = '42501'; end if;
$o$, '');
select pg_temp.swap('public.attendance_person_save(uuid,jsonb)', 'shift_start, shift_end, pay_basis, pay_rate, updated_by)', 'shift_start, shift_end, updated_by)');
select pg_temp.swap('public.attendance_person_save(uuid,jsonb)', $o$::time, nullif(p ->> 'shift_end', '')::time,
    case when p ? 'pay_basis' then nullif(p ->> 'pay_basis', '') else v_old.pay_basis end,
    case when p ? 'pay_rate' then nullif(p ->> 'pay_rate', '')::numeric else v_old.pay_rate end, a.id)$o$, $n$::time, nullif(p ->> 'shift_end', '')::time, a.id)$n$);
select pg_temp.swap('public.attendance_person_save(uuid,jsonb)', 'pay_basis = excluded.pay_basis, pay_rate = excluded.pay_rate, ', '');
alter table attendance.people drop column pay_basis, drop column pay_rate;

do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'attendance'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['public.attendance_salary(date,uuid)', 'public.attendance_salary_publish(date,uuid[])', 'public.salary_letterhead()', 'public.salary_people()', 'public.salary_pay_save(jsonb)', 'public.salary_history(uuid)',
      'public.salary_adjust_save(uuid,date,jsonb)', 'public.salary_groups()', 'public.salary_group_save(jsonb)', 'public.salary_group_remove(uuid)', 'public.salary_settings()', 'public.salary_settings_save(jsonb)',
      'public.salary_access_list()', 'public.salary_access_save(jsonb)', 'public.salary_access_remove(uuid)', 'public.salary_directors_save(boolean,boolean)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
