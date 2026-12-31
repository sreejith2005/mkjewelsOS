// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ loadAttendanceWorked: vi.fn() }));
vi.mock("@jewelos/data/attendance/api", () => api);
import { indiaToday } from "./parts";
import { WorkedSoFar } from "./WorkedSoFar";

const month = `${indiaToday().slice(0, 8)}01`;
const worked = (more = {}) => ({ month, unit: "days", shift: "Evening shift", full_day_hours: 8, units: { total: 31, present: 12.5, late: 0, effective: 12.5, credit: 0, absent: 2, open: 16 }, counts: { attended: 11, absent: 2, hours: 82.5 },
  days: [{ day: `${month.slice(0, 8)}01`, status: "present", off: null, in: "x", out: "x", minutes: 490, late: false, paid: 1, extra: 0 }, { day: `${month.slice(0, 8)}02`, status: "absent", off: null, in: null, out: null, minutes: null, late: false, paid: 0, extra: 0 }], ...more });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("shows somebody paid by days how many days count, and how", async () => {
  api.loadAttendanceWorked.mockResolvedValue(worked());
  render(<WorkedSoFar month={month} userId={null} />);
  const card = within(await screen.findByRole("region", { name: "Worked this month" }));
  expect(api.loadAttendanceWorked).toHaveBeenCalledWith(month, null);
  expect(card.getByText("Counted for salary so far")).toBeTruthy(); expect(card.getByText("Evening shift, paid by days")).toBeTruthy();
  expect(card.getByText("of 31 days").parentElement!.textContent).toBe("12.5 of 31 days"); expect(card.getByText("82 h 30 min")).toBeTruthy();
  fireEvent.click(card.getByRole("button", { name: "How it is counted" }));
  expect(card.getByText("Full days").closest("li")!.textContent).toContain("1 day"); expect(card.getByText("Absent").closest("li")!.textContent).toContain("Not counted");
});

it("shows somebody paid by the hour their hours", async () => {
  api.loadAttendanceWorked.mockResolvedValue(worked({ unit: "hours", shift: null, units: { total: 248, present: 98.5, late: 0, effective: 98.5, credit: 0, absent: 20, open: 128 } }));
  render(<WorkedSoFar month={month} userId={null} />);
  expect((await screen.findByText("of 248 hours")).parentElement!.textContent).toBe("98.5 of 248 hours"); expect(screen.getByText("Paid by hours")).toBeTruthy();
  expect(screen.getByText(/A week off or holiday counts as 8 hours\./)).toBeTruthy();
});

it("shows nothing before the database update or for another month's answer", async () => {
  api.loadAttendanceWorked.mockRejectedValueOnce(new Error("Could not find the function"));
  const { container } = render(<WorkedSoFar month={month} userId={null} />); await vi.waitFor(() => expect(api.loadAttendanceWorked).toHaveBeenCalled());
  expect(container.textContent).toBe(""); cleanup();
  api.loadAttendanceWorked.mockResolvedValue(worked({ month: "2020-01-01" }));
  const other = render(<WorkedSoFar month={month} userId={null} />); await new Promise((done) => setTimeout(done, 0)); expect(other.container.textContent).toBe("");
});
