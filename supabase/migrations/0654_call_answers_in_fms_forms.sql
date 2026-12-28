-- 0654: The call just made, for the form of an FMS step (owner 2026-12-28).
--
-- Somebody calls the client of an FMS step and then fills in the step's form. What the call already says (not answered, the
-- after-call sheet's outcome, interest, note and next follow-up, and the answers of the call's own form) opens in that form,
-- each answer still editable. Which question takes what is a fixed rule in packages/core/src/forms/fmsCallAnswers.ts: no AI,
-- no tokens, nothing leaves JewelOS.
--
-- This function only finds the call: the newest one with a number of this run's client, made by the person or by somebody the
-- step is assigned to, since the step was given (or earlier the same day) and in the last three days. A call that an earlier
-- step of the run was completed after belongs to that step and is not offered again. It never returns a number.
set search_path = public, extensions;

-- The numbers of a run's client: phone answers in the run's forms, an uploaded row's numbers, the client a run was started for.
create function fms_run_phones(p_instance uuid)
returns text[] language sql stable security definer set search_path = public as $$
  with i as (select * from fms_instances where id = p_instance),
  sent as (
    select s.id, s.data, s.form_template_id, s.template_snapshot from form_submissions s, i where s.tenant_id = i.tenant_id and s.id in (
      select v.form_submission_id from fms_instance_stages v where v.fms_instance_id = i.id and v.form_submission_id is not null
      union select case when i.context ->> 'form_submission_id' ~ '^[0-9a-f-]{36}$' then (i.context ->> 'form_submission_id')::uuid end)),
  answers as (
    select s.data ->> f.field_key as value from sent s join form_fields f on f.form_template_id = s.form_template_id and f.field_type = 'phone'
    union all
    select s.data ->> (f ->> 'field_key') from sent s cross join lateral jsonb_array_elements(case when jsonb_typeof(s.template_snapshot -> 'fields') = 'array' then s.template_snapshot -> 'fields' else '[]' end) f
      where f ->> 'field_type' = 'phone'
    union all
    select p.phone from fms_instance_trigger_sources t, i, customer.client_phones_all p where t.fms_instance_id = i.id and p.client_id = t.crm_client_id),
  numbers as (
    select customer.normalize_phone(value) as phone from answers
    union select unnest(r.phones) from fms_upload_private.records r where r.instance_id = p_instance)
  select coalesce(array_agg(distinct phone) filter (where phone is not null), '{}') from numbers
$$;

create function fms_step_call_v1(p_instance_stage_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a user_profiles := current_profile(); v fms_instance_stages; c customer.calls_all; v_phones text[]; v_since timestamptz;
begin
  perform assert_module_enabled('fms_builder');
  if a.id is null or not current_profile_is_active() then raise exception 'Sign in again' using errcode = '42501'; end if;
  select s.* into v from fms_instance_stages s join fms_instances i on i.id = s.fms_instance_id where s.id = p_instance_stage_id and i.tenant_id = a.tenant_id;
  if v.id is null or not can_read_fms_work_context(v.id) then raise exception 'FMS work context is not available to your account' using errcode = '42501'; end if;
  if not module_enabled('calls') then return null; end if;
  v_phones := fms_run_phones(v.fms_instance_id);
  if cardinality(v_phones) = 0 then return null; end if;
  v_since := greatest(now() - interval '3 days', least(coalesce(v.activated_at, v.created_at), date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'),
    (select max(x.actual_datetime) from fms_instance_stages x where x.fms_instance_id = v.fms_instance_id and x.id <> v.id and x.actual_datetime is not null));
  select x.* into c from customer.calls_all x
  where x.tenant_id = a.tenant_id and x.phone = any (v_phones) and x.status <> 'dialing' and coalesce(x.started_at, x.dialed_at) >= v_since
    and (x.staff_user_id = a.id or x.staff_user_id = any (coalesce(v.assigned_to, '{}')))
  order by coalesce(x.started_at, x.dialed_at) desc, x.id limit 1;
  if c.id is null then return null; end if;
  return jsonb_build_object('id', c.id, 'at', coalesce(c.started_at, c.dialed_at), 'direction', c.direction, 'channel', c.channel, 'mine', c.staff_user_id = a.id,
    'staff', (select u.employee_name from user_profiles u where u.id = c.staff_user_id), 'answered', coalesce(c.answered, false), 'duration_seconds', c.duration_seconds,
    'outcome', c.outcome, 'interest', c.interest, 'notes', c.notes,
    'follow_up_at', (select f.due_at from customer.follow_ups_all f where f.id = c.follow_up_id),
    -- The call's own form: question, type and the answer as people read it.
    'answers', coalesce((select jsonb_agg(jsonb_build_object('label', f.field_name, 'type', f.field_type, 'value', s.data -> f.field_key,
        'text', coalesce((select o ->> 'label' from jsonb_array_elements(case when jsonb_typeof(f.options) = 'array' then f.options else '[]' end) o
            where jsonb_typeof(o) = 'object' and o ->> 'value' = s.data ->> f.field_key limit 1),
          (select d.label from dropdown_masters d where f.option_source = 'dropdown_master' and d.master_type = f.dropdown_master_type and d.value = s.data ->> f.field_key
            and (d.tenant_id = a.tenant_id or d.tenant_id is null) order by d.tenant_id nulls last limit 1), s.data ->> f.field_key)) order by f.sort_order)
      from form_submissions s join form_fields f on f.form_template_id = s.form_template_id
      where s.id = c.form_submission_id and s.tenant_id = a.tenant_id and s.data ? f.field_key and f.field_type not in ('file', 'crm_photo', 'phone', 'section_header', 'divider')), '[]'::jsonb));
end $$;

-- The newest calls with a number.
create index if not exists calls_phone_idx on customer.calls_all (tenant_id, phone, dialed_at desc);

revoke all on function fms_run_phones(uuid), fms_step_call_v1(uuid) from public, anon, authenticated, service_role;
grant execute on function fms_step_call_v1(uuid) to authenticated;

notify pgrst, 'reload schema';
