// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  signOut: vi.fn(async () => ({ error: null })),
  current: vi.fn(async () => ({ deviceId: "this-phone", endpoint: null })),
  revoke: vi.fn(async () => undefined),
}));

vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ logout: mocks.logout }) }));
vi.mock("@jewelos/api-client", () => ({ supabase: { auth: { signOut: mocks.signOut } } }));
vi.mock("@jewelos/data/notifications/phoneAlerts", () => ({ revokeOtherAlertRegistrations: mocks.revoke }));
vi.mock("@/features/notifications/phoneAlerts", () => ({ currentAlertRegistration: mocks.current }));

import { SessionCard } from "./SessionCard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("confirms, ends the other auth sessions and keeps only this device's alerts", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<SessionCard />);
  fireEvent.click(screen.getByRole("button", { name: "Sign out of other devices" }));
  await screen.findByRole("status");
  expect(mocks.signOut).toHaveBeenCalledWith({ scope: "others" });
  expect(mocks.revoke).toHaveBeenCalledWith({ deviceId: "this-phone", endpoint: null });
  expect(mocks.revoke.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.signOut.mock.invocationCallOrder[0]!);
});

it("does nothing when the person cancels", () => {
  vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<SessionCard />);
  fireEvent.click(screen.getByRole("button", { name: "Sign out of other devices" }));
  expect(mocks.signOut).not.toHaveBeenCalled();
  expect(mocks.revoke).not.toHaveBeenCalled();
});
