import { createClient } from "@supabase/supabase-js";
import { decryptToken, encryptToken, fetchWithBackoff, handleRequest, importTokenKey, guestUpdates, isRevokedGrant, taskEventBody, toCalendarEvents, type Gateway, type SyncWork } from "./worker.ts";

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

async function googleJson(response: Response, label: string): Promise<Record<string, unknown>> {
  if (!response.ok) {
    // Google's error body can echo request content; only the status is logged.
    console.error(`google_calendar_${label}_failed`, response.status);
    throw Object.assign(new Error(`${label} failed`), { status: response.status });
  }
  return await response.json() as Record<string, unknown>;
}

Deno.serve(async (request: Request) => {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const clientId = Deno.env.get("GOOGLE_CALENDAR_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_CALENDAR_CLIENT_SECRET");
  const tokenKey = Deno.env.get("GOOGLE_CALENDAR_TOKEN_KEY");
  const appUrl = Deno.env.get("GOOGLE_CALENDAR_APP_URL");
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !clientId || !clientSecret || !tokenKey || !appUrl) {
    return handleRequest(request, null, null, false);
  }
  const redirectUri = `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/google-calendar/callback`;
  const key = await importTokenKey(tokenKey);
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });

  const jwt = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
  const actor = jwt ? createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } }) : null;
  let authenticated = false;
  if (actor && jwt && request.method === "POST") {
    const { data, error } = await actor.auth.getUser(jwt);
    authenticated = !error && Boolean(data.user);
  }

  const accessTokenFor = async (profileId: string): Promise<string> => {
    const { data, error } = await admin.from("google_calendar_connections").select("refresh_token_enc").eq("user_profile_id", profileId).maybeSingle();
    if (error || !data) throw new Error("not connected");
    const refreshToken = await decryptToken(key, data.refresh_token_enc as string);
    const response = await fetchWithBackoff(() => fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
    }));
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      // Revoked or expired: the card asks the person to reconnect. Anything else is retried next time.
      if (isRevokedGrant(response.status, body)) await admin.rpc("mark_google_calendar_reconnect", { p_profile: profileId });
      console.error("google_calendar_refresh_failed", response.status);
      throw Object.assign(new Error("refresh failed"), { status: response.status });
    }
    const token = await response.json() as Record<string, unknown>;
    if (typeof token.access_token !== "string") throw new Error("no access token");
    return token.access_token;
  };
  const google = (url: string, init: RequestInit = {}) => fetchWithBackoff(() => fetch(url, init));

  const gateway: Gateway = {
    async asUser(fn, args) {
      if (!actor) throw new Error("no user");
      const { data, error } = await actor.rpc(fn, args ?? {});
      if (error) throw new Error(error.message);
      return data;
    },
    async createLinkState(verifier) {
      if (!actor) throw new Error("Authentication required");
      // Always the caller's own sign-in: no person is passed.
      const { data, error } = await actor.rpc("create_google_calendar_link", {});
      if (error || typeof data !== "string") throw new Error(error?.message ?? "Not allowed");
      const saved = await admin.rpc("set_google_calendar_link_verifier", { p_state: data, p_verifier: verifier });
      if (saved.error) throw new Error("Not allowed");
      return data;
    },
    async consumeLinkState(state) {
      const { data, error } = await admin.rpc("consume_google_calendar_link_v2", { p_state: state });
      const row = Array.isArray(data) ? data[0] as { target_profile_id: string; created_by: string; code_verifier: string | null } | undefined : undefined;
      if (error || !row) return null;
      return { target: row.target_profile_id, createdBy: row.created_by, verifier: row.code_verifier };
    },
    async exchangeCode(code, verifier) {
      const token = await googleJson(await fetch(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, grant_type: "authorization_code", redirect_uri: redirectUri, ...(verifier ? { code_verifier: verifier } : {}) }),
      }), "exchange");
      const accessToken = typeof token.access_token === "string" ? token.access_token : "";
      const info = await googleJson(await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${accessToken}` } }), "userinfo");
      return {
        accessToken,
        refreshToken: typeof token.refresh_token === "string" ? token.refresh_token : null,
        email: typeof info.email === "string" ? info.email : null,
      };
    },
    async saveConnection(target, email, tokenEnc, connectedBy) {
      const { error } = await admin.rpc("save_google_calendar_connection", { p_profile: target, p_email: email, p_token_enc: tokenEnc, p_connected_by: connectedBy });
      if (error) throw new Error("save failed");
    },
    async syncProfile(profileId) {
      const result = { created: 0, updated: 0, failed: 0 };
      let accessToken: string;
      try { accessToken = await accessTokenFor(profileId); }
      catch (error) {
        // A revoked sign-in was already marked for reconnecting; a passing failure is retried next time.
        const status = (error as { status?: number }).status;
        if (status === undefined || status >= 500) {
          await admin.rpc("finish_google_calendar_sync", { p_profile: profileId, p_error: "Google Calendar could not be reached; it will try again." });
        }
        throw error;
      }
      const headers = { authorization: `Bearer ${accessToken}`, "content-type": "application/json" };
      // Events of tasks that were deleted, rejected or moved to someone else come off the calendar.
      const stale = await admin.rpc("google_calendar_stale_events", { p_profile: profileId, p_limit: 50 });
      for (const row of (stale.data ?? []) as Array<{ task_instance_id: string; google_event_id: string }>) {
        const removed = await google(`${CALENDAR_API}/${encodeURIComponent(row.google_event_id)}`, { method: "DELETE", headers });
        if (removed.ok || removed.status === 404 || removed.status === 410) {
          await admin.rpc("forget_task_calendar_event", { p_task: row.task_instance_id, p_profile: profileId });
        } else {
          result.failed += 1;
        }
      }
      // 0530 adds guests by work email; until it is applied the older contract is used.
      let withGuests = true;
      let pending = await admin.rpc("google_calendar_sync_work_v2", { p_profile: profileId, p_limit: 50 });
      if (pending.error && (pending.error.code === "PGRST202" || pending.error.code === "42883")) {
        withGuests = false;
        pending = await admin.rpc("google_calendar_sync_work", { p_profile: profileId, p_limit: 50 });
      }
      if (pending.error) throw new Error("sync work failed");
      for (const work of (pending.data ?? []) as SyncWork[]) {
        const body = JSON.stringify(taskEventBody(work, appUrl));
        const notify = `sendUpdates=${guestUpdates(work)}`;
        try {
          // Never twice: without a stored event, look for one this task already made (an earlier
          // run may have created it and stopped before recording it) and update that instead.
          let eventId = work.google_event_id;
          if (!eventId) {
            const found = await google(`${CALENDAR_API}?${new URLSearchParams({ privateExtendedProperty: `jewelosTaskId=${work.task_instance_id}`, maxResults: "1", showDeleted: "false" })}`, { headers });
            const existing = found.ok ? await found.json() as { items?: Array<{ id?: unknown }> } : null;
            eventId = typeof existing?.items?.[0]?.id === "string" ? existing.items[0].id as string : null;
          }
          let response = eventId
            ? await google(`${CALENDAR_API}/${encodeURIComponent(eventId)}?${notify}`, { method: "PATCH", headers, body })
            : await google(`${CALENDAR_API}?${notify}`, { method: "POST", headers, body });
          // An event deleted in Google is created again.
          if (eventId && (response.status === 404 || response.status === 410)) {
            response = await google(`${CALENDAR_API}?${notify}`, { method: "POST", headers, body });
          }
          const event = await googleJson(response, "event");
          if (typeof event.id !== "string") throw new Error("no event id");
          if (withGuests) {
            await admin.rpc("record_task_calendar_event_v2", { p_task: work.task_instance_id, p_profile: profileId, p_event_id: event.id, p_fingerprint: work.fingerprint, p_guests: [...(work.guest_emails ?? [])] });
          } else {
            await admin.rpc("record_task_calendar_event", { p_task: work.task_instance_id, p_profile: profileId, p_event_id: event.id, p_fingerprint: work.fingerprint });
          }
          if (work.google_event_id) result.updated += 1; else result.created += 1;
        } catch {
          result.failed += 1;
        }
      }
      await admin.rpc("finish_google_calendar_sync", { p_profile: profileId, p_error: result.failed ? `${result.failed} task(s) could not be written to Google Calendar` : null });
      return result;
    },
    async listEvents(profileId, from, to) {
      const accessToken = await accessTokenFor(profileId);
      const params = new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime", maxResults: "250" });
      const body = await googleJson(await google(`${CALENDAR_API}?${params.toString()}`, { headers: { authorization: `Bearer ${accessToken}` } }), "list");
      return toCalendarEvents(body.items);
    },
    encrypt: (token) => encryptToken(key, token),
  };

  return handleRequest(request, { clientId, redirectUri, appUrl }, gateway, authenticated);
});
