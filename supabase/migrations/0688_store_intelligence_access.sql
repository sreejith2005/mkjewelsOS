-- 0688: Store Intelligence, who sees what (owner, 2 January 2027).
-- 1. One choice per person, in Users: nothing, own chats, chosen stores, or everything. It writes the existing permissions through
--    save_user_access_with_audit; only the chosen stores are kept here, because no permission can hold them.
-- 2. One answer to "which stores": recording_branch_ids(). The last functions that knew only a person's own store use it too, so a
--    Director of two stores sees both, and only those.
-- 3. Alerts follow that choice. Each person can also ask for them, or silence them for a while.
-- 4. Today by person, and the alerts of the last days with what became of them.
-- Adds and replaces function bodies only; the published web version and the Android app keep working.

-- ---------------------------------------------------------------------------------------------
-- 1. The choice
-- ---------------------------------------------------------------------------------------------
create table recording_access(
 user_profile_id uuid primary key references user_profiles(id) on delete cascade,
 tenant_id uuid not null references tenants(id) on delete cascade,
 level text check(level in ('none','own','stores','all')),
 branch_ids uuid[] not null default '{}',
 alerts boolean not null default false,
 muted_until timestamptz,
 updated_by uuid references user_profiles(id) on delete set null,
 updated_at timestamptz not null default now(),
 check(level is distinct from 'stores' or cardinality(branch_ids) between 1 and 200)
);
comment on table recording_access is 'Store Intelligence of one person. level: the choice made in Users (null: the role decides). alerts: asked for live alerts although no rule tells this person. muted_until: silent until then. Read and written only by recording_access_* and recording_live_mine.';
create index recording_access_tenant on recording_access(tenant_id);
alter table recording_access enable row level security;
revoke all on recording_access from public,anon,authenticated;
create policy module_accessible on recording_access as restrictive for select to authenticated using (module_accessible('sales_recording',false));

-- The people who were listed by name in Settings > Live keep their alerts.
insert into recording_access(user_profile_id,tenant_id,alerts) select distinct u.id,u.tenant_id,true from recorder_config c join user_profiles u on u.tenant_id=c.tenant_id and u.id=any(c.live_to_people) on conflict do nothing;
update recorder_config set live_to_people='{}' where live_to_people<>'{}';

-- ---------------------------------------------------------------------------------------------
-- 2. Which stores, and who is a reviewer
-- ---------------------------------------------------------------------------------------------
create function recording_access_level(p_user uuid) returns text language sql stable security definer set search_path=public as $$
 select level from recording_access where user_profile_id=p_user
$$;
create function recording_branch_ids(a user_profiles) returns uuid[] language sql stable security definer set search_path=public as $$
 select coalesce(array_agg(b.id),'{}') from branches b left join recording_access x on x.user_profile_id=a.id
 where b.tenant_id=a.tenant_id and case x.level when 'stores' then b.id=any(x.branch_ids) when 'all' then true
  else b.id=a.branch_id or org_has_company_scope(a.id) or b.id=any(org_scope_branch_ids(a.id,false)) end
$$;
create or replace function recording_sees_branch(a user_profiles,p_branch uuid) returns boolean language sql stable security definer set search_path=public as $$
 select coalesce(p_branch=any(recording_branch_ids(a)),false)
$$;
-- A leader by role, or a person chosen in Users. A permission given to a whole department or role opens nothing for others.
create function recording_may_lead(a user_profiles) returns boolean language sql stable security definer set search_path=public as $$
 select a.user_role in ('super_admin','admin','manager') or coalesce(recording_access_level(a.id) in ('stores','all'),false)
$$;
create or replace function recording_is_branch_reviewer(a user_profiles) returns boolean language sql stable security definer set search_path=public as $$
 select recording_may_lead(a) and has_permission('recording.review')
$$;
create or replace function recording_is_reviewer(s recorder_sessions) returns boolean language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=current_profile(); begin
 return coalesce(a.id is not null and current_profile_is_active() and module_accessible('sales_recording') and a.tenant_id=s.tenant_id and recording_sees_branch(a,s.branch_id) and recording_is_branch_reviewer(a),false);
