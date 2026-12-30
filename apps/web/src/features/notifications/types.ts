import type { NotificationChannel, NotificationEventType, RecipientRule } from "@jewelos/core";

export type InboxNotification = Readonly<{
  id: string;
  event_type: string;
  title: string;
  message: string;
  link_url: string | null;
  is_read: boolean | null;
  read_at: string | null;
  priority: "low" | "medium" | "high";
  created_at: string | null;
}>;

export type NotificationTemplateRow = Readonly<{
  id: string;
  name: string;
  event_type: NotificationEventType;
  channel: NotificationChannel;
  title_template: string;
  body_template: string;
  link_url: string | null;
  is_active: boolean | null;
  lifecycle: string;
}>;

export type NotificationRuleRow = Readonly<{
  id: string;
  name: string;
  event_type: NotificationEventType;
  conditions: unknown;
  recipient_rules: unknown;
  channel_templates: unknown;
  delay_minutes: number;
  cooldown_minutes: number;
  max_attempts: number;
  backoff_minutes: number;
  priority: "low" | "medium" | "high";
  is_active: boolean | null;
  lifecycle: string;
}>;

export type ProviderAvailability = Readonly<{
  channel: NotificationChannel;
  is_available: boolean;
  provider_identifier: string | null;
  status_reason: string;
}>;

export type DeliveryLog = Readonly<{
  delivery_id: string;
  state: string;
  channel: NotificationChannel;
  event_type: string;
  recipient_label: string;
  attempt_count: number;
  max_attempts: number;
  error_category: string | null;
  scheduled_at: string;
  delivered_at: string | null;
  created_at: string;
}>;

export type RuleDraft = Readonly<{
  id?: string;
  name: string;
  eventType: NotificationEventType;
  conditions: readonly { field: string; operator: string; value?: string }[];
  recipients: readonly RecipientRule[];
  channelTemplates: Readonly<Record<string, string>>;
  delayMinutes: number;
  cooldownMinutes: number;
  maxAttempts: number;
  backoffMinutes: number;
  priority: "low" | "medium" | "high";
  enabled: boolean;
}>;

/** Task reminder policy for the tenant (migration 0514). Everything is off until an administrator saves it. */
export type NotificationPolicy = Readonly<{
  task_reminders_enabled: boolean;
  reminders_active_from: string | null;
  due_today_enabled: boolean;
  due_today_local_time: string;
  alerts_from: string;
  alerts_until: string;
  due_soon_enabled: boolean;
  due_soon_minutes: number;
  overdue_enabled: boolean;
  overdue_catch_up_hours: number;
  escalations_enabled: boolean;
  escalate_to_coordinator_minutes: number;
  escalate_to_creator_minutes: number;
  native_push_enabled: boolean;
  browser_push_enabled: boolean;
  delivery_paused: boolean;
  updated_at: string | null;
}>;

export type NotificationPolicyInput = Partial<Pick<NotificationPolicy,
  | "task_reminders_enabled" | "due_today_enabled" | "due_today_local_time" | "due_soon_enabled" | "due_soon_minutes"
  | "overdue_enabled" | "overdue_catch_up_hours" | "escalations_enabled" | "escalate_to_coordinator_minutes"
  | "escalate_to_creator_minutes" | "delivery_paused" | "alerts_from" | "alerts_until">>;

/** Counts only; nothing is written. */
export type ReminderActivationPreview = Readonly<{
  open_assignments: number;
  open_tasks: number;
  overdue_now: number;
  due_later_today: number;
  due_next_7_days: number;
  recipients: number;
  unreachable_recipients: number;
  estimated_due_soon_today: number;
  estimated_daily_summaries: number;
  pending_events_before_scheduler: number;
}>;

export type NotificationHealth = Readonly<{
  scheduled: boolean;
  processing_from: string | null;
  last_run_at: string | null;
  last_run_succeeded: boolean | null;
  last_error: string | null;
  last_success_at: string | null;
  stalled: boolean;
  events_today: number;
  pending_events: number;
  oldest_pending_event_at: string | null;
  backlog_before_scheduler: number;
  failed_events: number;
  deliveries: Readonly<Record<string, number>>;
}>;
