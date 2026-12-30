// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const { load } = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@jewelos/data/customers/calling", () => ({ loadDailyCallPhoneProblems: load }));
import { CallPhoneProblems } from "./CallPhoneProblems";

const problem = (id: string, name: string, kind = "not_allowed") => ({ id, person_id: `p-${id}`, name, department: "Sales", kind, since: "2026-12-28T08:00:00Z" });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const dialog = () => screen.queryByRole("dialog");
beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-12-30T05:00:00Z") }); load.mockReset(); load.mockResolvedValue([]); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("pops up when JewelOS opens with who, why and what to do, and opens Team", async () => {
  const navigate = vi.fn();
  load.mockResolvedValue([problem("1", "Zzq Asha")]);
  render(<CallPhoneProblems navigate={navigate} />);
  await wait(3_000);
  expect(screen.getByRole("dialog", { name: "Calls are not coming from 1 phone" })).toBeTruthy();
  expect(screen.getByText("Zzq Asha")).toBeTruthy();
  expect(screen.getByText("Call history is not allowed on the phone")).toBeTruthy();
  expect(screen.getByText("Ask them to open JewelOS and press Allow.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open Phones" }));
  expect(navigate).toHaveBeenCalledWith("/calls?tab=team");
  expect(dialog()).toBeNull();
});

it("asks once a day: never again while the person works, also not for a new problem", async () => {
  load.mockResolvedValue([problem("1", "Zzq Asha")]);
  render(<CallPhoneProblems navigate={vi.fn()} />);
  await wait(3_000);
  fireEvent.click(screen.getByRole("button", { name: "OK" }));
  load.mockResolvedValue([problem("2", "Zzq Bina", "silent")]);
  await wait(6 * 60 * 60_000);
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(1_000);
  expect(load).toHaveBeenCalledTimes(1);
  expect(dialog()).toBeNull();
});

it("shows again the next day in a page left open, when the person comes back to it", async () => {
  load.mockResolvedValue([problem("1", "Zzq Asha")]);
  render(<CallPhoneProblems navigate={vi.fn()} />);
  await wait(3_000);
  fireEvent.click(screen.getByRole("button", { name: "OK" }));
  await wait(20 * 60 * 60_000);
  expect(dialog()).toBeNull();
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(1);
  expect(load).toHaveBeenCalledTimes(2);
  expect(dialog()).toBeTruthy();
});

it("says nothing without a problem or an answer", async () => {
  const { unmount } = render(<CallPhoneProblems navigate={vi.fn()} />);
  await wait(3_000);
  expect(dialog()).toBeNull();
  unmount();
  load.mockRejectedValue(new Error("offline"));
  render(<CallPhoneProblems navigate={vi.fn()} />);
  await wait(3_000);
  expect(dialog()).toBeNull();
});
