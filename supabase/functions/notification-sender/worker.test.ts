import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderReminderEmail, type EmailPayload } from "./email.ts";
import { encryptPush, fromBase64Url, generateVapidKeys, toBase64Url, vapidAuthorization } from "./webPush.ts";
import { handleSender, mailError, type EmailOutcome, type Mailer, type PushJob, type SenderGateway } from "./worker.ts";

const config = { appUrl: "https://app.example", subject: "https://app.example" };
const work: EmailPayload = {
  to: "sales@shop.example", recipient: "Asha", coordinator: "Meera", remark: "Please finish <today>", link: "/tasks?task_id=1", due_at: "2026-12-23T04:30:00Z", sent_at: "2026-12-23T09:00:00Z",
  kind: "Delegated task", title: "Send quotation\r\nBcc: x@y.z", description: "Two rings\n<script>alert(1)</script>", priority: "high", status: "pending", assigned_by: "Ravi", assigned_to: "Asha",
  department: "Sales", branch: "Head office", needs: ["a remark"], attachments: 2, checklist: [{ text: "Weigh", done: true }, { text: "Price", done: false }],
};
function fake(overrides: Partial<SenderGateway> = {}, pushes: readonly PushJob[] = []) {
  const log = { finished: [] as EmailOutcome[], gone: [] as string[], setup: [] as boolean[], reports: [] as (string | null)[] };
  const gateway: SenderGateway = {
    authorized: async (secret) => secret === "good", setupActor: async () => null, setup: async (_keys, ready) => { log.setup.push(ready); },
    vapid: async () => await generateVapidKeys(), claimPush: async () => pushes, pushGone: async (id) => { log.gone.push(id); }, recover: async () => {},
    claimEmails: async () => ["d1"], emailPayload: async () => work, finishEmail: async (_id, _worker, result) => { log.finished.push(result); }, report: async (error) => { log.reports.push(error); }, ...overrides,
  };
  return { gateway, log };
}
const mailer = (send: (to: string) => void = () => {}): Mailer => ({ verify: async () => {}, send: async (message) => send(message.to) });
const job = () => new Request("http://x", { method: "POST", headers: { "x-cron-secret": "good" } });
const noPost = () => Promise.reject(new Error("no network"));