end $$;
create or replace function recorder_can_read(p_employee uuid,p_tenant uuid,p_branch uuid) returns boolean language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=current_profile(); begin
 return coalesce(a.id is not null and current_profile_is_active() and a.working_status='active' and module_accessible('sales_recording') and a.tenant_id=p_tenant and recording_sees_branch(a,p_branch) and
 (coalesce(a.id=p_employee,false) or recording_is_branch_reviewer(a)),false);
end $$;
-- Reports: a Director is an Admin of some stores; the company-wide permission that Admins have is not about them.
create function recording_all_reports(a user_profiles) returns boolean language sql stable security definer set search_path=public as $$
 select has_permission('recording.analytics_all_branches') and case when recording_access_level(a.id) is null then not org_is_director(a.id) else recording_access_level(a.id)='all' end
$$;
revoke all on function recording_access_level(uuid),recording_branch_ids(user_profiles),recording_may_lead(user_profiles),recording_all_reports(user_profiles) from public,anon,authenticated,service_role;

create function pg_temp.patch_0688(p_function text,p_changes text[][],p_all boolean default false) returns void language plpgsql as $$
declare d text:=replace(pg_get_functiondef(p_function::regprocedure),E'\r',''); i integer; n integer; begin
 for i in 1..array_length(p_changes,1) loop
  p_changes[i][1]:=replace(p_changes[i][1],E'\r',''); p_changes[i][2]:=replace(p_changes[i][2],E'\r','');
  n:=(length(d)-length(replace(d,p_changes[i][1],'')))/length(p_changes[i][1]);
  if n=0 or (n>1 and not p_all) then raise exception '0688: % matches in % for %',n,p_function,left(p_changes[i][1],80); end if;
  d:=replace(d,p_changes[i][1],p_changes[i][2]);
 end loop;
 execute d;
end $$;

-- The last places that looked at a person's own store or the whole company, with nothing between them.
select pg_temp.patch_0688(f,array[['(s.branch_id=a.branch_id or public.org_has_company_scope(a.id))','s.branch_id=any((select recording_branch_ids(a))::uuid[])']],true)
 from unnest(array['recording_today()','recording_coaching_lists(date,date)','recording_conversations_page(jsonb,timestamp with time zone,uuid,integer)','recording_insights(date,date,uuid)','recording_integration_health()']) f;
select pg_temp.patch_0688(f,array[['(d.branch_id=a.branch_id or public.org_has_company_scope(a.id))','d.branch_id=any((select recording_branch_ids(a))::uuid[])']],true)
 from unnest(array['recording_devices_page(text,text,integer,integer)','recording_workspace_settings()']) f;
select pg_temp.patch_0688('recording_analytics_parse(user_profiles,jsonb)',array[
 ['all_branches:=has_permission(''recording.analytics_all_branches'');','all_branches:=recording_all_reports(a);'],['else array[a.branch_id] end;','else recording_branch_ids(a) end;']]);
select pg_temp.patch_0688('recording_analytics_options()',array[
 ['all_branches:=has_permission(''recording.analytics_all_branches'');','all_branches:=recording_all_reports(a);'],['else array[a.branch_id] end;','else recording_branch_ids(a) end;']]);
select pg_temp.patch_0688('recording_today()',array[['(r.branch_id=a.branch_id or public.org_has_company_scope(a.id))','r.branch_id=any((select recording_branch_ids(a))::uuid[])']]);
-- The cost of the whole company, and of one chat: for those who see everything.
select pg_temp.patch_0688('recording_ai_costs(uuid)',array[['not has_permission(''recording.analytics_all_branches'')','not recording_all_reports(a)']]);
select pg_temp.patch_0688(f,array[['(a.user_role in (''super_admin'',''admin'',''manager'') and has_permission(''recording.review''))','recording_is_branch_reviewer(a)']])
 from unnest(array['recording_analysis_settings()','recording_list_versions()']) f;

-- ---------------------------------------------------------------------------------------------
-- 3. Who is told
-- ---------------------------------------------------------------------------------------------
-- Silent or not; recording_live_people leaves out who is silent now.
create function recording_live_hears(u user_profiles,p_branch uuid) returns boolean language sql stable security definer set search_path=public as $$
 select coalesce((select u.is_login_enabled and org_profile_is_active(u.id) and recording_may_lead(u) and (x.alerts or x.level in ('stores','all') or (x.level is null and c.live_to_store and (
    (u.user_role='manager' and u.branch_id=p_branch)
    or exists(select 1 from branches b where b.id=p_branch and b.tenant_id=u.tenant_id and (b.manager_id=u.id or exists(select 1 from org_scope_grants g where g.user_profile_id=u.id and g.tenant_id=u.tenant_id
       and g.revoked_at is null and g.authority in ('director','store_manager') and (g.branch_id=b.id or (g.scope_level='franchise' and g.franchise_group_id=b.franchise_group_id))))))))
  and permission_effective_for(u.id,'module.sales_recording') and permission_effective_for(u.id,'recording.coach') and permission_effective_for(u.id,'recording.review') and recording_sees_branch(u,p_branch)
  from recorder_config c left join recording_access x on x.user_profile_id=u.id where c.tenant_id=u.tenant_id),false)
