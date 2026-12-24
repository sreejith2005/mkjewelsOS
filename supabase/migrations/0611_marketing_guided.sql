-- 0611: Marketing, one guided campaign (owner 2026-12-24), and the repair of the number 0610.
--
-- Two files were merged as 0610 on 2026-12-24 (attendance_for_everyone and marketing_guided). Supabase keeps one row
-- per number, so a database may hold either of them, or neither. This file brings each case to the same result:
--   * Attendance for everyone runs again. It changes only what still keeps someone out, so a second run does nothing.
--   * Marketing runs only where its functions are missing.

-- 1. Attendance for everyone, as in 0610_attendance_for_everyone.sql.
create or replace function public.module_enabled(p_page text)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select coalesce((f.a ->> p_page)::boolean, true)
    and coalesce((f.a ->> case p_page
      when 'fms_tasks' then 'fms_builder'
      when 'task_evidence' then 'task_templates'
      when 'delegation_tasks' then 'checklist_tasks'
      when 'availability' then 'attendance'
      else p_page end)::boolean, true)
  from (select default_section_availability()
    || coalesce((select c.section_availability from tenant_section_controls c where c.tenant_id = current_tenant_id()), '{}'::jsonb) as a) f;
$function$;

-- Developer Mode: Attendance on, Availability's hidden switch back on; a new version so open Developer Mode pages
-- reload instead of saving over it (PT409).
with changed as (
  select c.tenant_id, c.section_availability as old_value
    from public.tenant_section_controls c
   where coalesce((c.section_availability ->> 'attendance')::boolean, true) = false
      or coalesce((c.section_availability ->> 'availability')::boolean, true) = false
     for update
), updated as (
  update public.tenant_section_controls c
     set section_availability = c.section_availability || '{"attendance": true, "availability": true}'::jsonb,
         settings_version = c.settings_version + 1, updated_at = now()
    from changed
   where c.tenant_id = changed.tenant_id
  returning c.tenant_id, c.section_availability
)
insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
select u.tenant_id, null, 'attendance_opened_for_everyone', 'developer_controls', u.tenant_id,
       jsonb_build_object('section_availability', ch.old_value), jsonb_build_object('section_availability', u.section_availability)
  from updated u join changed ch on ch.tenant_id = u.tenant_id;

-- Permissions: nobody is kept out of Attendance.
with removed as (
  delete from public.user_permission_overrides where permission_key = 'attendance.view' and effect = 'deny'
  returning tenant_id, jsonb_build_object('level', 'person', 'user_profile_id', user_profile_id, 'effect', effect) as old_value
)
insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
select tenant_id, null, 'attendance_opened_for_everyone', 'permissions', null, old_value, '{"attendance.view": "inherited"}'::jsonb from removed;

with removed as (
  delete from public.designation_permission_overrides where permission_key = 'attendance.view' and effect = 'deny'
  returning tenant_id, jsonb_build_object('level', 'designation', 'designation_id', designation_id, 'effect', effect) as old_value
)
insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
select tenant_id, null, 'attendance_opened_for_everyone', 'permissions', null, old_value, '{"attendance.view": "inherited"}'::jsonb from removed;

with removed as (
  delete from public.department_permission_overrides where permission_key = 'attendance.view' and effect = 'deny'
  returning tenant_id, jsonb_build_object('level', 'department', 'department_id', department_id, 'effect', effect) as old_value
)
insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
select tenant_id, null, 'attendance_opened_for_everyone', 'permissions', null, old_value, '{"attendance.view": "inherited"}'::jsonb from removed;

with changed as (
  update public.role_permissions set is_allowed = true
   where permission_key = 'attendance.view' and not is_allowed
  returning tenant_id, jsonb_build_object('level', 'role', 'user_role', user_role, 'is_allowed', false) as old_value
)
insert into public.audit_logs (tenant_id, actor_user_id, action, module, record_id, old_value, new_value)
select tenant_id, null, 'attendance_opened_for_everyone', 'permissions', null, old_value, '{"attendance.view": true}'::jsonb from changed;

update public.permission_catalog
   set default_roles = array['super_admin', 'admin', 'manager', 'hr', 'crm', 'staff', 'doer', 'housekeeping']::user_role[]
 where key = 'attendance.view';

-- 2. Marketing, unless this database already has it.
do $once$ begin
if to_regprocedure('public.marketing_simple_close(uuid,integer,boolean,text,text)') is null then
execute $marketing_guided$
-- Marketing as one guided campaign (owner brief 2026-12-24).
--   * A checklist step says what it is: "must" (a fact a person confirms: permission, usage rights, insurance), "task" (work
--     somebody does) or "tip" (guidance, nobody ticks it), and which part of the campaign it belongs to.
--   * The ready checklists ask only for what is not already recorded as a plan, a delivery, a proof or a result.
--   * One save records what came, the proof and the result, and confirms the delivery.
--   * A campaign is closed by a person after a review; a date that passed closes nothing.
-- Same tables, access rules and audit as 0573-0578. Checklists a company has changed, earlier campaigns and everything done stay.

-- 1. Columns ---------------------------------------------------------------------------------------------------------------
alter table marketing.steps
  add column code text check (code ~ '^[a-z]+\.[a-z_]+$'),
  add column stage text check (stage in ('plan', 'ready', 'run', 'close')),
  add column level text not null default 'task' check (level in ('must', 'task', 'tip')),
  -- Satisfied by the record itself: proof on every line, a photo of every line, or the final result.
  add column auto text check (auto in ('proof', 'photos', 'result')),
  add column auto_done boolean not null default false,
  add column outcome_note text check (char_length(outcome_note) <= 1000),
  add column skipped_at timestamptz, add column skipped_by uuid references public.user_profiles(id),
  add constraint steps_skip_reason check (skipped_at is null or (done_at is null and nullif(btrim(outcome_note), '') is not null));
comment on column marketing.steps.stage is 'Part of the campaign it belongs to. Null: worked out from its date.';
alter table marketing.campaigns
  add column wanted_action text check (char_length(wanted_action) <= 300),
  add column expected_buyers integer check (expected_buyers >= 0),
  add column no_results_reason text check (char_length(no_results_reason) <= 1000);
-- Which numbers were entered. A zero that was entered is a result; an empty box is "not recorded". Null: entered before this.
alter table marketing.results add column measured text[];
do $$ declare v text; begin
  select conname into strict v from pg_constraint where conrelid = 'marketing.results'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%+%';
  execute format('alter table marketing.results drop constraint %I', v);
end $$;
alter table marketing.results add constraint results_something check (views + enquiries + visitors + customers + sales > 0 or coalesce(cardinality(measured), 0) > 0);

