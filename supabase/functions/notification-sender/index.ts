import { createClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import { handleSender, type Mailer, type PushJob, type SenderGateway } from "./worker.ts";
import type { EmailPayload } from "./email.ts";

function createGateway(url: string, anonKey: string, serviceRoleKey: string): SenderGateway {
  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  const admin = createClient(url, serviceRoleKey, options);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<unknown> => {
    const { data, error } = await admin.rpc(name, args);
    if (error) throw new Error(`${name}_failed ${error.code ?? ""}`.trim());
    return data;
  };
  return {
    authorized: async (secret) => await call("notification_sender_authorized", { p_secret: secret }) === true,
    async setupActor(jwt) {
      const actor = createClient(url, anonKey, { ...options, global: { headers: { Authorization: `Bearer ${jwt}` } } });
      const { data, error } = await actor.rpc("notification_sender_setup_actor_v1");
      return error ? null : data as { name: string; email: string | null };
    },
    setup: async (vapid, emailReady) => {
      await call("notification_sender_setup", { p_function_url: `${url.replace(/\/+$/, "")}/functions/v1/notification-sender`, p_vapid_public: vapid.public, p_vapid_private: vapid.private, p_email_ready: emailReady });
    },
    vapid: async () => await call("notification_sender_vapid") as { public: string | null; private: string | null },
    claimPush: async () => (await call("web_push_claim", { p_limit: 200 }) ?? []) as PushJob[],
    pushGone: async (id) => { await call("web_push_gone", { p_id: id }); },
    recover: async () => { await call("recover_notification_work"); },
    claimEmails: async (worker) => ((await call("claim_notification_deliveries", { p_limit: 20, p_worker_id: worker, p_lease_minutes: 5, p_channels: ["email"] }) ?? []) as { id: string }[]).map((row) => row.id),
    emailPayload: async (delivery) => await call("notification_email_payload", { p_delivery_id: delivery }) as EmailPayload | null,
    finishEmail: async (delivery, worker, result) => {
      await call("finish_notification_delivery", { p_delivery_id: delivery, p_outcome: result.outcome, p_provider_identifier: "smtp", p_error_category: result.error, p_retryable: result.retryable, p_worker_id: worker });
    },
    report: async (error) => { await call("notification_sender_report", { p_error: error }); },
  };
}

// Port 465 (TLS from the first byte): Supabase blocks 25 and 587.
function createMailer(): Mailer {
  const user = Deno.env.get("MAIL_USER")?.trim();
  // Google shows app passwords in groups of four with spaces.
  const pass = Deno.env.get("MAIL_PASSWORD")?.replace(/\s+/g, "");
  if (!user || !pass) return null;
  const from = Deno.env.get("MAIL_FROM")?.trim() || user;
  const transport = nodemailer.createTransport({
    host: Deno.env.get("MAIL_HOST")?.trim() || "smtp.gmail.com", port: 465, secure: true, auth: { user, pass },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
  });
  return {
    verify: async () => { await transport.verify(); },
    send: async (message, id) => {
      await transport.sendMail({ from: { name: "JewelOS", address: from }, to: message.to, subject: message.subject, text: message.text, html: message.html, messageId: `<${id}@jewelos>` });
    },
  };
}

Deno.serve((request) => {
  const url = Deno.env.get("SUPABASE_URL"); const anonKey = Deno.env.get("SUPABASE_ANON_KEY"); const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const appUrl = (Deno.env.get("JEWELOS_APP_URL")?.trim() || "https://mkjewels-os.vercel.app").replace(/\/+$/, "");
  return handleSender(request, url && anonKey && serviceRoleKey ? createGateway(url, anonKey, serviceRoleKey) : null, createMailer(), { appUrl, subject: appUrl });
});
