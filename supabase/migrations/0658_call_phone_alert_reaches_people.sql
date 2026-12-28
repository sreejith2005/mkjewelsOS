-- 0658: The alert "Calls are not coming from ...'s phone" reaches the people it is for.
--
-- 0657 only queued an event. An event becomes a notification when the tenant has a rule for it, and production has no
-- rule for system alerts: the first alert (2026-12-28 16:10) was made and nobody got it. Now the inbox row is written
-- with the alert, as for a Process Coordinator's reminder (0603), and the Android app shows each new inbox row as a
-- phone alert (0600). Who is told does not change: calls.phone_alerts and calls.view.
set search_path = public, extensions;

create or replace function customer.alert_call_phones(p_tenant uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_issues uuid[]; v_count integer; v_text text; v_first text; v_to uuid[]; v_title text; v_event uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('call_phone_alerts:' || p_tenant, 0));
  select array_agg(i.id order by i.opened_at, i.id), count(*), string_agg(u.employee_name || ': ' || customer.call_phone_issue_text(i.kind, i.detail), E'\n' order by u.employee_name), min(u.employee_name)
    into v_issues, v_count, v_text, v_first
    from customer.call_phone_issues i join public.user_profiles u on u.id = i.user_profile_id where i.tenant_id = p_tenant and i.closed_at is null and i.alerted_at is null;
  if v_count = 0 then return; end if;
  update customer.call_phone_issues set alerted_at = now() where id = any (v_issues);
  select array_agg(u.id) into v_to from public.user_profiles u where u.tenant_id = p_tenant and u.account_status::text = 'active' and u.is_login_enabled and u.removed_at is null
    and u.working_status::text not in ('inactive', 'resigned') and public.permission_effective_for(u.id, 'calls.phone_alerts') and public.permission_effective_for(u.id, 'calls.view');
  if v_to is null then return; end if;
  v_title := case when v_count = 1 then format('Calls are not coming from %s''s phone', v_first) else format('Calls are not coming from %s phones', v_count) end;
  v_text := left(v_text, 500);
  v_event := public.enqueue_notification_event(p_tenant, null, null, 'system_alert', 'system', v_issues[1], null, jsonb_build_object(
    'alert_title', v_title, 'alert_message', v_text, 'priority', 'high', '_assigned_user_ids', to_jsonb(v_to), '_link_url', '/calls?tab=team', '_direct_inbox', true), 'call_phones:' || v_issues[1], now());
  -- Told already, so the minute job adds no second row where a rule for system alerts does exist.
  update public.notification_events set status = 'processed', processed_at = now() where id = v_event;
  insert into public.notifications (tenant_id, user_profile_id, event_type, title, message, link_url, channel, delivered_status, priority, source_module, source_record_id, delivered_at, event_id)
  select p_tenant, x, 'system_alert', v_title, v_text, '/calls?tab=team', 'in_app', 'delivered', 'high', 'system', v_issues[1], now(), v_event from unnest(v_to) x
  on conflict (event_id, user_profile_id) where event_id is not null do nothing;
end $$;

-- Problems still open whose alert reached nobody are told once more, by the next check (every 5 minutes).
update customer.call_phone_issues i set alerted_at = null where i.closed_at is null and i.alerted_at is not null
  and not exists (select 1 from public.notification_events e join public.notifications n on n.event_id = e.id
    where e.tenant_id = i.tenant_id and e.idempotency_key like 'call_phones:%');
