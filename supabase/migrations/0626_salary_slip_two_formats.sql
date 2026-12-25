-- 0626: One salary per person, without Part A and Part B, and two slips: the salary slip and a detailed one (owner 2026-12-25).
--
--  * The monthly gross is one amount. What is earned is split into Basic, HRA and Other allowances, as on the company's slip.
--  * The rate divides by the days in the month, as on that slip (27 of 28 days), so a full month pays exactly the gross.
--  * No leave day is credited on top any more: approved leave is paid as the Rules say.
--  * Slips published before keep their form; the app shows their two parts together.
set search_path = public, extensions;

-- Or replace: 0625 leaves its own in the session when one push applies both.
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0626: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;


-- Amounts entered apart become one. The columns stay, unused; what was entered is in attendance.salary_log.
update attendance.pay set cheque_amount = null where cheque_amount is not null;
comment on column attendance.pay.cheque_amount is 'Not used since 0626: a salary is one amount.';
update attendance.pay_adjustments set arrears_a = arrears_a + arrears_b, voucher_a = voucher_a + voucher_b, ot_a = ot_a + ot_b, balance_a = balance_a + balance_b, arrears_b = 0, voucher_b = 0, ot_b = 0, balance_b = 0
 where arrears_b <> 0 or voucher_b <> 0 or ot_b <> 0 or balance_b <> 0;
alter table attendance.pay_adjustments add column incentive numeric(12,2) not null default 0 check (incentive >= 0);
comment on column attendance.pay_adjustments.arrears_a is 'The whole amount since 0626, like voucher_a, ot_a and balance_a; the _b columns are not used.';

alter table attendance.pay_settings add column basic_percent numeric(5,2) not null default 50 check (basic_percent between 0 and 100),
  add column hra_percent numeric(5,2) not null default 50 check (hra_percent between 0 and 100);
comment on column attendance.pay_settings.basic_percent is 'Basic as a percent of the salary, for people in no group.';
comment on column attendance.pay_settings.hra_percent is 'HRA as a percent of Basic; the rest of the salary is Other allowances.';
alter table attendance.pay_settings alter column leave_credit set default 0;
update attendance.pay_settings set leave_credit = 0 where leave_credit <> 0;

