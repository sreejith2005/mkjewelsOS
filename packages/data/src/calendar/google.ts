import { getSupabase } from "@jewelos/api-client/client";

export type GoogleCalendarStatus = Readonly<{
  connected: boolean;
  /** Google refused the stored sign-in (revoked or expired): the person reconnects (migration 0524). */
  needsReconnect: boolean;
  /** "Automatically add my tasks to Google Calendar". */
  autoSync: boolean;
  googleEmail: string | null;
  connectedAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  connectedByName: string | null;
}>;
/** Permission managers: how the integration is doing, counts only (migration 0524). */
export type GoogleCalendarOverview = Readonly<{ activePeople: number; connected: number; notConnected: number; needsReconnect: number; failing: number; lastSyncedAt: string | null }>;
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
    needsReconnect: row.status === "needs_reconnect",
    autoSync: row.auto_sync !== false,
    googleEmail: text(row.google_email),
    connectedAt: text(row.connected_at),
    lastSyncedAt: text(row.last_synced_at),
    lastError: text(row.last_error),
    connectedByName: text(row.connected_by_name),
  };
}

export async function loadGoogleCalendarOverview(signal?: AbortSignal): Promise<GoogleCalendarOverview> {
  let request = getSupabase().rpc("get_google_calendar_overview");
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  const row = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  const count = (key: string) => typeof row[key] === "number" ? row[key] as number : 0;
  return { activePeople: count("active_people"), connected: count("connected"), notConnected: count("not_connected"), needsReconnect: count("needs_reconnect"), failing: count("failing"), lastSyncedAt: text(row.last_synced_at) };
}

/** Turns "Automatically add my tasks to Google Calendar" on or off for the signed-in person. */
export async function setGoogleCalendarAutoSync(enabled: boolean): Promise<void> {
  const { error } = await getSupabase().rpc("set_google_calendar_auto_sync", { p_enabled: enabled });
  if (error) throw error;
}

/** Shown when the google-calendar Edge Function cannot be reached at all (not deployed, or blocked). */
export const GOOGLE_CALENDAR_UNAVAILABLE = "Google Calendar is not switched on yet. Ask your Super Admin to finish the Google Calendar setup.";
/** Shown when the function is deployed but its Google sign-in settings (secrets) are missing. */
export const GOOGLE_CALENDAR_NOT_CONFIGURED = "Google Calendar is not set up yet. Your Super Admin is finishing the setup.";

export type GoogleCalendarSetup = "ready" | "not_configured" | "unavailable";

export class GoogleCalendarSetupError extends Error {
  constructor(readonly setup: Exclude<GoogleCalendarSetup, "ready">) {
    super(setup === "unavailable" ? GOOGLE_CALENDAR_UNAVAILABLE : GOOGLE_CALENDAR_NOT_CONFIGURED);
    this.name = "GoogleCalendarSetupError";
  }
}

let setupCheck: Promise<GoogleCalendarSetup> | null = null;

/**
 * Whether Google Calendar is set up on the server, asked once per page load
 * (the function's "config" probe; an older deployment answers 503 "not
 * configured", read the same way). Nothing else calls the function until it
 * is "ready", so an unconfigured server does not fill every console with
 * errors. A network failure is not cached: the next caller asks again.
 */
export function googleCalendarSetup(): Promise<GoogleCalendarSetup> {
  if (!setupCheck) {
    setupCheck = getSupabase().functions.invoke("google-calendar", { body: { action: "config" } }).then(async ({ data, error }): Promise<GoogleCalendarSetup> => {
      if (!error) return (data as { configured?: unknown } | null)?.configured === true ? "ready" : "not_configured";
      const name = (error as { name?: string }).name;
      if (name === "FunctionsFetchError" || name === "FunctionsRelayError") { setupCheck = null; return "unavailable"; }
      const status = (error as { context?: Response }).context?.status;
      if (status === 503) return "not_configured";
      setupCheck = null;
      return "ready";
    });
  }
  return setupCheck;
}

/** Tests only: forget the cached setup answer. */
export function resetGoogleCalendarSetupForTests(): void { setupCheck = null; }

async function requireSetup(): Promise<void> {
  const setup = await googleCalendarSetup();
  if (setup !== "ready") throw new GoogleCalendarSetupError(setup);
}

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  await requireSetup();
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
 * The Google sign-in for the signed-in person (each person connects their own
 * account, 2026-12-09). The browser goes to Google, the person picks their
 * account and allows calendar access, and Google sends them back to Settings.
 */
export async function createGoogleCalendarLink(): Promise<string> {
  const result = await invoke<{ url?: unknown }>({ action: "link" });
  if (typeof result.url !== "string") throw new Error("Google Calendar could not start the sign-in");
  return result.url;
}

export async function disconnectGoogleCalendar(): Promise<void> {
  const { error } = await getSupabase().rpc("disconnect_google_calendar", {});
  if (error) throw error;
}

/**
 * Brings calendars up to date: yours, and the connected doers of tasks you have
 * just created. Best effort: a failure never blocks the task itself.
 */
export async function syncGoogleCalendars(): Promise<void> {
  await invoke({ action: "sync" });
}

/** "Sync now": the signed-in person's own calendar, even with automatic sync off. */
export async function syncMyGoogleCalendar(): Promise<Readonly<{ created: number; updated: number; failed: number }>> {
  const result = await invoke<{ created?: unknown; updated?: unknown; failed?: unknown }>({ action: "sync", self_only: true });
  const n = (value: unknown) => typeof value === "number" ? value : 0;
  return { created: n(result.created), updated: n(result.updated), failed: n(result.failed) };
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
