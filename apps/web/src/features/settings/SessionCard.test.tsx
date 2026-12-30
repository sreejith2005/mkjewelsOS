// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  signOut: vi.fn(async () => undefined),
}));

vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ logout: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { promise: vi.fn() } }));
vi.mock("@/features/notifications/phoneAlerts", () => ({ signOutOtherDevices: mocks.signOut }));

import { SessionCard } from "./SessionCard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("confirms before signing out other devices", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<SessionCard />);
  fireEvent.click(screen.getByRole("button", { name: "Sign out of other devices" }));
  await waitFor(() => expect(mocks.signOut).toHaveBeenCalled());
});

it("does nothing when the person cancels", () => {
  vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<SessionCard />);
  fireEvent.click(screen.getByRole("button", { name: "Sign out of other devices" }));
  expect(mocks.signOut).not.toHaveBeenCalled();
});