-- 2. The ready checklists --------------------------------------------------------------------------------------------------
-- The first ready checklists (0578), with what each entry really was. "gone" = the same fact is recorded elsewhere, or it is advice.
create function marketing.first_steps() returns table (side text, kind text, pos integer, title text, due_from text, due_days integer, code text, stage text, level text, auto text) language sql immutable set search_path = '' as $$ values
  ('online', 'Influencer collaboration', 1, 'Choose the influencers for each store', 'start', -14, 'influencer.choose', 'plan', 'task', null),
  ('online', 'Influencer collaboration', 2, 'Agree on price, number of videos and posting dates', 'start', -10, 'influencer.agree', 'plan', 'task', null),
  ('online', 'Influencer collaboration', 3, 'Confirm we may use the videos in our own ads', 'start', -10, 'influencer.rights', 'ready', 'must', null),
  ('online', 'Influencer collaboration', 4, 'Store visit and shoot done', 'start', -3, 'influencer.shoot', 'ready', 'task', null),
  ('online', 'Influencer collaboration', 5, 'Check every video before it is posted', 'start', -1, 'influencer.check', 'ready', 'task', null),
  ('online', 'Influencer collaboration', 6, 'Collect the links of all posts', 'end', 0, 'influencer.links', 'run', 'task', 'proof'),
  ('online', 'Social media posts and reels', 1, 'Decide the idea and list of shots', 'start', -14, 'social.idea', 'plan', 'task', null),
  ('online', 'Social media posts and reels', 2, 'Choose products, model, place and photographer', 'start', -12, 'social.choose', 'plan', 'task', null),
  ('online', 'Social media posts and reels', 3, 'Shoot day', 'start', -8, 'social.shoot', 'ready', 'task', null),
  ('online', 'Social media posts and reels', 4, 'Videos edited and checked', 'start', -4, 'social.edit', 'ready', 'task', null),
  ('online', 'Social media posts and reels', 5, 'Posting dates shared with the team', 'start', -3, 'social.dates', 'ready', 'task', null),
  ('online', 'WhatsApp messages', 1, 'Offer details and conditions are final', 'start', -7, 'whatsapp.offer', 'ready', 'task', null),
  ('online', 'WhatsApp messages', 2, 'Message and picture ready', 'start', -4, 'whatsapp.message', 'ready', 'task', null),
  ('online', 'WhatsApp messages', 3, 'Customer list ready', 'start', -2, 'whatsapp.list', 'ready', 'task', null),
  ('online', 'Instagram and Facebook ads', 1, 'Decide budget and area for each store', 'start', -7, 'ads.budget', 'plan', 'task', null),
  ('online', 'Instagram and Facebook ads', 2, 'Ad videos and pictures received', 'start', -4, 'ads.creative', 'ready', 'task', null),
  ('online', 'Instagram and Facebook ads', 3, 'Enquiries go to the store team the same day', 'start', 0, 'ads.enquiries', 'ready', 'task', null),
  ('online', 'Instagram and Facebook ads', 4, 'Weekly check: spend and enquiries', 'start', 7, 'ads.weekly', 'run', 'task', null),
  ('online', 'Instagram and Facebook ads', 5, 'Enter the final results', 'end', 2, 'ads.results', 'close', 'task', 'result'),
  ('online', 'Google and YouTube ads', 1, 'Decide budget and places', 'start', -7, 'google.budget', 'plan', 'task', null),
  ('online', 'Google and YouTube ads', 2, 'Ad text and video ready', 'start', -4, 'google.creative', 'ready', 'task', null),
  ('online', 'Google and YouTube ads', 3, 'Weekly check: spend and enquiries', 'start', 7, 'google.weekly', 'run', 'task', null),
  ('online', 'Google and YouTube ads', 4, 'Enter the final results', 'end', 2, 'google.results', 'close', 'task', 'result'),
  ('offline', 'Pole banners', 1, 'Locations and number of poles are final', 'start', -12, 'pole.places', 'plan', 'task', null),
  ('offline', 'Pole banners', 2, 'Price agreed', 'start', -10, 'pole.price', 'plan', 'task', null),
  ('offline', 'Pole banners', 3, 'Design ready: logo, address and offer easy to read', 'start', -8, 'pole.design', 'ready', 'task', null),
  ('offline', 'Pole banners', 4, 'Permission received', 'start', -6, 'pole.permission', 'ready', 'must', null),
  ('offline', 'Pole banners', 5, 'Banners printed', 'start', -3, 'pole.print', 'ready', 'task', null),
  ('offline', 'Pole banners', 6, 'Photo of every location received', 'start', 1, 'pole.photos', 'run', 'task', 'photos'),
  ('offline', 'Pole banners', 7, 'Banners removed or renewed', 'end', 1, 'pole.removed', 'close', 'task', null),
  ('offline', 'Screens (LED, society, lift)', 1, 'List of buildings and screens is final', 'start', -10, 'screens.places', 'plan', 'task', null),
  ('offline', 'Screens (LED, society, lift)', 2, 'Booking and dates confirmed', 'start', -7, 'screens.booking', 'ready', 'must', null),
  ('offline', 'Screens (LED, society, lift)', 3, 'Video sent in the right size', 'start', -3, 'screens.video', 'ready', 'task', null),
  ('offline', 'Screens (LED, society, lift)', 4, 'Seen running at the place', 'start', 1, 'screens.seen', 'run', 'task', 'photos'),
  ('offline', 'Screens (LED, society, lift)', 5, 'Proof of play received', 'end', 1, 'screens.play', 'close', 'task', null),
  ('offline', 'Store decor', 1, 'Decor theme and design are final', 'start', -10, 'decor.design', 'ready', 'task', null),
  ('offline', 'Store decor', 2, 'Price agreed', 'start', -8, 'decor.price', 'plan', 'task', null),
  ('offline', 'Store decor', 3, 'Material ready', 'start', -4, 'decor.material', 'ready', 'task', null),
  ('offline', 'Store decor', 4, 'Photo of each store received', 'start', 0, 'decor.photos', 'run', 'task', 'photos'),
  ('offline', 'Store decor', 5, 'Decor removed after the offer', 'end', 2, 'decor.removed', 'close', 'task', null),
  ('offline', 'In-store event', 1, 'Theme, date and number of guests decided', 'key', -21, 'event.theme', 'plan', 'task', null),
  ('offline', 'In-store event', 2, 'Guest list ready', 'key', -14, 'event.list', 'ready', 'task', null),
  ('offline', 'In-store event', 3, 'Invitations sent', 'key', -10, 'event.invites', 'ready', 'task', null),
  ('offline', 'In-store event', 4, 'Guests called to confirm', 'key', -3, 'event.confirm', 'ready', 'task', null),
  ('offline', 'In-store event', 5, 'Desk ready to note every guest', 'key', -1, 'event.desk', 'ready', 'task', null),
  ('offline', 'In-store event', 6, 'Thank-you message sent', 'key', 1, 'event.thanks', 'close', 'task', null),
  ('offline', 'In-store event', 7, 'Guests who did not buy are called', 'key', 5, 'event.recall', 'close', 'task', null),
  ('offline', 'Customer calling', 1, 'Customer list for each store ready', 'start', -3, 'calling.list', 'ready', 'task', null),
  ('offline', 'Customer calling', 2, 'What to say on the call is ready', 'start', -2, 'calling.script', 'ready', 'task', null),
  ('offline', 'Customer calling', 3, 'Customers divided between the staff', 'start', -1, 'calling.divide', 'ready', 'task', null),
  ('offline', 'Customer calling', 4, 'Visitors who did not buy are called again', 'end', 2, 'calling.recall', 'close', 'task', null),
  ('offline', 'Offers and gifts', 1, 'Offer and conditions are final', 'start', -14, 'offers.final', 'ready', 'must', null),
  ('offline', 'Offers and gifts', 2, 'Gift chosen and ordered', 'start', -12, 'offers.gift', 'ready', 'task', null),
  ('offline', 'Offers and gifts', 3, 'Store teams know the offer', 'start', -1, 'offers.team', 'ready', 'task', null),
  ('offline', 'Exhibition', 1, 'Stall booked', 'start', -30, 'exhibition.stall', 'ready', 'must', null),
  ('offline', 'Exhibition', 2, 'Stall design and branding ready', 'start', -10, 'exhibition.design', 'ready', 'task', null),
  ('offline', 'Exhibition', 3, 'Jewellery, security and insurance arranged', 'start', -7, 'exhibition.insurance', 'ready', 'must', null),
  ('offline', 'Exhibition', 4, 'Staff and travel arranged', 'start', -7, 'exhibition.staff', 'ready', 'task', null),
  ('offline', 'Exhibition', 5, 'Every visitor noted at the stall', 'end', 0, 'exhibition.visitors', 'run', 'task', null),
  ('offline', 'Exhibition', 6, 'Visitors called after the exhibition', 'end', 3, 'exhibition.recall', 'close', 'task', null)