$$;
create or replace function recording_live_people(p_tenant uuid,p_branch uuid,p_employee uuid) returns uuid[] language sql stable security definer set search_path=public as $$
 select coalesce(array_agg(u.id),'{}') from user_profiles u left join recording_access x on x.user_profile_id=u.id
 where u.tenant_id=p_tenant and u.id is distinct from p_employee and (u.user_role in ('super_admin','admin','manager') or x.level in ('stores','all')) and coalesce(x.muted_until<=now(),true) and recording_live_hears(u,p_branch)
$$;
-- Settings still names people for older web versions: a name there is a person who asked for alerts.
select pg_temp.patch_0688('recording_live_configure(boolean,boolean,text[],boolean,uuid[],boolean)',array[
 ['live_to_people=p_people,live_final','live_final'],
 [' insert into audit_logs',' insert into recording_access(user_profile_id,tenant_id,alerts) select x,a.tenant_id,true from unnest(p_people) x on conflict(user_profile_id) do update set alerts=true,updated_at=now();
 insert into audit_logs']]);
-- Somebody chosen for the store hears of a serious SOP finding too, and a leader whose choice took the store away does not.
select pg_temp.patch_0688('recording_coaching_alert()',array[
 ['u.branch_id=s.branch_id and u.id<>s.employee_id and u.user_role in (''super_admin'',''admin'',''manager'')','u.id<>s.employee_id and case when recording_access_level(u.id) is null then u.branch_id=s.branch_id and u.user_role in (''super_admin'',''admin'',''manager'') else recording_access_level(u.id) in (''stores'',''all'') and recording_sees_branch(u,s.branch_id) end']]);
revoke all on function recording_live_hears(user_profiles,uuid) from public,anon,authenticated,service_role;

-- What the page may offer this person, and their own alerts.
create function recording_me() returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); leads boolean:=recording_is_branch_reviewer(a); x recording_access; begin
 select * into x from recording_access where user_profile_id=a.id;
 return jsonb_build_object('reviewer',leads,'live',leads and has_permission('recording.coach'),'asked',coalesce(x.alerts,false),
  'told',leads and exists(select 1 from recorder_config c,unnest(c.branch_ids) b where c.tenant_id=a.tenant_id and recording_live_hears(a,b)),
  'muted_until',case when x.muted_until>now() then x.muted_until end);
end $$;
create function recording_live_mine(p_asked boolean,p_muted_until timestamptz) returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recording_live_actor(); begin
 if p_asked is null or p_muted_until>now()+interval '8 days' then raise exception 'recorder_invalid_config' using errcode='22023'; end if;
 insert into recording_access(user_profile_id,tenant_id,alerts,muted_until,updated_by) values(a.id,a.tenant_id,p_asked,p_muted_until,a.id)
  on conflict(user_profile_id) do update set alerts=p_asked,muted_until=p_muted_until,updated_by=a.id,updated_at=now();
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,new_value) values(a.tenant_id,a.id,'recording_own_alerts_saved','sales_recording',a.id,jsonb_build_object('asked',p_asked,'muted_until',p_muted_until));
 return recording_me();
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. The choice, read and saved in Users
-- ---------------------------------------------------------------------------------------------
create function recording_access_get(p_profile_id uuid) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=current_profile(); u user_profiles; x recording_access; choice text; begin
 if a.id is null or not current_profile_is_active() or not has_permission('permissions.manage') then raise exception 'recording_access_denied' using errcode='42501'; end if;
 select * into u from user_profiles where id=p_profile_id and tenant_id=a.tenant_id and removed_at is null;
 if u.id is null then raise exception 'recording_access_denied' using errcode='42501'; end if;
 select * into x from recording_access where user_profile_id=u.id;
 -- What is true now, whatever else was changed in Permission management since.
 choice:=case when not permission_effective_for(u.id,'module.sales_recording') then 'none'
  when not (recording_may_lead(u) and permission_effective_for(u.id,'recording.review')) then 'own'
  when x.level='all' or (x.level is null and org_has_company_scope(u.id)) then 'all' else 'stores' end;
 return jsonb_build_object('choice',choice,'by_role',x.level is null,
  'fixed',coalesce((select d.dashboard_authority from user_access_profiles d where d.user_profile_id=u.id),u.user_role)='super_admin','self',u.id=a.id,
  'records',coalesce((select u.id=any(c.employee_ids) from recorder_config c where c.tenant_id=a.tenant_id),false),'home_branch_id',u.branch_id,
  'branch_ids',case when choice='stores' then to_jsonb(recording_branch_ids(u)) else '[]'::jsonb end,
  'stores',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name) from branches b where b.tenant_id=a.tenant_id and (coalesce(b.is_active,true) or b.id=any(x.branch_ids))
    and (org_has_company_scope(a.id) or b.id=any(org_scope_branch_ids(a.id,false)))),'[]'::jsonb));
