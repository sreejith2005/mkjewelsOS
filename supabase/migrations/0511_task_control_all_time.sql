-- Keep the Task Control list and bulk selection on the same authorized scope.
-- An explicit All time request lifts the date predicates, while dated requests
-- retain their original defaults and validation.
create function pg_temp.patch_task_list(p_function regprocedure, p_before text, p_after text)
returns void language plpgsql as $$
declare
  v_definition text := pg_get_functiondef(p_function);
begin
  if length(v_definition) - length(replace(v_definition, p_before, '')) <> length(p_before) then
    raise exception 'Expected one task list patch marker in %', p_function;
  end if;
  execute replace(v_definition, p_before, p_after);
end;
$$;

select pg_temp.patch_task_list('public.get_task_evidence_workspace(jsonb)',
  $before$v_actor user_profiles; v_from date;$before$,
  $after$v_actor user_profiles; v_all_time boolean := coalesce(p_filter->>'range' = 'all_time', false); v_from date;$after$);
select pg_temp.patch_task_list('public.get_task_evidence_workspace(jsonb)',
  $before$if v_to<v_from or v_to-v_from>366 then$before$,
  $after$if not v_all_time and (v_to<v_from or v_to-v_from>366) then$after$);
select pg_temp.patch_task_list('public.get_task_evidence_workspace(jsonb)',
  $before$and (t.planned_datetime at time zone 'Asia/Kolkata')::date between v_from and v_to$before$,
  $after$and (v_all_time or (t.planned_datetime at time zone 'Asia/Kolkata')::date between v_from and v_to)$after$);
select pg_temp.patch_task_list('public.get_task_evidence_workspace(jsonb)',
  $before$and ((coalesce(fis.planned_datetime,fis.activated_at,fis.created_at) at time zone 'Asia/Kolkata')::date between v_from and v_to$before$,
  $after$and (v_all_time or (coalesce(fis.planned_datetime,fis.activated_at,fis.created_at) at time zone 'Asia/Kolkata')::date between v_from and v_to$after$);
select pg_temp.patch_task_list('public.get_task_evidence_workspace(jsonb)',
  $before$'filters',jsonb_build_object('from',v_from,'to',v_to,$before$,
  $after$'filters',jsonb_build_object('from',case when not v_all_time then v_from end,
      'to',case when not v_all_time then v_to end, 'range',case when v_all_time then 'all_time' end,$after$);

-- Cancelling a run blocks unfinished visits and keeps their assignment history.
-- All Tasks must apply the same cancellation scope as the FMS board and Task
-- Control before computing status counts, pages and search results.
select pg_temp.patch_task_list('public.task_workspace_page(jsonb,integer,integer)',
  $before$where i.tenant_id=a.tenant_id and cardinality(s.assigned_to)>0$before$,
  $after$where i.tenant_id=a.tenant_id and cardinality(s.assigned_to)>0
    and (i.status<>'cancelled' or s.status='completed')$after$);

notify pgrst, 'reload schema';
