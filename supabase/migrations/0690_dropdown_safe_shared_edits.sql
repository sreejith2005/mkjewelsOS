set search_path = public, extensions;

-- These lists normally store the option UUID in the records that use it.
-- A form linked to the same list can also store its text code in answers and rules.
create function public.dropdown_code_editable(p_item public.dropdown_masters)
returns boolean language sql stable set search_path = public as $$
  select p_item.tenant_id is not null
    and p_item.master_type in ('designation', 'task_category', 'resignation_reason')
    and (p_item.master_type <> 'designation' or lower(btrim(p_item.value)) <> 'process_coordinator')
    and not exists (
      select 1 from form_fields f
      join form_templates t on t.id = f.form_template_id
      where f.option_source = 'dropdown_master' and f.dropdown_master_type = p_item.master_type
        and t.tenant_id = p_item.tenant_id
    )
$$;
revoke all on function public.dropdown_code_editable(public.dropdown_masters) from public, anon, authenticated;

create or replace function public.protect_dropdown_master_identity()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if old.master_type is distinct from new.master_type then
      raise exception 'An existing option stays in its original list' using errcode = '23514';
    end if;
    if old.value is distinct from new.value and (
      not public.dropdown_code_editable(old)
      or (new.master_type = 'designation' and lower(btrim(new.value)) = 'process_coordinator')
    ) then
      raise exception 'This option has a protected value. You can still change its label.' using errcode = '23514';
    end if;
    if new.is_active and old.removed_at is not null then
      new.removed_at := null;
      new.removed_by := null;
    end if;
    return new;
  end if;

  -- Preserve the existing physical-delete protection for maintenance callers.
  if old.master_type = 'task_priority' then
    raise exception 'Task priority codes are fixed by the database contract' using errcode = '23514';
  end if;
  if exists (select 1 from user_profiles where designation_id = old.id)
    or exists (select 1 from resignations where resignation_reason_id = old.id)
    or exists (select 1 from task_instances where category_id = old.id)
    or exists (select 1 from task_templates where category_id = old.id)
    or exists (select 1 from user_profiles where old.master_type = 'week_off' and old.value = any(week_off)) then
    raise exception 'Delete this option through Dropdown Master to keep its history' using errcode = '23503';
  end if;
  return old;
end $$;

-- Keep both published RPC signatures. A label-only save can omit the code,
-- and older callers requesting deletion get the same audited retirement path.
do $$
declare
  v_change text := replace(pg_get_functiondef('public.change_dropdown_with_audit(text,uuid,text,text,text,integer,boolean)'::regprocedure), E'\r', '');
  v_usage text := pg_get_functiondef('public.dropdown_usage(text)'::regprocedure);
  v_update text := 'master_type = btrim(p_master_type), label = btrim(p_label), value = btrim(p_value),';
  v_delete text := $old$delete from dropdown_masters where id = p_record_id;
    v_new := v_old;$old$;
  v_old_usage text := $old$jsonb_build_object('id', m.id,$old$;
begin
  if strpos(v_change, v_update) = 0 or strpos(v_change, v_delete) = 0 or strpos(v_usage, v_old_usage) = 0 then
    raise exception 'Unexpected Dropdown Master RPC definition';
  end if;
  v_change := replace(v_change, v_update, 'master_type = btrim(p_master_type), label = btrim(p_label),
      value = case when p_value is null or p_value = v_old.value then v_old.value else btrim(p_value) end,');
  execute replace(v_change, v_delete, 'perform public.delete_dropdown_option_with_audit(p_record_id);
    return v_old;');
  execute replace(v_usage, v_old_usage, $new$jsonb_build_object('id', m.id,
        'codeEditable', public.dropdown_code_editable(m),
        'deleteBlockers', case when m.master_type = 'designation' then to_jsonb(public.designation_settings(m.id)) else '[]'::jsonb end,$new$);
end $$;