end $$;
create function recording_access_set(p_profile_id uuid,p_level text,p_branch_ids uuid[]) returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=current_profile(); u user_profiles; old recording_access; before jsonb:=recording_access_get(p_profile_id); stores uuid[]:=array(select distinct b from unnest(p_branch_ids) b where b is not null order by b); begin
 select * into u from user_profiles where id=p_profile_id for update;
 if (before->>'fixed')::boolean then raise exception 'recording_access_fixed' using errcode='42501'; end if;
 if p_level is not null and p_level not in ('none','own','stores','all') or (p_level='stores')<>(cardinality(stores)>0) then raise exception 'recording_access_invalid' using errcode='22023'; end if;
 -- Only stores that the person who gives the access oversees.
 if p_level='stores' and exists(select 1 from unnest(stores) s where not exists(select 1 from jsonb_array_elements(before->'stores') o where (o->>'id')::uuid=s)) then raise exception 'recording_access_store_denied' using errcode='42501'; end if;
 if p_level='all' and not org_has_company_scope(a.id) then raise exception 'recording_access_store_denied' using errcode='42501'; end if;
 -- Otherwise a salesperson's own chats would leave their own list.
 if p_level='stores' and (before->>'records')::boolean and not u.branch_id=any(stores) then raise exception 'recording_access_own_store' using errcode='22023'; end if;
 perform save_user_access_with_audit(u.id,case when p_level is null then '{"module.sales_recording":null,"recording.review":null,"recording.coach":null,"recording.analytics_all_branches":null}'::jsonb
  else jsonb_build_object('module.sales_recording',case when p_level='none' then 'deny' else 'grant' end,'recording.review',case when p_level in ('stores','all') then 'grant' else 'deny' end,
   'recording.coach',case when p_level in ('stores','all') then 'grant' else 'deny' end,'recording.analytics_all_branches',case when p_level='all' then 'grant' else 'deny' end) end,'unchanged');
 select * into old from recording_access where user_profile_id=u.id;
 insert into recording_access(user_profile_id,tenant_id,level,branch_ids,updated_by) values(u.id,u.tenant_id,p_level,stores,a.id)
  on conflict(user_profile_id) do update set level=p_level,branch_ids=stores,updated_by=a.id,updated_at=now(),alerts=recording_access.alerts and coalesce(p_level not in ('none','own'),true);
 insert into audit_logs(tenant_id,actor_user_id,action,module,record_id,old_value,new_value) values(a.tenant_id,a.id,'recording_access_saved','sales_recording',u.id,
  jsonb_build_object('employee_name',u.employee_name,'level',old.level,'branch_ids',old.branch_ids),jsonb_build_object('employee_name',u.employee_name,'level',p_level,'branch_ids',stores));
 return recording_access_get(u.id);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. Today by person, and past alerts
