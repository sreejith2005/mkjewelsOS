-- 0594: every call in the phone's call history, seen by the people who review calls (owner 2026-12-21,
-- docs/CALLING.md "The phone's whole call history").
--
-- The owner's test after 0592: Sreejith's outgoing calls (to Sanket Kadam and to numbers outside JewelOS) were not in
-- his Call log, while calls he received were. The app then installed predated 0592, and following the phone's state
-- misses calls whenever Android does not wake the app. From app 3 the Android app reads Android's own call history
-- instead, like Runo and Salestrail: every outgoing, incoming, missed and rejected call from the moment call logging
-- was allowed, each once (entry `l-<call log row>`). The owner also wants to see every call of every user, with its
-- recording.
--
--   * A call the phone reports without a JewelOS call id is the same call as one already logged for that person, number
--     and direction within two minutes of it: an earlier app's report, or a call placed from JewelOS. Never a second.
--   * A call with a number that is not a client is seen by its person and by people who review calls (crm.review_calls),
--     for the staff of the franchises they see, and its recording is kept like a client's. It still has no Timeline,
--     no sheet and no follow-up, and its recording is never sent for AI reading.
set search_path = public, extensions;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', ''); n integer;
begin
  p_old := replace(p_old, E'\r', ''); p_new := replace(p_new, E'\r', '');
  n := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  if n <> 1 then raise exception '0594: % has changed (found % times: %)', p_fn, n, left(p_old, 60); end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 1. Who sees a call ----------------------------------------------------------------------------------------------------
-- Its own person; someone who reviews calls: a client's call when the client is in a franchise they see, another
-- number's call when the person who made it works in a franchise they see.
create function customer.call_visible(p_staff uuid, p_client uuid, p_me public.user_profiles) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_staff = p_me.id
    or (public.has_permission('crm.review_calls') and (
         (p_client is not null and exists (select 1 from customer.clients_all k where k.id = p_client and customer.franchise_visible(k.franchise_group_id)))
      or (p_client is null and (customer.readable_franchise_ids() is null or exists (
            select 1 from public.user_profiles u join public.branches b on b.id = u.branch_id
             where u.id = p_staff and u.tenant_id = p_me.tenant_id and b.franchise_group_id = any (customer.readable_franchise_ids()))))));
$$;

select pg_temp.swap('customer.call_scope(public.user_profiles,jsonb)',
$a$       and ((k.id is not null and customer.franchise_visible(k.franchise_group_id) and (v_review or c.staff_user_id = p_me.id))
            or (c.client_id is null and c.staff_user_id = p_me.id))$a$,
$b$       and customer.call_visible(c.staff_user_id, c.client_id, p_me)$b$);

