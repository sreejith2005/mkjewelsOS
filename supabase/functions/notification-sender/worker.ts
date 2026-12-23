import { renderReminderEmail, renderTestEmail, type EmailMessage, type EmailPayload } from "./email.ts";
import { encryptPush, generateVapidKeys, vapidAuthorization, type PushTarget, type VapidKeys } from "./webPush.ts";

export type PushJob = PushTarget & Readonly<{ id: string; notifications: readonly Readonly<{ id: string; title: string; message: string | null; link: string | null }>[] }>;
export type EmailOutcome = Readonly<{ outcome: "delivered" | "failed"; error: string | null; retryable: boolean }>;
export type SenderGateway = Readonly<{
  authorized: (secret: string) => Promise<boolean>;
  /** Checks the caller's own session: Super Admin with notifications.manage. Null when refused. */
  setupActor: (jwt: string) => Promise<Readonly<{ name: string; email: string | null }> | null>;
  setup: (vapid: VapidKeys, emailReady: boolean) => Promise<void>;
  vapid: () => Promise<Readonly<{ public: string | null; private: string | null }>>;
  claimPush: () => Promise<readonly PushJob[]>;
  pushGone: (id: string) => Promise<void>;
  recover: () => Promise<void>;
  claimEmails: (worker: string) => Promise<readonly string[]>;
  emailPayload: (delivery: string) => Promise<EmailPayload | null>;
  finishEmail: (delivery: string, worker: string, result: EmailOutcome) => Promise<void>;
  report: (error: string | null) => Promise<void>;
}>;
/** Null when MAIL_USER / MAIL_PASSWORD are not set. */
export type Mailer = Readonly<{ verify: () => Promise<void>; send: (message: EmailMessage, id: string) => Promise<void> }> | null;
export type SenderConfig = Readonly<{ appUrl: string; subject: string }>;
type Post = (url: string, init: RequestInit) => Promise<Response>;

const headers = {
  "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-client-info,x-cron-secret",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Access-Control-Allow-Origin": "*",
  "Content-Type": "application/json",
} as const;
const json = (status: number, body: Readonly<Record<string, unknown>>) => new Response(JSON.stringify(body), { status, headers });

/** What went wrong with the mail server, in words an administrator can act on; never an address or a password. */
export function mailError(error: unknown): Readonly<{ message: string; retryable: boolean }> {
  const { code, responseCode } = (error ?? {}) as { code?: string; responseCode?: number };
  if (code === "EAUTH") return { message: "The email account refused the sign-in. Check MAIL_USER and MAIL_PASSWORD (use an app password).", retryable: true };
  if (code === "EENVELOPE" || (responseCode !== undefined && responseCode >= 500 && responseCode < 600)) return { message: "The email server refused the address or message.", retryable: false };
  return { message: "The email server could not be reached.", retryable: true };
}

async function pool<T>(items: readonly T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (next < items.length) await work(items[next++] as T); }));
}

export async function sendPushes(gateway: SenderGateway, config: SenderConfig, post: Post): Promise<number> {
  const vapid = await gateway.vapid();
  if (!vapid.public || !vapid.private) return 0;
  const keys: VapidKeys = { public: vapid.public, private: vapid.private };
  let sent = 0;
  await pool(await gateway.claimPush(), 8, async (job) => {
    for (const item of job.notifications) {
      try {
        const body = await encryptPush(job, JSON.stringify({ id: item.id, title: item.title.slice(0, 200), message: (item.message ?? "").slice(0, 400), link: item.link }));
        const response = await post(job.endpoint, {
          method: "POST", body, redirect: "manual", signal: AbortSignal.timeout(10_000),
          headers: { Authorization: await vapidAuthorization(job.endpoint, keys, config.subject), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "43200", Urgency: "high" },
        });
        await response.body?.cancel();
        // The browser removed the permission or the app: forget it.
        if (response.status === 404 || response.status === 410) { await gateway.pushGone(job.id); return; }
        if (response.ok) sent += 1; else console.error("web_push_refused", response.status);
      } catch { console.error("web_push_failed"); }
    }
  });
  return sent;
}

export async function sendEmails(gateway: SenderGateway, mailer: Mailer, config: SenderConfig, worker: string): Promise<Readonly<{ sent: number; error: string | null }>> {
  if (!mailer) return { sent: 0, error: null };
  await gateway.recover();
  let sent = 0; let failure: string | null = null;
  for (const delivery of await gateway.claimEmails(worker)) {
    const payload = await gateway.emailPayload(delivery);
    if (!payload) { await gateway.finishEmail(delivery, worker, { outcome: "failed", error: "no_longer_actionable", retryable: false }); continue; }
    let result: EmailOutcome;
    try {
      await mailer.send(renderReminderEmail(payload, config.appUrl), delivery);
      result = { outcome: "delivered", error: null, retryable: false }; sent += 1;
    } catch (error) {
      const reason = mailError(error); failure = reason.message;
      result = { outcome: "failed", error: reason.retryable ? "mail_unavailable" : "mail_refused", retryable: reason.retryable };
    }
    await gateway.finishEmail(delivery, worker, result);
  }
  return { sent, error: failure };
}

export async function handleSender(request: Request, gateway: SenderGateway | null, mailer: Mailer, config: SenderConfig, post: Post = fetch, worker: string = crypto.randomUUID()): Promise<Response> {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return json(405, { error: "Method not allowed" });
  if (!gateway) return json(500, { error: "The sender is not configured" });
  const secret = request.headers.get("x-cron-secret");
  try {
    if (secret) {
      if (!await gateway.authorized(secret)) return json(401, { error: "Not authorized" });
      const [pushes, emails] = await Promise.all([sendPushes(gateway, config, post), sendEmails(gateway, mailer, config, worker)]);
      await gateway.report(emails.error);
      return json(200, { pushes, emails: emails.sent });
    }
    const jwt = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    const actor = jwt ? await gateway.setupActor(jwt) : null;
    if (!actor) return json(403, { error: "Only a Super Admin can start phone and email sending" });
    // Start (or start again): keys, the minute job, then prove email with a real message to the person who pressed it.
    let emailError: string | null = null; let testSentTo: string | null = null;
    if (!mailer) emailError = "Email is not set up yet: MAIL_USER and MAIL_PASSWORD are missing.";
    else {
      try {
        await mailer.verify();
        if (actor.email) { await mailer.send(renderTestEmail(actor.email, actor.name), `test-${worker}`); testSentTo = actor.email; }
      } catch (error) { emailError = mailError(error).message; }
    }
    await gateway.setup(await generateVapidKeys(), emailError === null);
    if (emailError && mailer) await gateway.report(emailError);
    return json(200, { started: true, email_ready: emailError === null, email_error: emailError, test_sent_to: testSentTo });
  } catch (error) {
    // The failing step and its database code only ("notification_sender_setup_failed 21000"), never data.
    const step = error instanceof Error && /^[a-z0-9_]+_failed( [A-Z0-9]+)?$/.test(error.message) ? error.message : "unknown";
    console.error("notification_sender_failed", step);
    return json(500, { error: "Sending failed", step });
  }
}