Deno.test("encrypts exactly like the example in RFC 8291", async () => {
  const body = await encryptPush(
    { endpoint: "https://web.push.apple.com/x", p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
    "When I grow up, I want to be a watermelon",
    { salt: fromBase64Url("DGv6ra1nlYgDCS1FRnbzlw"), public: fromBase64Url("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"), private: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" },
  );
  assertEquals(toBase64Url(body), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

Deno.test("signs for the push service's own address", async () => {
  const keys = await generateVapidKeys();
  assertEquals([keys.public.length, keys.private.length], [87, 43]);
  const value = await vapidAuthorization("https://web.push.apple.com/abc", keys, "https://app.example", 0);
  const [head, claims, signature] = value.slice("vapid t=".length, value.indexOf(", k=")).split(".") as [string, string, string];
  assertEquals(JSON.parse(atob(claims.replace(/-/g, "+").replace(/_/g, "/"))), { aud: "https://web.push.apple.com", exp: 43200, sub: "https://app.example" });
  const key = await crypto.subtle.importKey("raw", fromBase64Url(keys.public), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromBase64Url(signature), new TextEncoder().encode(`${head}.${claims}`)));
});

Deno.test("the email carries the full details, safely", () => {
  const email = renderReminderEmail(work, "https://app.example", Date.parse("2026-12-23T09:00:00Z"));
  assertEquals(email.subject, "Overdue: Send quotation Bcc: x@y.z");
  for (const part of ["Meera sent you a reminder", "Ravi", "Sales", "Head office", "High", "a remark", "[x] Weigh", "[ ] Price", "10:00 am IST", "https://app.example/tasks?task_id=1"]) assertStringIncludes(email.text, part);
  assertFalse(email.html.includes("<script>")); assertFalse(email.html.includes("<today>"));
  assertFalse(renderReminderEmail({ ...work, link: "//evil.example" }, "https://app.example").html.includes("evil"));
});

Deno.test("refuses a wrong job secret and people who are not the Super Admin", async () => {
  const { gateway, log } = fake();
  assertEquals((await handleSender(new Request("http://x", { method: "POST", headers: { "x-cron-secret": "bad" } }), gateway, mailer(), config, noPost)).status, 401);
  assertEquals((await handleSender(new Request("http://x", { method: "POST" }), gateway, mailer(), config, noPost)).status, 403);
  assertEquals((await handleSender(new Request("http://x", { method: "POST", headers: { Authorization: "Bearer staff" } }), gateway, mailer(), config, noPost)).status, 403);
  assertEquals(log.setup, []); assertEquals(log.finished, []);
});

Deno.test("sends the waiting email, drops finished work, retries when the server is away", async () => {
  const sent: string[] = [];
  const first = fake();
  assertEquals(await (await handleSender(job(), first.gateway, mailer((to) => sent.push(to)), config, noPost)).json(), { pushes: 0, emails: 1 });
  assertEquals(sent, ["sales@shop.example"]); assertEquals(first.log.finished[0]?.outcome, "delivered");
  const done = fake({ emailPayload: async () => null });
  await handleSender(job(), done.gateway, mailer((to) => sent.push(to)), config, noPost);
  assertEquals(sent.length, 1); assertEquals(done.log.finished[0], { outcome: "failed", error: "no_longer_actionable", retryable: false });
  const away = fake();
  await handleSender(job(), away.gateway, mailer(() => { throw Object.assign(new Error("x"), { code: "ECONNECTION" }); }), config, noPost);
  assertEquals(away.log.finished[0]?.retryable, true); assertEquals(away.log.reports, ["The email server could not be reached."]);
  const off = fake();
  await handleSender(job(), off.gateway, null, config, noPost);
  assertEquals(off.log.finished, []);
  assertEquals(mailError({ responseCode: 550 }).retryable, false);
});

Deno.test("alerts each browser and forgets one that is gone", async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const p256dh = toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const target = (id: string): PushJob => ({ id, endpoint: `https://web.push.apple.com/${id}`, p256dh, auth: "BTBZMqHH6r4Tts7J_aSIgg", notifications: [{ id: "n", title: "Reminder", message: "Due", link: "/tasks" }] });
  const { gateway, log } = fake({ claimEmails: async () => [] }, [target("ok"), target("gone")]);
  const result = await (await handleSender(job(), gateway, null, config, async (url) => new Response(null, { status: url.endsWith("gone") ? 410 : 201 }))).json();
  assertEquals(result.pushes, 1); assertEquals(log.gone, ["gone"]);
});

Deno.test("Start proves email with a real message and says what is missing", async () => {
  const actor = { setupActor: async () => ({ name: "Owner", email: "owner@shop.example" }) };
  const start = () => new Request("http://x", { method: "POST", headers: { Authorization: "Bearer owner" } });
  const ready = fake(actor); const sent: string[] = [];
  assertEquals(await (await handleSender(start(), ready.gateway, mailer((to) => sent.push(to)), config, noPost)).json(), { started: true, email_ready: true, email_error: null, test_sent_to: "owner@shop.example" });
  assertEquals(sent, ["owner@shop.example"]); assertEquals(ready.log.setup, [true]);
  const missing = fake(actor);
  assertEquals((await (await handleSender(start(), missing.gateway, null, config, noPost)).json()).email_ready, false);
  assertEquals(missing.log.setup, [false]);
});

Deno.test("a failed Start names the step, never data", async () => {
  const actor = { setupActor: async () => ({ name: "Owner", email: null }) };
  const start = () => new Request("http://x", { method: "POST", headers: { Authorization: "Bearer owner" } });
  const known = fake({ ...actor, setup: () => Promise.reject(new Error("notification_sender_setup_failed 21000")) });
  assertEquals(await (await handleSender(start(), known.gateway, null, config, noPost)).json(), { error: "Sending failed", step: "notification_sender_setup_failed 21000" });
  const other = fake({ ...actor, setup: () => Promise.reject(new Error("row (sales@shop.example)")) });
  assertEquals((await (await handleSender(start(), other.gateway, null, config, noPost)).json()).step, "unknown");
});
