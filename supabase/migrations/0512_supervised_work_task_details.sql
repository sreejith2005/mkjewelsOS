-- Add the task card details only after the existing supervision scope,
-- sorting and page limit have been applied.
do $supervised_details$
declare
  definition text := pg_get_functiondef('public.get_supervised_work_v1(jsonb,integer,integer)'::regprocedure);
  original text := $original$
        'next_follow_up_at',n.next_follow_up_at,'supervised_since',n.supervised_since) order by n.position)
      from (select * from numbered order by position offset p_offset limit p_limit) n$original$;
  replacement text := $replacement$
        'next_follow_up_at',n.next_follow_up_at,'supervised_since',n.supervised_since,
        'details',jsonb_build_object(
          'assignedBy',case when n.kind='task' then author.employee_name else fms_assigners.names end,
          'description',case when n.kind='task' then t.description else stage.method end,
          'checklistCompleted',checklist.completed,
          'checklistTotal',checklist.total,
          'requiresUpload',coalesce(t.requires_upload,stage.requires_upload,false),
          'requiresForm',case when n.kind='task' then coalesce(t.requires_form,false) else stage.form_template_id is not null end
        )) order by n.position)
      from (select * from numbered order by position offset p_offset limit p_limit) n
      left join task_instances t on t.id=n.task_id and t.tenant_id=a.tenant_id
      left join user_profiles author on author.id=t.created_by and author.tenant_id=a.tenant_id
      left join fms_instance_stages step on step.id=n.stage_id
      left join fms_stages stage on stage.id=step.fms_stage_id
      left join lateral (
        select string_agg(distinct u.employee_name,', ' order by u.employee_name) names
        from fms_instance_stage_assignees fa
        join user_profiles u on u.id=fa.assigned_by and u.tenant_id=a.tenant_id
        where fa.fms_instance_stage_id=n.stage_id and fa.tenant_id=a.tenant_id
          and fa.is_active and fa.user_profile_id=any(n.doer_ids)
      ) fms_assigners on true
      left join lateral (
        select count(*)::int total,count(*) filter(where c.is_completed)::int completed
        from task_checklists c
        where c.task_instance_id=n.task_id and c.deleted_at is null
      ) checklist on true$replacement$;
begin
  definition := replace(definition,E'\r','');
  if strpos(definition,original)=0 then
    raise exception 'Supervised work details upgrade did not match the existing page';
  end if;
  execute replace(definition,original,replacement);
end $supervised_details$;
