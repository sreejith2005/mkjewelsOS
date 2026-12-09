import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { consentUrl, decryptToken, encryptToken, handleRequest, importTokenKey, taskEventBody, toCalendarEvents, type Gateway } from "./worker.ts";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, index) => index)));
const config = { clientId: "client", redirectUri: "https://x.supabase.co/functions/v1/google-calendar/callback", appUrl: "https://app.example" };

function gateway(overrides: Partial<Gateway> = {}): Gateway {
  return {
    asUser: () => Promise.resolve([]),
    createLinkState: () => Promise.resolve("a".repeat(48)),
    consumeLinkState: () => Promise.resolve({ target: "p1", createdBy: "admin" }),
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

Deno.test("linking for someone else is refused when the database refuses it", async () => {
  const response = await handleRequest(new Request("https://x/functions/v1/google-calendar", { method: "POST", body: JSON.stringify({ action: "link", profile_id: "other" }) }), config, gateway({ createLinkState: () => Promise.reject(new Error("Only a permission manager can manage someone else's calendar")) }), true);
  assertEquals(response.status, 403);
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
