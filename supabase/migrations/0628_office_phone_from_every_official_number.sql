-- 0628: every official number in Users counts as an office phone (owner 2026-12-25).
--
-- 0616 read only the person's own Official mobile. Since 0622 a person can also have more official numbers, use a shared
-- phone, or have the phone of their department or designation; those people were told they have no office phone.
--
--   * customer.office_phones(profile): the numbers a person is reached on for the office. Their Official mobile, their own
--     extra numbers, shared phones they use now, and phones of their department or designation that nobody is named for
--     when there are phones enough for everyone in it. With more people than phones JewelOS cannot know who holds one,
--     and guessing would read somebody's personal phone: they are 'shared' until "Used now by" names them.
--   * office_phone_status: 'ok', 'same_as_personal', 'shared' or 'none'. A personal number is never an office phone.
set search_path = public, extensions;

create function customer.office_phones(p_profile uuid) returns table (phone text, sure boolean)
language sql stable security definer set search_path = '' as $$
  select customer.normalize_phone(u.official_mobile), true from public.user_profiles u where u.id = p_profile and customer.normalize_phone(u.official_mobile) is not null
  union all
  select customer.normalize_phone(n.phone), n.user_profile_id is not distinct from u.id or exists (select 1 from public.official_number_users x where x.number_id = n.id and x.user_profile_id = u.id and x.to_at is null)
      or (select count(*) from public.official_numbers o where o.tenant_id = u.tenant_id and o.removed_at is null and o.belongs_to = n.belongs_to
            and o.department_id is not distinct from n.department_id and o.designation_id is not distinct from n.designation_id
            and not exists (select 1 from public.official_number_users x where x.number_id = o.id and x.to_at is null))
         >= (select count(*) from public.user_profiles w where w.tenant_id = u.tenant_id and w.account_status = 'active' and w.working_status = 'active' and w.removed_at is null
            and case n.belongs_to when 'department' then w.department_id = n.department_id else w.designation_id = n.designation_id end
            -- Somebody named for one of these phones needs no other.
            and not exists (select 1 from public.official_number_users x join public.official_numbers o on o.id = x.number_id
              where x.user_profile_id = w.id and x.to_at is null and o.removed_at is null and o.belongs_to = n.belongs_to
                and o.department_id is not distinct from n.department_id and o.designation_id is not distinct from n.designation_id))
    from public.user_profiles u join public.official_numbers n on n.tenant_id = u.tenant_id and n.removed_at is null
   where u.id = p_profile and customer.normalize_phone(n.phone) is not null
     and (n.belongs_to = 'person' and n.user_profile_id = u.id
       or exists (select 1 from public.official_number_users x where x.number_id = n.id and x.user_profile_id = u.id and x.to_at is null)
       or (n.belongs_to = 'department' and n.department_id = u.department_id or n.belongs_to = 'designation' and n.designation_id = u.designation_id)
          and not exists (select 1 from public.official_number_users x where x.number_id = n.id and x.to_at is null));
$$;
revoke all on function customer.office_phones(uuid) from public, anon, authenticated;

create or replace function customer.office_phone_status(p_profile uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when bool_or(o.sure and o.phone is distinct from customer.normalize_phone(u.personal_mobile)) then 'ok'
    when bool_or(o.sure) then 'same_as_personal'
    when count(o.phone) > 0 then 'shared'
    else 'none' end
    from public.user_profiles u left join lateral customer.office_phones(u.id) o on true where u.id = p_profile group by u.id;
$$;

create or replace function public.calls_phone_history_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile(); v_office text;
begin
  if v_me.id is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not public.has_permission('calls.phone_history') then return jsonb_build_object('status', 'off'); end if;
  v_office := customer.office_phone_status(v_me.id);
  return jsonb_build_object(
    'status', case v_office when 'ok' then 'on' when 'same_as_personal' then 'same_as_personal' else 'no_office_number' end,
    -- Only the last four digits of each: enough for the person to know which phone is meant.
    'office_number', case when v_office = 'ok' then (select string_agg(distinct '••••••' || right(o.phone, 4), ' or ')
      from customer.office_phones(v_me.id) o where o.sure and o.phone is distinct from customer.normalize_phone(v_me.personal_mobile)) end);
end $$;
