// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  access: { permissions: {} as Record<string, boolean> },
  find: vi.fn(), client360: vi.fn(), timeline: vi.fn(),
  tab: vi.fn(), family: vi.fn(), createFollowUp: vi.fn(), closeFollowUp: vi.fn(), addRemark: vi.fn(), withdrawRemark: vi.fn(), workspace: vi.fn(),
  consent: vi.fn(), recordConsent: vi.fn(), mainMatches: vi.fn(), clients: vi.fn(),
}));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));
vi.mock("@jewelos/data/customers/crmV2", () => ({
  CRM_V2_TIMELINE_PAGE_SIZE: 40,
  findCrmV2ByPhone: mocks.find,
  loadCrmV2Client360: mocks.client360,
  loadCrmV2Timeline: mocks.timeline,
  isCrmV2Merged: (value: object) => "merged_into" in value,
  CRM_V2_TAB_PAGE_SIZE: 30,
  loadCrmV2Tab: mocks.tab, loadCrmV2Family: mocks.family,
  createCrmV2FollowUp: mocks.createFollowUp, closeCrmV2FollowUp: mocks.closeFollowUp,
  addCrmV2Remark: mocks.addRemark, withdrawCrmV2Remark: mocks.withdrawRemark,
  loadCrmV2Consent: mocks.consent, recordCrmV2Consent: mocks.recordConsent, loadCrmV2MainMatches: mocks.mainMatches, loadCrmV2Clients: mocks.clients,
}));
vi.mock("@/features/crm/api", () => ({ loadCrmWorkspace: mocks.workspace }));

import { CrmWorkspacePage } from "@/pages/CrmWorkspacePage";
import { periodRange, shiftDay } from "./Client360Timeline";
import { journeyDays } from "./Client360";
import { groupConsentHistory } from "./Client360Consent";

const asha = {
  client_id: "c1", client_code: "MKC-000123", name: "Asha Mehta", city: "Mumbai", customer_type: "buyer", original_source: "Instagram FMS",
  first_seen_at: "2026-11-20T05:00:00Z", last_interaction_at: "2026-12-05T07:00:00Z", last_branch: "Bandra", franchise: "Mumbai",
  other_names: [], verify_status: "verified", interaction_count: 4, last_purchase_at: "2026-12-05T07:00:00Z",
};
const c360 = {
  client: {
    id: "c1", client_code: "MKC-000123", name: "Asha Mehta", phones: [{ phone: "919820053101", kind: "primary" }],
    city: "Mumbai", locality: "Khar", state: "Maharashtra", pincode: "400052", customer_type: "buyer", segment: "buyer", lifecycle_stage: null,
    original_source: "Instagram FMS", first_seen_at: "2026-11-20T05:00:00Z", last_contacted_at: "2026-12-05T07:00:00Z", franchise: "Mumbai",
    verify_status: "verified", do_not_call: false, archived: false, archive_reason: null, communication_preference: "whatsapp", has_birthday: true, has_anniversary: false,
  },
  journey: {
    first_interaction_at: "2026-11-20T05:00:00Z", latest_interaction_at: "2026-12-05T07:00:00Z", total: 4,
    counts: { purchase: 1, visit: 1, call: 1, message: 1, other: 0 }, branches_visited: 2, follow_ups: 1, open_follow_ups: 1, last_purchase_at: "2026-12-05T07:00:00Z",
  },
  sources: { original_source: "Instagram FMS", first_capture_at: "2026-11-20T05:00:00Z", latest_channel: "walk_in", latest_source: "Walk-in form", conversion_branch: "Bandra" },
  recent_visit: { occurred_at: "2026-11-30T07:00:00Z", branch: "Andheri", outcome: "Liked bangles", interaction_code: "INT-1" },
  latest_purchase: { occurred_at: "2026-12-05T07:00:00Z", branch: "Bandra", outcome: "Bought", interaction_code: "INT-2" },
  next_follow_up: { code: "FU-1", kind: "hot", due_at: "2099-01-01T05:00:00Z", reason: "Show the new necklace", assigned_to: "Riya" },
  categories: [{ category: "Bangles", seen: 1, bought: 1 }],
  branches: ["Andheri", "Bandra"],
};
const entry = (id: string, at: string, extra: Record<string, unknown> = {}) => ({
  interaction_id: id, interaction_code: `INT-${id}`, occurred_at: at, date_given: true, kind: "visit", channel: "walk_in", direction: "in_person",
  purpose: "visit", outcome: "Visited", result: "positive", successful: true, non_contact_reason: null, notes: `Notes ${id}`, source: "walkin",
  source_label: "Walk-in form", staff: "Riya", attended_by: null, branch: "Andheri", products: [], follow_ups: [], appointments: [], ...extra,
});