$$;
-- The checklists from now on. "replaces": the earlier entries that this one covers together.
create function marketing.ready_steps() returns table (side text, kind text, pos integer, title text, due_from text, due_days integer, code text, stage text, level text, replaces text[]) language sql immutable set search_path = '' as $$ values
  ('online', 'Influencer collaboration', 1, 'We may use the videos in our own ads', 'start', -10, 'influencer.rights', 'ready', 'must', null::text[]),
  ('online', 'Influencer collaboration', 2, 'Shoot done and every video checked before it is posted', 'start', -1, 'influencer.content', 'ready', 'task', array['influencer.shoot', 'influencer.check']),
  ('online', 'Influencer collaboration', 3, 'Agree on price, numbers and posting dates first, then add each influencer with them', 'start', 0, 'influencer.tip', 'plan', 'tip', null),
  ('online', 'Social media posts and reels', 1, 'Shoot day', 'start', -8, 'social.shoot', 'ready', 'task', null),
  ('online', 'Social media posts and reels', 2, 'Videos edited and checked', 'start', -4, 'social.edit', 'ready', 'task', null),
  ('online', 'Social media posts and reels', 3, 'Before the shoot: idea and list of shots, products, model, place and photographer', 'start', 0, 'social.tip', 'plan', 'tip', null),
  ('online', 'WhatsApp messages', 1, 'Message, picture and customer list ready', 'start', -2, 'whatsapp.ready', 'ready', 'task', array['whatsapp.offer', 'whatsapp.message', 'whatsapp.list']),
  ('online', 'WhatsApp messages', 2, 'Check the offer and its conditions before the message is written', 'start', 0, 'whatsapp.tip', 'ready', 'tip', null),
  ('online', 'Instagram and Facebook ads', 1, 'Ad plan ready: budget, area, videos and pictures', 'start', -4, 'ads.ready', 'ready', 'task', array['ads.budget', 'ads.creative']),
  ('online', 'Instagram and Facebook ads', 2, 'Enquiries go to the store team the same day', 'start', 0, 'ads.enquiries', 'ready', 'task', null),
  ('online', 'Instagram and Facebook ads', 3, 'Look at spend and enquiries every week', 'start', 0, 'ads.tip', 'run', 'tip', null),
  ('online', 'Google and YouTube ads', 1, 'Ad plan ready: budget, places, text and video', 'start', -4, 'google.ready', 'ready', 'task', array['google.budget', 'google.creative']),
  ('online', 'Google and YouTube ads', 2, 'Look at spend and enquiries every week', 'start', 0, 'google.tip', 'run', 'tip', null),
  ('offline', 'Pole banners', 1, 'Permission received', 'start', -6, 'pole.permission', 'ready', 'must', null),
  ('offline', 'Pole banners', 2, 'Banners designed and printed', 'start', -3, 'pole.made', 'ready', 'task', array['pole.design', 'pole.print']),
  ('offline', 'Pole banners', 3, 'Banners removed or renewed', 'end', 1, 'pole.removed', 'close', 'task', null),
  ('offline', 'Pole banners', 4, 'Logo, address and offer must be easy to read from the road', 'start', 0, 'pole.tip', 'ready', 'tip', null),
  ('offline', 'Screens (LED, society, lift)', 1, 'Booking and dates confirmed', 'start', -7, 'screens.booking', 'ready', 'must', null),
  ('offline', 'Screens (LED, society, lift)', 2, 'Video sent in the right size', 'start', -3, 'screens.video', 'ready', 'task', null),
  ('offline', 'Screens (LED, society, lift)', 3, 'Proof of play received', 'end', 1, 'screens.play', 'close', 'task', null),
  ('offline', 'Store decor', 1, 'Design final and material ready', 'start', -4, 'decor.ready', 'ready', 'task', array['decor.design', 'decor.material']),
  ('offline', 'Store decor', 2, 'Decor removed after the offer', 'end', 2, 'decor.removed', 'close', 'task', null),
  ('offline', 'In-store event', 1, 'Invitations sent to the guest list', 'key', -10, 'event.invited', 'ready', 'task', array['event.list', 'event.invites']),
  ('offline', 'In-store event', 2, 'Guests called to confirm', 'key', -3, 'event.confirm', 'ready', 'task', null),
  ('offline', 'In-store event', 3, 'Store and desk ready to note every guest', 'key', -1, 'event.desk', 'ready', 'task', null),
  ('offline', 'In-store event', 4, 'Guests thanked, and those who did not buy called', 'key', 5, 'event.follow_up', 'close', 'task', array['event.thanks', 'event.recall']),
  ('offline', 'In-store event', 5, 'Decide theme, date and number of guests three weeks before', 'key', 0, 'event.tip', 'plan', 'tip', null),
  ('offline', 'Customer calling', 1, 'Customer list and what to say are ready, calls divided', 'start', -1, 'calling.ready', 'ready', 'task', array['calling.list', 'calling.script', 'calling.divide']),
  ('offline', 'Customer calling', 2, 'Visitors who did not buy are called again', 'end', 2, 'calling.recall', 'close', 'task', null),
  ('offline', 'Offers and gifts', 1, 'Offer and conditions are final', 'start', -14, 'offers.final', 'ready', 'must', null),
  ('offline', 'Offers and gifts', 2, 'Gift chosen and ordered', 'start', -12, 'offers.gift', 'ready', 'task', null),
  ('offline', 'Offers and gifts', 3, 'Store teams know the offer', 'start', -1, 'offers.team', 'ready', 'task', null),
  ('offline', 'Exhibition', 1, 'Stall booked', 'start', -30, 'exhibition.stall', 'ready', 'must', null),
  ('offline', 'Exhibition', 2, 'Stall design and branding ready', 'start', -10, 'exhibition.design', 'ready', 'task', null),
  ('offline', 'Exhibition', 3, 'Jewellery, security and insurance arranged', 'start', -7, 'exhibition.insurance', 'ready', 'must', null),
  ('offline', 'Exhibition', 4, 'Staff and travel arranged', 'start', -7, 'exhibition.staff', 'ready', 'task', null),
  ('offline', 'Exhibition', 5, 'Every visitor noted at the stall', 'end', 0, 'exhibition.visitors', 'run', 'task', null),
  ('offline', 'Exhibition', 6, 'Visitors called after the exhibition', 'end', 3, 'exhibition.recall', 'close', 'task', null)
$$;
-- A company that still has the first checklist of a kind, word for word, gets the shorter one. A changed checklist is theirs.
create function marketing.use_ready_steps(p_tenant uuid) returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  with was as (select f.side, f.kind, jsonb_agg(jsonb_build_object('title', f.title, 'from', f.due_from, 'days', f.due_days) order by f.pos) as steps from marketing.first_steps() f group by 1, 2),
    now_is as (select r.side, r.kind, jsonb_agg(jsonb_strip_nulls(jsonb_build_object('title', r.title, 'from', r.due_from, 'days', r.due_days, 'code', r.code, 'stage', r.stage, 'level', r.level, 'replaces', to_jsonb(r.replaces))) order by r.pos) as steps from marketing.ready_steps() r group by 1, 2)
  update marketing.kinds k set steps = now_is.steps from was join now_is using (side, kind) where k.tenant_id = p_tenant and k.archived_at is null and k.side = was.side and k.steps = was.steps;
  get diagnostics n = row_count;
  return n;
end $$;
-- What the entries of earlier campaigns were. Only an entry made from the ready list, with its own words, is recognised;
-- nothing is ticked, removed or moved, and a person's own tasks stay as they are.
update marketing.steps t set code = f.code, stage = f.stage, level = f.level, auto = case when t.done_at is null then f.auto end
  from marketing.first_steps() f, marketing.activities a, marketing.kinds k
 where t.archived_at is null and a.id = t.activity_id and k.id = a.kind_id and k.side = f.side and k.name = f.kind and t.title = f.title and t.sort_order = f.pos * 10;
do $$ declare t record; begin for t in select id from public.tenants loop perform marketing.use_ready_steps(t.id); end loop; end $$;

-- Changes a function in place: every piece of text must be there exactly once, or the migration stops.
create function pg_temp.patch(p_fn regprocedure, variadic p text[]) returns void language plpgsql as $$
declare v text := replace(pg_get_functiondef(p_fn), E'\r', ''); i integer;
begin
  for i in 1 .. cardinality(p) by 2 loop
    if (length(v) - length(replace(v, p[i], ''))) / length(p[i]) <> 1 then raise exception 'patch of %: expected once: %', p_fn, p[i]; end if;
    v := replace(v, p[i], p[i + 1]);
  end loop;
  execute v;
