import { useEffect, useState } from "react";
import { loadGoogleCalendarEvents, loadGoogleCalendarStatus, syncGoogleCalendars, type GoogleCalendarEvent } from "@jewelos/data/calendar/google";

let syncedThisSession = false;

/**
 * The signed-in person's Google Calendar events for the week Home shows
 * (migration 0519). Nothing is requested unless the calendar is connected, and
 * a failure only leaves the list empty. Once per session the calendar is also
 * brought up to date with the person's tasks.
 */
export function useGoogleCalendarWeek(profileId: string | undefined, from: string, to: string): readonly GoogleCalendarEvent[] | null {
  const [state, setState] = useState<{ key: string; events: readonly GoogleCalendarEvent[] } | null>(null);
  const key = `${profileId}|${from}|${to}`;
  useEffect(() => {
    if (!profileId) return;
    let active = true;
    loadGoogleCalendarStatus()
      .then(async (status) => {
        // Nothing to read until the person reconnects an expired sign-in.
        if (!status.connected || status.needsReconnect) return;
        if (!syncedThisSession) { syncedThisSession = true; void syncGoogleCalendars().catch(() => undefined); }
        const result = await loadGoogleCalendarEvents(from, to);
        if (active) setState({ key, events: result.events });
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [profileId, from, to, key]);
  return state && state.key === key ? state.events : null;
}