const navigate = vi.fn();
const contact = (code: string, extra: Record<string, unknown> = {}) => ({
  interaction_code: code, occurred_at: "2026-12-05T07:00:00Z", date_given: true, channel: "walk_in", purpose: "visit", outcome: "Visited", result: "positive",
  notes: null, branch: "Bandra", staff: "Riya", source_label: "Walk-in form", process_name: null, fms_stage: null, has_interaction_form: false, bought: false, products: [], ...extra,
});
const tabs: Record<string, { total: number; rows: unknown[] }> = {
  remarks: { total: 1, rows: [{ id: "r1", body: "Prefers evening visits", important: true, created_at: "2026-12-05T07:00:00Z", created_by: "Riya", can_withdraw: true }] },
  visits: { total: 2, rows: [contact("INT-1", { bought: true, outcome: "Bought bangles" }), contact("INT-2", { outcome: "Looked only" })] },
  purchases: { total: 1, rows: [contact("INT-1", { purpose: "purchase", outcome: "Bought bangles", products: [{ code: "GB-1", category: "Bangles", interest: "bought" }] })] },
  orders: { total: 1, rows: [contact("INT-3", { purpose: "order", outcome: "Custom ring", products: [{ code: null, category: "Ring", interest: "ordered" }] })] },
  follow_ups: { total: 1, rows: [{ code: "MKFU-1", kind: "hot", due_at: "2099-01-01T05:30:00Z", status: "pending", reason: "Show bridal set", assigned_to: "Riya", overdue: false, origin_interaction_code: null, closed_at: null, created_at: "2026-12-05T07:00:00Z" }] },
  appointments: { total: 0, rows: [] },
  enquiries: { total: 1, rows: [{ enquiry_code: "ENQ-1", received_at: "2026-11-20T05:00:00Z", source_label: "Instagram FMS", channel: "instagram", lead_source: null, product_number: "P-77", current_stage: "Call back", current_status: "open", outcome: "open", next_stage: "Visit", next_due_at: "2026-12-12T05:00:00Z", next_doer_name: "Neha", step_count: 2, closed_at: null, last_activity_at: null }] },
  forms_fms: { total: 0, rows: [] },
};