end $$;
select pg_temp.patch('marketing.seed_kinds(uuid)', ') x(pos, side, name, word, per_store, place, visitors, outputs, items, due_from, due_days, stream, steps);',
  ') x(pos, side, name, word, per_store, place, visitors, outputs, items, due_from, due_days, stream, steps);
  perform marketing.use_ready_steps(p_tenant);');

-- 3. What is read --------------------------------------------------------------------------------------------------------------
create view marketing.v_steps as
select t.id, t.version, t.tenant_id, t.campaign_id, t.activity_id, t.title, t.owner_id, t.due_on, t.code, t.level, t.auto, t.auto_done, t.outcome_note, t.done_at, t.done_by, t.skipped_at, t.sort_order, t.created_at,
  a.name as activity, coalesce(a.side, 'online') as side, a.agency_id, a.brand_id, a.branch_id, a.owner_id as activity_owner, a.accountable_id,
  coalesce(t.stage, case when t.due_on < c.proposed_start then 'ready' when t.due_on > c.proposed_end then 'close' else 'run' end) as stage,
  t.level <> 'tip' and t.done_at is null and t.skipped_at is null as is_open, t.level <> 'tip' and (t.done_at is not null or t.skipped_at is not null) as is_settled
from marketing.steps t join marketing.campaigns c on c.id = t.campaign_id and c.archived_at is null and not c.is_template
join marketing.activities a on a.id = t.activity_id and a.archived_at is null and a.execution_status <> 'cancelled'
where t.archived_at is null;
revoke all on marketing.v_steps from public, anon, authenticated, service_role;

create function marketing.simple_recorded(r marketing.results) returns text[] language sql immutable as $$
  select coalesce(r.measured, array_remove(array[case when r.views > 0 then 'views' end, case when r.enquiries > 0 then 'enquiries' end, case when r.visitors > 0 then 'visitors' end, case when r.customers > 0 then 'customers' end, case when r.sales > 0 then 'sales' end], null))
$$;
-- The numbers a save names: a value is recorded, an empty box is not, a number it does not mention stays as it was.
create function marketing.simple_measured(d jsonb, r marketing.results) returns text[] language sql immutable as $$
  select coalesce(array_agg(k), '{}') from unnest(array['views', 'enquiries', 'visitors', 'customers', 'sales']) k where case when d ? k then d ->> k is not null else k = any (marketing.simple_recorded(r)) end
$$;

create or replace function marketing.simple_campaign_rows(s marketing.scope, p_ids uuid[]) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'start', c.proposed_start, 'end', c.proposed_end, 'key_date', c.key_date, 'branch_ids', c.branch_ids, 'owner_id', c.owner_id,
      'state', case when c.status = 'cancelled' then 'cancelled' when c.status = 'closed' or c.proposed_end < marketing.today() then 'finished' when c.proposed_start > marketing.today() then 'upcoming' else 'running' end,
      -- Closed is what a person decided; the last day passing is not.
      'closed', c.status = 'closed', 'whole', w.whole, 'defined', nullif(btrim(coalesce(c.offer_details, '')), '') is not null or nullif(btrim(coalesce(c.objective, '')), '') is not null, 'activities_n', m.n,
      'items', i.items, 'done', i.done, 'late', i.late, 'problems', i.problems, 'short', i.short, 'on_time', i.on_time, 'started', i.started, 'online', i.online, 'online_done', i.online_done, 'offline', i.offline, 'offline_done', i.offline_done,
      'waiting', (select count(*) from marketing.v_waiting m where m.campaign_id = c.id and marketing.sees(s, m.tenant_id, m.campaign_id, m.brand_id, m.branch_id, m.owner_id, m.accountable_id)),
      'ready', t.ready, 'ready_done', t.ready_done, 'run_steps', t.run, 'run_steps_done', t.run_done, 'close_steps', t.close, 'close_steps_done', t.close_done, 'must_open', t.must_open, 'steps_late', t.late,
      'views', r.views, 'enquiries', r.enquiries, 'visitors', r.visitors, 'customers', r.customers, 'sales', case when s.sees_money then r.sales end,
      'recorded', (select coalesce(jsonb_agg(k), '[]') from unnest(array['views', 'enquiries', 'visitors', 'customers', 'sales']) k where k = any (r.recorded) and (k <> 'sales' or s.sees_money)),
      'targets', jsonb_strip_nulls(jsonb_build_object('enquiries', c.expected_leads, 'visitors', c.expected_footfall, 'customers', c.expected_buyers, 'sales', case when s.sees_money then c.expected_sales end)),
      'no_results_reason', c.no_results_reason,
      'budget', case when s.sees_money then coalesce(c.approved_budget, c.proposed_budget) end, 'spent', case when s.sees_money then e.spent end) order by c.proposed_start desc nulls last, c.created_at desc), '[]')
  from marketing.campaigns c
  cross join lateral (select marketing.sees_campaign(s, c.id) as whole) w
  cross join lateral (select count(*) as n from marketing.activities a where a.campaign_id = c.id and a.parent_id is null and a.archived_at is null and a.execution_status <> 'cancelled') m
  cross join lateral (select count(*) as items, count(*) filter (where x.is_done) as done, count(*) filter (where x.is_late) as late, count(*) filter (where x.has_problem) as problems, count(*) filter (where x.is_short) as short, count(*) filter (where x.on_time) as on_time,
      count(*) filter (where not x.is_done and (x.execution_status = 'in_progress' or x.delivered > 0)) as started, coalesce(array_agg(distinct x.main_id), '{}') as mains,
      count(*) filter (where x.side = 'online') as online, count(*) filter (where x.side = 'online' and x.is_done) as online_done, count(*) filter (where x.side = 'offline') as offline, count(*) filter (where x.side = 'offline' and x.is_done) as offline_done
      from marketing.v_items x where x.campaign_id = c.id and marketing.simple_sees(s, x)) i
  cross join lateral (select count(*) filter (where x.stage in ('plan', 'ready')) as ready, count(*) filter (where x.stage in ('plan', 'ready') and x.is_settled) as ready_done, count(*) filter (where x.stage = 'run') as run, count(*) filter (where x.stage = 'run' and x.is_settled) as run_done,
      count(*) filter (where x.stage = 'close') as close, count(*) filter (where x.stage = 'close' and x.is_settled) as close_done, count(*) filter (where x.level = 'must' and x.is_open) as must_open, count(*) filter (where x.is_open and x.due_on < marketing.today()) as late
      -- The checklist of an activity is for whoever sees the activity, a line in it, or was given the entry.
      from marketing.v_steps x where x.campaign_id = c.id and x.level <> 'tip' and (w.whole or x.owner_id = s.profile_id or x.activity_id = any (i.mains) or marketing.sees(s, x.tenant_id, x.campaign_id, x.brand_id, x.branch_id, x.activity_owner, x.accountable_id))) t
  cross join lateral (select coalesce(sum(x.views), 0) as views, coalesce(sum(x.enquiries), 0) as enquiries, coalesce(sum(x.visitors), 0) as visitors, coalesce(sum(x.customers), 0) as customers, coalesce(sum(x.sales), 0) as sales,
      coalesce((select array_agg(distinct k) from marketing.results y cross join unnest(marketing.simple_recorded(y)) k where y.campaign_id = c.id and y.archived_at is null and (w.whole or (y.activity_id is not null and marketing.sees_activity(s, y.activity_id)))), '{}') as recorded
      from marketing.results x where x.campaign_id = c.id and x.archived_at is null and (w.whole or (x.activity_id is not null and marketing.sees_activity(s, x.activity_id)))) r
  cross join lateral (select coalesce(sum(x.incurred_amount), 0) as spent from marketing.expenses x where x.campaign_id = c.id and x.archived_at is null and x.status <> 'rejected') e
  where c.id = any (p_ids)
$$;

-- One list of everything with a date: promised work, plans still to be written and checklist steps (guidance is not work).
drop function marketing.simple_work(marketing.scope);
create function marketing.simple_work(s marketing.scope) returns table (what text, id uuid, version integer, title text, campaign_id uuid, campaign text, activity_id uuid, activity text, side text, agency_id uuid, owner_id uuid, branch_id uuid,
  due_on date, done_on date, is_done boolean, is_late boolean, has_problem boolean, problem text, promised numeric, delivered numeric, can_open boolean, can_do boolean,
  stage text, level text, skipped boolean, started boolean, is_short boolean, on_time boolean, first_due date, place text, held text, held_by uuid, units jsonb) language sql stable security definer set search_path = '' as $$
  -- What the person may do is worked out once for each campaign, not for each line.
  with c as materialized (select x.id, x.name, x.status, marketing.may_plan(s, x.id) as plans, marketing.sees_campaign_outline(s, x.id) as opens from marketing.campaigns x where x.tenant_id = s.tenant_id and x.archived_at is null and not x.is_template and x.status <> 'cancelled'),
  -- A fact that must be confirmed before the work goes ahead holds the lines of its activity, and only those.
  h as materialized (select t.activity_id, string_agg(t.title, ', ' order by t.due_on, t.sort_order) as held, (array_agg(t.owner_id order by t.due_on, t.sort_order))[1] as held_by from marketing.v_steps t where t.tenant_id = s.tenant_id and t.is_open and t.level = 'must' and t.stage in ('plan', 'ready') group by 1)
  select 'item', i.id, i.version, i.name, i.campaign_id, c.name, i.main_id, i.main_name, i.side, i.agency_id, i.owner_id, i.branch_id, i.due_on, i.done_on, i.is_done, i.is_late, i.has_problem, i.blocker, i.promised, i.delivered, true,
    c.plans or coalesce(s.profile_id in (i.owner_id, i.accountable_id, m.owner_id), false) or coalesce(i.branch_id = any (s.own_branch_ids), false),
    'run', 'task', false, i.execution_status = 'in_progress' or i.delivered > 0, i.is_short, i.on_time, i.first_due, i.place, case when not i.is_done then h.held end, case when not i.is_done then h.held_by end,
    (select coalesce(jsonb_agg(jsonb_build_object('name', d.name, 'qty', d.approved_qty, 'done', d.delivered_qty) order by d.sort_order, d.created_at, d.id), '[]') from marketing.deliverables d where d.activity_id = i.id and d.archived_at is null)
    from marketing.v_items i join c on c.id = i.campaign_id join marketing.activities m on m.id = i.main_id left join h on h.activity_id = i.main_id where i.tenant_id = s.tenant_id and (i.is_done or c.status <> 'closed') and marketing.sees(s, i.tenant_id, i.campaign_id, i.brand_id, i.branch_id, i.owner_id, i.accountable_id)
  union all
  select 'plan', m.id, m.version, m.name, m.campaign_id, c.name, m.id, m.name, m.side, m.agency_id, m.owner_id, m.branch_id, m.due_on, null, false, m.due_on < marketing.today(), false, null, 0, 0, true, c.plans or coalesce(s.profile_id in (m.owner_id, m.accountable_id), false),
    'plan', 'task', false, false, false, false, m.due_on, null, null, null, '[]'
    from marketing.v_waiting m join c on c.id = m.campaign_id where m.tenant_id = s.tenant_id and marketing.sees(s, m.tenant_id, m.campaign_id, m.brand_id, m.branch_id, m.owner_id, m.accountable_id)
  union all
  select 'step', t.id, t.version, t.title, t.campaign_id, c.name, t.activity_id, t.activity, t.side, t.agency_id, t.owner_id, t.branch_id, t.due_on, (coalesce(t.done_at, t.skipped_at) at time zone 'Asia/Kolkata')::date, not t.is_open,
    t.is_open and t.due_on < marketing.today(), false, null, 0, 0, c.opens, c.plans or coalesce(s.profile_id in (t.owner_id, t.activity_owner, t.accountable_id), false),
    t.stage, t.level, t.skipped_at is not null, false, false, t.done_at is not null and (t.done_at at time zone 'Asia/Kolkata')::date <= t.due_on, t.due_on, null, null, null, '[]'
    from marketing.v_steps t join c on c.id = t.campaign_id where t.tenant_id = s.tenant_id and t.level <> 'tip' and (not t.is_open or c.status <> 'closed')
      and (t.owner_id = s.profile_id or marketing.sees(s, t.tenant_id, t.campaign_id, t.brand_id, t.branch_id, t.activity_owner, t.accountable_id))
