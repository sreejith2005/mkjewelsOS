import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { codeChallenge, consentUrl, createCodeVerifier, decryptToken, encryptToken, fetchWithBackoff, GOOGLE_SCOPES, guestUpdates, handleRequest, importTokenKey, isRevokedGrant, taskEventBody, toCalendarEvents, type Gateway } from "./worker.ts";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, index) => index)));
const config = { clientId: "client", redirectUri: "https://x.supabase.co/functions/v1/google-calendar/callback", appUrl: "https://app.example" };

function gateway(overrides: Partial<Gateway> = {}): Gateway {
  return {
    asUser: () => Promise.resolve([]),
    createLinkState: () => Promise.resolve("a".repeat(48)),
    consumeLinkState: () => Promise.resolve({ target: "p1", createdBy: "p1", verifier: "v".repeat(64) }),
    exchangeCode: () => Promise.resolve({ accessToken: "at", refreshToken: "rt", email: "ram@example.com" }),
    saveConnection: () => Promise.resolve(),
    syncProfile: () => Promise.resolve({ created: 1, updated: 0, failed: 0 }),
    listEvents: () => Promise.resolve([]),
    encrypt: (token) => Promise.resolve(`v1:${token}`),
    ...overrides,
  };
}

Deno.test("tokens round-trip through AES-GCM and never stay readable", async () => {
  const key = await importTokenKey(KEY);
  const sealed = await encryptToken(key, "refresh-token");
  assert(sealed.startsWith("v1:"));
  assert(!sealed.includes("refresh-token"));
  assertEquals(await decryptToken(key, sealed), "refresh-token");
});

Deno.test("the consent link asks for offline calendar access with the state", () => {
  const url = new URL(consentUrl("client", config.redirectUri, "b".repeat(48)));
  assertEquals(url.searchParams.get("access_type"), "offline");
  assertStringIncludes(url.searchParams.get("scope") ?? "", "calendar.events");
  assertEquals(url.searchParams.get("state"), "b".repeat(48));
});

Deno.test("a delegated task becomes a 30-minute event naming the doers", () => {
  const body = taskEventBody({ task_instance_id: "t1", title: "Count stock", description: "Front display only", due: "2026-12-10T05:30:00Z", status: "pending", priority: "high", assignees: "Neha", created_by_name: "Ram", delegated: true, google_event_id: null, fingerprint: "f" }, config.appUrl);
  assertEquals(body.summary, "Count stock → Neha");
  assertStringIncludes(String(body.description), "Front display only");
  assertStringIncludes(String(body.description), "https://app.example/tasks?task_id=t1");
  assertEquals((body.end as { dateTime: string }).dateTime, "2026-12-10T06:00:00.000Z");
});

const delegatedWork = { task_instance_id: "t1", title: "DEMO", description: null, due: "2026-12-11T12:30:00Z", status: "pending", priority: "high", assignees: "SREEJITH MADHAVADAS", created_by_name: "SANKET KADAM", delegated: true, google_event_id: null, fingerprint: "f" };

Deno.test("a delegated task invites its doers by work email, and guests read who delegated it", () => {
  const body = taskEventBody({ ...delegatedWork, guest_emails: ["sreejith@mkjewels.in"], previous_guest_emails: [] }, config.appUrl);
  assertEquals(body.attendees, [{ email: "sreejith@mkjewels.in" }]);
  assertEquals([body.guestsCanModify, body.guestsCanInviteOthers], [false, false]);
  assertStringIncludes(String(body.description), "Delegated by SANKET KADAM to SREEJITH MADHAVADAS.");
});

Deno.test("guests are left alone when there are none to send, and removed when a doer is taken off", () => {
  assertEquals("attendees" in taskEventBody({ ...delegatedWork, guest_emails: [], previous_guest_emails: [] }, config.appUrl), false);
  assertEquals("attendees" in taskEventBody(delegatedWork, config.appUrl), false);
  assertEquals(taskEventBody({ ...delegatedWork, guest_emails: [], previous_guest_emails: ["old@mkjewels.in"] }, config.appUrl).attendees, []);
});