const CHANNELS = ["whatsapp", "sms", "call", "email"] as const;
const PURPOSES = ["offers", "greetings", "events"] as const;
function consent(extra: { doNotContact?: boolean; agreed?: string[]; optedOut?: string[] } = {}) {
  const status = (key: string) => extra.agreed?.includes(key) ? "opted_in" : extra.optedOut?.includes(key) ? "opted_out" : "not_asked";
  const history = [
    { id: "h2", channel: "whatsapp", purpose: "offers", status: "opted_out", method: "phone_call", effective_at: "2026-12-08T06:30:00Z", recorded_at: "2026-12-08T06:31:00Z", note: "Asked to stop offers", recorded_by: "Riya", branch: "Bandra", batch_id: "b2" },
    { id: "h1", channel: "whatsapp", purpose: "greetings", status: "opted_in", method: "in_person", effective_at: "2026-12-01T06:30:00Z", recorded_at: "2026-12-01T06:31:00Z", note: null, recorded_by: "Riya", branch: "Bandra", batch_id: "b1" },
    { id: "h0", channel: "sms", purpose: "greetings", status: "opted_in", method: "in_person", effective_at: "2026-12-01T06:30:00Z", recorded_at: "2026-12-01T06:31:00Z", note: null, recorded_by: "Riya", branch: "Bandra", batch_id: "b1" },
  ];
  return {
    do_not_contact: !!extra.doNotContact,
    statuses: CHANNELS.flatMap((channel) => PURPOSES.map((purpose) => {
      const value = status(`${channel}.${purpose}`);
      return { channel, purpose, status: value, allowed: value === "opted_in" && !extra.doNotContact, since: value === "not_asked" ? null : "2026-12-01T06:30:00Z", method: value === "not_asked" ? null : "in_person", recorded_by: null };
    })),
    history_total: history.length, history,
  };
}

beforeEach(() => {
  mocks.access.permissions = { "crm.view": true, "crm.walkin": true, "crm.version_two": true };
  mocks.tab.mockImplementation((_code: string, tab: string) => Promise.resolve({ tab, ...tabs[tab] }));
  mocks.family.mockResolvedValue({ household: { household_code: "HH-1", members: [{ client_code: "MKC-000123", name: "Asha Mehta", is_main: false, is_this: true }, { client_code: "MKC-000200", name: "Ravi Mehta", is_main: true, is_this: false }] }, referred_by: { client_code: "MKC-000200", name: "Ravi Mehta", relation: "Brother" }, referred_by_entries: [], referrals_given: [] });
  mocks.workspace.mockResolvedValue({ today: "2026-12-10", home_branch_id: null, not_bought_from: "2026-09-01", register_branches: [], branches: [], staff: [{ id: "u2", name: "Neha Jaiswal", branch_id: null, role: "crm", department: null }], walkin_form: { purpose: "walkin", configured: false } });
  mocks.client360.mockResolvedValue(c360);
  mocks.consent.mockResolvedValue(consent());
  mocks.mainMatches.mockResolvedValue([]);
  mocks.clients.mockResolvedValue({ total: 0, rows: [] });
  mocks.timeline.mockResolvedValue({ timezone: "Asia/Kolkata", total: 2, counts: { all: 2, purchase: 0, visit: 2, call: 0, message: 0, other: 0 },
    entries: [entry("a", "2026-12-05T07:00:00Z"), entry("b", "2026-11-30T07:00:00Z")] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("CRM V2 access", () => {
  it("is in the CRM menu only for people with CRM V2", () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    fireEvent.click(screen.getByRole("button", { name: /Open the CRM menu/ }));
    expect(within(screen.getByRole("navigation", { name: "CRM sections" })).getByRole("link", { name: "CRM V2" })).toBeTruthy();
    cleanup();
    mocks.access.permissions = { "crm.view": true };
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    expect(screen.getByText("You cannot open this CRM section")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Open the CRM menu/ }));
    expect(within(screen.getByRole("navigation", { name: "CRM sections" })).queryByRole("link", { name: "CRM V2" })).toBeNull();
  });
});

describe("CRM V2 customer list (migration 0539)", () => {
  const rows = [
    { client_code: "MKV-100021", name: "Asha Mehta", phone: "919820053911", first_source: "crm_walkin", franchise: "Mumbai", branch: "Bandra",
      last_activity_at: "2026-12-10T07:00:00Z", activities: 1, added_at: "2026-12-08T07:00:00Z" },
    { client_code: "MKV-100022", name: "Neel Shah", phone: "919820053912", first_source: "app_form", franchise: "Mumbai", branch: null,
      last_activity_at: null, activities: 0, added_at: "2026-12-09T07:00:00Z" },
  ];

  it("lists only CRM V2's own customers and opens their Client 360", async () => {
    mocks.clients.mockResolvedValue({ total: 2, rows });
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    const list = await screen.findByTestId("crm-v2-client-list");
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    expect(within(list).getByText("CRM V2 customers")).toBeTruthy();
    expect(list.textContent).toContain("(2)");
    expect(list.textContent).toContain("The main client database is not shown here.");
    expect(within(list).getAllByRole("listitem")[0]!.textContent).toContain("Walk-in form");
    expect(within(list).getAllByRole("listitem")[1]!.textContent).toContain("Form");
    fireEvent.click(within(list).getByRole("button", { name: /Asha Mehta/ }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKV-100021");
  });

  it("does not link to the Client database (the main database)", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    await screen.findByTestId("crm-v2-client-list");
    const more = screen.getByRole("heading", { name: "Other CRM work" }).closest("section")!;
    expect(within(more).queryByRole("link", { name: /Client database/ })).toBeNull();
    expect(screen.queryByText(/reads the same customer database/)).toBeNull();
  });

  it("says how customers arrive when there are none yet", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    expect(await screen.findByText("No CRM V2 customers yet.")).toBeTruthy();
  });

  it("searches after typing pauses, and notes a number found only in the main database", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    await screen.findByTestId("crm-v2-client-list");
    mocks.mainMatches.mockResolvedValue([{ client_code: "MKC-104455", name: "Nisha R", franchise: null }]);
    fireEvent.change(screen.getByLabelText("Search CRM V2 customers"), { target: { value: "98200 59999" } });
    await waitFor(() => expect(mocks.clients).toHaveBeenLastCalledWith({ search: "98200 59999", limit: 50 }), { timeout: 2000 });
    expect(await screen.findByText(/No CRM V2 customer matches/)).toBeTruthy();
    expect(await screen.findByTestId("crm-v2-main-note")).toBeTruthy();
    expect(mocks.mainMatches).toHaveBeenCalledWith({ phone: "9820059999", clientCode: null });
  });
});

