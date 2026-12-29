-- Merge the reviewed Bandra House Keeping entry into the shared Housekeeping
-- department. The reference checks deliberately stop on unexpected live data.
do $merge$
declare
  source public.departments;
  target public.departments;
  reference record;
  has_rows boolean;
  before_merge jsonb;
begin
  begin
    select d.* into strict source
    from public.departments d
    join public.branches b on b.id = d.branch_id and b.tenant_id = d.tenant_id
    where d.is_active and d.code = 'HOUSE_KEEPING' and upper(b.name) = 'BANDRA'
      and upper(d.name) = 'HOUSE KEEPING'
    for update of d;
  exception when no_data_found then
    return;
  end;

  select d.* into strict target
  from public.departments d
  where d.tenant_id = source.tenant_id and d.is_active and d.code = 'HSK'
    and d.branch_id is null and upper(d.name) = 'HOUSEKEEPING'
  for update;

  if source.head_id is not null or target.head_id is not null
    or source.is_crm or target.is_crm
    or exists (select 1 from public.department_permission_overrides
      where department_id in (source.id, target.id))
    or exists (select 1 from public.form_audience_rules
      where department_id in (source.id, target.id))
    or exists (select 1 from attendance.approvers where department_id in (source.id, target.id))
    or exists (select 1 from attendance.salary_access where department_id in (source.id, target.id)) then
    raise exception 'Housekeeping scope or access changed after the merge review';
  end if;

  -- Only retire a rule when the canonical department already has the same
  -- effective assignment, scope, priority and dates. Keep the original rule.
  if exists (
    select 1 from public.pc_responsibilities p
    where p.department_id = source.id and p.revoked_at is null
      and not exists (
        select 1 from public.pc_responsibilities k
        where k.department_id = target.id and k.revoked_at is null
          and (k.tenant_id, k.coordinator_id, k.scope_kind, k.branch_id,
              k.responsibility, k.backup_rank, k.starts_on, k.ends_on)
            is not distinct from
              (p.tenant_id, p.coordinator_id, p.scope_kind, p.branch_id,
               p.responsibility, p.backup_rank, p.starts_on, p.ends_on)
      )
  ) then
    raise exception 'Housekeeping coordinator assignments need a fresh review';
  end if;

  select jsonb_build_object(
    'source_department', to_jsonb(source),
    'employee_ids', coalesce((select jsonb_agg(id) from public.user_profiles
      where department_id = source.id), '[]'::jsonb),
    'coordinator_rules', coalesce((select jsonb_agg(to_jsonb(p)) from public.pc_responsibilities p
      where p.department_id = source.id), '[]'::jsonb),
    'organization_history', coalesce((select jsonb_agg(jsonb_build_object('id', id,
      'old_department_id', old_department_id, 'new_department_id', new_department_id))
      from public.user_organization_history where source.id in (old_department_id, new_department_id)), '[]'::jsonb)
  ) into before_merge;

  update public.pc_responsibilities
  set revoked_at = now(), revoke_reason = 'Equivalent rule retained on shared Housekeeping', updated_at = now()
  where department_id = source.id and revoked_at is null;
  update public.pc_responsibilities set department_id = target.id, updated_at = now()
  where department_id = source.id;
  update public.user_profiles set department_id = target.id, updated_at = now()
  where department_id = source.id;
  update public.user_organization_history
  set old_department_id = case when old_department_id = source.id then target.id else old_department_id end,
      new_department_id = case when new_department_id = source.id then target.id else new_department_id end
  where source.id in (old_department_id, new_department_id);

  -- Catch any unreviewed dependency, especially ON DELETE CASCADE/SET NULL.
  for reference in
    select c.conrelid::regclass as relation, a.attname as column_name
    from pg_constraint c
    left join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      and cardinality(c.conkey) = 1 and cardinality(c.confkey) = 1
      and c.confkey[1] = (select attnum from pg_attribute where attrelid = c.confrelid and attname = 'id')
    where c.contype = 'f' and c.confrelid = 'public.departments'::regclass
  loop
    if reference.column_name is null then
      raise exception 'Unreviewed department foreign key in %', reference.relation;
    end if;
    execute format('select exists(select 1 from %s where %I = $1)', reference.relation, reference.column_name)
      into has_rows using source.id;
    if has_rows then
      raise exception 'Unreviewed Housekeeping reference in %.%', reference.relation, reference.column_name;
    end if;
  end loop;

  insert into public.audit_logs (tenant_id, action, module, record_id, old_value, new_value)
  values (source.tenant_id, 'department_duplicate_merged', 'organization', target.id,
    before_merge, jsonb_build_object('department_id', target.id, 'department_code', target.code));
  delete from public.departments where id = source.id;
end
$merge$;

-- A shared name overlaps every branch. Two different branches can deliberately
-- have local departments with the same name. Follow the existing code guard's
-- advisory locking approach for concurrent saves.
create or replace function public.enforce_department_name_uniqueness()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  normalized text := regexp_replace(lower(new.name), '[[:space:]_-]+', '', 'g');
begin
  if not new.is_active then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.is_active
    and (new.tenant_id, new.branch_id, normalized) is not distinct from
      (old.tenant_id, old.branch_id, regexp_replace(lower(old.name), '[[:space:]_-]+', '', 'g')) then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(new.tenant_id::text || ':department-name:' || normalized, 0));
  if exists (
    select 1 from public.departments d
    where d.tenant_id = new.tenant_id and d.is_active and d.id is distinct from new.id
      and regexp_replace(lower(d.name), '[[:space:]_-]+', '', 'g') = normalized
      and (d.branch_id is null or new.branch_id is null or d.branch_id = new.branch_id)
  ) then
    raise exception 'An active department with this name already exists in the selected branch scope'
      using errcode = '23505';
  end if;
  return new;
end
$$;

create or replace trigger enforce_department_name_uniqueness_before_write
before insert or update of tenant_id, branch_id, name, is_active on public.departments
for each row execute function public.enforce_department_name_uniqueness();

revoke all on function public.enforce_department_name_uniqueness() from public, anon, authenticated, service_role;
