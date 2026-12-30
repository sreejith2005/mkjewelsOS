// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SalarySlip } from "@jewelos/core/attendance";
import { afterEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ loadSalary: vi.fn(), loadPayslips: vi.fn(), loadLetterhead: vi.fn(), publishSalary: vi.fn(), unpublishSalary: vi.fn(), saveSalaryAdjust: vi.fn(), loadSalaryPeople: vi.fn(), saveSalaryPay: vi.fn(), loadSalaryHistory: vi.fn(), loadSalaryGroups: vi.fn(), saveSalaryGroup: vi.fn(), removeSalaryGroup: vi.fn(), loadSalarySettings: vi.fn(), saveSalarySettings: vi.fn(), loadSalaryAccess: vi.fn(), saveSalaryAccess: vi.fn(), removeSalaryAccess: vi.fn(), saveSalaryDirectors: vi.fn() }));
vi.mock("@jewelos/data/attendance/salary", () => api);
vi.mock("@jewelos/data/profile/photos", () => ({ loadProfilePhotos: vi.fn().mockResolvedValue({}) }));
import { Salary } from "./Salary";
import { SalarySheetView } from "./SalarySheetView";

const sheet = (over: Partial<SalarySlip> = {}): SalarySlip => ({
  sheet: 2, user_id: "u", name: "Asha Demo", code: "MK-9", designation: "Sales", department: "SALES", joined_on: "2025-01-02", month: "2026-02-01", unit: "days", ready: true, complete: true, group: "All",
  full_day_hours: 8, divisor: 28, units: { total: 28, present: 27, late: 0, effective: 27, credit: 0, absent: 1, open: 0 }, counts: { absent: 1 }, gross: 60_000, rate: 2142.86, earned: 57_857, basic_percent: 50, hra_percent: 50,
  earnings: { basic: 28_929, hra: 14_465, other: 14_463, incentive: 0, ot: 0, leave: 0, arrears: 0, voucher: 0, total: 57_857 },
  deductions: { other: 0, pf: 1800, pt: 300, esic: 0, total: 2100, pf_percent: 12, pf_base: 15_000, esic_percent: 0 }, balance: 0, net: 55_757, note: null, notes: [], can_change: true, published: null, branch: "BANDRA",
  adjust: { arrears_a: 0, voucher_a: 0, ot_a: 0, incentive: 0, balance_a: 0, other_deduction: 0, note: "" }, ...over,
});
const people = { level: 3, all: 3, full_day_hours: 8, month_days: "fixed_30", groups: [{ id: "g", name: "All" }], people: [
  { id: "u", name: "Asha Demo", code: null, branch: "BANDRA", department: null, designation: null, unit: "days", gross: null, joined_on: null, group_id: null, can_change: true },
  { id: "v", name: "Bina Demo", code: null, branch: "BANDRA", department: null, designation: null, unit: "days", gross: 60_000, joined_on: null, group_id: null, can_change: false }] };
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
  await waitFor(() => expect(api.saveSalaryPay).toHaveBeenCalledWith([{ user_id: "u", unit: "days", gross: 24_000, joined_on: null, group_id: null }]));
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

const letterhead = { company: "Demo Jewels Ltd.", cin: "CIN1", address: "Demo Road", phone: "12345" };
const row = (name: RegExp) => within(screen.getByRole("article")).getByRole("row", { name }).textContent;

it("writes the salary slip as companies give it, as one salary", () => {
  render(<SalarySheetView letterhead={letterhead} sheet={sheet()} />);
  expect(row(/^Basic/)).toBe("Basic28,929.00"); expect(row(/^HRA/)).toBe("HRA14,465.00"); expect(row(/^Other allowances/)).toBe("Other allowances14,463.00"); expect(row(/^Incentive/)).toBe("Incentive0.00");
  expect(row(/^Salary for the month of/)).toContain("57,857.00"); expect(row(/PF deduction/)).toBe("Less:PF deduction1,800.00"); expect(row(/^Net salary payable/)).toBe("Net salary payable55,757.00");
  expect(row(/^Total working days/)).toBe("Total working days28Actual working days27");
  const text = screen.getByRole("article").textContent;
  expect(text).toContain("Fifty-five Thousand Seven Hundred and Fifty-seven Rupees Only"); expect(text).toContain("CIN : CIN1"); expect(text).toContain("Authorised Signatory");
  expect(text).not.toMatch(/Part A|Part B|Overtime|ESIC/);
});

it("explains the same amounts in the detailed slip", () => {
  render(<SalarySheetView format="detailed" letterhead={letterhead} sheet={sheet()} />);
  expect(row(/^Salary earned/)).toBe("Salary earned₹60,000.00 ÷ 28 × 27, in whole rupees₹57,857.00");
  expect(row(/^PF \(Provident Fund\)/)).toBe("PF (Provident Fund)12% of ₹15,000.00, the most PF is counted on₹1,800.00");
  expect(row(/^You receive/)).toContain("₹55,757.00");
  expect(screen.getByRole("article").textContent).not.toMatch(/Part A|Part B/);
});