describe("Add client entry", () => {
  async function search(phone: string) {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Add client entry" }))[0]!);
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Mobile number"), { target: { value: phone } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Search" })); });
    return dialog;
  }

  it("shows who holds the number with their source, last visit and branch, then starts a walk-in", async () => {
    mocks.find.mockResolvedValue({ phone: "919820053101", valid: true, matches: [asha] });
    const dialog = await search("98200 53101");
    expect(mocks.find).toHaveBeenCalledWith("98200 53101");
    const card = within(dialog).getByTestId("crm-v2-match");
    for (const text of ["Asha Mehta", "MKC-000123", "Mumbai", "Buyer", "Instagram FMS", "Bandra"]) expect(card.textContent).toContain(text);
    fireEvent.click(within(card).getByRole("button", { name: "Walk-in entry" }));
    expect(navigate).toHaveBeenCalledWith("/crm/walk-in?phone=98200+53101&name=Asha+Mehta");
  });

  it("opens the Client 360 of the chosen person", async () => {
    mocks.find.mockResolvedValue({ phone: "919820053101", valid: true, matches: [asha, { ...asha, client_id: "c2", client_code: "MKC-000999", name: "Kiran Shah", franchise: "Ahmedabad" }] });
    const dialog = await search("9820053101");
    expect(dialog.textContent).toContain("2 customers hold");
    fireEvent.click(within(within(dialog).getAllByTestId("crm-v2-match")[1]!).getByRole("button", { name: "View Client 360°" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKC-000999");
  });

  it("offers a walk-in with the number filled in when nobody holds it", async () => {
    mocks.find.mockResolvedValue({ phone: "919820059999", valid: true, matches: [] });
    const dialog = await search("9820059999");
    expect(within(dialog).getByText("No matching customer found.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Customer name"), { target: { value: "Nisha Rao" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start walk-in entry" }));
    expect(navigate).toHaveBeenCalledWith("/crm/walk-in?phone=9820059999&name=Nisha+Rao");
  });

  it("notes, read-only, when the number is also in the main client database", async () => {
    mocks.find.mockResolvedValue({ phone: "919820059999", valid: true, matches: [] });
    mocks.mainMatches.mockResolvedValue([{ client_code: "MKC-104455", name: "Nisha R", franchise: "Mumbai" }]);
    const dialog = await search("9820059999");
    const note = await within(dialog).findByTestId("crm-v2-main-note");
    expect(mocks.mainMatches).toHaveBeenCalledWith({ phone: "919820059999", clientCode: null });
    expect(note.textContent).toContain("Also in the main client database");
    expect(note.textContent).toContain("Nisha R · Mumbai");
    expect(within(dialog).getByText("No matching customer found.")).toBeTruthy();
    fireEvent.click(within(note).getByRole("button", { name: "MKC-104455" }));
    expect(navigate).toHaveBeenCalledWith("/crm/master/c/MKC-104455");
  });

  it("says nothing about the main database when the number is not there", async () => {
    mocks.find.mockResolvedValue({ phone: "919820059999", valid: true, matches: [] });
    const dialog = await search("9820059999");
    await waitFor(() => expect(mocks.mainMatches).toHaveBeenCalled());
    expect(within(dialog).queryByTestId("crm-v2-main-note")).toBeNull();
  });

  it("asks for a full number before searching", async () => {
    const dialog = await search("98200");
    expect(mocks.find).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain("Enter the customer's full mobile number.");
  });

  it("without walk-in permission only the Client 360 is offered", async () => {
    mocks.access.permissions = { "crm.view": true, "crm.version_two": true };
    mocks.find.mockResolvedValue({ phone: "919820053101", valid: true, matches: [asha] });
    const dialog = await search("9820053101");
    expect(within(dialog).queryByRole("button", { name: "Walk-in entry" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "View Client 360°" })).toBeTruthy();
  });
});

describe("Client 360", () => {
  it("shows identity, the journey and what is next", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKC-000123" search="" />);
    expect(await screen.findByRole("heading", { name: "Asha Mehta" })).toBeTruthy();
    expect(mocks.client360).toHaveBeenCalledWith("MKC-000123");
    const identity = screen.getByRole("complementary", { name: "Customer identity" });
    for (const text of ["MKC-000123", "+91 98200 53101", "Khar, Mumbai, Maharashtra, 400052", "Instagram FMS", "Verified"]) expect(identity.textContent).toContain(text);
    const journey = screen.getByTestId("crm-v2-journey");
    expect(journey.textContent).toContain("Total interactions4");
    expect(journey.textContent).toContain("Branches visited2");
    expect(journey.textContent).toContain("1 (1 open)");
    expect(screen.getByText("Conversion branch").nextSibling?.textContent).toBe("Bandra");
    const related = screen.getByRole("complementary", { name: "Related information" });
    for (const text of ["Andheri", "Liked bangles", "Hot", "Show the new necklace", "Bangles", "1 seen · 1 bought"]) expect(related.textContent).toContain(text);
    fireEvent.click(within(identity).getByRole("button", { name: "Add walk-in" }));
    expect(navigate).toHaveBeenCalledWith("/crm/walk-in?phone=9820053101&name=Asha+Mehta");
  });

  it("opens the customer who absorbed a merged code", async () => {
    mocks.client360.mockResolvedValue({ merged_into: "MKC-000777" });
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKC-000123" search="" />);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKC-000777"));
  });

  it("says when a code is not found", async () => {
    mocks.client360.mockRejectedValue(Object.assign(new Error("Client not found"), { code: "P0002" }));
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKC-000404" search="" />);
    expect(await screen.findByText("Customer not found")).toBeTruthy();
  });

  it("groups the timeline by day, filters on the server, and expands every contact", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKC-000123" search="" />);
    fireEvent.click(await screen.findByRole("button", { name: "View full timeline" }));
    const journey = await screen.findByRole("region", { name: "Customer journey" });
    await waitFor(() => expect(within(journey).getByText("Showing 2 of 2")).toBeTruthy());
    expect(mocks.timeline).toHaveBeenLastCalledWith("MKC-000123", { kind: "all", from: null, to: null, branch: null, order: "newest" }, 0);
    expect(within(journey).getAllByRole("heading", { level: 3 }).map((item) => item.textContent)).toEqual(["Saturday, 5 December 2026", "Monday, 30 November 2026"]);
    fireEvent.click(within(journey).getByRole("button", { name: "Expand all" }));
    expect(journey.textContent).toContain("Notes a");
    expect(journey.textContent).toContain("Notes b");
    fireEvent.change(within(journey).getByLabelText("Branch"), { target: { value: "Bandra" } });
    fireEvent.click(within(journey).getByRole("button", { name: "Oldest first" }));
    await waitFor(() => expect(mocks.timeline).toHaveBeenLastCalledWith("MKC-000123", { kind: "all", from: null, to: null, branch: "Bandra", order: "oldest" }, 0));
  });
});

