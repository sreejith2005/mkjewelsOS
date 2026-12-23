import { getSupabase } from "@jewelos/api-client/client";

/** Phone and email sending (Edge Function notification-sender, migration 0603), for Notifications > Reminders. */
export type SenderStatus = Readonly<{
  started: boolean; email_ready: boolean; last_run_at: string | null; last_error: string | null; can_start: boolean;
  emails_sent: number; emails_waiting: number; emails_failed: number; people: number; people_with_phone: number; without_email: readonly string[];
}>;
export type SenderStart = Readonly<{ started: boolean; email_ready: boolean; email_error: string | null; test_sent_to: string | null }>;

export async function loadSenderStatus(): Promise<SenderStatus> {
  const { data, error } = await getSupabase().rpc("get_notification_sender_v1");
  if (error) throw new Error(error.message);
  return data as unknown as SenderStatus; // jsonb built by get_notification_sender_v1()
}

/** Why Start failed, from the service's own answer; without one the service was not reached. */
async function startProblem(error: unknown): Promise<string> {
  const response = (error as { context?: unknown } | null)?.context;
  if (!(response instanceof Response)) return "The sending service could not be reached. Check the internet connection, then try again.";
  if (response.status === 404) return "The sending service is not installed yet (notification-sender).";
  const body = await response.json().catch(() => null) as { error?: unknown; step?: unknown } | null;
  if (response.status === 403 && typeof body?.error === "string") return body.error;
  return `Sending could not be started${typeof body?.step === "string" ? ` (${body.step})` : ` (${response.status})`}.`;
}

/** Starts the sender (or checks it again) and emails a test to the Super Admin who pressed the button. */
export async function startSender(): Promise<SenderStart> {
  const { data, error } = await getSupabase().functions.invoke<SenderStart>("notification-sender", { method: "POST", body: {} });
  if (error || !data) throw new Error(await startProblem(error));
  return data;
}