alter table attendance.settings alter column month_days set default 'calendar';
update attendance.settings set month_days = 'calendar', version = version + 1 where month_days = 'fixed_30';
select pg_temp.swap('attendance.settings_for(uuid)', '''12:00'', ''fixed_30'', true', '''12:00'', ''calendar'', true');

create or replace function attendance.slip(p_tenant uuid, p_user uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s attendance.settings := attendance.settings_for(p_tenant); x attendance.pay_settings; pp attendance.pay; g attendance.pay_groups; adj attendance.pay_adjustments; u public.user_profiles;
  v_from date := date_trunc('month', p_month)::date; v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; c record;
  h numeric; k numeric; v_div numeric; v_days integer; v_gross numeric; v_present numeric; v_late numeric; v_eff numeric; v_credit numeric; v_leave_paid boolean;
  v_earned numeric; v_basic numeric; v_hra numeric; v_leave numeric; v_ot numeric; v_total numeric; v_base numeric := 0; v_pt numeric := 0; v_pf numeric := 0; v_esic numeric := 0; v_ded numeric; v_net numeric;
  v_basic_percent numeric; v_notes jsonb := '[]';
begin
  select * into u from public.user_profiles where id = p_user and tenant_id = p_tenant;
  select * into x from attendance.pay_settings where tenant_id = p_tenant;
  if x.tenant_id is null then x.leave_credit := 0; x.late_count := 0; x.late_days := 0; x.basic_percent := 50; x.hra_percent := 50; end if;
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
  v_gross := coalesce(pp.monthly_gross, 0);
  -- Whole rupees, split so that the parts always add up to the salary earned.
  v_earned := round(v_gross * v_eff / v_div);
  v_basic_percent := coalesce(g.basic_percent, x.basic_percent);
  v_basic := round(v_earned * v_basic_percent / 100);
  v_hra := least(round(v_basic * x.hra_percent / 100), v_earned - v_basic);
  v_credit := case when v_eff > 0 then x.leave_credit * k else 0 end;
  v_leave := round(v_gross * v_credit / v_div);
  v_ot := coalesce(adj.ot_a, 0) + case when s.pay_off_day_work then round(v_gross * c.extra / v_div) else 0 end;
  v_total := v_earned + coalesce(adj.incentive, 0) + v_ot + v_leave + coalesce(adj.arrears_a, 0) + coalesce(adj.voucher_a, 0);
  if g.id is not null and v_earned > 0 then
    v_base := least(v_basic, coalesce(g.pf_cap, v_basic));
    v_pf := round(v_base * g.pf_percent / 100);
    if g.esic_limit is null or v_gross <= g.esic_limit then v_esic := ceil(round(v_earned * g.esic_percent / 100, 4)); end if;
    v_pt := least(case when extract(month from v_from) = 2 then g.pt_february else g.pt_amount end, v_earned);
  end if;
  v_ded := v_pt + v_pf + v_esic + coalesce(adj.other_deduction, 0);
  v_net := v_total - v_ded + coalesce(adj.balance_a, 0);
  if pp.monthly_gross is null then v_notes := v_notes || to_jsonb('The monthly salary is not set yet.'::text); end if;
  if c.open_days > 0 then v_notes := v_notes || to_jsonb('The month is not over: ' || c.open_days || ' day(s) still open.'); end if;
  if c.no_record > 0 then v_notes := v_notes || to_jsonb(c.no_record || ' day(s) without a check-in record count as present (before attendance started, or no check-in needed).'); end if;
  if c.not_joined > 0 then v_notes := v_notes || to_jsonb(c.not_joined || ' day(s) before joining are not paid.'); end if;
  if c.missing_out > 0 then v_notes := v_notes || to_jsonb(c.missing_out || ' day(s) without check-out count as half days until corrected.'); end if;
  if v_net < 0 then v_notes := v_notes || to_jsonb('Deductions are higher than the salary.'::text); end if;
  return jsonb_build_object('sheet', 2, 'user_id', p_user, 'name', u.employee_name, 'code', u.employee_code, 'month', v_from, 'unit', coalesce(pp.unit, 'days'),
    'designation', (select label from public.dropdown_masters where id = u.designation_id), 'department', (select name from public.departments where id = u.department_id), 'joined_on', pp.joined_on,
    'ready', pp.monthly_gross is not null, 'complete', c.open_days = 0, 'group', g.name, 'full_day_hours', h, 'divisor', round(v_div, 2),
    'units', jsonb_build_object('total', round(v_days * k, 2), 'present', v_present, 'late', round(v_late, 2), 'effective', round(v_eff, 2), 'credit', round(v_credit, 2),
      'absent', greatest(round(v_days * k - v_present - c.open_days * k, 2), 0), 'open', round(c.open_days * k, 2)),
    'counts', jsonb_build_object('late', c.late, 'absent', c.absent, 'leave', c.leave, 'missing_out', c.missing_out, 'no_record', c.no_record, 'not_joined', c.not_joined, 'off', c.off_days, 'extra', round(c.extra, 2), 'hours', round(c.minutes / 60.0, 2)),
    'gross', v_gross, 'rate', round(v_gross / v_div, 2), 'earned', v_earned, 'basic_percent', v_basic_percent, 'hra_percent', x.hra_percent,
    'earnings', jsonb_build_object('basic', v_basic, 'hra', v_hra, 'other', v_earned - v_basic - v_hra, 'incentive', coalesce(adj.incentive, 0), 'ot', v_ot, 'leave', v_leave,
      'arrears', coalesce(adj.arrears_a, 0), 'voucher', coalesce(adj.voucher_a, 0), 'total', v_total),
    'deductions', jsonb_build_object('other', coalesce(adj.other_deduction, 0), 'pf', v_pf, 'pt', v_pt, 'esic', v_esic, 'total', v_ded, 'pf_percent', coalesce(g.pf_percent, 0), 'pf_base', v_base, 'esic_percent', coalesce(g.esic_percent, 0)),
    'balance', coalesce(adj.balance_a, 0), 'net', v_net, 'note', adj.note, 'notes', v_notes,
    'adjust', jsonb_build_object('arrears_a', coalesce(adj.arrears_a, 0), 'voucher_a', coalesce(adj.voucher_a, 0), 'ot_a', coalesce(adj.ot_a, 0), 'incentive', coalesce(adj.incentive, 0),
      'balance_a', coalesce(adj.balance_a, 0), 'other_deduction', coalesce(adj.other_deduction, 0), 'note', coalesce(adj.note, '')));
end $$;

select pg_temp.swap('public.salary_people()', $o$'cheque', pp.cheque_amount, $o$, '');

select pg_temp.swap('public.salary_pay_save(jsonb)', $o$'gross', 'cheque', 'joined_on'$o$, $n$'gross', 'joined_on'$n$);
select pg_temp.swap('public.salary_pay_save(jsonb)', $o$if (r ->> 'gross')::numeric < 0 or (r ->> 'cheque')::numeric < 0 or (r ->> 'cheque')::numeric > coalesce((r ->> 'gross')::numeric, 0) then raise exception 'Part A cannot be more than the monthly salary'$o$,
  $n$if (r ->> 'gross')::numeric < 0 then raise exception 'The monthly salary cannot be below zero'$n$);
select pg_temp.swap('public.salary_pay_save(jsonb)', $o$unit, monthly_gross, cheque_amount, joined_on, group_id, updated_by)$o$, $n$unit, monthly_gross, joined_on, group_id, updated_by)$n$);
select pg_temp.swap('public.salary_pay_save(jsonb)', $o$(r ->> 'gross')::numeric, (r ->> 'cheque')::numeric, nullif$o$, $n$(r ->> 'gross')::numeric, nullif$n$);
select pg_temp.swap('public.salary_pay_save(jsonb)', $o$cheque_amount = excluded.cheque_amount, $o$, '');
select pg_temp.swap('public.salary_pay_save(jsonb)', $o$v_old.cheque_amount, v_old.joined_on, v_old.group_id)$o$, $n$v_old.joined_on, v_old.group_id)$n$);
select pg_temp.swap('public.salary_pay_save(jsonb)', $o$v_new.cheque_amount, v_new.joined_on, v_new.group_id)$o$, $n$v_new.joined_on, v_new.group_id)$n$);
select pg_temp.swap('public.salary_pay_save(jsonb)', $o$'cheque', v_old.cheque_amount, $o$, '');
select pg_temp.swap('public.salary_pay_save(jsonb)', $o$'cheque', v_new.cheque_amount, $o$, '');

