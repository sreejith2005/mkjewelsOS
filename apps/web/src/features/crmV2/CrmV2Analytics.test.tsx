// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ dashboard: vi.fn(), analytics: vi.fn(), options: vi.fn(), drill: vi.fn() }));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => null }));
vi.mock("@/features/crm/api", () => ({ CRM_PAGE_SIZE: 50, loadCrmDashboard: mocks.dashboard, loadCrmDashboardDrill: vi.fn() }));
vi.mock("@jewelos/data/customers/crmAnalytics", () => ({ loadCrmAnalytics: mocks.analytics, loadCrmAnalyticsOptions: mocks.options, loadCrmAnalyticsDrill: mocks.drill }));

import { CrmV2Dashboard } from "./CrmV2Dashboard";

const dim = (key: string, label: string, extra: object = {}) => ({ key, label, walkins: 10, clients: 8, new_clients: 5, buyers: 4, non_buyers: 3, new_buyers: 3, leads: 6, leads_converted: 2, clients_total: 9, ...extra });
const crm = (key: string, label: string, extra: object = {}) => ({ key, label, walkins: 20, clients: 18, new_clients: 11, buyers: 9, non_buyers: 6, sales: 9, birthday: 7, anniversary: 5, testimonial: 4, feedback_form: 8, google_review: 3, instagram: 2, thank_you_note: 1, companions: 6, referrals: 12, referral_givers: 4, ...extra });
const data = {
  period: { from: "2026-12-01", to: "2026-12-16", today: "2026-12-16" },
  database: { clients: 90, buyers: 30, non_buyers: 60, leads: 25, leads_converted: 8, leads_open: 17 },
  totals: { walkins: 36, sales: 16, left: 12, without_details: 0, clients: 30, came_again: 4, buyers: 15, non_buyers: 10, new_clients: 20, existing_clients: 10, new_buyers: 11, repeat_buyers: 4, nbd_buyers: 8, nbd_non_buyers: 7, ncrr_buyers: 7, ncrr_non_buyers: 3 },
  dims: { source: [dim("INSTAGRAM", "Instagram"), dim("GOOGLE", "Google", { walkins: 4, buyers: 2 })], state: [dim("MAHARASHTRA", "Maharashtra")], city: [dim("MUMBAI", "Mumbai")], community: [dim("JAIN", "Jain")], zone: [dim("MAHARASHTRA", "Maharashtra")], branch: [dim("b1", "Bandra")], salesperson: [dim("s1", "Neha")] },
  reasons: [{ label: "Pricing Issue", clients: 6, new_clients: 4 }], reasons_missing: 1, reasons_by: [{ reason: "Pricing Issue", dim: "city", label: "Mumbai", clients: 5 }],
  categories: [{ label: "Necklace", viewed: 20, bought: 1, ordered: 2 }, { label: "Rings", viewed: 12, bought: 8, ordered: 0 }], products: [{ label: "GB-118", viewed: 3, bought: 1 }], products_total: 1,
  referrals: { givers: 5, received: 12, came: 4, bought: 2, sales: 3, family: 1, top: [{ client_code: "MKV-100021", client_name: "Zzq Asha", given: 4, came: 2, bought: 1 }] },
  family: { families: 3, clients: 7, members: 4, members_new: 2, walkins: 9, buyers: 5, sales: 5, companions: 6, top: [{ household: "HH-1", client_code: "MKV-100022", client_name: "Zzq Bina", members: 3, walkins: 4, buyers: 2 }] },
  crms: [crm("u1", "Riya"), crm("u2", "Neha", { clients: 12, anniversary: 9 })],
};
const overview = {
  period: data.period, totals: { walkins: 36 }, branches: [], crms: [{ key: "u1", label: "Riya", walkins: 20, bought: 9, not_bought: 6 }, { key: "u2", label: "Neha", walkins: 16, bought: 7, not_bought: 6 }], salespeople: [], trend: { by: "day", rows: [] }, recent: [],
  lifecycle: { open_today: 0, open_total: 0, cohort_clients: 0, cohort_converted: 0, conversion_pct: 0, converted_clients: 0, avg_days_to_convert: 0, repeat_buyers: 0, avg_days_between: 0, buckets: { d0to30: 0, d31to60: 0, d61to90: 0, d90plus: 0 }, from: "2026-09-09" },
  options: { branches: [{ id: "b1", name: "Bandra" }] },
};
const options = { crms: [{ value: "u1", label: "Riya", count: 20 }, { value: "u2", label: "Neha", count: 16 }], cities: [{ value: "MUMBAI", label: "Mumbai", count: 9 }, { value: "SURAT", label: "Surat", count: 3 }] };
const navigate = vi.fn();
async function openTab(name: string) {
  render(<CrmV2Dashboard navigate={navigate} />);
  await screen.findByRole("list", { name: "Totals" });
  fireEvent.click(within(screen.getByRole("group", { name: "Dashboard views" })).getByRole("button", { name }));
}
beforeEach(() => { mocks.dashboard.mockResolvedValue(overview); mocks.analytics.mockResolvedValue(data); mocks.options.mockResolvedValue(options); mocks.drill.mockResolvedValue({ total: 0, rows: [] }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("CRM Performance (owner brief 2026-12-16)", () => {
  it("shows what each CRM attended and collected, and opens the list behind a number", async () => {
    await openTab("CRM Performance");
    const table = await screen.findByRole("table", { name: "CRM performance" });
    expect(mocks.analytics).toHaveBeenCalledWith({ period: "this_month" });
    const riya = within(table).getAllByRole("row")[1]!;
    expect(within(riya).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["18", "11", "20", "9", "50%", "7", "5", "4", "8", "3", "2", "12", "6"]);
    fireEvent.click(within(riya).getByRole("button", { name: "Riya, Anniversaries: 5. Show the list" }));
    await waitFor(() => expect(mocks.drill).toHaveBeenCalledWith({ period: "this_month" }, "anniversary", { dim: "crm", key: "u1" }, 0));
  });

  it("sorts by the column pressed", async () => {
    await openTab("CRM Performance");
    const table = await screen.findByRole("table", { name: "CRM performance" });
    fireEvent.click(within(table).getByRole("button", { name: "Anniversaries" }));
    expect(within(table).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["Neha", "Riya"]);
  });

  it("filters by a CRM pressed, or by several chosen, and keeps the filters on every tab", async () => {
    await openTab("CRM Performance");
    const table = await screen.findByRole("table", { name: "CRM performance" });
    fireEvent.click(within(table).getByRole("button", { name: "Riya" }));
    await waitFor(() => expect(mocks.analytics).toHaveBeenLastCalledWith({ period: "this_month", crm: "u1" }));
    fireEvent.click(screen.getByRole("button", { name: /^CRM Riya/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Neha/ }));
    await waitFor(() => expect(mocks.analytics).toHaveBeenLastCalledWith({ period: "this_month", crms: ["u1", "u2"] }));
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    await waitFor(() => expect(mocks.dashboard).toHaveBeenLastCalledWith({ period: "this_month", crms: ["u1", "u2"] }));
    fireEvent.click(screen.getByRole("button", { name: "Remove CRM: Riya" }));
    await waitFor(() => expect(mocks.dashboard).toHaveBeenLastCalledWith({ period: "this_month", crm: "u2" }));
  });
});

describe("the marketing tabs", () => {
  it("chooses a month and several cities for every figure", async () => {
    await openTab("Sources & Places");
    fireEvent.change(await screen.findByLabelText("Month / year"), { target: { value: "2026-11" } });
    await waitFor(() => expect(mocks.analytics).toHaveBeenLastCalledWith({ period: "custom", from: "2026-11-01", to: "2026-11-30" }));
    fireEvent.click(await screen.findByRole("button", { name: "More filters" }));
    fireEvent.click(screen.getByRole("button", { name: "City All" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Mumbai/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Surat/ }));
    await waitFor(() => expect(mocks.analytics).toHaveBeenLastCalledWith(expect.objectContaining({ cities: ["MUMBAI", "SURAT"] })));
    const sources = screen.getByRole("table", { name: "Source figures" });
    expect(within(sources).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["Instagram", "Google"]);
    expect(screen.getByRole("table", { name: "Community figures" })).toBeTruthy();
  });

  it("tells visits from people, and NBD from NCRR", async () => {
    await openTab("Clients & Walk-ins");
    const tiles = await screen.findByRole("list", { name: "Walk-ins" });
    for (const text of ["Total walk-ins36", "Unique walk-ins30", "Repeat walk-ins6", "Walk-in conversion44.4%", "Unique customer conversion50%"]) expect(tiles.textContent).toContain(text);
    fireEvent.click(screen.getByRole("button", { name: "NBD non-buyers: 7. Show the list".replace("NBD non-buyers", "Non-buyers") }));
    await waitFor(() => expect(mocks.drill).toHaveBeenCalledWith({ period: "this_month" }, "nbd_non_buyers", undefined, 0));
  });

  it("gives the reasons with their share, and the categories that interest but do not sell", async () => {
    await openTab("Products & Reasons");
    fireEvent.click(await screen.findByRole("button", { name: "Pricing Issue: 6 non-buyers, 60%. Show the list" }));
    await waitFor(() => expect(mocks.drill).toHaveBeenCalledWith({ period: "this_month" }, "non_buyers", { dim: "reason", key: "Pricing Issue" }, 0));
    expect(screen.getByText(/High interest, low conversion:/).textContent).toContain("Necklace");
    fireEvent.click(screen.getByRole("button", { name: "City" }));
    expect(within(screen.getByRole("table", { name: "Reasons by city" })).getByRole("row", { name: /Mumbai/ }).textContent).toBe("Mumbai5");
  });

  it("shows referrals and families, and opens the client", async () => {
    await openTab("Referrals & Family");
    expect((await screen.findByRole("list", { name: "Referrals" })).textContent).toContain("Referred people who bought216.7% referral conversion");
    expect(screen.getByRole("list", { name: "Families" }).textContent).toContain("New family members2");
    fireEvent.click(screen.getByRole("link", { name: "Zzq Asha" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKV-100021");
  });
});

describe("before the database has migration 0565", () => {
  it("keeps the Overview with its own filters, and says what the other tabs need", async () => {
    const error = new Error("This report needs the database update 0565.");
    mocks.options.mockRejectedValue(error); mocks.analytics.mockRejectedValue(error);
    render(<CrmV2Dashboard navigate={navigate} />);
    await screen.findByRole("list", { name: "Totals" });
    expect(screen.queryByRole("button", { name: "More filters" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "CRM All" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Riya/ }));
    await waitFor(() => expect(mocks.dashboard).toHaveBeenLastCalledWith({ period: "this_month", crm: "u1" }));
    fireEvent.click(screen.getByRole("button", { name: "CRM Performance" }));
    expect(await screen.findByText("This report needs the database update 0565.")).toBeTruthy();
  });
});