$$;

-- "open" is everything not closed, however long ago its last day was. A range gives the campaigns that touch it.
drop function public.marketing_simple_campaigns(text);
create function public.marketing_simple_campaigns(p_show text default 'all', p_from date default null, p_to date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  return marketing.simple_campaign_rows(s, array(select c.id from marketing.simple_visible(s) c
    where (p_show = 'all' or (p_show = 'current' and c.status <> 'cancelled' and c.proposed_end >= marketing.today() - 14) or (p_show = 'open' and c.status not in ('closed', 'cancelled')) or (p_show = 'closed' and c.status in ('closed', 'cancelled')))
      and (p_to is null or c.proposed_start <= p_to) and (p_from is null or c.proposed_end >= p_from) order by c.proposed_start desc nulls last limit 300));
end $$;

-- The work of a range in parts, with the true total; the screens read on until they have all of it.
drop function public.marketing_simple_work(date, date, boolean, boolean);
create function public.marketing_simple_work(p_from date default null, p_to date default null, p_mine boolean default false, p_done boolean default false, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope();
begin
  return (with w as materialized (select * from marketing.simple_work(s) x where (not p_mine or x.owner_id = s.profile_id) and (p_done or not x.is_done) and (p_to is null or x.due_on <= p_to) and (p_from is null or x.due_on >= p_from))
    select jsonb_build_object('total', (select count(*) from w), 'rows', (select coalesce(jsonb_agg(to_jsonb(q) order by q.due_on nulls last, q.campaign, q.title, q.id), '[]') from (select * from w order by w.due_on nulls last, w.campaign, w.title, w.id limit 600 offset greatest(p_offset, 0)) q)));
end $$;
select pg_temp.patch('public.marketing_simple_home()',
  $o$c.status not in ('closed', 'cancelled') and c.proposed_end >= marketing.today() order by c.proposed_start limit 60)$o$, $n$c.status not in ('closed', 'cancelled') order by c.proposed_start desc limit 300)$n$,
  $o$w.what <> 'step' and (w.is_late or w.has_problem)$o$, $n$(w.what <> 'step' or w.level = 'must') and (w.is_late or w.has_problem)$n$);

select pg_temp.patch('public.marketing_simple_campaign(uuid)',
  $o$'offer', c.offer_details, 'can_plan', v_plan,$o$, $n$'offer', c.offer_details, 'objective', c.objective, 'wanted_action', c.wanted_action, 'close_note', c.completion_exceptions, 'closed_on', (c.closed_at at time zone 'Asia/Kolkata')::date,
    'can_shorten', v_plan and c.status not in ('closed', 'cancelled') and exists (select 1 from marketing.shorter(c.id) x where x.what = 'drop'), 'can_plan', v_plan,$n$,
  $o$'is_done', i.is_done, 'is_short'$o$, $n$'started', i.execution_status = 'in_progress', 'is_done', i.is_done, 'is_short'$n$,
  $o$'done', t.done_at is not null, 'late', t.done_at is null and t.due_on < marketing.today(),$o$, $n$'done', t.done_at is not null, 'skipped', t.skipped_at is not null, 'stage', t.stage, 'level', t.level, 'auto', t.auto is not null, 'auto_done', t.auto_done, 'outcome_note', t.outcome_note, 'done_on', (coalesce(t.done_at, t.skipped_at) at time zone 'Asia/Kolkata')::date, 'late', t.is_open and t.due_on < marketing.today(),$n$,
  $o$from marketing.steps t where t.activity_id = m.id and t.archived_at is null)$o$, $n$from marketing.v_steps t where t.activity_id = m.id)$n$,
  $o$'note', r.note,$o$, $n$'note', r.note, 'recorded', (select coalesce(jsonb_agg(k), '[]') from unnest(marketing.simple_recorded(r)) k where k <> 'sales' or s.sees_money),$n$);

-- 4. Making the plan ---------------------------------------------------------------------------------------------------------
-- One checklist entry from a kind. What should have happened before the campaign was entered is due today, not late at once.
create function marketing.simple_put_step(s marketing.scope, c marketing.campaigns, m marketing.activities, x jsonb, p_owner uuid, p_pos integer) returns uuid language sql security definer set search_path = '' as $$
  insert into marketing.steps (tenant_id, campaign_id, activity_id, title, owner_id, due_on, sort_order, code, stage, level)
  values (s.tenant_id, c.id, m.id, x ->> 'title', case when x ->> 'level' = 'tip' then null else p_owner end, case when x ->> 'level' = 'tip' then null else greatest(marketing.simple_date(c, x ->> 'from', (x ->> 'days')::integer), marketing.today()) end, p_pos, x ->> 'code', x ->> 'stage', coalesce(x ->> 'level', 'task'))
  returning id
$$;
select pg_temp.patch('marketing.simple_put_activity(marketing.scope,marketing.campaigns,jsonb)',
  $o$insert into marketing.steps (tenant_id, campaign_id, activity_id, title, owner_id, due_on, sort_order) values (s.tenant_id, c.id, m.id, x ->> 'title', v_owner, greatest(marketing.simple_date(c, x ->> 'from', (x ->> 'days')::integer), marketing.today()), v_pos);$o$,
  $n$perform marketing.simple_put_step(s, c, m, x, v_owner, v_pos);$n$);
-- A copy takes the checklist as it stands. A campaign from before gets today's ready checklist, and its own added tasks.
select pg_temp.patch('marketing.simple_copy(marketing.scope,uuid,marketing.campaigns)',
  $o$insert into marketing.steps (tenant_id, campaign_id, activity_id, title, owner_id, due_on, sort_order)
      select s.tenant_id, c.id, n.id, t.title, case when marketing.person_ok(s.tenant_id, t.owner_id) then t.owner_id else n.owner_id end, t.due_on + v_shift, t.sort_order from marketing.steps t where t.activity_id = m.id and t.archived_at is null;$o$,
  $n$if exists (select 1 from marketing.shorter(o.id) x where x.activity_id = m.id) then
      perform marketing.simple_put_step(s, c, n, x.step, n.owner_id, x.pos::integer * 10) from marketing.kinds k cross join lateral jsonb_array_elements(k.steps) with ordinality x(step, pos) where k.id = m.kind_id;
    end if;
    insert into marketing.steps (tenant_id, campaign_id, activity_id, title, owner_id, due_on, sort_order, code, stage, level)
      select s.tenant_id, c.id, n.id, t.title, case when t.level = 'tip' then null when marketing.person_ok(s.tenant_id, t.owner_id) then t.owner_id else n.owner_id end, t.due_on + v_shift, t.sort_order, t.code, t.stage, t.level from marketing.steps t
       where t.activity_id = m.id and t.archived_at is null and (t.code is null or not exists (select 1 from marketing.shorter(o.id) z where z.activity_id = m.id));$n$);

