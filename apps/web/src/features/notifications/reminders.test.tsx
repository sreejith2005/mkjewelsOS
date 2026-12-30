// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NotificationHealth, NotificationPolicy } from "./types";

const mocks = vi.hoisted(() => ({
  loadInbox: vi.fn(), countUnread: vi.fn(), markNotification: vi.fn(),
  loadNotificationPolicy: vi.fn(), loadNotificationHealth: vi.fn(), saveNotificationPolicy: vi.fn(),
  previewReminderActivation: vi.fn(), expireNotificationBacklog: vi.fn(),
}));
vi.mock("@jewelos/api-client", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: { info: vi.fn() } }));
vi.mock("./api", () => ({ ...mocks, subscribeToInbox: () => () => undefined }));
vi.mock("./reminderApi", () => mocks);
vi.mock("./SenderStatusCard", () => ({ SenderStatusCard: () => null }));

import { NotificationBell } from "./NotificationBell";
import { ReminderSettings } from "./ReminderSettings";

const policy: NotificationPolicy = {
  task_reminders_enabled: false, reminders_active_from: null, due_today_enabled: true, due_today_local_time: "11:00", alerts_from: "11:00", alerts_until: "21:00",
  due_soon_enabled: true, due_soon_minutes: 30, overdue_enabled: true, overdue_catch_up_hours: 24, escalations_enabled: false,
  escalate_to_coordinator_minutes: 30, escalate_to_creator_minutes: 120, native_push_enabled: false, browser_push_enabled: false,
  delivery_paused: false, updated_at: null,
};
const health: NotificationHealth = {
  scheduled: true, processing_from: "2026-12-07T04:00:00Z", last_run_at: "2026-12-07T10:00:00Z", last_run_succeeded: true, last_error: null,
  last_success_at: "2026-12-07T10:00:00Z", stalled: false, events_today: 4, pending_events: 0, oldest_pending_event_at: null,
  backlog_before_scheduler: 0, failed_events: 0, deliveries: {},
};
const row = (id: string, isRead: boolean) => ({ id, event_type: "task_due_soon", title: `Reminder ${id}`, message: "Due today", link_url: "/tasks?task_id=x", is_read: isRead, read_at: null, priority: "high" as const, created_at: "2026-12-07T09:00:00Z" });

beforeEach(() => {
  mocks.loadNotificationPolicy.mockResolvedValue(policy);
  mocks.loadNotificationHealth.mockResolvedValue(health);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("shows the server's full unread count, not only unread rows among the five listed", async () => {
  mocks.loadInbox.mockResolvedValue([row("1", false), row("2", true), row("3", true), row("4", true), row("5", true)]);
  mocks.countUnread.mockResolvedValue(12);
  render(<NotificationBell onNavigate={() => undefined} profileId="p1" />);
  expect(await screen.findByLabelText("Notifications, 12 unread")).toBeTruthy();
  expect(mocks.loadInbox).toHaveBeenCalledWith("p1", 5);
});

it("runs the dry run before switching reminders on, and saves through the audited policy RPC", async () => {
  mocks.previewReminderActivation.mockResolvedValue({ open_assignments: 9, open_tasks: 7, overdue_now: 3, due_later_today: 2, due_next_7_days: 5, recipients: 4, unreachable_recipients: 1, estimated_due_soon_today: 2, estimated_daily_summaries: 4, pending_events_before_scheduler: 0 });
  mocks.saveNotificationPolicy.mockResolvedValue({ ...policy, task_reminders_enabled: true, reminders_active_from: "2026-12-07T10:05:00Z" });
  render(<ReminderSettings />);
  expect(await screen.findByText("Running every minute")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Dry run" }));
  expect(await screen.findByText("Overdue now (summarised, not replayed)")).toBeTruthy();
  expect(screen.getByText("8")).toBeTruthy(); // 2 due soon + 2 overdue + 4 summaries
  fireEvent.click(screen.getByRole("button", { name: "Switch reminders on" }));
  await waitFor(() => expect(mocks.saveNotificationPolicy).toHaveBeenCalledWith({ task_reminders_enabled: true }));
  expect(await screen.findByText("Task reminders switched on.")).toBeTruthy();
});

it("warns when the reminder service has stopped and offers the emergency pause", async () => {
  mocks.loadNotificationHealth.mockResolvedValue({ ...health, stalled: true, last_run_succeeded: false, last_error: "57014 canceling statement due to statement timeout" });
  mocks.loadNotificationPolicy.mockResolvedValue({ ...policy, task_reminders_enabled: true, reminders_active_from: "2026-12-07T04:00:00Z" });
  mocks.saveNotificationPolicy.mockResolvedValue({ ...policy, task_reminders_enabled: true, delivery_paused: true });
  render(<ReminderSettings />);
  expect(await screen.findByText("Stopped – no successful run in 5 minutes")).toBeTruthy();
  expect(screen.getByText(/statement timeout/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Pause all reminders/ }));
  await waitFor(() => expect(mocks.saveNotificationPolicy).toHaveBeenCalledWith({ delivery_paused: true }));
});

it("shows a load failure instead of a blank panel", async () => {
  mocks.loadNotificationPolicy.mockRejectedValue(new Error("Notification administration is not allowed"));
  render(<ReminderSettings />);
  expect(await screen.findByText("Notification administration is not allowed")).toBeTruthy();
});

it("saves both company alert hours together", async () => {
  mocks.saveNotificationPolicy.mockResolvedValue({ ...policy, alerts_from: "10:30", alerts_until: "20:30" });
  render(<ReminderSettings />);
  fireEvent.change(await screen.findByLabelText("Alerts from"), { target: { value: "10:30" } });
  fireEvent.change(screen.getByLabelText("Alerts until"), { target: { value: "20:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save alert hours" }));
  await waitFor(() => expect(mocks.saveNotificationPolicy).toHaveBeenCalledWith({ alerts_from: "10:30", alerts_until: "20:30" }));
});