create or replace function public.crm_call_get__v2(p_call_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := customer.call_actor(null); c customer.calls_all;
begin
  select * into c from customer.calls x where x.id = p_call_id and x.tenant_id = v_me.tenant_id;
  if c.id is null or not customer.call_visible(c.staff_user_id, c.client_id, v_me) then raise exception 'Call not found' using errcode = 'P0002'; end if;
  return customer.call_json(c);
end $$;

create or replace function public.call_recording_object_readable(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_me public.user_profiles := public.current_profile(); c customer.calls_all;
begin
  if v_me.id is null then return false; end if;
  select * into c from customer.calls_all x where x.recording_path = p_name and x.tenant_id = v_me.tenant_id;
  if c.id is null or c.recording_status <> 'uploaded' or not customer.call_recording_allowed(c) then return false; end if;
  return customer.call_visible(c.staff_user_id, c.client_id, v_me);
end $$;

-- 2. The phone's report: one call per real call, and every answered call's recording -------------------------------------
-- v_later: the call was already logged, so its recording is left to the report that logged it.
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$  v_mime text; v_bytes bigint; v_ext text; v_results jsonb := '[]'::jsonb; v_status text;$a$,
$b$  v_mime text; v_bytes bigint; v_ext text; v_results jsonb := '[]'::jsonb; v_status text; v_later boolean;$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$    c := null;

    if v_dir = 'outbound'$a$,
$b$    c := null;
    v_later := false;

    if v_dir = 'outbound'$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$        insert into customer.calls (tenant_id, client_id, phone, direction, staff_user_id, branch_id, device_entry_id, status,
                                    dialed_at, started_at, ended_at, answered, duration_seconds)
        values (v_me.tenant_id, k.id, v_phone, v_dir, v_me.id, v_me.branch_id, v_entry, 'ended',
                coalesce(v_started, now()), coalesce(v_started, now()), v_ended, v_answered, v_duration)
        returning * into c;$a$,
$b$        -- The same call reported again (an earlier app, or the phone's history of a call placed from JewelOS).
        if v_started is not null then
          select * into c from customer.calls x
           where x.tenant_id = v_me.tenant_id and x.staff_user_id = v_me.id and x.phone = v_phone and x.direction = v_dir and x.channel = 'phone'
             and coalesce(x.started_at, x.dialed_at) between v_started - interval '2 minutes' and v_started + interval '2 minutes'
           order by abs(extract(epoch from coalesce(x.started_at, x.dialed_at) - v_started)) limit 1 for update;
        end if;
        if c.id is null then
          insert into customer.calls (tenant_id, client_id, phone, direction, staff_user_id, branch_id, device_entry_id, status,
                                      dialed_at, started_at, ended_at, answered, duration_seconds)
          values (v_me.tenant_id, k.id, v_phone, v_dir, v_me.id, v_me.branch_id, v_entry, 'ended',
                  coalesce(v_started, now()), coalesce(v_started, now()), v_ended, v_answered, v_duration)
          returning * into c;
        elsif c.device_entry_id is null and c.status = 'dialing' then
          -- A JewelOS call the phone has not reported itself yet: the call history completes it.
          update customer.calls_all set device_entry_id = v_entry, status = 'ended', started_at = coalesce(v_started, c.dialed_at),
                 ended_at = v_ended, answered = v_answered, duration_seconds = v_duration, updated_at = now()
           where id = c.id returning * into c;
          -- Its recording comes with the app's own report of the JewelOS call.
          v_later := true;
        else
          -- Already logged: the recording, if any, came with the first report.
          v_later := true;
        end if;$b$);
select pg_temp.swap('public.crm_call_report__v2(jsonb)',
$a$    if c.recording_status = 'none' and c.client_id is not null then$a$,
$b$    if c.recording_status = 'none' and not v_later then$b$);

-- 3. Only clients' calls are read by AI ---------------------------------------------------------------------------------
create or replace function customer.queue_call_reading() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.client_id is not null and coalesce((select s.enabled from customer.call_ai_settings s where s.tenant_id = new.tenant_id), false)
     and coalesce(new.duration_seconds, 0) >= 15 then
    insert into customer.call_ai_all (call_id, tenant_id, book) values (new.id, new.tenant_id, new.book) on conflict do nothing;
  end if;
  return null;
end $$;
select pg_temp.swap('public.crm_call_insights_setup__v2(boolean)',
$a$       where c.tenant_id = v_me.tenant_id and c.recording_status = 'uploaded'$a$,
$b$       where c.tenant_id = v_me.tenant_id and c.client_id is not null and c.recording_status = 'uploaded'$b$);

revoke all on function customer.call_visible(uuid, uuid, public.user_profiles), customer.queue_call_reading()
  from public, anon, authenticated, service_role;
revoke all on function public.crm_call_get__v2(uuid), public.crm_call_report__v2(jsonb), public.crm_call_insights_setup__v2(boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.call_recording_object_readable(text) from public, anon;
grant execute on function public.call_recording_object_readable(text) to authenticated;

notify pgrst, 'reload schema';
