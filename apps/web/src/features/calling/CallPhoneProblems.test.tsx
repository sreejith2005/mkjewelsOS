// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const { loadCallPhoneProblems } = vi.hoisted(() => ({ loadCallPhoneProblems: vi.fn() }));
vi.mock("@jewelos/data/customers/calling", () => ({ loadCallPhoneProblems }));
import { CallPhoneProblems } from "./CallPhoneProblems";

const problem = (id: string, name: string, kind = "not_allowed") => ({ id, person_id: `p-${id}`, name, department: "Sales", kind, since: "2026-12-28T08:00:00Z" });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const dialog = () => screen.queryByRole("dialog");
beforeEach(() => { vi.useFakeTimers(); window.localStorage.clear(); loadCallPhoneProblems.mockReset(); loadCallPhoneProblems.mockResolvedValue([]); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("pops up by itself with who, why and what to do, and opens Team", async () => {
  const navigate = vi.fn();
  render(<CallPhoneProblems navigate={navigate} person="boss" />);
  await wait(3_000);
  expect(dialog()).toBeNull();
  loadCallPhoneProblems.mockResolvedValue([problem("1", "Zzq Asha")]);
  await wait(120_000);
  expect(screen.getByRole("dialog", { name: "Calls are not coming from 1 phone" })).toBeTruthy();
  expect(screen.getByText("Zzq Asha")).toBeTruthy();
  expect(screen.getByText("Call history is not allowed on the phone")).toBeTruthy();
  expect(screen.getByText("Ask them to open JewelOS and press Allow.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open Phones" }));
  expect(navigate).toHaveBeenCalledWith("/calls?tab=team");
  expect(dialog()).toBeNull();
});

it("shows each problem once, also after a reload, and opens again for a new one", async () => {
  loadCallPhoneProblems.mockResolvedValue([problem("1", "Zzq Asha")]);
  const { unmount } = render(<CallPhoneProblems navigate={vi.fn()} person="boss" />);
  await wait(3_000);
  fireEvent.click(screen.getByRole("button", { name: "OK" }));
  await wait(240_000);
  expect(dialog()).toBeNull();
  unmount();
  render(<CallPhoneProblems navigate={vi.fn()} person="boss" />);
  await wait(3_000);
  expect(dialog()).toBeNull();
  loadCallPhoneProblems.mockResolvedValue([problem("2", "Zzq Bina", "silent"), problem("1", "Zzq Asha")]);
  await wait(120_000);
  expect(screen.getByRole("dialog", { name: "Calls are not coming from 2 phones" })).toBeTruthy();
});

it("closes when everything is well again, and says nothing when it cannot ask", async () => {
  loadCallPhoneProblems.mockResolvedValue([problem("1", "Zzq Asha")]);
  render(<CallPhoneProblems navigate={vi.fn()} person="boss" />);
  await wait(3_000);
  expect(dialog()).toBeTruthy();
  loadCallPhoneProblems.mockResolvedValue([]);
  await wait(120_000);
  expect(dialog()).toBeNull();
  loadCallPhoneProblems.mockRejectedValue(new Error("offline"));
  await wait(120_000);
  expect(dialog()).toBeNull();
});
