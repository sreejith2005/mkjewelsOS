/**
 * Google Calendar for JewelOS (migration 0519). Pure logic, injected I/O:
 *   - the token cipher (AES-GCM, key from GOOGLE_CALENDAR_TOKEN_KEY);
 *   - the Google consent URL and the event body for a task;
 *   - the request router used by index.ts.
 * Refresh tokens are encrypted here before the database stores them, and are
 * never returned to a browser.
 */

/**
 * The narrowest scopes that do the job (2026-12-09): `calendar.events.owned`
 * lets JewelOS create, change and delete its task events and read the events
 * on calendars the person owns (Home's week reads the primary calendar). It
 * replaces `calendar.events`, which also reached calendars shared with them.
 */
export const GOOGLE_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events.owned"];

export type SyncWork = Readonly<{
  task_instance_id: string;
  title: string;
  description: string | null;
  due: string;
  status: string;
  priority: string | null;
  assignees: string | null;
  created_by_name: string | null;
  delegated: boolean;
  google_event_id: string | null;
  fingerprint: string;
  /**
   * Doers invited by work email (migration 0530): only on the creator's own
   * event, and only doers who have not connected their own calendar.
   * Absent before 0530 is applied.
   */
  guest_emails?: readonly string[] | null;
  /** The guests the event had after the last sync, to tell whether the list changed. */
  previous_guest_emails?: readonly string[] | null;
}>;

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value) => b.includes(value));

/**
 * Google emails guests only when the guest list changes (someone newly
 * invited or taken off). A change of time, title or status updates the
 * guest's calendar quietly, so a task does not send an email on every edit.
 */
export function guestUpdates(work: SyncWork): "all" | "none" {
  return sameSet(work.guest_emails ?? [], work.previous_guest_emails ?? []) ? "none" : "all";
}

export type CalendarEvent = Readonly<{ id: string; title: string; start: string; end: string; allDay: boolean; link: string | null }>;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export async function importTokenKey(base64Key: string): Promise<CryptoKey> {
  const raw = base64ToBytes(base64Key.trim());
  if (raw.length !== 32) throw new Error("GOOGLE_CALENDAR_TOKEN_KEY must be 32 bytes, base64 encoded");
  return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptToken(key: CryptoKey, token: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(token)));
  const joined = new Uint8Array(iv.length + sealed.length);
  joined.set(iv);
  joined.set(sealed, iv.length);
  return `v1:${bytesToBase64(joined)}`;
}

export async function decryptToken(key: CryptoKey, value: string): Promise<string> {
  if (!value.startsWith("v1:")) throw new Error("Unknown token format");
  const joined = base64ToBytes(value.slice(3));
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: joined.slice(0, 12) }, key, joined.slice(12));
  return new TextDecoder().decode(plain);
}