create or replace function public.salary_adjust_save(p_user uuid, p_month date, p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2); v_month date := date_trunc('month', p_month)::date; v_level integer := attendance.salary_level(a.id, p_user); v_old attendance.pay_adjustments; v_new attendance.pay_adjustments; k text;
  v_hidden constant text[] := array['tenant_id', 'user_profile_id', 'updated_at', 'updated_by', 'arrears_b', 'voucher_b', 'ot_b', 'balance_b'];
begin
  if v_level < 2 or (p_user = a.id and v_level < 3) then raise exception 'This salary is not yours to change' using errcode = '42501'; end if;
  perform public.assert_json_keys(p, array['arrears_a', 'voucher_a', 'ot_a', 'incentive', 'balance_a', 'other_deduction', 'note'], 'changes');
  foreach k in array array['arrears_a', 'voucher_a', 'ot_a', 'incentive', 'other_deduction'] loop
    if (p ->> k)::numeric < 0 then raise exception 'Amounts cannot be below zero' using errcode = '22023'; end if;
  end loop;
  select * into v_old from attendance.pay_adjustments where user_profile_id = p_user and month = v_month for update;
  insert into attendance.pay_adjustments as t (user_profile_id, month, tenant_id, arrears_a, voucher_a, ot_a, incentive, balance_a, other_deduction, note, updated_by)
  values (p_user, v_month, a.tenant_id, coalesce((p ->> 'arrears_a')::numeric, 0), coalesce((p ->> 'voucher_a')::numeric, 0), coalesce((p ->> 'ot_a')::numeric, 0), coalesce((p ->> 'incentive')::numeric, 0),
    coalesce((p ->> 'balance_a')::numeric, 0), coalesce((p ->> 'other_deduction')::numeric, 0), nullif(btrim(p ->> 'note'), ''), a.id)
  on conflict (user_profile_id, month) do update set arrears_a = excluded.arrears_a, voucher_a = excluded.voucher_a, ot_a = excluded.ot_a, incentive = excluded.incentive,
    balance_a = excluded.balance_a, other_deduction = excluded.other_deduction, note = excluded.note, updated_at = now(), updated_by = a.id returning * into v_new;
  perform attendance.salary_log_add(a, p_user, 'month_changed', case when v_old.user_profile_id is not null then to_jsonb(v_old) - v_hidden end, to_jsonb(v_new) - v_hidden);
end $$;

create or replace function public.salary_settings() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2, true); x attendance.pay_settings;
begin
  select * into x from attendance.pay_settings where tenant_id = a.tenant_id;
  return jsonb_build_object('basic_percent', coalesce(x.basic_percent, 50), 'hra_percent', coalesce(x.hra_percent, 50), 'leave_credit', coalesce(x.leave_credit, 0), 'late_count', coalesce(x.late_count, 0),
    'late_days', coalesce(x.late_days, 0.5), 'letterhead', coalesce(x.letterhead, '{}'::jsonb), 'month_days', (attendance.settings_for(a.tenant_id)).month_days);
end $$;

select pg_temp.swap('public.salary_settings_save(jsonb)', $o$array['leave_credit', 'leave_credit_part_b', $o$, $n$array['basic_percent', 'hra_percent', 'leave_credit', $n$);
select pg_temp.swap('public.salary_settings_save(jsonb)', $o$(tenant_id, leave_credit, leave_credit_part_b, $o$, $n$(tenant_id, basic_percent, hra_percent, leave_credit, $n$);
select pg_temp.swap('public.salary_settings_save(jsonb)', $o$(p ->> 'leave_credit')::numeric, (p ->> 'leave_credit_part_b')::boolean, $o$, $n$(p ->> 'basic_percent')::numeric, (p ->> 'hra_percent')::numeric, (p ->> 'leave_credit')::numeric, $n$);
select pg_temp.swap('public.salary_settings_save(jsonb)', $o$leave_credit_part_b = excluded.leave_credit_part_b, $o$, $n$basic_percent = excluded.basic_percent, hra_percent = excluded.hra_percent, $n$);