Deno.test("Google emails guests only when the guest list changes", () => {
  assertEquals(guestUpdates({ ...delegatedWork, guest_emails: ["a@mkjewels.in"], previous_guest_emails: [] }), "all");
  assertEquals(guestUpdates({ ...delegatedWork, guest_emails: [], previous_guest_emails: ["a@mkjewels.in"] }), "all");
  assertEquals(guestUpdates({ ...delegatedWork, guest_emails: ["a@mkjewels.in", "b@mkjewels.in"], previous_guest_emails: ["b@mkjewels.in", "a@mkjewels.in"] }), "none");
  assertEquals(guestUpdates(delegatedWork), "none");
});

Deno.test("Google events are reduced to what Home shows", () => {
  const events = toCalendarEvents([
    { id: "e1", summary: "Meeting", start: { dateTime: "2026-12-10T05:00:00Z" }, end: { dateTime: "2026-12-10T06:00:00Z" }, htmlLink: "https://g" },
    { id: "e2", status: "cancelled", start: { date: "2026-12-10" }, end: { date: "2026-12-11" } },
    { id: "e3", start: { date: "2026-12-10" }, end: { date: "2026-12-11" } },
  ]);
  assertEquals(events.map((event) => event.id), ["e1", "e3"]);
  assertEquals(events[1]?.allDay, true);
  assertEquals(events[1]?.title, "(No title)");
});

Deno.test("the callback stores the encrypted token and returns to Settings", async () => {
  let saved = "";
  const response = await handleRequest(new Request(`https://x/functions/v1/google-calendar/callback?state=${"c".repeat(48)}&code=xyz`), config, gateway({ saveConnection: (_t, _e, token) => { saved = token; return Promise.resolve(); } }), false);
  assertEquals(response.status, 302);
  assertStringIncludes(response.headers.get("Location") ?? "", "calendar=connected");
  assertEquals(saved, "v1:rt");
});

Deno.test("an expired or reused link does not connect", async () => {
  const response = await handleRequest(new Request(`https://x/functions/v1/google-calendar/callback?state=${"c".repeat(48)}&code=xyz`), config, gateway({ consumeLinkState: () => Promise.resolve(null) }), false);
  assertStringIncludes(response.headers.get("Location") ?? "", "calendar=expired");
});

Deno.test("actions need a signed-in person", async () => {
  const response = await handleRequest(new Request("https://x/functions/v1/google-calendar", { method: "POST", body: JSON.stringify({ action: "sync" }) }), config, gateway(), false);
  assertEquals(response.status, 401);
});

Deno.test("a sign-in is only ever for the caller, with a PKCE challenge, and any other person named is ignored", async () => {
  let storedVerifier = "";
  const response = await handleRequest(new Request("https://x/functions/v1/google-calendar", { method: "POST", body: JSON.stringify({ action: "link", profile_id: "other" }) }), config,
    gateway({ createLinkState: (verifier) => { storedVerifier = verifier; return Promise.resolve("d".repeat(48)); } }), true);
  const url = new URL((await response.json() as { url: string }).url);
  assertEquals(url.searchParams.get("code_challenge_method"), "S256");
  assertEquals(url.searchParams.get("code_challenge"), await codeChallenge(storedVerifier));
  assert(/^[A-Za-z0-9_-]{43,128}$/.test(storedVerifier));
  const refused = await handleRequest(new Request("https://x/functions/v1/google-calendar", { method: "POST", body: JSON.stringify({ action: "link" }) }), config, gateway({ createLinkState: () => Promise.reject(new Error("Active user is required")) }), true);
  assertEquals(refused.status, 403);
  assertEquals(await refused.json(), { error: "Google Calendar could not start the sign-in" });
});