-- ---------------------------------------------------------------------------------------------
create function recording_day() returns jsonb language plpgsql security definer set search_path=public as $$
declare a user_profiles:=recorder_actor(); today date:=(now() at time zone 'Asia/Kolkata')::date; stores uuid[]; begin
 perform public.assert_feature_enabled('sales_recording.today');
 if not recording_is_branch_reviewer(a) then raise exception 'recording_review_denied' using errcode='42501'; end if;
 perform recording_refresh_facts(a.tenant_id,2000); stores:=recording_branch_ids(a);
 return (with c as (select * from recorder_config where tenant_id=a.tenant_id),
  done as (select f.employee_id,f.branch_id,count(*) chats,count(*) filter (where f.outcome='converted') converted,count(*) filter (where f.outcome='follow_up') follow_up,count(*) filter (where f.outcome='lost') lost,
    bool_or(f.stage='recording') recording,coalesce(sum(f.duration_ms),0) recorded_ms from recording_session_facts f where f.tenant_id=a.tenant_id and f.branch_id=any(stores) and f.local_date=today group by 1,2),
  -- Who may record and has not yet.
  quiet as (select u.id,u.branch_id from c join user_profiles u on u.tenant_id=c.tenant_id and u.id=any(c.employee_ids) and u.branch_id=any(c.branch_ids) and u.branch_id=any(stores)
    where c.enabled and u.account_status='active' and u.working_status='active' and not exists(select 1 from done d where d.employee_id=u.id)),
  r as (select * from done union all select id,branch_id,0,0,0,0,false,0 from quiet)
  select jsonb_build_object('people',coalesce(jsonb_agg(jsonb_build_object('id',r.employee_id,'name',u.employee_name,'branch_id',r.branch_id,'branch_name',b.name,'chats',r.chats,'converted',r.converted,'follow_up',r.follow_up,'lost',r.lost,
    'recording',r.recording,'recorded_ms',r.recorded_ms) order by r.chats desc,u.employee_name),'[]'::jsonb)) from r join user_profiles u on u.id=r.employee_id join branches b on b.id=r.branch_id);
end $$;

create function recording_live_history(p_branch_id uuid default null,p_offset integer default 0,p_limit integer default 20) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a user_profiles:=recording_live_actor(); stores uuid[]:=recording_branch_ids(a); days integer; begin
 if p_branch_id is not null and not p_branch_id=any(stores) then raise exception 'recording_branch_denied' using errcode='42501'; end if;
 select least(7,coalesce(max(c.retention_days),7)) into days from recorder_config c where c.tenant_id=a.tenant_id;
 return (with al as (select x.*,s.employee_id,s.branch_id,extract(epoch from x.answered_at-x.created_at) seconds from recording_live_alerts x join recorder_sessions s on s.id=x.session_id
    where x.tenant_id=a.tenant_id and x.withdrawn_at is null and x.created_at>now()-make_interval(days=>days) and s.deleted_at is null and s.employee_id<>a.id and s.branch_id=any(stores) and (p_branch_id is null or s.branch_id=p_branch_id))
  select jsonb_build_object('days',days,'total',(select count(*) from al),'answered',(select count(*) from al where answer='taken'),'not_useful',(select count(*) from al where answer='not_useful'),
   'middle_seconds',(select case when count(*)>=5 then round(percentile_cont(0.5) within group (order by seconds)) end from al where answer='taken'),
   'rows',coalesce((select jsonb_agg(jsonb_build_object('id',z.id,'session_id',z.session_id,'title',recording_live_title(z.kind),'serious',recording_live_serious(z.kind),'created_at',z.created_at,
      'employee_name',(select employee_name from user_profiles where id=z.employee_id),'branch_name',(select name from branches where id=z.branch_id),'answer',z.answer,
      'answered_by',(select employee_name from user_profiles where id=z.answered_by),'seconds',round(z.seconds),'outcome',(select nullif(f.outcome,'unknown') from recording_session_facts f where f.session_id=z.session_id)) order by z.created_at desc,z.id)
     from (select * from al order by created_at desc,id offset least(greatest(coalesce(p_offset,0),0),100000) limit least(greatest(coalesce(p_limit,20),1),50)) z),'[]'::jsonb)));
end $$;


revoke all on function recording_me(),recording_live_mine(boolean,timestamptz),recording_access_get(uuid),recording_access_set(uuid,text,uuid[]),recording_day(),recording_live_history(uuid,integer,integer) from public,anon,authenticated,service_role;
grant execute on function recording_me(),recording_live_mine(boolean,timestamptz),recording_access_get(uuid),recording_access_set(uuid,text,uuid[]),recording_day(),recording_live_history(uuid,integer,integer) to authenticated;
