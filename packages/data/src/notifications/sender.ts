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

/** Starts the sender (or checks it again) and emails a test to the Super Admin who pressed the button. */
export async function startSender(): Promise<SenderStart> {
  const { data, error } = await getSupabase().functions.invoke<SenderStart>("notification-sender", { method: "POST", body: {} });
  if (error || !data) throw new Error("Sending could not be started. Check that the notification-sender function is deployed, then try again.");
  return data;
}