it("counts hours for someone paid by the hour, in both slips", () => {
  const byHour = sheet({ unit: "hours", divisor: 224, units: { total: 224, present: 216, late: 0, effective: 216, credit: 0, absent: 8, open: 0 } });
  render(<SalarySheetView letterhead={{}} sheet={byHour} />);
  expect(row(/^Total working hours/)).toBe("Total working hours224Actual working hours216"); cleanup();
  render(<SalarySheetView format="detailed" letterhead={{}} sheet={byHour} />);
  expect(row(/^Salary for one hour/)).toContain("₹60,000.00 ÷ 224 hours"); expect(screen.queryByText(/Salary for one day/)).toBeNull();
});

it("switches between the two slips and saves an incentive for the month", async () => {
  api.loadSalary.mockResolvedValue([sheet()]); api.loadLetterhead.mockResolvedValue(letterhead); api.saveSalaryAdjust.mockResolvedValue(null);
  open(3);
  fireEvent.click(await screen.findByRole("button", { name: /Asha Demo/ }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("article", { name: /^Salary slip of/ })).toBeTruthy();
  fireEvent.click(dialog.getByText("Detailed slip")); expect(dialog.getByRole("article", { name: /^Detailed salary slip of/ })).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "Change this month" }));
  fireEvent.change(dialog.getByLabelText("Incentive (₹)"), { target: { value: "5000" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save this month" }));
  await waitFor(() => expect(api.saveSalaryAdjust).toHaveBeenCalledWith("u", "2026-02-01", { arrears_a: 0, voucher_a: 0, ot_a: 0, incentive: 5000, balance_a: 0, other_deduction: 0, note: "" }));
});

const payroll = async () => {
  const of = (user_id: string, name: string, over: Partial<SalarySlip> = {}) => sheet({ user_id, name, ...over });
  api.loadLetterhead.mockResolvedValue(letterhead); api.publishSalary.mockResolvedValue(1); api.unpublishSalary.mockResolvedValue(1);
  api.loadSalary.mockResolvedValue([of("u", "Asha Demo"), of("v", "Bina Demo", { published: { at: "2026-03-01", net: 55_757, version: 1 } }), of("w", "Chetan Demo", { ready: false }), of("x", "Dev Demo", { can_change: false })]);
  open(3); await screen.findByText("Bina Demo");
};
const choose = (name: RegExp) => { fireEvent.click(screen.getByRole("button", { name: /^Publish slips/ })); fireEvent.click(screen.getByRole("menuitem", { name })); };

it("publishes only the people ticked", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  await payroll();
  expect(screen.getByLabelText<HTMLInputElement>("Select Chetan Demo").disabled).toBe(true); expect(screen.getByLabelText<HTMLInputElement>("Select Dev Demo").disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("Select everyone shown")); fireEvent.click(screen.getByLabelText("Select Bina Demo"));
  expect(screen.queryByRole("dialog")).toBeNull();
  choose(/^Publish selected \(1\)/);
  await waitFor(() => expect(api.publishSalary).toHaveBeenCalledWith(expect.any(String), ["u"]));
  expect(confirm.mock.calls.at(-1)![0]).toContain("Asha Demo"); expect(api.unpublishSalary).not.toHaveBeenCalled();
});

it("offers nothing for the selected until someone is ticked, and publishes all who can be", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await payroll();
  fireEvent.click(screen.getByRole("button", { name: /^Publish slips/ }));
  expect(screen.getByRole<HTMLButtonElement>("menuitem", { name: /^Publish selected/ }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("menuitem", { name: /^Publish all \(2\)/ }));
  await waitFor(() => expect(api.publishSalary).toHaveBeenCalledWith(expect.any(String), ["u", "v"]));
});

it("unpublishes only slips that are published, and nothing without a yes", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  await payroll();
  fireEvent.click(screen.getByLabelText("Select everyone shown"));
  choose(/^Unpublish selected \(1\)/); expect(api.unpublishSalary).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  choose(/^Unpublish selected \(1\)/);
  await waitFor(() => expect(api.unpublishSalary).toHaveBeenCalledWith(expect.any(String), ["v"]));
});

it("names the saved PDF after the person and the month until the person is back", async () => {
  document.title = "JewelOS"; await payroll();
  fireEvent.click(screen.getByRole("button", { name: /Asha Demo/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Print or save as PDF" }));
  const print = vi.fn(); Object.assign(document.querySelector("iframe")!.contentWindow!, { print, focus: vi.fn() });
  await waitFor(() => expect(print).toHaveBeenCalled());
  expect(document.title).toBe("Asha Demo - February 2026 - Salary slip");
  fireEvent.pointerDown(document.body); expect(document.title).toBe("JewelOS");
});

it("takes how a person is paid from their shift", async () => {
  const shift = { id: "s", name: "Nine hours", kind: "hours", shift_start: null, shift_end: null, grace_minutes: 0, full_day_minutes: 540, half_day_minutes: 270 };
  api.loadSalaryPeople.mockResolvedValue({ ...people, people: [{ ...people.people[1], can_change: true, gross: 27_000, shift }] }); api.loadLetterhead.mockResolvedValue({});
  open(3, "pay");
  expect(await screen.findByText("Nine hours, 9 hours")).toBeTruthy();
  expect(screen.queryByLabelText("Paid by, Bina Demo")).toBeNull();
  expect([screen.getByText("₹900"), screen.getByText("₹100")]).toHaveLength(2);
});
