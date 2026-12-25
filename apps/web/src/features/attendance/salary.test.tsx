// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SalarySheet } from "@jewelos/core/attendance";
import { afterEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ loadSalary: vi.fn(), loadPayslips: vi.fn(), loadLetterhead: vi.fn(), publishSalary: vi.fn(), saveSalaryAdjust: vi.fn(), loadSalaryPeople: vi.fn(), saveSalaryPay: vi.fn(), loadSalaryHistory: vi.fn(), loadSalaryGroups: vi.fn(), saveSalaryGroup: vi.fn(), removeSalaryGroup: vi.fn(), loadSalarySettings: vi.fn(), saveSalarySettings: vi.fn(), loadSalaryAccess: vi.fn(), saveSalaryAccess: vi.fn(), removeSalaryAccess: vi.fn(), saveSalaryDirectors: vi.fn() }));
vi.mock("@jewelos/data/attendance/salary", () => api);
vi.mock("@jewelos/data/profile/photos", () => ({ loadProfilePhotos: vi.fn().mockResolvedValue({}) }));
import { Salary } from "./Salary";
import { SalarySheetView } from "./SalarySheetView";

const sheet = (over: Partial<SalarySheet> = {}): SalarySheet => ({
  sheet: 1, user_id: "u", name: "Asha Demo", code: "MK-9", designation: "Sales", department: "SALES", joined_on: "2025-01-02", month: "2026-08-01", unit: "days", ready: true, complete: true, group: "All",
  full_day_hours: 8, divisor: 30, units: { total: 31, present: 30, late: 0, effective: 30, credit: 1, absent: 1, open: 0 }, counts: {}, gross: 40_000, salary: [30_000, 10_000], rate: [1000, 333.33, 1333.33],
  deductions: { pt: 200, pf: 1800, esic: 0, other: 0, total: 2000, pf_percent: 12, esic_percent: 0 }, additions: { arrears: [0, 0], voucher: [0, 0], ot: [0, 0], leave: [0, 333.33], total: [0, 333.33] },
  earned: [30_000, 10_000, 40_000], balance: [0, 0], payable: [28_000, 10_333.33], net: 38_333.33, note: null, notes: [], can_change: true, published: null, branch: "BANDRA",
  adjust: { arrears_a: 0, arrears_b: 0, voucher_a: 0, voucher_b: 0, ot_a: 0, ot_b: 0, balance_a: 0, balance_b: 0, other_deduction: 0, note: "" }, ...over,
});
const people = { level: 3, all: 3, full_day_hours: 8, month_days: "fixed_30", groups: [{ id: "g", name: "All" }], people: [
  { id: "u", name: "Asha Demo", code: null, branch: "BANDRA", department: null, designation: null, unit: "days", gross: null, cheque: null, joined_on: null, group_id: null, can_change: true },
  { id: "v", name: "Bina Demo", code: null, branch: "BANDRA", department: null, designation: null, unit: "days", gross: 60_000, cheque: null, joined_on: null, group_id: null, can_change: false }] };
const open = (level: number, view = "", all = level) => render(<Salary all={all} level={level} navigate={() => undefined} search={`?tab=salary&view=${view}`} />);
const tabs = () => ["Payroll", "Monthly salary", "PF and PT", "Slip details", "Who sees salary"].filter((name) => screen.queryByRole("button", { name }) ?? screen.queryByRole("tab", { name }));
afterEach(() => { cleanup(); Object.values(api).forEach((mock) => mock.mockReset()); });

it("shows somebody without access their own slips only, also when the address asks for more", async () => {
  api.loadPayslips.mockResolvedValue([]); api.loadLetterhead.mockResolvedValue({});
  open(0, "pay");
  await screen.findByText("My salary slips");
  expect(tabs()).toEqual([]);
  expect(api.loadSalaryPeople).not.toHaveBeenCalled(); expect(api.loadSalary).not.toHaveBeenCalled();
});

it("shows the parts each level has", async () => {
  api.loadSalary.mockResolvedValue([]); api.loadLetterhead.mockResolvedValue({});
  open(1); await screen.findByText("Nobody here"); expect(tabs()).toEqual(["Payroll", "Monthly salary"]); cleanup();
  open(2); await screen.findByText("Nobody here"); expect(tabs()).toEqual(["Payroll", "Monthly salary", "PF and PT", "Slip details"]); cleanup();
  open(3); await screen.findByText("Nobody here"); expect(tabs()).toHaveLength(5);
});

it("saves only the monthly gross that was typed and shows the rates that follow", async () => {
  api.loadSalaryPeople.mockResolvedValue(people); api.saveSalaryPay.mockResolvedValue(1);
  open(3, "pay");
  fireEvent.change(await screen.findByLabelText("Monthly gross, Asha Demo"), { target: { value: "24000" } });
  expect(screen.getByText("₹800")).toBeTruthy(); expect(screen.getByText("₹100")).toBeTruthy();
  expect(screen.getByLabelText("Monthly gross, Bina Demo").closest("fieldset")?.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(api.saveSalaryPay).toHaveBeenCalledWith([{ user_id: "u", unit: "days", gross: 24_000, cheque: null, joined_on: null, group_id: null }]));
});

it("puts the people of a salary range into a group", async () => {
  api.loadSalaryPeople.mockResolvedValue(people); api.loadSalaryGroups.mockResolvedValue([]); api.saveSalaryGroup.mockResolvedValue("g");
  open(3, "groups");
  fireEvent.click(await screen.findByRole("button", { name: "Add group" }));
  fireEvent.change(screen.getByLabelText("Group name"), { target: { value: "Above 25,000" } });
  fireEvent.click(screen.getByLabelText("Cut PF"));
  fireEvent.change(screen.getByLabelText("Salary from"), { target: { value: "25000" } });
  fireEvent.click(screen.getByLabelText("Everyone shown (1)"));
  fireEvent.click(screen.getAllByRole("button", { name: /^(Save|Add) ?(group)?$/ }).at(-1)!);
  await waitFor(() => expect(api.saveSalaryGroup).toHaveBeenCalledWith(expect.objectContaining({ name: "Above 25,000", pf_percent: 0, pt_amount: 200, pt_february: 300, members: ["v"] })));
});

it("writes the slip in days with the letterhead", () => {
  render(<SalarySheetView letterhead={{ company: "Demo Jewels Ltd.", cin: "CIN1", phone: "12345" }} sheet={sheet()} />);
  const slip = within(screen.getByRole("article"));
  for (const text of ["Days present (with week offs and holidays)", "Per day rate (used in Step 4)", "Total payable this month", "Demo Jewels Ltd.", "CIN : CIN1"]) expect(slip.getByText(text)).toBeTruthy();
  expect(slip.getByText("₹38,333.33")).toBeTruthy();
  expect(slip.getByText(/Thirty-eight Thousand Three Hundred and Thirty-three Rupees and Thirty-three Paise Only/)).toBeTruthy();
});

it("writes the slip in hours for someone paid by the hour", () => {
  render(<SalarySheetView letterhead={{}} sheet={sheet({ unit: "hours", divisor: 240 })} />);
  expect(screen.getByText("Hours present (with week offs and holidays)")).toBeTruthy();
  expect(screen.getByText("Per hour rate (used in Step 4)")).toBeTruthy();
  expect(screen.getByText(/240 hours \(30 days of 8 hours\)/)).toBeTruthy();
  expect(screen.queryByText(/Per day rate/)).toBeNull();
});
