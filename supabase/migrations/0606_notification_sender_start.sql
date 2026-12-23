-- 0606: "Start" on Notifications > Reminders failed on the hosted project (reported 2026-12-23).
-- Hosted API sessions load pg-safeupdate, which refuses an UPDATE without a WHERE clause, also inside a function.
-- notification_sender_setup and notification_sender_report (0603) updated the one settings row without one.
-- Behaviour, grants and access are unchanged.
set search_path = public, extensions;

do $$
declare
  body text := replace(pg_get_functiondef('public.notification_sender_setup(text,text,text,boolean)'::regprocedure), E'\r', '');
  old_key constant text := 'set vapid_public=p_vapid_public;';
  old_row constant text := 'else last_error end;';
begin
  if (length(body) - length(replace(body, old_key, ''))) <> length(old_key) or (length(body) - length(replace(body, old_row, ''))) <> length(old_row) then
    raise exception '0606: unexpected contract in notification_sender_setup';
  end if;
  execute replace(replace(body, old_key, 'set vapid_public=p_vapid_public where singleton;'), old_row, 'else last_error end where singleton;');
end $$;

create or replace function notification_sender_report(p_error text default null)
returns void language sql volatile security definer set search_path=public as $$
  update notification_sender_config set last_run_at=now(),last_error=left(p_error,200),
    last_error_at=case when p_error is null then last_error_at else now() end where singleton
$$;

notify pgrst,'reload schema';
