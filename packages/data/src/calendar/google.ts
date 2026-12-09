import { getSupabase } from "@jewelos/api-client/client";

export type GoogleCalendarStatus = Readonly<{
  connected: boolean;
  googleEmail: string | null;
  connectedAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  connectedByName: string | null;
}>;
export type GoogleCalendarPerson = Readonly<{
  id: string;
  name: string;
  departmentName: string | null;
  branchName: string | null;
  connected: boolean;
  googleEmail: string | null;
  connectedAt: string | null;
  lastError: string | null;
}>;
export type GoogleCalendarEvent = Readonly<{ id: string; title: string; start: string; end: string; allDay: boolean; link: string | null }>;

const text = (value: unknown) => typeof value === "string" ? value : null;

/** The signed-in person's own connection (migration 0519). */
export async function loadGoogleCalendarStatus(signal?: AbortSignal): Promise<GoogleCalendarStatus> {
  let request = getSupabase().rpc("get_google_calendar_status");
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  const row = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  return {
    connected: row.connected === true,
    googleEmail: text(row.google_email),
    connectedAt: text(row.connected_at),
    lastSyncedAt: text(row.last_synced_at),
    lastError: text(row.last_error),
    connectedByName: text(row.connected_by_name),
  };
}

/** Everyone's connection status; permission managers only. */
export async function loadGoogleCalendarPeople(signal?: AbortSignal): Promise<GoogleCalendarPerson[]> {
  let request = getSupabase().rpc("get_google_calendar_people");
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.user_profile_id,
    name: row.employee_name,
    departmentName: row.department_name ?? null,
    branchName: row.branch_name ?? null,
    connected: row.connected === true,
    googleEmail: row.google_email ?? null,
    connectedAt: row.connected_at ?? null,
    lastError: row.last_error ?? null,
  }));
}

/** Shown when the google-calendar Edge Function cannot be reached at all (not deployed, or blocked). */
export const GOOGLE_CALENDAR_UNAVAILABLE = "Google Calendar is not switched on yet. Ask your Super Admin to finish the Google Calendar setup.";

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabase().functions.invoke("google-calendar", { body });
  if (error) {
    // No response at all (the browser blocked it or the function is not deployed): say so plainly.
    if ((error as { name?: string }).name === "FunctionsFetchError" || (error as { name?: string }).name === "FunctionsRelayError") throw new Error(GOOGLE_CALENDAR_UNAVAILABLE);
    const context = (error as { context?: Response }).context;
    let message = error.message;
    try { const parsed = context ? await context.json() as { error?: unknown } : null; if (typeof parsed?.error === "string") message = parsed.error; } catch { /* keep the generic message */ }
    throw new Error(message);
  }
  return data as T;
}

/**
 * The Google sign-in link for a person: yourself, or (permission managers)
 * someone else. Whoever opens it and signs in with Google connects that Google
 * account's calendar to the person. Valid once, for 24 hours.
 */
export async function createGoogleCalendarLink(profileId?: string | null): Promise<string> {
  const result = await invoke<{ url?: unknown }>({ action: "link", ...(profileId ? { profile_id: profileId } : {}) });
  if (typeof result.url !== "string") throw new Error("Google Calendar could not start the sign-in");
  return result.url;
}

export async function disconnectGoogleCalendar(profileId?: string | null): Promise<void> {
  const { error } = await getSupabase().rpc("disconnect_google_calendar", profileId ? { p_profile: profileId } : {});
  if (error) throw error;
}

/**
 * Brings calendars up to date: yours, and the connected doers of tasks you have
 * just created. Best effort: a failure never blocks the task itself.
 */
export async function syncGoogleCalendars(): Promise<void> {
  await invoke({ action: "sync" });
}

export async function loadGoogleCalendarEvents(from: string, to: string): Promise<{ connected: boolean; events: GoogleCalendarEvent[] }> {
  const result = await invoke<{ connected?: unknown; events?: unknown }>({ action: "events", from, to });
  const events = Array.isArray(result.events) ? result.events.filter((event): event is GoogleCalendarEvent => {
    if (!event || typeof event !== "object") return false;
    const row = event as Record<string, unknown>;
    return typeof row.id === "string" && typeof row.title === "string" && typeof row.start === "string" && typeof row.end === "string" && typeof row.allDay === "boolean";
  }) : [];
  return { connected: result.connected === true, events };
}
