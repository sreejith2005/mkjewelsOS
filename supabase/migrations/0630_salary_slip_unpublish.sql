-- 0630: Published salary slips can be taken back (owner 2026-12-25).
--
--  * Whoever may publish a person's slip may unpublish it; the person then no longer sees it. Publishing again makes a new one.
--  * What had been published stays in attendance.salary_log. audit_logs says who took back whose slip, never an amount.
--  * An unread "Salary slip ready" for that month is closed with it.
set search_path = public, extensions;

-- salary_actor checks the Developer Mode part and the access, as for every other salary function.
create function public.attendance_salary_unpublish(p_month date, p_users uuid[]) returns integer language plpgsql security definer set search_path = public as $$
declare a public.user_profiles := attendance.salary_actor(2); v_month date := date_trunc('month', p_month)::date; v_user uuid; v_level integer; v_old attendance.payslips; v_count integer := 0;
begin
  if v_month is null or coalesce(array_length(p_users, 1), 0) = 0 or array_length(p_users, 1) > 2000 then raise exception 'Choose whose slips to unpublish' using errcode = '22023'; end if;
  foreach v_user in array p_users loop
    v_level := attendance.salary_level(a.id, v_user);
    if v_level < 2 or (v_user = a.id and v_level < 3) then raise exception 'A chosen slip is not yours to unpublish' using errcode = '42501'; end if;
    delete from attendance.payslips where user_profile_id = v_user and month = v_month and tenant_id = a.tenant_id returning * into v_old;
    -- Somebody without a published slip is passed over.
    continue when not found;
    perform attendance.salary_log_add(a, v_user, 'slip_unpublished',
      jsonb_build_object('month', v_month, 'net', v_old.net, 'version', v_old.version, 'published_at', v_old.published_at, 'published_by', v_old.published_by, 'slip', v_old.slip), null);
    update public.notifications set is_read = true, read_at = coalesce(read_at, now())
     where user_profile_id = v_user and tenant_id = a.tenant_id and event_type = 'attendance_payslip' and is_read is not true
       and message = 'Your salary slip for ' || to_char(v_month, 'Mon YYYY') || ' is ready.';
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;
revoke all on function public.attendance_salary_unpublish(date, uuid[]) from public, anon;
grant execute on function public.attendance_salary_unpublish(date, uuid[]) to authenticated;

notify pgrst, 'reload schema';