Deno.test("the callback exchanges the code with the stored verifier", async () => {
  let used: string | null = null;
  const response = await handleRequest(new Request(`https://x/functions/v1/google-calendar/callback?state=${"c".repeat(48)}&code=xyz`), config,
    gateway({ exchangeCode: (_code, verifier) => { used = verifier; return Promise.resolve({ accessToken: "at", refreshToken: "rt", email: "a@gmail.com" }); } }), false);
  assertStringIncludes(response.headers.get("Location") ?? "", "calendar=connected");
  assertEquals(used, "v".repeat(64));
});

Deno.test("only the narrow calendar scope is asked for", () => {
  assertEquals(GOOGLE_SCOPES, ["openid", "email", "https://www.googleapis.com/auth/calendar.events.owned"]);
  assert(!GOOGLE_SCOPES.includes("https://www.googleapis.com/auth/calendar"));
  assert(createCodeVerifier() !== createCodeVerifier());
});

Deno.test("Home leaves out JewelOS's own task events, which it already shows as tasks", () => {
  const events = toCalendarEvents([
    { id: "a", summary: "Team meeting", start: { dateTime: "2026-12-10T10:00:00+05:30" }, end: { dateTime: "2026-12-10T11:00:00+05:30" } },
    { id: "b", summary: "Count stock", start: { dateTime: "2026-12-10T12:00:00+05:30" }, end: { dateTime: "2026-12-10T12:30:00+05:30" }, extendedProperties: { private: { jewelosTaskId: "t1" } } },
  ]);
  assertEquals(events.map((event) => event.id), ["a"]);
});

Deno.test("busy and rate-limited answers are retried with backoff; others are not", async () => {
  const waits: number[] = [];
  let calls = 0;
  const statuses = [429, 503, 200];
  const response = await fetchWithBackoff(() => Promise.resolve(new Response(null, { status: statuses[calls++] ?? 200 })), 4, (ms) => { waits.push(ms); return Promise.resolve(); });
  assertEquals(response.status, 200);
  assertEquals(calls, 3);
  assert(waits[0]! >= 500 && waits[1]! >= 1000);
  calls = 0;
  const notFound = await fetchWithBackoff(() => { calls += 1; return Promise.resolve(new Response(null, { status: 404 })); }, 4, () => Promise.resolve());
  assertEquals([notFound.status, calls], [404, 1]);
});

Deno.test("a revoked or expired sign-in is told apart from a passing failure", () => {
  assert(isRevokedGrant(400, { error: "invalid_grant" }));
  assert(isRevokedGrant(401, null));
  assert(!isRevokedGrant(400, { error: "invalid_request" }));
  assert(!isRevokedGrant(503, null));
});

Deno.test("events are read only for a connected caller and within two months", async () => {
  const notConnected = await handleRequest(new Request("https://x", { method: "POST", body: JSON.stringify({ action: "events", from: "2026-12-07", to: "2026-12-14" }) }), config, gateway({ asUser: () => Promise.resolve({ connected: false }) }), true);
  assertEquals(await notConnected.json(), { connected: false, events: [] });
  const tooLong = await handleRequest(new Request("https://x", { method: "POST", body: JSON.stringify({ action: "events", from: "2026-01-01", to: "2026-12-14" }) }), config, gateway(), true);
  assertEquals(tooLong.status, 400);
});

Deno.test("without configuration the function says so", async () => {
  const response = await handleRequest(new Request("https://x", { method: "POST" }), null, null, false);
  assertEquals(response.status, 503);
});

Deno.test("the setup probe answers without sign-in, configured or not", async () => {
  const probe = () => new Request("https://x/functions/v1/google-calendar", { method: "POST", body: JSON.stringify({ action: "config" }) });
  const off = await handleRequest(probe(), null, null, false);
  assertEquals(off.status, 200);
  assertEquals(await off.json(), { configured: false });
  const on = await handleRequest(probe(), config, gateway(), false);
  assertEquals(await on.json(), { configured: true });
  const other = await handleRequest(new Request("https://x/functions/v1/google-calendar", { method: "POST", body: JSON.stringify({ action: "sync" }) }), null, null, true);
  assertEquals(other.status, 503);
});