describe("timeline periods", () => {
  it("turns a period into India days", () => {
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
    const custom = { from: "2026-12-01", to: "2026-12-03" };
    expect(periodRange("all", "2026-12-10", custom)).toEqual({ from: null, to: null });
    expect(periodRange("today", "2026-12-10", custom)).toEqual({ from: "2026-12-10", to: "2026-12-10" });
    expect(periodRange("yesterday", "2026-12-10", custom)).toEqual({ from: "2026-12-09", to: "2026-12-09" });
    expect(periodRange("7", "2026-12-10", custom)).toEqual({ from: "2026-12-04", to: "2026-12-10" });
    expect(periodRange("custom", "2026-12-10", custom)).toEqual(custom);
  });

  it("measures the journey in whole days", () => {
    expect(journeyDays("2026-11-20T05:00:00Z", "2026-12-05T07:00:00Z")).toBe(15);
    expect(journeyDays(null, "2026-12-05T07:00:00Z")).toBeNull();
  });
});

describe("Client 360 phase 2", () => {
  async function open360() {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKC-000123" search="" />);
    await screen.findByRole("heading", { name: "Asha Mehta" });
  }

  it("shows the main-database note instead of a link into the Client database", async () => {
    mocks.mainMatches.mockResolvedValue([{ client_code: "MKC-104455", name: "Asha M", franchise: null }]);
    await open360();
    expect(await screen.findByTestId("crm-v2-main-note")).toBeTruthy();
    expect(mocks.mainMatches).toHaveBeenCalledWith({ phone: null, clientCode: "MKC-000123" });
    expect(screen.queryByRole("button", { name: /Open in Client database/ })).toBeNull();
  });

  it("opens the Timeline from the recent visit card, not a Client database page", async () => {
    await open360();
    const card = screen.getByText("Recent visit").closest("section")!;
    fireEvent.click(within(card).getByRole("button", { name: /Liked bangles/ }));
    await waitFor(() => expect(mocks.timeline).toHaveBeenCalled());
    expect(navigate).not.toHaveBeenCalledWith(expect.stringMatching(/^\/crm\/master\/i\//));
  });

  it("keeps purchases and orders apart and marks visits that bought", async () => {
    await open360();
    fireEvent.click(screen.getByRole("button", { name: /^Visits/ }));
    const workspace = screen.getByRole("main", { name: "Customer workspace" });
    await waitFor(() => expect(within(workspace).getByText("Looked only")).toBeTruthy());
    expect(within(workspace).getByText("Bought")).toBeTruthy();
    expect(within(workspace).getByText("Did not buy")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Purchases/ }));
    const purchases = await screen.findByRole("heading", { name: /^Purchases/ });
    expect(purchases.textContent).toContain("1");
    expect(await screen.findByText("Bought: Bangles, Tag GB-1")).toBeTruthy();
    expect(screen.getByText("Ordered: Ring")).toBeTruthy();
    expect(mocks.tab).toHaveBeenCalledWith("MKC-000123", "orders");
  });

  it("shows enquiries with their stage and the family with who referred them", async () => {
    await open360();
    fireEvent.click(screen.getByRole("button", { name: "Enquiries" }));
    expect(await screen.findByText(/Stage: Call back/)).toBeTruthy();
    expect(screen.getByText(/Next: Visit/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Family & referrals" }));
    expect(await screen.findByText("Asha Mehta (this customer)")).toBeTruthy();
    expect(screen.getByText("· Brother")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Ravi Mehta" })[0]!);
    expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKC-000200");
  });

  it("creates a follow-up for someone else and reads the tab again", async () => {
    mocks.createFollowUp.mockResolvedValue({ code: "MKFU-2" });
    await open360();
    fireEvent.click(screen.getByRole("button", { name: /^Follow-ups/ }));
    await screen.findByText("Show bridal set");
    const before = mocks.tab.mock.calls.filter((call) => call[1] === "follow_ups").length;
    fireEvent.click(within(screen.getByRole("main", { name: "Customer workspace" })).getByRole("button", { name: "Create follow-up" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Kind"), { target: { value: "call_later" } });
    fireEvent.change(within(dialog).getByLabelText("Date"), { target: { value: "2026-12-12" } });
    fireEvent.change(within(dialog).getByLabelText("Time"), { target: { value: "16:30" } });
    fireEvent.change(within(dialog).getByLabelText("What is it for"), { target: { value: "Share the ring sketch" } });
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "Neha Jaiswal" })).toBeTruthy());
    fireEvent.change(within(dialog).getByLabelText("Who follows up"), { target: { value: "u2" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Save follow-up" })); });
    expect(mocks.createFollowUp).toHaveBeenCalledWith({ clientCode: "MKC-000123", kind: "call_later", dueAt: "2026-12-12T11:00:00.000Z", reason: "Share the ring sketch", assignedTo: "u2" });
    await waitFor(() => expect(mocks.tab.mock.calls.filter((call) => call[1] === "follow_ups").length).toBeGreaterThan(before));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not send a follow-up without a reason", async () => {
    await open360();
    fireEvent.click(within(screen.getByRole("complementary", { name: "Customer identity" })).getByRole("button", { name: "Create follow-up" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save follow-up" }));
    expect(screen.getByText("Say what the follow-up is for.")).toBeTruthy();
    expect(mocks.createFollowUp).not.toHaveBeenCalled();
  });

  it("marks a follow-up done", async () => {
    mocks.closeFollowUp.mockResolvedValue(undefined);
    await open360();
    fireEvent.click(screen.getByRole("button", { name: /^Follow-ups/ }));
    const row = await screen.findByTestId("crm-v2-follow-up");
    await act(async () => { fireEvent.click(within(row).getByRole("button", { name: "Mark done" })); });
    expect(mocks.closeFollowUp).toHaveBeenCalledWith("MKFU-1", "done");
  });

  it("shows important remarks, adds one and withdraws one", async () => {
    mocks.addRemark.mockResolvedValue({ id: "r2" });
    mocks.withdrawRemark.mockResolvedValue(undefined);
    await open360();
    const card = await screen.findByTestId("crm-v2-remarks");
    await waitFor(() => expect(card.textContent).toContain("Prefers evening visits"));
    expect(card.textContent).toContain("Important");
    fireEvent.click(within(card).getByRole("button", { name: "Add remark" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Remark"), { target: { value: "Likes antique finish" } });
    fireEvent.click(within(dialog).getByRole("checkbox"));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Save remark" })); });
    expect(mocks.addRemark).toHaveBeenCalledWith("MKC-000123", "Likes antique finish", true);
    await act(async () => { fireEvent.click(within(screen.getByTestId("crm-v2-remarks")).getByRole("button", { name: "Withdraw" })); });
    expect(mocks.withdrawRemark).toHaveBeenCalledWith("r1");
  });

  it("shows marketing consent per channel and kind of message, Not asked by default", async () => {
    mocks.consent.mockResolvedValue(consent({ agreed: ["whatsapp.greetings", "sms.greetings"], optedOut: ["whatsapp.offers"] }));
    await open360();
    const card = await screen.findByTestId("crm-v2-consent");
    await waitFor(() => expect(within(card).getByRole("table")).toBeTruthy());
    expect(within(card).getByText(/WhatsApp Offers: Opted out on/)).toBeTruthy();
    expect(within(card).getByText(/WhatsApp Greetings: Agreed on/)).toBeTruthy();
    expect(within(card).getByText("Email Events: Not asked")).toBeTruthy();
    expect(card.textContent).not.toContain("do not contact list");
  });

  it("warns when the customer is on the do not contact list", async () => {
    mocks.consent.mockResolvedValue(consent({ doNotContact: true, agreed: ["whatsapp.offers"] }));
    await open360();
    const card = await screen.findByTestId("crm-v2-consent");
    await waitFor(() => expect(card.textContent).toContain("On the do not contact list: no marketing on any channel"));
  });

  it("records a decision for the chosen channels and kinds of message, then reads again", async () => {
    mocks.recordConsent.mockResolvedValue(consent());
    await open360();
    const card = await screen.findByTestId("crm-v2-consent");
    await waitFor(() => expect(within(card).getByRole("button", { name: "Record consent" })).toBeTruthy());
    const before = mocks.consent.mock.calls.length;
    fireEvent.click(within(card).getByRole("button", { name: "Record consent" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Opted out" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "WhatsApp" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "SMS" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Offers and new collections" }));
    fireEvent.change(within(dialog).getByLabelText("How the customer told us"), { target: { value: "phone_call" } });
    fireEvent.change(within(dialog).getByLabelText("Note (optional)"), { target: { value: "  Asked to stop  " } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Save consent" })); });
    expect(mocks.recordConsent).toHaveBeenCalledWith({
      clientCode: "MKC-000123", channels: ["whatsapp", "sms"], purposes: ["offers"], status: "opted_out", method: "phone_call", effectiveAt: null, note: "Asked to stop",
    });
    await waitFor(() => expect(mocks.consent.mock.calls.length).toBeGreaterThan(before));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not send a decision without a channel, nor Other without a note", async () => {
    await open360();
    const card = await screen.findByTestId("crm-v2-consent");
    await waitFor(() => expect(within(card).getByRole("button", { name: "Record consent" })).toBeTruthy());
    fireEvent.click(within(card).getByRole("button", { name: "Record consent" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Agreed" }));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Save consent" })); });
    expect(within(dialog).getByText("Choose at least one channel.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Email" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Exhibitions and events" }));
    fireEvent.change(within(dialog).getByLabelText("How the customer told us"), { target: { value: "other" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Save consent" })); });
    expect(within(dialog).getByText("Say how the customer told us.")).toBeTruthy();
    expect(mocks.recordConsent).not.toHaveBeenCalled();
  });

  it("lists the history, one line per saved decision", async () => {
    await open360();
    const card = await screen.findByTestId("crm-v2-consent");
    await waitFor(() => expect(within(card).getByRole("button", { name: "History (3)" })).toBeTruthy());
    fireEvent.click(within(card).getByRole("button", { name: "History (3)" }));
    const list = await screen.findByTestId("crm-v2-consent-history");
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    const [latest, first] = within(list).getAllByRole("listitem");
    expect(latest!.textContent).toContain("Opted out of WhatsApp for Offers");
    expect(latest!.textContent).toContain("Asked to stop offers");
    expect(first!.textContent).toContain("Agreed to WhatsApp and SMS for Greetings");
    expect(groupConsentHistory([])).toEqual([]);
  });
});