-- What the shorter checklist would change in a campaign made with an earlier one. "drop": no longer asked for, because the
-- fact is recorded elsewhere or is covered by a new entry; "add": that new entry; "keep": still open as it is.
create function marketing.shorter(p_campaign uuid) returns table (what text, activity_id uuid, activity text, step_id uuid, title text, level text, due_on date, step jsonb, pos integer, owner_id uuid) language sql stable security definer set search_path = '' as $$
  with k as (select a.id, a.name, a.owner_id, x.step, x.pos::integer as pos from marketing.activities a join marketing.kinds k on k.id = a.kind_id cross join lateral jsonb_array_elements(k.steps) with ordinality x(step, pos)
      where a.campaign_id = p_campaign and a.parent_id is null and a.archived_at is null and a.execution_status <> 'cancelled' and x.step ? 'code'),
    t as (select x.*, not exists (select 1 from k where k.id = x.activity_id and k.step ->> 'code' = x.code) as gone from marketing.v_steps x where x.campaign_id = p_campaign and x.code is not null and x.level <> 'tip' and exists (select 1 from k where k.id = x.activity_id)),
    old as (select distinct t.activity_id from t where t.gone and t.is_open)
  select 'drop', t.activity_id, t.activity, t.id, t.title, t.level, t.due_on, null::jsonb, t.sort_order, t.owner_id from t where t.gone and t.is_open and t.level <> 'must'
  union all
  select 'keep', t.activity_id, t.activity, t.id, t.title, t.level, t.due_on, null, t.sort_order, t.owner_id from t join old on old.activity_id = t.activity_id where t.is_open and (not t.gone or t.level = 'must')
  union all
  select 'add', k.id, k.name, null, k.step ->> 'title', coalesce(k.step ->> 'level', 'task'), null, k.step, k.pos * 10,
    coalesce((select y.owner_id from t y where y.activity_id = k.id and y.is_open and k.step -> 'replaces' ? y.code order by y.due_on desc limit 1), k.owner_id)
    from k join old on old.activity_id = k.id where not exists (select 1 from marketing.steps y where y.activity_id = k.id and y.archived_at is null and y.code = k.step ->> 'code')
      -- When everything it stands for is already done there is nothing left to add.
      and not (k.step ? 'replaces' and not exists (select 1 from t y where y.activity_id = k.id and y.is_open and k.step -> 'replaces' ? y.code) and exists (select 1 from t y where y.activity_id = k.id and k.step -> 'replaces' ? y.code))
$$;
create function public.marketing_simple_shorten(p_id uuid, p_version integer, p_apply boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); c marketing.campaigns; v jsonb; x record; m marketing.activities;
begin
  select * into c from marketing.campaigns where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  perform marketing.simple_need(c.id is not null and marketing.may_plan(s, c.id));
  if c.status in ('closed', 'cancelled') then raise exception 'This campaign is closed. Open it again first.' using errcode = '22023'; end if;
  v := (select coalesce(jsonb_agg(jsonb_build_object('what', y.what, 'activity', y.activity, 'title', y.title, 'level', y.level, 'due_on', y.due_on) order by y.activity, y.what desc, y.pos), '[]') from marketing.shorter(c.id) y);
  if not p_apply then return v; end if;
  perform marketing.simple_same(c.version, p_version);
  -- "add" first: it takes its person from the entries it replaces.
  for x in select * from marketing.shorter(c.id) y order by y.what loop
    if x.what = 'add' then
      select * into m from marketing.activities where id = x.activity_id;
      perform marketing.simple_put_step(s, c, m, x.step, x.owner_id, x.pos);
    elsif x.what = 'drop' then
      -- It stays in the campaign as guidance, with its person and date; nothing says that it was done.
      update marketing.steps set level = 'tip' where id = x.step_id;
    end if;
  end loop;
  perform marketing.audit('marketing_checklist_shortened', c.id, null, v);
  return v;
end $$;

-- 5. Facts that satisfy an entry by themselves --------------------------------------------------------------------------------
create function marketing.simple_settle(p_main uuid) returns void language plpgsql security definer set search_path = '' as $$
declare t marketing.steps; v_ok boolean;
begin
  for t in select * from marketing.steps x where x.activity_id = p_main and x.archived_at is null and x.auto is not null and x.level <> 'tip' and x.skipped_at is null and (x.done_at is null or x.auto_done) for update loop
    if t.auto = 'result' then
      v_ok := exists (select 1 from marketing.results r join marketing.activities a on a.id = r.activity_id join marketing.campaigns c on c.id = r.campaign_id where a.path[1] = p_main and r.archived_at is null and r.result_on >= c.proposed_end);
    else
      v_ok := exists (select 1 from marketing.v_items i where i.main_id = p_main) and not exists (select 1 from marketing.v_items i where i.main_id = p_main and (not i.is_done or not exists (select 1 from marketing.evidence e
        where e.activity_id = i.id and e.archived_at is null and (t.auto = 'proof' or e.mime_type like 'image/%' or e.mime_type like 'video/%'))));
    end if;
    if v_ok and t.done_at is null then
      update marketing.steps set done_at = now(), done_by = (select p.id from public.current_profile() p), auto_done = true where id = t.id;
      perform marketing.audit('marketing_step_done', t.id, null, jsonb_build_object('title', t.title, 'from_the_record', true));
    elsif not v_ok and t.auto_done and t.done_at is not null then
      update marketing.steps set done_at = null, done_by = null, auto_done = false where id = t.id;
      perform marketing.audit('marketing_step_reopened', t.id, null, jsonb_build_object('title', t.title, 'from_the_record', true));
    end if;
  end loop;
end $$;
-- On the tables, so that every way of recording a fact counts, also removing one.
create function marketing.settle_after() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_main uuid := (select a.path[1] from marketing.activities a where a.id = (case when tg_table_name = 'activities' then to_jsonb(new) ->> 'id' else to_jsonb(new) ->> 'activity_id' end)::uuid);
begin
  if v_main is not null and exists (select 1 from marketing.steps x where x.activity_id = v_main and x.archived_at is null and x.auto is not null) then perform marketing.simple_settle(v_main); end if;
  return null;
end $$;
create trigger z_settle after insert or update of archived_at on marketing.evidence for each row execute function marketing.settle_after();
create trigger z_settle after insert or update on marketing.results for each row execute function marketing.settle_after();
create trigger z_settle after insert or update of execution_status, archived_at on marketing.activities for each row execute function marketing.settle_after();

-- 6. Saving --------------------------------------------------------------------------------------------------------------------
create function marketing.simple_open_campaign(p_campaign uuid) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if exists (select 1 from marketing.campaigns c where c.id = p_campaign and c.status = 'closed') then raise exception 'This campaign is closed. Open it again first.' using errcode = '22023'; end if;
end $$;
select pg_temp.patch('public.marketing_simple_progress(uuid,integer,text,jsonb)',
  $o$  perform marketing.simple_same(a.version, p_version);$o$, $n$  perform marketing.simple_same(a.version, p_version);
  perform marketing.simple_open_campaign(a.campaign_id);$n$,
  $o$|| ' ' || d.name, ', ') into v_short$o$, $n$|| ' ' || d.name, ', ' order by d.sort_order) into v_short$n$,
  $o$actual_start = coalesce(actual_start, marketing.today()) where id = a.id;$o$, $n$actual_start = coalesce(actual_start, marketing.today()), remarks = coalesce(v_note, remarks) where id = a.id;$n$);

