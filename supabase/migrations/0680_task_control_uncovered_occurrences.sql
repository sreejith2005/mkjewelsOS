-- Show a person's dated recurring work awaiting coverage in Task Control's list.
-- The Tasks tab opts in. Reports and bulk actions keep their existing scope.
create function pg_temp.patch_0680(p_definition text, p_old text, p_new text)
returns text language plpgsql as $$
begin
  if (length(p_definition) - length(replace(p_definition, p_old, ''))) <> length(p_old) then
    raise exception '0680: expected one Task Control match for %', left(p_old, 80);
  end if;
  return replace(p_definition, p_old, p_new);
end;
$$;

do $$
declare definition text := replace(pg_get_functiondef('public.get_task_evidence_workspace(jsonb)'::regprocedure), E'\r', '');
begin
  definition := pg_temp.patch_0680(definition,
    $old$        when t.anytime and t.status<>'completed' then 'anytime_not_done'$old$,
    $new$        when t.anytime and t.status<>'completed' then 'anytime_not_done'
        when coverage.waiting then 'coverage_required'$new$);

  definition := pg_temp.patch_0680(definition,
    $old$    from public.task_instances t
    where t.tenant_id=v_actor.tenant_id and t.deleted_at is null and (t.id in (select c.work_id from canon c)$old$,
    $new$    from public.task_instances t
    cross join lateral (
      select coalesce(p_filter->>'include_coverage', '') = '1'
        and v_user is not null and t.coverage_original_assignee_id is not distinct from v_user
        and t.task_template_id is not null and not t.anytime
        and t.coverage_status is not distinct from 'coverage_required'
        and t.status not in ('completed', 'rejected')
        and not exists (select 1 from task_assignees a where a.task_instance_id=t.id
          and a.is_active and (a.role_at_task='doer' or a.role_at_task is null)) as waiting
    ) coverage
    where t.tenant_id=v_actor.tenant_id and t.deleted_at is null and (t.id in (select c.work_id from canon c)$new$);

  definition := pg_temp.patch_0680(definition,
    $old$        or v_cohort='today' and public.task_work_in_scope('today',coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime),t.status::text,t.actual_datetime))$old$,
    $new$        or v_cohort='today' and not coverage.waiting and public.task_work_in_scope('today',coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime),t.status::text,t.actual_datetime))$new$);

  definition := pg_temp.patch_0680(definition,
    $old$      and (v_user is null or exists(select 1 from task_assignees a
            where a.task_instance_id=t.id and a.is_active and a.user_profile_id=v_user))$old$,
    $new$      and (v_user is null or coverage.waiting or exists(select 1 from task_assignees a
            where a.task_instance_id=t.id and a.is_active and a.user_profile_id=v_user))$new$);

  definition := pg_temp.patch_0680(definition,
    $old$      (t.status not in ('completed','rejected') and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<now()) as is_overdue,$old$,
    $new$      (t.reason is distinct from 'coverage_required' and t.status not in ('completed','rejected')
        and coalesce(t.revised_datetime,t.due_datetime,t.planned_datetime)<now()) as is_overdue,$new$);

  definition := pg_temp.patch_0680(definition,
    $old$    select * from scope where work_kind not like 'fms%'$old$,
    $new$    select * from scope where work_kind not like 'fms%' and reason is distinct from 'coverage_required'$new$);

  definition := pg_temp.patch_0680(definition,
    $old$count(*) filter(where reason='no_active_doer')) as value from selected$old$,
    $new$count(*) filter(where reason in ('no_active_doer','coverage_required'))) as value from selected$new$);

  execute definition;
end;
$$;
