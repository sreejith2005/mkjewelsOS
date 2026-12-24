-- 0613: Follow-up 1, 2 and 3 as sections, and follow-ups on every task in the reports (owner 2026-12-24).
--
-- 1. The Process Coordinator's lists (Daily Checklist, Delegation, FMS) are split by the follow-up a task waits for now:
--      '1' '2' '3'  open supervised work due today or overdue. It waits for the later of the follow-up of this time of day
--                   (before 1 pm: 1, before 5 pm: 2, then 3) and the one after the last follow-up made today.
--      'done'       Follow-up 3 of today is made and the work is still open.
--      'mine'       the coordinator's own open work, which nobody asks them to follow up.
--      'other'      completed today, due on a later day, or without a due date.
--    The slot rule and what counts for a slot stay those of 0598.
-- 2. Reports: for each assignment, how many times it was followed up (3 or more, 2, 1, none), and for delayed work (completed
--    late, or overdue) whether anyone followed it up. The EM report counts by employee; Supervision by coordinator (their own
--    follow-ups) and by employee. The records behind each count list every follow-up.
--
-- Nothing here changes work or who may see it: both reports keep their own context function, so their permissions stay.
set search_path = public, extensions;

create function pg_temp.patch_0613(sig text, old_text text, new_text text)
returns void language plpgsql as $$
declare body text; matches int;
begin
  body := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  matches := (length(body) - length(replace(body, old_text, ''))) / length(old_text);
  if matches <> 1 then raise exception '0613: unexpected contract in % (% matches of %)', sig, matches, left(old_text, 60); end if;
  execute replace(body, old_text, new_text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. Sections
-- ---------------------------------------------------------------------------------------------
create function pc_follow_up_section(p_supervised boolean, p_bucket text, p_due timestamptz, p_followed text[], p_now timestamptz, p_tz text)
returns text language sql stable set search_path = public as $$
  select case
    when p_bucket = 'done' then 'other'
    when not p_supervised then 'mine'
    when p_due is null or (p_due at time zone p_tz)::date > (p_now at time zone p_tz)::date then 'other'
    else (select case when n > 3 then 'done' else n::text end from (select greatest(
      case pc_follow_up_slot_of(p_now, p_tz) when 'morning' then 1 when 'afternoon' then 2 else 3 end,
      case when 'evening' = any (p_followed) then 4 when 'afternoon' = any (p_followed) then 3 when 'morning' = any (p_followed) then 2 else 1 end) n) x) end
$$;

select pg_temp.patch_0613('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$v_doer uuid; q text;$o$, $n$v_doer uuid; v_follow text; q text;$n$);
select pg_temp.patch_0613('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$'doer_id','query']<>$o$, $n$'doer_id','query','follow']<>$n$);
select pg_temp.patch_0613('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$q:=btrim(coalesce(f->>'query',''));$o$, $n$q:=btrim(coalesce(f->>'query','')); v_follow:=nullif(f->>'follow','');$n$);
select pg_temp.patch_0613('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$or length(q)>200 then$o$, $n$or length(q)>200 or v_follow not in ('auto','1','2','3','done','mine','other') then$n$);
select pg_temp.patch_0613('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$with typed as materialized (select * from pc_work_rows_v1(a.id,a.tenant_id,tz) r where r.category=v_category),$o$,
  $n$with typed as materialized (select r.*,pc_follow_up_section(r.supervised,r.bucket,r.due,r.followed_slots,now(),tz) follow
    from pc_work_rows_v1(a.id,a.tenant_id,tz) r where r.category=v_category),$n$);
select pg_temp.patch_0613('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$  listed as materialized (
    select * from in_stage v where$o$,
  $n$  matched as materialized (
    select * from in_stage v where$n$);
-- 'auto' opens the section of this time of day, or the first one with work. No section asked for: every row, as before.
select pg_temp.patch_0613('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$lower(q))>0)
  ), numbered as ($o$,
  $n$lower(q))>0)
  ), counted as materialized (select k.key,(select count(*)::int from matched m where m.follow=k.key) n,k.ord
    from unnest(array['1','2','3','done','mine','other']) with ordinality k(key,ord)),
  chosen as materialized (select case when v_follow='auto' then coalesce((select key from counted where n>0 order by
      (key=case pc_follow_up_slot_of(now(),tz) when 'morning' then '1' when 'afternoon' then '2' else '3' end) desc,ord limit 1),'1') else v_follow end key),
  listed as materialized (select m.* from matched m cross join chosen c where c.key is null or m.follow=c.key),
  numbered as ($n$);
select pg_temp.patch_0613('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$    'flows',coalesce($o$,
  $n$    'follow',(select key from chosen),'sections',(select jsonb_object_agg(key,n) from counted),
    'flows',coalesce($n$);
-- Everyone stays in the list; the numbers are those of the section shown.
select pg_temp.patch_0613('public.get_pc_work_list_v1(jsonb,integer,integer)',
  $o$      from (select d.id,count(*)::int total,count(*) filter(where v.bucket='overdue')::int overdue,
          count(*) filter(where cardinality(v.followed_slots)>0)::int followed
        from in_stage v cross join lateral$o$,
  $n$      from (select d.id,count(*) filter(where c.key is null or v.follow=c.key)::int total,
          count(*) filter(where v.bucket='overdue' and (c.key is null or v.follow=c.key))::int overdue,
          count(*) filter(where cardinality(v.followed_slots)>0)::int followed
        from in_stage v cross join chosen c cross join lateral$n$);

-- Home: how many wait for each follow-up, per type of work.
select pg_temp.patch_0613('public.get_pc_home_work_v1(text,integer)',
  $o$with shaped as materialized (select * from pc_work_rows_v1(a.id,a.tenant_id,tz)),$o$,
  $n$with shaped as materialized (select r.*,pc_follow_up_section(r.supervised,r.bucket,r.due,r.followed_slots,v_now,tz) follow from pc_work_rows_v1(a.id,a.tenant_id,tz) r),$n$);
select pg_temp.patch_0613('public.get_pc_home_work_v1(text,integer)',
  $o$'overdue',(select count(*) from viewed v where v.category=c.category and v.bucket='overdue')))$o$,
  $n$'overdue',(select count(*) from viewed v where v.category=c.category and v.bucket='overdue'),
        'follow',(select jsonb_build_object('1',count(*) filter(where v.follow='1'),'2',count(*) filter(where v.follow='2'),'3',count(*) filter(where v.follow='3'))
          from viewed v where v.category=c.category)))$n$);

-- ---------------------------------------------------------------------------------------------
-- 2. Follow-ups on each assignment
-- ---------------------------------------------------------------------------------------------
-- One entry per save by a person, with the same actions as the follow-up slots. p_actor: only that coordinator's.
create function work_follow_ups_v1(p_work uuid, p_doer uuid, p_actor uuid)
returns table(at timestamptz, action text, actor_id uuid, remark text, revised_to timestamptz)
language sql stable security definer set search_path = public as $$
  select distinct on (x.created_at, x.action, x.actor_id) x.created_at, x.action, x.actor_id, x.remark, x.revised_to
  from supervision_activities x
  where coalesce(x.task_instance_id, x.fms_instance_stage_id) = p_work and x.doer_id = p_doer and x.actor_id is not null
    and (p_actor is null or x.actor_id = p_actor) and pc_follow_up_counts(x.action)
  order by x.created_at, x.action, x.actor_id
$$;

create function work_follow_up_log_v1(p_work uuid, p_doer uuid, p_actor uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', f.at, 'action', f.action, 'by', u.employee_name, 'remark', f.remark, 'revised_to', f.revised_to) order by f.at), '[]'::jsonb)
  from work_follow_ups_v1(p_work, p_doer, p_actor) f left join user_profiles u on u.id = f.actor_id
$$;

-- Whether an assignment belongs to one of the follow-up counts.
create function follow_up_selected_v1(p_selector text, p_bucket text, p_work uuid, p_doer uuid, p_actor uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_bucket <> 'excluded' and (p_selector not like 'delayed%' or p_bucket in ('late', 'overdue'))
    and (select case p_selector when 'follow_ups_3' then count(*) >= 3 when 'follow_ups_2' then count(*) = 2 when 'follow_ups_1' then count(*) = 1
      when 'follow_ups_0' then count(*) = 0 when 'delayed_followed_up' then count(*) > 0 when 'delayed_not_followed_up' then count(*) = 0 else false end
      from work_follow_ups_v1(p_work, p_doer, p_actor))
$$;

create function follow_up_counts_json(p_total bigint, p_three bigint, p_two bigint, p_one bigint, p_follow_ups numeric, p_delayed bigint, p_delayed_followed bigint)
returns jsonb language sql immutable as $$
  select jsonb_build_object('total', p_total, 'three', p_three, 'two', p_two, 'one', p_one, 'none', p_total - p_three - p_two - p_one,
    'follow_ups', coalesce(p_follow_ups, 0), 'delayed', p_delayed, 'delayed_followed_up', p_delayed_followed, 'delayed_not_followed_up', p_delayed - p_delayed_followed)
$$;

-- The EM report: by employee, over the same assignments as its other figures.
create function get_performance_follow_ups_v1(p_context jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = public set plan_cache_mode = force_custom_plan as $$
declare c jsonb;
begin
  c := task_performance_context_v1(p_context);
  return (
    with r as materialized (
      select x.person_id, x.bucket, (select count(*) from work_follow_ups_v1(x.work_id, x.person_id, null)) n
      from performance_work_rows_v1((c->>'tenant_id')::uuid, (c->>'start_at')::timestamptz, (c->>'end_at')::timestamptz, (c->>'branch_id')::uuid,
        (c->>'department_id')::uuid, (c->>'user_profile_id')::uuid, (c->>'flow_id')::uuid, c->>'kind', false, (c->>'include_inactive')::boolean) x
      where x.bucket <> 'excluded' and (c->>'designation_id' is null
        or x.person_id in (select du.id from user_profiles du where du.designation_id = (c->>'designation_id')::uuid))
    ), g as (
      select r.person_id, grouping(r.person_id) = 1 as everyone, follow_up_counts_json(count(*), count(*) filter (where n >= 3), count(*) filter (where n = 2),
        count(*) filter (where n = 1), sum(n), count(*) filter (where bucket in ('late', 'overdue')), count(*) filter (where bucket in ('late', 'overdue') and n > 0)) counts
      from r group by grouping sets ((r.person_id), ())
    )
    select jsonb_build_object('summary', (select counts from g where everyone),
      'employees', coalesce((select jsonb_agg(jsonb_build_object('id', g.person_id, 'name', u.employee_name) || g.counts order by u.employee_name, u.id)
        from g join user_profiles u on u.id = g.person_id where not g.everyone), '[]'::jsonb)));
end $$;

-- Supervision: by coordinator (their own follow-ups; shared work counts under each) and by employee.
create function get_supervision_follow_ups_v1(p_context jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = public set plan_cache_mode = force_custom_plan as $$
declare c jsonb; v_coord uuid;
begin
  c := supervision_context_v1(p_context);
  v_coord := (c->>'coordinator_id')::uuid;
  return (
    with f as materialized (select work_id, person_id, bucket, coordinator_ids from supervision_assignments_v1(c, false) where bucket <> 'excluded'),
    r as materialized (select f.person_id, f.bucket, (select count(*) from work_follow_ups_v1(f.work_id, f.person_id, v_coord)) n from f),
    p as materialized (
      select k.id coordinator_id, f.bucket, (select count(*) from work_follow_ups_v1(f.work_id, f.person_id, k.id)) n
      from f cross join lateral unnest(f.coordinator_ids) k(id) where k.id is not null and (v_coord is null or k.id = v_coord)
    ), people as (
      select r.person_id, grouping(r.person_id) = 1 as everyone, follow_up_counts_json(count(*), count(*) filter (where n >= 3), count(*) filter (where n = 2),
        count(*) filter (where n = 1), sum(n), count(*) filter (where bucket in ('late', 'overdue')), count(*) filter (where bucket in ('late', 'overdue') and n > 0)) counts
      from r group by grouping sets ((r.person_id), ())
    ), pcs as (
      select p.coordinator_id, follow_up_counts_json(count(*), count(*) filter (where n >= 3), count(*) filter (where n = 2),
        count(*) filter (where n = 1), sum(n), count(*) filter (where bucket in ('late', 'overdue')), count(*) filter (where bucket in ('late', 'overdue') and n > 0)) counts
      from p group by p.coordinator_id
    )
    select jsonb_build_object('summary', (select counts from people where everyone),
      'employees', coalesce((select jsonb_agg(jsonb_build_object('id', g.person_id, 'name', u.employee_name) || g.counts order by u.employee_name, u.id)
        from people g join user_profiles u on u.id = g.person_id where not g.everyone), '[]'::jsonb),
      'coordinators', coalesce((select jsonb_agg(jsonb_build_object('id', g.coordinator_id, 'name', u.employee_name) || g.counts order by u.employee_name, u.id)
        from pcs g join user_profiles u on u.id = g.coordinator_id), '[]'::jsonb)));
end $$;

-- The records behind the counts, each with its follow-ups.
select pg_temp.patch_0613('public.get_task_performance_records_v1(jsonb,text,text,integer,integer)',
  $o$'excluded','backlog') then$o$,
  $n$'excluded','backlog',
      'follow_ups_3','follow_ups_2','follow_ups_1','follow_ups_0','delayed_followed_up','delayed_not_followed_up') then$n$);
select pg_temp.patch_0613('public.get_task_performance_records_v1(jsonb,text,text,integer,integer)',
  $o$        else x.bucket=p_bucket end$o$,
  $n$        when 'follow_ups_3' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        when 'follow_ups_2' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        when 'follow_ups_1' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        when 'follow_ups_0' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        when 'delayed_followed_up' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        when 'delayed_not_followed_up' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,null)
        else x.bucket=p_bucket end$n$);
select pg_temp.patch_0613('public.get_task_performance_records_v1(jsonb,text,text,integer,integer)',
  $o$'excluded_reason',d.excluded_reason,$o$,
  $n$'excluded_reason',d.excluded_reason,'follow_up_log',work_follow_up_log_v1(d.work_id,d.person_id,null),$n$);

select pg_temp.patch_0613('public.get_supervision_records_v1(jsonb,text,integer,integer)',
  $o$      'completed_after_follow_up','temporary') then$o$,
  $n$      'completed_after_follow_up','temporary',
      'follow_ups_3','follow_ups_2','follow_ups_1','follow_ups_0','delayed_followed_up','delayed_not_followed_up') then$n$);
select pg_temp.patch_0613('public.get_supervision_records_v1(jsonb,text,integer,integer)',
  $o$      else x.bucket=p_bucket end$o$,
  $n$      when 'follow_ups_3' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,(c->>'coordinator_id')::uuid)
      when 'follow_ups_2' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,(c->>'coordinator_id')::uuid)
      when 'follow_ups_1' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,(c->>'coordinator_id')::uuid)
      when 'follow_ups_0' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,(c->>'coordinator_id')::uuid)
      when 'delayed_followed_up' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,(c->>'coordinator_id')::uuid)
      when 'delayed_not_followed_up' then follow_up_selected_v1(p_bucket,x.bucket,x.work_id,x.person_id,(c->>'coordinator_id')::uuid)
      else x.bucket=p_bucket end$n$);
select pg_temp.patch_0613('public.get_supervision_records_v1(jsonb,text,integer,integer)',
  $o$'temporary',p.temporary,$o$,
  $n$'temporary',p.temporary,'follow_up_log',work_follow_up_log_v1(p.work_id,p.person_id,(c->>'coordinator_id')::uuid),$n$);

revoke all on function pc_follow_up_section(boolean,text,timestamptz,text[],timestamptz,text),work_follow_ups_v1(uuid,uuid,uuid),
  work_follow_up_log_v1(uuid,uuid,uuid),follow_up_selected_v1(text,text,uuid,uuid,uuid),
  follow_up_counts_json(bigint,bigint,bigint,bigint,numeric,bigint,bigint) from public, anon, authenticated, service_role;
revoke all on function get_performance_follow_ups_v1(jsonb),get_supervision_follow_ups_v1(jsonb) from public, anon, authenticated, service_role;
grant execute on function get_performance_follow_ups_v1(jsonb),get_supervision_follow_ups_v1(jsonb) to authenticated;

notify pgrst, 'reload schema';