function base64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** PKCE (RFC 7636): a random verifier kept on the server with the state, and its S256 challenge. */
export function createCodeVerifier(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(48)));
}
export async function codeChallenge(verifier: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

export function consentUrl(clientId: string, redirectUri: string, state: string, challenge?: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state,
    ...(challenge ? { code_challenge: challenge, code_challenge_method: "S256" } : {}),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/** The event a task becomes: a 30-minute block at its due time, marked when done. */
export function taskEventBody(work: SyncWork, appUrl: string, timeZone = "Asia/Kolkata"): Record<string, unknown> {
  const start = new Date(work.due);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const done = work.status === "completed";
  const prefix = done ? "✓ " : "";
  const who = work.delegated ? (work.assignees ? ` → ${work.assignees}` : "") : "";
  const lines = [
    work.description?.trim() || null,
    // Guests read this too, so it names the person who delegated rather than "you".
    work.delegated ? `Delegated by ${work.created_by_name ?? "you"} to ${work.assignees ?? "—"}.` : `Assigned to you by ${work.created_by_name ?? "a colleague"}.`,
    `Status: ${work.status.replaceAll("_", " ")}${work.priority ? ` · Priority: ${work.priority}` : ""}`,
    `Open in JewelOS: ${appUrl.replace(/\/+$/, "")}/tasks?task_id=${encodeURIComponent(work.task_instance_id)}`,
  ].filter(Boolean);
  const guests = work.guest_emails ?? [];
  // Sent whenever there are or were guests, so a doer taken off the task is removed too;
  // otherwise left out, so guests someone added by hand in Google stay.
  const attendees = guests.length || (work.previous_guest_emails ?? []).length
    ? { attendees: guests.map((email) => ({ email })), guestsCanModify: false, guestsCanInviteOthers: false }
    : {};
  return {
    ...attendees,
    summary: `${prefix}${work.title}${who}`.slice(0, 250),
    description: lines.join("\n\n").slice(0, 7_000),
    start: { dateTime: start.toISOString(), timeZone },
    end: { dateTime: end.toISOString(), timeZone },
    colorId: done ? "8" : work.delegated ? "5" : "9",
    source: { title: "JewelOS", url: `${appUrl.replace(/\/+$/, "")}/tasks?task_id=${encodeURIComponent(work.task_instance_id)}` },
    extendedProperties: { private: { jewelosTaskId: work.task_instance_id } },
    reminders: { useDefault: !done },
  };
}

/** Google's events list, reduced to what Home shows. */
export function toCalendarEvents(items: unknown): CalendarEvent[] {
  if (!Array.isArray(items)) return [];
  const events: CalendarEvent[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (row.status === "cancelled" || typeof row.id !== "string") continue;
    // JewelOS's own task events are already on Home as tasks; showing them again would duplicate them.
    const extended = row.extendedProperties as { private?: Record<string, unknown> } | undefined;
    if (typeof extended?.private?.jewelosTaskId === "string") continue;
    const start = row.start as Record<string, unknown> | undefined;
    const end = row.end as Record<string, unknown> | undefined;
    const allDay = typeof start?.date === "string";
    const startValue = typeof start?.dateTime === "string" ? start.dateTime : typeof start?.date === "string" ? start.date : null;
    const endValue = typeof end?.dateTime === "string" ? end.dateTime : typeof end?.date === "string" ? end.date : startValue;
    if (!startValue || !endValue) continue;
    events.push({
      id: row.id,
      title: typeof row.summary === "string" && row.summary.trim() ? row.summary.trim().slice(0, 200) : "(No title)",
      start: startValue,
      end: endValue,
      allDay,
      link: typeof row.htmlLink === "string" ? row.htmlLink : null,
    });
  }
  return events;
}

export type Gateway = Readonly<{
  /** Calls a function as the signed-in person (their JWT); errors mean "not allowed". */
  asUser: (fn: string, args?: Record<string, unknown>) => Promise<unknown>;
  /** Starts a sign-in for the caller only, with its PKCE verifier stored beside the state. */
  createLinkState: (verifier: string) => Promise<string>;
  consumeLinkState: (state: string) => Promise<{ target: string; createdBy: string; verifier: string | null } | null>;
  exchangeCode: (code: string, verifier: string | null) => Promise<{ refreshToken: string | null; accessToken: string; email: string | null }>;
  saveConnection: (target: string, email: string, tokenEnc: string, connectedBy: string) => Promise<void>;
  syncProfile: (profileId: string) => Promise<{ created: number; updated: number; failed: number }>;
  listEvents: (profileId: string, from: string, to: string) => Promise<CalendarEvent[]>;
  encrypt: (token: string) => Promise<string>;
}>;

export type Config = Readonly<{ clientId: string; redirectUri: string; appUrl: string }>;

const cors = {
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Origin": "*",
};
const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const redirect = (location: string) => new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });

async function isConfigProbe(request: Request): Promise<boolean> {
  try {
    const body = await request.clone().json() as Record<string, unknown>;
    return body?.action === "config";
  } catch {
    return false;
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/;

export async function handleRequest(request: Request, config: Config | null, gateway: Gateway | null, authenticated: boolean): Promise<Response> {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  // "Is it set up?" answers 200 either way, so the app can show the setup state
  // without an error in every browser console (2026-12-09). It reveals nothing else.
  if (request.method === "POST" && await isConfigProbe(request)) return json(200, { configured: Boolean(config && gateway) });
  if (!config || !gateway) return json(503, { error: "Google Calendar is not configured yet" });
  const url = new URL(request.url);
  const back = (result: string) => redirect(`${config.appUrl.replace(/\/+$/, "")}/settings?calendar=${result}#settings-google-calendar`);

  if (request.method === "GET" && url.pathname.endsWith("/callback")) {
    const state = url.searchParams.get("state") ?? "";
    const code = url.searchParams.get("code");
    if (!/^[0-9a-f]{48}$/.test(state)) return back("failed");
    const link = await gateway.consumeLinkState(state);
    if (!link) return back("expired");
    if (!code) return back("cancelled");
    try {
      const tokens = await gateway.exchangeCode(code, link.verifier);
      if (!tokens.refreshToken || !tokens.email) return back("failed");
      await gateway.saveConnection(link.target, tokens.email, await gateway.encrypt(tokens.refreshToken), link.createdBy);
      await gateway.syncProfile(link.target).catch(() => undefined);
      return back("connected");
    } catch {
      return back("failed");
    }
  }

  if (request.method !== "POST") return json(405, { error: "Method not allowed" });
  if (!authenticated) return json(401, { error: "Authentication required" });
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json(400, { error: "Invalid request" }); }

  // Each person connects their own Google account (2026-12-09): a sign-in is
  // only ever started for the caller; any other person named is ignored.
  if (body.action === "link") {
    try {
      const verifier = createCodeVerifier();
      const state = await gateway.createLinkState(verifier);
      return json(200, { url: consentUrl(config.clientId, config.redirectUri, state, await codeChallenge(verifier)) });
    } catch {
      return json(403, { error: "Google Calendar could not start the sign-in" });
    }
  }

  if (body.action === "sync") {
    let targets: string[];
    try {
      if (body.self_only === true) {
        // "Sync now": the caller's own calendar, even with automatic sync switched off.
        const status = await gateway.asUser("get_google_calendar_status") as Record<string, unknown> | null;
        targets = status?.connected === true && typeof status.profile_id === "string" ? [status.profile_id] : [];
      } else {
        const rows = await gateway.asUser("google_calendar_sync_targets") as Array<{ user_profile_id: string }> | null;
        targets = (rows ?? []).map((row) => row.user_profile_id).slice(0, 10);
      }
    } catch { return json(403, { error: "Not allowed" }); }
    const results = { profiles: targets.length, created: 0, updated: 0, failed: 0 };
    for (const target of targets) {
      const result = await gateway.syncProfile(target).catch(() => ({ created: 0, updated: 0, failed: 1 }));
      results.created += result.created; results.updated += result.updated; results.failed += result.failed;
    }
    return json(200, results);
  }

  if (body.action === "events") {
    const from = typeof body.from === "string" ? body.from : "";
    const to = typeof body.to === "string" ? body.to : "";
    if (!ISO_DATE.test(from) || !ISO_DATE.test(to) || new Date(to).getTime() <= new Date(from).getTime()
      || new Date(to).getTime() - new Date(from).getTime() > 62 * 24 * 3600 * 1000) return json(400, { error: "Invalid range" });
    let status: Record<string, unknown>;
    try { status = await gateway.asUser("get_google_calendar_status") as Record<string, unknown>; } catch { return json(403, { error: "Not allowed" }); }
    if (status?.connected !== true || typeof status.profile_id !== "string") return json(200, { connected: false, events: [] });
    try {
      return json(200, { connected: true, events: await gateway.listEvents(status.profile_id, new Date(from).toISOString(), new Date(to).toISOString()) });
    } catch {
      return json(502, { error: "Google Calendar could not be read right now" });
    }
  }

  return json(400, { error: "Unknown action" });
}

/**
 * Google answers 429 (rate limit) and 5xx (busy) now and then; try again after
 * 0.5 s, then 1 s, then 2 s (plus a little jitter). Other answers come back as
 * they are. `sleep` is injectable for tests.
 */
export async function fetchWithBackoff(send: () => Promise<Response>, attempts = 4, sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))): Promise<Response> {
  let response = await send();
  for (let attempt = 1; attempt < attempts && (response.status === 429 || response.status >= 500); attempt += 1) {
    await sleep(500 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250));
    response = await send();
  }
  return response;
}

/** Google refused the stored sign-in (revoked, expired or the account removed): the person must reconnect. */
export function isRevokedGrant(status: number, body: unknown): boolean {
  const error = body && typeof body === "object" ? (body as Record<string, unknown>).error : null;
  return (status === 400 || status === 401) && (error === "invalid_grant" || error === "unauthorized_client" || status === 401);
}
