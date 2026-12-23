// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ load: vi.fn(), state: vi.fn(), turnOn: vi.fn() }));
vi.mock("@jewelos/data/notifications/pcReminders", () => ({ loadMyPcReminders: api.load }));
vi.mock("@/features/notifications/browserAlerts", () => ({ browserAlertState: api.state, turnOnBrowserAlerts: api.turnOn }));
vi.mock("./HomeWorkCards", () => ({ dueLabel: () => "Mon, 10:00 am" }));

import { HomePcReminders } from "./HomePcReminders";

const row = (id: string, extra: object = {}) => ({ id, title: `Work ${id}`, dueAt: "2020-01-01T04:30:00Z", fromName: "Meera", remark: null, sentAt: "2026-12-23T09:00:00Z", link: `/tasks?task_id=${id}`, ...extra });
const view = (refreshSignal = 0, onNavigate = vi.fn()) => <HomePcReminders onNavigate={onNavigate} profileId="me" refreshSignal={refreshSignal} timezone="Asia/Kolkata" />;
beforeEach(() => { api.state.mockResolvedValue("unavailable"); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("shows a coordinator's reminder and opens the exact work", async () => {
  api.load.mockResolvedValue([row("a", { remark: "Customer is waiting" })]);
  const onNavigate = vi.fn();
  render(view(0, onNavigate));
  expect(await screen.findByText("Reminder from your Process Coordinator")).toBeTruthy();
  expect(screen.getByText("Was due Mon, 10:00 am · Reminder from Meera")).toBeTruthy();
  expect(screen.getByText("Customer is waiting")).toBeTruthy();
  fireEvent.click(screen.getByRole("link"));
  expect(onNavigate).toHaveBeenCalledWith("/tasks?task_id=a");
});

it("goes away when the server says the work is done, and is absent when there is nothing or the read fails", async () => {
  api.load.mockResolvedValueOnce([row("a")]).mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("offline"));
  const { container, rerender } = render(view());
  await screen.findByText("Work a");
  rerender(view(1));
  await waitFor(() => expect(container.textContent).toBe(""));
  rerender(view(2));
  await waitFor(() => expect(api.load).toHaveBeenCalledTimes(3));
  expect(container.textContent).toBe("");
});

it("offers phone alerts only while they are off on this device", async () => {
  api.load.mockResolvedValue([row("a")]); api.state.mockResolvedValue("off"); api.turnOn.mockResolvedValue("on");
  render(view());
  fireEvent.click(await screen.findByRole("button", { name: "Turn on phone alerts" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Turn on phone alerts" })).toBeNull());
  expect(api.turnOn).toHaveBeenCalledWith("me");
});
