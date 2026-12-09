import { createClient } from "@supabase/supabase-js";
import { decryptToken, encryptToken, handleRequest, importTokenKey, taskEventBody, toCalendarEvents, type Gateway, type SyncWork } from "./worker.ts";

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
    const token = await googleJson(await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
    }), "refresh");
    if (typeof token.access_token !== "string") throw new Error("no access token");
    return token.access_token;
  };

  const gateway: Gateway = {
    async asUser(fn, args) {
      if (!actor) throw new Error("no user");
      const { data, error } = await actor.rpc(fn, args ?? {});
      if (error) throw new Error(error.message);
      return data;
    },
    async createLinkState(profileId) {
      if (!actor) throw new Error("Authentication required");
      const { data, error } = await actor.rpc("create_google_calendar_link", profileId ? { p_profile: profileId } : {});
      if (error || typeof data !== "string") throw new Error(error?.message ?? "Not allowed");
      return data;
    },
    async consumeLinkState(state) {
      const { data, error } = await admin.rpc("consume_google_calendar_link", { p_state: state });
      const row = Array.isArray(data) ? data[0] as { target_profile_id: string; created_by: string } | undefined : undefined;
      if (error || !row) return null;
      return { target: row.target_profile_id, createdBy: row.created_by };
    },
    async exchangeCode(code) {
      const token = await googleJson(await fetch(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, grant_type: "authorization_code", redirect_uri: redirectUri }),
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
        await admin.rpc("finish_google_calendar_sync", { p_profile: profileId, p_error: "Google sign-in expired or was removed. Connect the calendar again." });
        throw error;
      }
      const { data, error } = await admin.rpc("google_calendar_sync_work", { p_profile: profileId, p_limit: 50 });
      if (error) throw new Error("sync work failed");
      for (const work of (data ?? []) as SyncWork[]) {
        const body = JSON.stringify(taskEventBody(work, appUrl));
        const headers = { authorization: `Bearer ${accessToken}`, "content-type": "application/json" };
        try {
          let response = work.google_event_id
            ? await fetch(`${CALENDAR_API}/${encodeURIComponent(work.google_event_id)}`, { method: "PATCH", headers, body })
            : await fetch(CALENDAR_API, { method: "POST", headers, body });
          // An event deleted in Google is created again.
          if (work.google_event_id && (response.status === 404 || response.status === 410)) {
            response = await fetch(CALENDAR_API, { method: "POST", headers, body });
          }
          const event = await googleJson(response, "event");
          if (typeof event.id !== "string") throw new Error("no event id");
          await admin.rpc("record_task_calendar_event", { p_task: work.task_instance_id, p_profile: profileId, p_event_id: event.id, p_fingerprint: work.fingerprint });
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
      const body = await googleJson(await fetch(`${CALENDAR_API}?${params.toString()}`, { headers: { authorization: `Bearer ${accessToken}` } }), "list");
      return toCalendarEvents(body.items);
    },
    encrypt: (token) => encryptToken(key, token),
  };

  return handleRequest(request, { clientId, redirectUri, appUrl }, gateway, authenticated);
});