-- One update of one piece of work, all or nothing: what came, the proof, the result, and, when asked, that it is finished.
-- Files are uploaded first and registered here; if anything is refused, nothing is recorded.
create function public.marketing_simple_record(p_id uuid, p_version integer, p_data jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); d jsonb := coalesce(p_data, '{}'); a marketing.activities; x jsonb; v_finish boolean; v_less text;
begin
  if jsonb_typeof(d) <> 'object' or d - array['outputs', 'note', 'on', 'finish', 'short', 'links', 'files', 'result'] <> '{}' then raise exception 'Unknown details' using errcode = '22023'; end if;
  v_finish := coalesce((d ->> 'finish')::boolean, false);
  select * into a from marketing.activities where id = p_id and tenant_id = s.tenant_id and archived_at is null and child_count = 0 for update;
  perform marketing.simple_need(a.id is not null and marketing.simple_may_confirm(s, a.id));
  perform marketing.simple_same(a.version, p_version);
  if jsonb_array_length(coalesce(d -> 'links', '[]')) + jsonb_array_length(coalesce(d -> 'files', '[]')) > 30 then raise exception 'Add at most 30 proofs at once' using errcode = '22023'; end if;
  if v_finish and not coalesce((d ->> 'short')::boolean, false) then
    select string_agg(trim_scale(q.done) || ' of ' || trim_scale(q.qty) || ' ' || q.name, ', ') into v_less from (select y.name, y.approved_qty as qty, coalesce((select coalesce((o ->> 'done')::numeric, 0) from jsonb_array_elements(coalesce(d -> 'outputs', '[]')) o where (o ->> 'id')::uuid = y.id limit 1), y.delivered_qty) as done, y.sort_order from marketing.deliverables y where y.activity_id = a.id and y.archived_at is null order by y.sort_order) q where q.done < q.qty;
    if v_less is not null then raise exception 'Only % received. Save the progress, or close it with less and write why.', v_less using errcode = '22023'; end if;
  end if;
  for x in select value from jsonb_array_elements(coalesce(d -> 'links', '[]')) loop perform public.marketing_simple_proof(a.id, jsonb_build_object('url', x #>> '{}')); end loop;
  for x in select value from jsonb_array_elements(coalesce(d -> 'files', '[]')) loop perform public.marketing_simple_proof(a.id, jsonb_build_object('path', x ->> 'path', 'file_name', x ->> 'file_name')); end loop;
  if jsonb_typeof(d -> 'result') = 'object' then perform public.marketing_simple_save('result', null, null, (d -> 'result') || jsonb_build_object('campaign_id', a.campaign_id, 'activity_id', a.id, 'on', coalesce(d ->> 'on', marketing.today()::text))); end if;
  return public.marketing_simple_progress(p_id, p_version, case when v_finish then 'done' else 'save' end, jsonb_strip_nulls(jsonb_build_object('outputs', coalesce(d -> 'outputs', '[]'), 'note', d ->> 'note', 'on', d ->> 'on')));
end $$;

-- A checklist entry: done, not needed (with the reason, by the person in charge), or open again.
create function marketing.simple_move_step(s marketing.scope, t marketing.steps, p_action text, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare v_note text := nullif(btrim(p_note), ''); x record;
begin
  perform marketing.simple_need(t.id is not null and case when p_action = 'skip' then marketing.simple_may(s, t.activity_id) else t.owner_id = s.profile_id or marketing.simple_may(s, t.activity_id) end);
  perform marketing.simple_open_campaign(t.campaign_id);
  if t.level = 'tip' then raise exception 'This is guidance. There is nothing to tick.' using errcode = '22023'; end if;
  if p_action = 'done' then
    if t.done_at is not null then return; end if;
    update marketing.steps set done_at = now(), done_by = s.profile_id, auto_done = false, skipped_at = null, skipped_by = null, outcome_note = v_note where id = t.id;
  elsif p_action = 'skip' then
    if v_note is null then raise exception 'Write why this is not needed' using errcode = '22023'; end if;
    update marketing.steps set done_at = null, done_by = null, auto_done = false, skipped_at = now(), skipped_by = s.profile_id, outcome_note = v_note where id = t.id;
  elsif p_action = 'open' then
    if t.done_at is null and t.skipped_at is null then return; end if;
    update marketing.steps set done_at = null, done_by = null, auto_done = false, skipped_at = null, skipped_by = null, outcome_note = null where id = t.id;
  else raise exception 'Unknown action' using errcode = '22023'; end if;
  perform marketing.audit(case p_action when 'done' then 'marketing_step_done' when 'skip' then 'marketing_step_not_needed' else 'marketing_step_reopened' end, t.id, null, jsonb_strip_nulls(jsonb_build_object('title', t.title, 'note', v_note)));
  -- The last thing that held an activity back is settled: whoever does its work hears that they can start.
  if p_action <> 'open' and t.level = 'must' and not exists (select 1 from marketing.v_steps y where y.activity_id = t.activity_id and y.is_open and y.level = 'must' and y.stage in ('plan', 'ready')) then
    for x in select i.main_name, array_agg(distinct i.owner_id) as people from marketing.v_items i where i.main_id = t.activity_id and not i.is_done group by 1 loop
      perform marketing.simple_tell(s, t.campaign_id, x.people, x.main_name || ' can go ahead: ' || t.title || '.', 'ready:' || t.activity_id);
    end loop;
  end if;
end $$;
create function public.marketing_simple_step(p_id uuid, p_version integer, p_action text, p_note text default null) returns void language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); t marketing.steps;
begin
  select * into t from marketing.steps where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  perform marketing.simple_need(t.id is not null and (t.owner_id = s.profile_id or marketing.simple_may(s, t.activity_id)));
  perform marketing.simple_same(t.version, p_version);
  perform marketing.simple_move_step(s, t, p_action, p_note);
end $$;
create or replace function public.marketing_simple_tick(p_id uuid, p_done boolean) returns void language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); t marketing.steps;
begin
  select * into t from marketing.steps where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  perform marketing.simple_move_step(s, t, case when p_done then 'done' else 'open' end, null);
end $$;

-- Closing is a decision after a review of the whole campaign, and it can be taken back. Unpaid spend does not stop it.
create function public.marketing_simple_close(p_id uuid, p_version integer, p_close boolean, p_note text default null, p_no_results text default null) returns void language plpgsql security definer set search_path = '' as $$
declare s marketing.scope := marketing.scope(); c marketing.campaigns; v_items integer; v_plans integer; v_must integer; v_tasks integer; v_note text := nullif(btrim(p_note), ''); v_none text := nullif(btrim(p_no_results), '');
begin
  select * into c from marketing.campaigns where id = p_id and tenant_id = s.tenant_id and archived_at is null for update;
  perform marketing.simple_need(c.id is not null and marketing.may_plan(s, c.id));
  perform marketing.simple_same(c.version, p_version);
  if c.status = 'cancelled' then raise exception 'This campaign is cancelled' using errcode = '22023'; end if;
  if (c.status = 'closed') = p_close then return; end if;
  if p_close then
    if c.proposed_end > marketing.today() then raise exception 'The campaign runs until %. Close it after its last day, or change the last day.', to_char(c.proposed_end, 'DD Mon') using errcode = '22023'; end if;
    select count(*) into v_items from marketing.v_items i where i.campaign_id = c.id and not i.is_done;
    select count(*) into v_plans from marketing.v_waiting m where m.campaign_id = c.id;
    select count(*) filter (where t.level = 'must'), count(*) filter (where t.level = 'task') into v_must, v_tasks from marketing.v_steps t where t.campaign_id = c.id and t.is_open;
    if v_items + v_plans + v_must > 0 then
      raise exception 'Not finished yet: %. Finish it, or write why it will not happen.', concat_ws(', ', case when v_items > 0 then v_items || ' to deliver' end, case when v_plans > 0 then v_plans || ' without a plan' end, case when v_must > 0 then v_must || ' to confirm' end) using errcode = '22023';
    end if;
    if v_tasks > 0 and v_note is null then raise exception '% still open. Write why the campaign can be closed.', case when v_tasks = 1 then '1 task is' else v_tasks || ' tasks are' end using errcode = '22023'; end if;
    if v_none is null and not exists (select 1 from marketing.results r where r.campaign_id = c.id and r.archived_at is null) then raise exception 'Enter the results, or write why there are none' using errcode = '22023'; end if;
  end if;
  perform marketing.simple_open();
  update marketing.campaigns set status = case when p_close then 'closed' else 'live' end, closed_at = case when p_close then now() end, completion_exceptions = case when p_close then v_note else completion_exceptions end, no_results_reason = case when p_close then v_none else no_results_reason end where id = c.id;
  perform marketing.allow(null);
  perform marketing.audit(case when p_close then 'marketing_campaign_closed' else 'marketing_campaign_reopened' end, c.id, jsonb_build_object('status', c.status), jsonb_strip_nulls(jsonb_build_object('note', v_note, 'no_results', v_none, 'tasks_open', nullif(v_tasks, 0))));
end $$;

create function marketing.simple_goals(s marketing.scope, p_campaign uuid, d jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare g jsonb := d -> 'targets';
begin
  if not d ?| array['objective', 'wanted_action', 'targets'] then return; end if;
  if g is not null and (jsonb_typeof(g) <> 'object' or g - array['enquiries', 'visitors', 'customers', 'sales'] <> '{}') then raise exception 'Unknown details' using errcode = '22023'; end if;
  if g ? 'sales' and not s.sees_money then raise exception 'You do not have permission to see amounts' using errcode = '42501'; end if;
  update marketing.campaigns set objective = case when d ? 'objective' then marketing.simple_txt(d, 'objective') else objective end, wanted_action = case when d ? 'wanted_action' then marketing.simple_txt(d, 'wanted_action') else wanted_action end,
    expected_leads = case when g ? 'enquiries' then (g ->> 'enquiries')::integer else expected_leads end, expected_footfall = case when g ? 'visitors' then (g ->> 'visitors')::integer else expected_footfall end,
    expected_buyers = case when g ? 'customers' then (g ->> 'customers')::integer else expected_buyers end, expected_sales = case when g ? 'sales' then (g ->> 'sales')::numeric else expected_sales end where id = p_campaign;
end $$;
select pg_temp.patch('public.marketing_simple_save(text,uuid,integer,jsonb)',
  $o$'activities', 'copy_from', 'cancelled'] <> '{}'$o$, $n$'activities', 'copy_from', 'cancelled', 'objective', 'wanted_action', 'targets'] <> '{}'$n$,
  $o$when false then 'live' else status end where id = c.id;
    end if;$o$, $n$when false then 'live' else status end where id = c.id;
    end if;
    perform marketing.simple_goals(s, v_id, d);$n$,
  $o$'You have work in ' || c.name || '. Open To Do to see it.'$o$, $n$'You have work in ' || c.name || '. Open My work to see it.'$n$,
  $o$'You have new work in ' || c.name || '. Open To Do to see it.'$o$, $n$'You have new work in ' || c.name || '. Open My work to see it.'$n$,
  $o$' is now yours. Open To Do to see it.'$o$, $n$' is now yours. Open My work to see it.'$n$,
  $o$customers, sales, note) values (s.tenant_id$o$, $n$customers, sales, measured, note) values (s.tenant_id$n$,
  $o$coalesce((d ->> 'sales')::numeric, 0), marketing.simple_txt(d, 'note')) returning * into r;$o$, $n$coalesce((d ->> 'sales')::numeric, 0), marketing.simple_measured(d, r), marketing.simple_txt(d, 'note')) returning * into r;$n$,
  $o$update marketing.results set result_on$o$, $n$update marketing.results set measured = marketing.simple_measured(d, r), result_on$n$,
  $o$raise exception 'Each step needs a text and a day' using errcode = '22023'; end if;$o$, $n$raise exception 'Each step needs a text and a day' using errcode = '22023'; end if;
    if exists (select 1 from jsonb_array_elements(coalesce(d -> 'steps', '[]')) y where y - array['title', 'from', 'days', 'code', 'stage', 'level', 'replaces'] <> '{}' or coalesce(y ->> 'level', 'task') not in ('must', 'task', 'tip') or coalesce(y ->> 'stage', 'run') not in ('plan', 'ready', 'run', 'close') or coalesce(y ->> 'code', 'a.a') !~ '^[a-z]+\.[a-z_]+$') then raise exception 'Unknown details' using errcode = '22023'; end if;$n$);
