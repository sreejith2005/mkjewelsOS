// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ overview: vi.fn(), log: vi.fn(), save: vi.fn(), pause: vi.fn(), restore: vi.fn() }));
vi.mock("@jewelos/data/customers/security", () => ({
  loadCustomerSecurityOverview: mocks.overview, loadCustomerSecurityLog: mocks.log, saveCustomerSecurityLimits: mocks.save,
  pauseCustomerAccess: mocks.pause, restoreCustomerAccess: mocks.restore,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

import { CustomerSecurityCard } from "./CustomerSecurityCard";

const overview = {
  limits: { searches_per_minute: 30, profiles_per_hour: 100, reveals_per_day: 50 },
  today: { refused: 2, rate_limited: 1, exports: 0, revealed: 4 },
  paused: [],
};
const row = { at: "2026-12-14T10:00:00Z", kind: "rate_limited", user_profile_id: "u-1", name: "Riya CRM", what: "crm_v2_clients",
  message: "Too many customer searches (30 a minute). Wait a minute and try again.", reason: null, client_code: null, paused: false, protected: false };

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("shows today's figures, the limits and the log, and saves new limits", async () => {
  mocks.overview.mockResolvedValue(overview);
  mocks.log.mockResolvedValue({ rows: [row], more: false });
  mocks.save.mockResolvedValue({ ...overview, limits: { ...overview.limits, searches_per_minute: 40 } });
  await act(async () => { render(<CustomerSecurityCard />); });
  expect(screen.getByText("Refused today").nextSibling?.textContent).toBe("2");
  expect(screen.getByText("Riya CRM")).toBeTruthy();
  expect(screen.getByText(/Too many customer searches/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Customer searches a minute"), { target: { value: "40" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save limits" })); });
  expect(mocks.save).toHaveBeenCalledWith({ searches_per_minute: 40, profiles_per_hour: 100, reveals_per_day: 50 });
});

it("pauses a person from the log with a reason, and restores them", async () => {
  mocks.overview.mockResolvedValue(overview);
  mocks.log.mockResolvedValue({ rows: [row], more: false });
  const paused = { ...overview, paused: [{ user_profile_id: "u-1", name: "Riya CRM", reason: "Copied numbers", paused_at: "2026-12-14T10:05:00Z", paused_by: "Owner" }] };
  mocks.pause.mockResolvedValue(paused);
  mocks.restore.mockResolvedValue(overview);
  await act(async () => { render(<CustomerSecurityCard />); });
  fireEvent.click(screen.getByRole("button", { name: "Pause customer access" }));
  const submit = screen.getByRole("button", { name: "Pause access" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Why"), { target: { value: "Copied numbers" } });
  await act(async () => { fireEvent.click(submit); });
  expect(mocks.pause).toHaveBeenCalledWith("u-1", "Copied numbers");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Restore access" })); });
  expect(mocks.restore).toHaveBeenCalledWith("u-1");
});

it("filters the log by kind", async () => {
  mocks.overview.mockResolvedValue(overview);
  mocks.log.mockResolvedValue({ rows: [], more: false });
  await act(async () => { render(<CustomerSecurityCard />); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Exports" })); });
  expect(mocks.log).toHaveBeenLastCalledWith("export_started", 0, 50);
  expect(screen.getByText("Nothing recorded yet.")).toBeTruthy();
});
