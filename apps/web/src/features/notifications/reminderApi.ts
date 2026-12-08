// Kept out of api.ts: the notification bell (startup bundle) imports api.ts, and these admin-only calls
// are needed only by the lazily loaded Reminders tab.
import { supabase } from "@jewelos/api-client";
import type { Json } from "@jewelos/core";
import type { NotificationHealth, NotificationPolicy, NotificationPolicyInput, ReminderActivationPreview } from "./types";

// Task reminders (migration 0514). Each RPC checks notifications.manage and audits changes in Postgres.
export async function loadNotificationPolicy(): Promise<NotificationPolicy> {
  const { data, error } = await supabase.rpc("get_notification_policy_v1");
  if (error) throw error;
  return data as unknown as NotificationPolicy; // jsonb built by notification_policy_json()
}

export async function saveNotificationPolicy(input: NotificationPolicyInput): Promise<NotificationPolicy> {
  const { data, error } = await supabase.rpc("save_notification_policy_v1", { p_policy: input as Json });
  if (error) throw error;
  return data as unknown as NotificationPolicy; // jsonb built by notification_policy_json()
}

export async function previewReminderActivation(): Promise<ReminderActivationPreview> {
  const { data, error } = await supabase.rpc("preview_task_reminder_activation_v1");
  if (error) throw error;
  return data as unknown as ReminderActivationPreview; // jsonb object of counts
}

export async function loadNotificationHealth(): Promise<NotificationHealth> {
  const { data, error } = await supabase.rpc("get_notification_health_v1");
  if (error) throw error;
  return data as unknown as NotificationHealth; // jsonb built by get_notification_health_v1()
}

export async function expireNotificationBacklog(before: string): Promise<number> {
  const { data, error } = await supabase.rpc("expire_notification_backlog_v1", { p_before: before });
  if (error) throw error;
  return Number(data ?? 0);
}