-- The daily message counts work, not guidance or what is not needed.
select pg_temp.patch('marketing.run_reminders(timestamptz)', $o$y.archived_at is null and y.done_at is null)$o$, $n$y.archived_at is null and y.done_at is null and y.skipped_at is null and y.level <> 'tip')$n$);

-- 7. Developer Mode: Overview is part of Campaigns now, so it is no switch of its own ------------------------------------------
create or replace function public.feature_registry()
returns table(id text, parent text)
language sql
immutable
set search_path = ''
as $$
  values
    ('home.check_in', 'home'),
    ('home.your_work', 'home'),
    ('home.follow_ups', 'home'),
    ('home.shifted_clients', 'home'),
    ('crm.v1', 'crm'),
    ('crm.v1.walkin', 'crm.v1'),
    ('crm.v1.dashboard', 'crm.v1'),
    ('crm.v1.follow_ups', 'crm.v1'),
    ('crm.v1.purchase_shifted', 'crm.v1'),
    ('crm.v1.not_bought', 'crm.v1'),
    ('crm.v1.referrals', 'crm.v1'),
    ('crm.v1.clients', 'crm.v1'),
    ('crm.v1.gifts', 'crm.v1'),
    ('crm.v2', 'crm'),
    ('crm.v2.walkin', 'crm.v2'),
    ('crm.v2.dashboard', 'crm.v2'),
    ('crm.v2.follow_ups', 'crm.v2'),
    ('crm.v2.purchase_shifted', 'crm.v2'),
    ('crm.v2.not_bought', 'crm.v2'),
    ('crm.v2.referrals', 'crm.v2'),
    ('crm.v2.clients', 'crm.v2'),
    ('crm.v2.gifts', 'crm.v2'),
    ('checklist_tasks.mine', 'checklist_tasks'),
    ('checklist_tasks.delegated', 'checklist_tasks'),
    ('checklist_tasks.inLoop', 'checklist_tasks'),
    ('checklist_tasks.fms', 'checklist_tasks'),
    ('checklist_tasks.all', 'checklist_tasks'),
    ('checklist_tasks.supervising', 'checklist_tasks'),
    ('checklist_tasks.calendar', 'checklist_tasks'),
    ('task_templates.overview', 'task_templates'),
    ('task_templates.people', 'task_templates'),
    ('task_templates.tasks', 'task_templates'),
    ('task_templates.review', 'task_templates'),
    ('task_templates.templates', 'task_templates'),
    ('fms_builder.runs', 'fms_builder'),
    ('fms_builder.ai_assistant', 'fms_builder'),
    ('notifications.inbox', 'notifications'),
    ('notifications.reminders', 'notifications'),
    ('notifications.templates', 'notifications'),
    ('notifications.rules', 'notifications'),
    ('notifications.logs', 'notifications'),
    ('reports.overview', 'reports'),
    ('reports.em', 'reports'),
    ('reports.insights', 'reports'),
    ('reports.supervision', 'reports'),
    ('reports.tasks', 'reports'),
    ('reports.attendance', 'reports'),
    ('reports.crm', 'reports'),
    ('reports.calls', 'reports'),
    ('reports.fms', 'reports'),
    ('reports.forms', 'reports'),
    ('reports.query_studio', 'reports'),
    ('attendance.today', 'attendance'),
    ('attendance.days', 'attendance'),
    ('attendance.requests', 'attendance'),
    ('attendance.leave', 'attendance'),
    ('attendance.team', 'attendance'),
    ('attendance.team.status', 'attendance.team'),
    ('attendance.salary', 'attendance'),
    ('attendance.setup', 'attendance'),
    ('calls.home', 'calls'),
    ('calls.log', 'calls'),
    ('calls.allocations', 'calls'),
    ('calls.follow_ups', 'calls'),
    ('calls.team', 'calls'),
    ('calls.lists', 'calls'),
    ('calls.insights', 'calls'),
    ('calls.settings', 'calls'),
    ('marketing.campaigns', 'marketing'),
    ('marketing.todo', 'marketing'),
    ('marketing.calendar', 'marketing'),
    ('marketing.agencies', 'marketing'),
    ('marketing.results', 'marketing'),
    ('marketing.spend', 'marketing'),
    ('marketing.settings', 'marketing'),
    ('sales_recording.today', 'sales_recording'),
    ('sales_recording.conversations', 'sales_recording'),
    ('sales_recording.coaching', 'sales_recording'),
    ('sales_recording.insights', 'sales_recording'),
    ('sales_recording.devices', 'sales_recording'),
    ('sales_recording.settings', 'sales_recording'),
    ('users.coordinators', 'users'),
    ('settings.calendar', 'settings'),
    ('settings.interface', 'settings'),
    ('settings.organization', 'settings'),
    ('settings.branch', 'settings'),
    ('settings.task-penalties', 'settings'),
    ('settings.daily-checklists', 'settings'),
    ('settings.customer-security', 'settings'),
    ('settings.crm-v2', 'settings'),
    ('settings.data-maintenance', 'settings'),
    ('settings.diagnostics', 'settings')
$$;

-- 8. Who may call what -------------------------------------------------------------------------------------------------------
do $$ declare f record; begin
  revoke all on all functions in schema marketing from public, anon, authenticated, service_role;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'marketing\_simple\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
$marketing_guided$;
end if;
end $once$;

notify pgrst, 'reload schema';
