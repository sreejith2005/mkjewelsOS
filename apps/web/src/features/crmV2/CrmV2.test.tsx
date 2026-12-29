// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  access: { permissions: {} as Record<string, boolean> },
  find: vi.fn(), client360: vi.fn(), timeline: vi.fn(), persona: vi.fn(),
  tab: vi.fn(), family: vi.fn(), createFollowUp: vi.fn(), closeFollowUp: vi.fn(), addRemark: vi.fn(), withdrawRemark: vi.fn(), workspace: vi.fn(),
  consent: vi.fn(), recordConsent: vi.fn(), clients: vi.fn(),
  lookup: vi.fn(), activity: vi.fn(), register: vi.fn(), queue: vi.fn(), list: vi.fn(), listFilters: vi.fn(), shifted: vi.fn(), availability: vi.fn(), dashboard: vi.fn(), drill: vi.fn(), walkins: vi.fn(), extras: vi.fn(async (): Promise<Record<string, unknown>> => ({})),
}));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));
vi.mock("@jewelos/data/customers/crmV2", () => ({
  CRM_V2_TIMELINE_PAGE_SIZE: 40,
  findCrmV2ByPhone: mocks.find,
  loadCrmV2Client360: mocks.client360,
  loadCrmV2Timeline: mocks.timeline, loadCrmClientPersona: mocks.persona,
  isCrmV2Merged: (value: object) => "merged_into" in value,
  CRM_V2_TAB_PAGE_SIZE: 30,
  loadCrmV2Tab: mocks.tab, loadCrmV2Family: mocks.family,
  createCrmV2FollowUp: mocks.createFollowUp, closeCrmV2FollowUp: mocks.closeFollowUp,
  addCrmV2Remark: mocks.addRemark, withdrawCrmV2Remark: mocks.withdrawRemark,
  loadCrmV2Consent: mocks.consent, recordCrmV2Consent: mocks.recordConsent, loadCrmV2Clients: mocks.clients, lookupCrmV2Walkin: mocks.lookup, dialCrmV2Clients: vi.fn(), loadCrmV2Activity: mocks.activity,
}));
vi.mock("@/features/crm/api", () => ({
  loadCrmWorkspace: mocks.workspace, registerCrmWalkin: mocks.register, loadCrmQueue: mocks.queue, requestKey: () => "key", CRM_PAGE_SIZE: 25, loadCrmDashboard: mocks.dashboard, loadCrmDashboardDrill: mocks.drill, loadCrmWalkinList: mocks.walkins, loadCrmVisitExtras: mocks.extras,
  loadCrmPurchaseShifted: mocks.shifted, loadCrmAvailability: mocks.availability,
}));
vi.mock("@/features/customers/api", async (importOriginal) => ({
  ...await importOriginal<object>(), loadCustomerList: mocks.list, loadCustomerListFilters: mocks.listFilters,
}));

import { CrmWorkspacePage } from "@/pages/CrmWorkspacePage";
import { resetCrmWorkspaceCache } from "@/features/crm/CrmShared";
import { resetCrmV2ActivityRecords } from "./CrmV2ActivityDetail";
import type { ClientPersona } from "@jewelos/core/clientPersona";
import { periodRange, shiftDay, withEvents } from "./Client360Timeline";
import { journeyDays } from "./Client360";
import { groupConsentHistory } from "./Client360Consent";

const c360 = {
  client: {
    id: "c1", client_code: "MKV-000123", name: "Asha Mehta", phones: [{ phone: "919820053101", kind: "primary" }],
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
const listRow = {
  client_id: "c9", client_code: "MKV-100021", primary_name: "Asha Mehta", primary_phone: "919820053101", segment: "buyer", tags: [], lifecycle_stage: "active",
  city: "Mumbai", place: null, franchise: "Mumbai", first_source: "crm_walkin", first_origin: "Walk-in form", last_contacted_at: null, last_attempt_at: null,
  next_follow_up_at: null, interaction_count: 1, successful_interaction_count: 1, verify_status: null, data_problems: [], data_review: null,
};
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

const workspaceInfo = { today: "2026-12-10", home_branch_id: null, not_bought_from: "2026-09-01", register_branches: [], branches: [], staff: [{ id: "u2", name: "Neha Jaiswal", branch_id: null, role: "crm", department: null }], walkin_form: { purpose: "walkin", configured: false } };

beforeEach(() => {
  resetCrmWorkspaceCache();
  mocks.walkins.mockResolvedValue({ total: 0, rows: [], counts: { all: 0, bought: 0, not_bought: 0, new: 0, repeat: 0, follow_up: 0 }, period: { from: "2026-12-01", to: "2026-12-31" } });
  mocks.queue.mockResolvedValue({ total: 0, rows: [], counts: { unassigned: 0 }, can_manage: false });
  mocks.list.mockResolvedValue({ total: 1, rows: [listRow] });
  mocks.listFilters.mockResolvedValue({ total: 1, segments: { buyer: 1 }, franchises: [], franchise_view: [], cities: [], communities: [], first_sources: [], import: [] });
  mocks.access.permissions = { "crm.view": true, "crm.walkin": true, "crm.version_two": true };
  mocks.tab.mockImplementation((_code: string, tab: string) => Promise.resolve({ tab, ...tabs[tab] }));
  mocks.family.mockResolvedValue({ household: { household_code: "HH-1", members: [
    { client_code: "MKV-000123", name: "Asha Mehta", is_main: false, is_this: true, phone: "919820053101", billing_phone: "919820053102", used_phones: [], visits: 2, last_visit_at: "2026-12-05T07:00:00Z" },
    { client_code: "MKV-000200", name: "Ravi Mehta", is_main: true, is_this: false, phone: "919820053102", visits: 1 }] },
    checks: [{ reason: "shared_phone_check", created_at: "2026-12-05T07:00:00Z", other_code: "MKV-000200", other_name: "Ravi Mehta" }], referred_by: { client_code: "MKV-000200", name: "Ravi Mehta", relation: "Brother" }, referred_by_entries: [], referrals_given: [] });
  mocks.workspace.mockResolvedValue(workspaceInfo);
  resetCrmV2ActivityRecords();
  mocks.activity.mockImplementation((_code: string, interaction: string) => Promise.resolve({
    activity: { interaction_code: interaction, kind: "visit", occurred_at: "2026-12-05T07:00:00Z", date_given: true, channel: "walk_in", direction: "in_person", purpose: "visit",
      outcome: "NO", result: "neutral", successful: true, non_contact_reason: null, notes: "demo", branch: "Bandra", staff: "Neha Jaiswal", attended_by: null, recorded_by: "Riya",
      assigned_by: null, process_name: "Walk-in form", contact_role: null, call: null, products: [{ code: null, category: "Chain Gold", interest: "looked" }], follow_ups: [], appointments: [], parent_interaction_code: null },
    source: { source: "crm_walkin", label: "JewelOS walk-in form", module: "walk_in", reference: "q1", walkin_token: "BAN-001", walkin_registered_at: null, walkin_registered_by: "Riya", fms: null,
      submission: { id: "5c0a1f7e-0000-4000-8000-000000000001", form_name: "Walk-in form", version: 4, current_version: 4, submitted_at: "2026-12-05T07:05:00Z", status: "submitted", submitted_by: "Riya", branch: "Bandra", sections: [] } },
    answers: [
      { key: "category", label: "Product category", type: "select", section: null, value: "chain_gold", options: [{ value: "chain_gold", label: "Chain Gold" }], validation: null, names: {} },
      { key: "budget", label: "Budget", type: "currency", section: null, value: null, options: null, validation: null, names: {} }],
    record: { created_at: "2026-12-05T07:05:00Z", updated_at: "2026-12-05T07:05:00Z", origin: null, archived_at: null },
  }));
  mocks.client360.mockResolvedValue(c360);
  mocks.consent.mockResolvedValue(consent());
  mocks.clients.mockResolvedValue({ total: 0, rows: [] });
  mocks.persona.mockResolvedValue(null);
  mocks.timeline.mockResolvedValue({ timezone: "Asia/Kolkata", total: 2, counts: { all: 2, purchase: 0, visit: 2, call: 0, message: 0, other: 0 },
    entries: [entry("a", "2026-12-05T07:00:00Z"), entry("b", "2026-11-30T07:00:00Z")] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("CRM V2 access", () => {
  it("is its own section, only for people with CRM V2, with its pages in the main menu (2026-12-17)", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    expect(screen.queryByRole("navigation", { name: "CRM V2" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "CRM sections" })).toBeNull();
    expect(await screen.findByRole("heading", { name: "Walk-in" })).toBeTruthy();
    cleanup();
    mocks.access.permissions = { "crm.view": true };
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    expect(screen.getByText("You cannot open CRM V2")).toBeTruthy();
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("has no sidebar of its own in CRM V1 either", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm" search="" />);
    await waitFor(() => expect(mocks.workspace).toHaveBeenCalled());
    expect(screen.queryByRole("navigation", { name: "CRM V1" })).toBeNull();
  });
});

describe("CRM V2 walk-in (migration 0556)", () => {
  const store = { id: "b1", name: "Bandra" };
  const v2Asha = { store: "v2", client_code: "MKV-100021", name: "Asha Mehta", phone: "919820053101", city: "Mumbai", type: "Client", last_contacted_at: null, verify_status: null, franchise: "Mumbai" };
  const ravi = { store: "v2", client_code: "MKV-000200", name: "Ravi Mehta", phone: "919820053102", city: "Mumbai", type: "Probable buyer", last_contacted_at: null, verify_status: null, franchise: "Mumbai" };

  async function open(text: string, branches: unknown[] = [store]) {
    mocks.workspace.mockResolvedValue({ ...workspaceInfo, register_branches: branches, home_branch_id: "b1" });
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    // The search is inside the New Walk-in dialog; without walk-in access the same button only finds people.
    if (branches.length) {
      fireEvent.click((await screen.findAllByRole("button", { name: "New Walk-in" }))[0]!);
      fireEvent.click(screen.getByRole("button", { name: "Search by name or client ID" }));
    } else fireEvent.click((await screen.findAllByRole("button", { name: "Find a client" }))[0]!);
    fireEvent.change(screen.getByLabelText("Mobile number, name or client ID"), { target: { value: text } });
  }

  it("shows at most the people found while typing, each with Add walk-in and Open 360", async () => {
    mocks.lookup.mockResolvedValue({ q: "9820053", people: [v2Asha, ravi] });
    await open("9820053");
    const cards = await screen.findAllByRole("article");
    expect(mocks.lookup).toHaveBeenCalledWith("9820053");
    expect(cards).toHaveLength(2);
    expect(cards[0]!.textContent).toContain("Asha Mehta");
    expect(cards[1]!.textContent).toContain("Probable buyer");
    fireEvent.click(within(cards[0]!).getByRole("button", { name: "Open 360" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKV-100021");
    fireEvent.click(within(cards[1]!).getByRole("button", { name: "Open 360" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKV-000200");
  });

  it("waits for enough of a number or a name", async () => {
    await open("982005");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("adds the walk-in and opens its form inside CRM V2", async () => {
    mocks.lookup.mockResolvedValue({ q: "Ravi", people: [ravi] });
    mocks.register.mockResolvedValue({ result: "registered", repeated_request: false, entry: { id: "0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4a", client_name: "Ravi Mehta", assigned_name: null } });
    await open("Ravi");
    const card = await screen.findByRole("article");
    await act(async () => { fireEvent.click(within(card).getByRole("button", { name: "Add walk-in" })); });
    expect(mocks.register).toHaveBeenCalledWith(expect.objectContaining({ branch_id: "b1", client_name: "Ravi Mehta", phone: "9820053102" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/walk-in/0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4a");
  });

  it("adds a new client from a new number with just a name", async () => {
    mocks.lookup.mockResolvedValue({ q: "9820059999", people: [], phone: "919820059999" });
    mocks.register.mockResolvedValue({ result: "registered", repeated_request: false, entry: { id: "0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4b", client_name: "Nisha Rao", assigned_name: "Riya" } });
    await open("9820059999");
    fireEvent.change(await screen.findByLabelText("Client name"), { target: { value: "Nisha Rao" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add walk-in" })); });
    expect(mocks.register).toHaveBeenCalledWith(expect.objectContaining({ client_name: "Nisha Rao", phone: "9820059999" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/walk-in/0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4b");
  });

  it("asks before a second visit on the same day", async () => {
    mocks.lookup.mockResolvedValue({ q: "Asha", people: [v2Asha] });
    mocks.register.mockResolvedValue({ result: "needs_confirmation", confirmation_key: "k1",
      entries: [{ id: "0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4c", token: "t", branch: "Bandra", client_name: "Asha Mehta", assigned_name: "Riya", status: "pending", registered_at: "2026-12-10T05:00:00Z" }] });
    await open("Asha");
    const card = await screen.findByRole("article");
    await act(async () => { fireEvent.click(within(card).getByRole("button", { name: "Add walk-in" })); });
    expect(await screen.findByText(/already in today's walk-ins/)).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/walk-in/0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4c");
  });

  it("without walk-in access only Open 360 works", async () => {
    mocks.access.permissions = { "crm.view": true, "crm.version_two": true };
    mocks.lookup.mockResolvedValue({ q: "Asha", people: [v2Asha] });
    await open("Asha", []);
    const card = await screen.findByRole("article");
    expect((within(card).getByRole("button", { name: "Add walk-in" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(card).getByRole("button", { name: "Open 360" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("opens the New Walk-in dialer from the page, and only a search for people who may not add walk-ins", async () => {
    mocks.workspace.mockResolvedValue({ ...workspaceInfo, register_branches: [store] });
    const { rerender, unmount } = render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    fireEvent.click((await screen.findAllByRole("button", { name: "New Walk-in" }))[0]!);
    expect(within(screen.getByRole("dialog", { name: "Create New Walk-in" })).getByLabelText("Mobile number")).toBeTruthy();
    // Opening another page closes it; New Walk-in is on the Walk-in and Dashboard headings only (owner 2026-12-17).
    rerender(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKV-000123" search="" />);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryAllByRole("button", { name: "New Walk-in" })).toHaveLength(0);
    unmount();
    mocks.access.permissions = { "crm.view": true, "crm.version_two": true };
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    expect((await screen.findAllByRole("button", { name: "Find a client" })).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "New Walk-in" })).toBeNull();
  });

  it("opens with the number typed in from a Client 360", async () => {
    mocks.lookup.mockResolvedValue({ q: "9820053101", people: [v2Asha] });
    mocks.workspace.mockResolvedValue({ ...workspaceInfo, register_branches: [store] });
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="?q=9820053101" />);
    expect(await screen.findByRole("article")).toBeTruthy();
    expect(mocks.lookup).toHaveBeenCalledWith("9820053101");
  });
});

describe("CRM V2 walk-in tabs and CRM's lists (2026-12-14)", () => {
  const BANDRA = "11111111-1111-4111-8111-111111111111";
  const queued = {
    id: "22222222-2222-4222-8222-222222222222", token: "BAN-001", branch_id: BANDRA, branch: "Bandra", business_day: "2026-12-10", client_name: "Asha", phone: "919820012345",
    client_code: "MKV-100021", is_existing_client: true, assigned_user_id: "u1", assigned_name: "Riya", status: "pending", registered_at: "2026-12-10T05:00:00Z", registered_by: null,
    has_draft: true, draft_version: 1, draft_saved_at: null, completed_at: null, interaction_code: null, cancel_reason: null, origin_interaction_code: null,
  };

  it("has Walk-ins, CRM on duty and Form setup, and opens a queued visit inside CRM V2", async () => {
    mocks.access.permissions = { "crm.view": true, "crm.walkin": true, "crm.version_two": true, "crm.manage_forms": true, "crm.referrals": true, "crm.gift_entries": true };
    mocks.workspace.mockResolvedValue({ ...workspaceInfo, register_branches: [{ id: BANDRA, name: "Bandra" }] });
    mocks.queue.mockResolvedValue({ total: 1, rows: [queued], counts: { unassigned: 0 }, can_manage: false });
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    const views = await screen.findByLabelText("Walk-in views");
    expect(views.textContent).toContain("Walk-ins");
    expect(views.textContent).toContain("CRM on Duty");
    expect(views.textContent).toContain("Form Setup");
    const queue = await screen.findByRole("region", { name: "Today's Walk-ins" });
    fireEvent.click(await within(queue).findByRole("button", { name: "Continue" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/walk-in/22222222-2222-4222-8222-222222222222");
  });

  it("counts Mine, All I can see and Waiting, and each card shows exactly what it counts", async () => {
    mocks.workspace.mockResolvedValue({ ...workspaceInfo, register_branches: [{ id: BANDRA, name: "Bandra" }] });
    const totals: Record<string, number> = { "mine pending": 2, "all pending": 5, "mine completed": 3, "all completed": 9 };
    mocks.queue.mockImplementation(({ scope, status }: { scope: string; status: string }) => Promise.resolve({ total: totals[`${scope} ${status}`], rows: [], counts: { pending: 0, completed: 0, cancelled: 0, unassigned: 0 }, can_manage: false }));
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    const panel = await screen.findByRole("region", { name: "Today's Walk-ins" });
    const card = (name: RegExp) => within(panel).getByRole("button", { name });
    await waitFor(() => expect(card(/^Mine/).textContent).toBe("Mine2"));
    expect([card(/^All I Can See/).textContent, card(/^Waiting/).textContent]).toEqual(["All I Can See5", "Waiting2"]);
    expect(within(panel).getByText("No Walk-ins Found")).toBeTruthy();
    fireEvent.change(within(panel).getByLabelText("Status"), { target: { value: "completed" } });
    await waitFor(() => expect(card(/^Mine/).textContent).toBe("Mine3"));
    expect([card(/^All I Can See/).textContent, card(/^Waiting/).textContent]).toEqual(["All I Can See9", "Waiting2"]);
    fireEvent.click(card(/^All I Can See/));
    await waitFor(() => expect(card(/^Waiting/).textContent).toBe("Waiting5"));
    expect(mocks.queue).toHaveBeenCalledWith(expect.objectContaining({ scope: "all", status: "completed" }), 0);
    fireEvent.click(card(/^Waiting/));
    expect((within(panel).getByLabelText("Status") as HTMLSelectElement).value).toBe("pending");
  });

  it("lists every walk-in of the period with search, status counts, and everything about each visit (0577, 0659)", async () => {
    mocks.workspace.mockResolvedValue({ ...workspaceInfo, register_branches: [{ id: BANDRA, name: "Bandra" }] });
    mocks.queue.mockResolvedValue({ total: 0, rows: [], counts: { pending: 0, completed: 0, cancelled: 0, unassigned: 0 }, can_manage: false });
    const row = { interaction_code: "MKI-000077", client_code: "MKV-100021", client_name: "Asha", phone: "919820012345", occurred_at: "2026-12-10T05:00:00Z",
      branch: "Bandra", crm: "Riya", salesperson: "Neha", status: "Bought", bought: true, not_bought: false, is_new: false, follow_up: true };
    mocks.walkins.mockResolvedValue({ total: 1, rows: [row], counts: { all: 7, bought: 3, not_bought: 4, new: 5, repeat: 2, follow_up: 1 }, period: { from: "2026-12-01", to: "2026-12-31" } });
    mocks.extras.mockResolvedValueOnce({ "MKI-000077": { channel: "walk_in", reason: "PRICING ISSUE", remark: "- REMARK: WANTS CZ SETS", files: [{ field: "upload", url: "https://docs.google.com/document/d/a/edit" }] } });
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    const list = await screen.findByRole("region", { name: "All walk-ins" });
    const chips = within(list).getByRole("group", { name: "Walk-in status" });
    await waitFor(() => expect(within(chips).getByRole("button", { name: /^Repeat Clients/ }).textContent).toBe("Repeat Clients2"));
    const visit = (await within(list).findByText("Asha")).closest("li")!;
    for (const text of ["+91 98200 12345", "MKV-100021", "10 Dec 2026", "Store visit", "MKI-000077", "Bandra", "Riya", "Neha", "Bought", "Follow-up"]) expect(visit.textContent).toContain(text);
    await waitFor(() => expect(visit.textContent).toContain("Reason: Pricing issue"));
    expect(visit.textContent).toContain("Remark: Wants CZ sets");
    expect(within(visit).getByRole("link", { name: "Photo" }).getAttribute("href")).toBe("https://docs.google.com/document/d/a/edit");
    fireEvent.click(within(chips).getByRole("button", { name: /^Not Bought/ }));
    await waitFor(() => expect(mocks.walkins).toHaveBeenLastCalledWith(expect.objectContaining({ status: "not_bought", period: "this_month" }), 0));
    fireEvent.change(within(list).getByLabelText("Search walk-ins"), { target: { value: "  9820 " } });
    await waitFor(() => expect(mocks.walkins).toHaveBeenLastCalledWith(expect.objectContaining({ status: "not_bought", search: "9820" }), 0));
    fireEvent.click(await within(list).findByRole("link", { name: "Asha" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKV-100021");
  });

  it("shows the list when only the counts fail", async () => {
    mocks.workspace.mockResolvedValue({ ...workspaceInfo, register_branches: [{ id: BANDRA, name: "Bandra" }] });
    mocks.queue.mockResolvedValueOnce({ total: 1, rows: [queued], counts: { pending: 1, completed: 0, cancelled: 0, unassigned: 0 }, can_manage: false }).mockRejectedValue(new Error("Down"));
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    expect(await screen.findByRole("button", { name: "Continue" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Mine/ }).textContent).toBe("Mine–");
  });

  it("hides Form setup from people who cannot choose the form", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search="" />);
    const views = await screen.findByLabelText("Walk-in views");
    expect(views.textContent).not.toContain("Form Setup");
  });

  it("adds a Purchase shifted walk-in linked to the earlier visit, at its store", async () => {
    mocks.workspace.mockResolvedValue({ ...workspaceInfo, register_branches: [{ id: "b0", name: "Andheri" }, { id: BANDRA, name: "Bandra" }] });
    mocks.lookup.mockResolvedValue({ q: "9820099999", people: [], phone: "919820099999" });
    mocks.register.mockResolvedValue({ result: "registered", repeated_request: false, entry: { ...queued, client_name: "Leena" } });
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2" search={`?q=9820099999&branch=${BANDRA}&origin=33333333-3333-4333-8333-333333333333`} />);
    expect(await screen.findByText("This walk-in is linked to the earlier Purchase shifted visit.")).toBeTruthy();
    const storeBox = screen.getAllByLabelText("Store").find((item) => !item.textContent?.includes("All my stores")) as HTMLSelectElement;
    expect(storeBox.value).toBe(BANDRA);
    fireEvent.change(await screen.findByLabelText("Client name"), { target: { value: "Leena" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add walk-in" })); });
    expect(mocks.register).toHaveBeenCalledWith(expect.objectContaining({ branch_id: BANDRA, origin_interaction_id: "33333333-3333-4333-8333-333333333333", phone: "9820099999" }));
  });

  it("shows Purchase shifted inside CRM V2 and keeps its store links there", async () => {
    mocks.shifted.mockResolvedValue({ from: "2026-12-01", to: null, total: 0, rows: [], destinations: [{ branch_id: BANDRA, name: "Bandra", count: 2 }] });
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/purchase-shifted" search="" />);
    fireEvent.click(await screen.findByRole("button", { name: /Bandra · 2/ }));
    expect(navigate).toHaveBeenCalledWith(`/crm/v2/purchase-shifted/${BANDRA}`);
  });
});

describe("CRM V2 dashboard (the old CRM's, 2026-12-15)", () => {
  const BANDRA = "11111111-1111-4111-8111-111111111111";
  const visit = { client_code: "MKV-100021", client_name: "Asha Mehta", interaction_code: "MKI-1", occurred_at: "2026-12-10T05:00:00Z", branch: "Bandra", crm: "Riya", salesperson: "Neha", status: "NO" };
  const numbers = {
    period: { from: "2026-12-01", to: "2026-12-10", today: "2026-12-10" },
    totals: { walkins: 20, bought: 8, not_bought: 6, order_placed: 3, order_pickup: 1, repair_placed: 2, repair_pickup: 0, upsale: 1, product_return: 1, unclassified: 0, unique_clients: 18, new_clients: 12, repeat_clients: 6 },
    branches: [{ key: BANDRA, label: "Bandra", walkins: 20, bought: 8, not_bought: 6 }], crms: [{ key: "u1", label: "Riya", walkins: 20, bought: 8, not_bought: 6 }], salespeople: [],
    trend: { by: "day", rows: [{ day: "2026-12-09", walkins: 9, bought: 3, not_bought: 3 }, { day: "2026-12-10", walkins: 11, bought: 5, not_bought: 3 }] }, recent: [visit],
    lifecycle: { open_today: 1, open_total: 4, cohort_clients: 6, cohort_converted: 2, conversion_pct: 33.3, converted_clients: 2, avg_days_to_convert: 5, repeat_buyers: 1, avg_days_between: 30, buckets: { d0to30: 4, d31to60: 0, d61to90: 0, d90plus: 0 }, from: "2026-09-09" },
    options: { branches: [{ id: BANDRA, name: "Bandra" }] },
  };
  beforeEach(() => { mocks.dashboard.mockResolvedValue(numbers); mocks.drill.mockResolvedValue({ total: 1, rows: [visit] }); });

  it("opens on this month with the old CRM's totals, charts, breakdowns and recent visits", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/dashboard" search="" />);
    const totals = await screen.findByRole("list", { name: "Totals" });
    expect(mocks.dashboard).toHaveBeenCalledWith({ period: "this_month" });
    expect(within(totals).getAllByRole("button").map((item) => item.textContent)).toEqual(["Total Walk-ins20", "Bought8", "Not Bought6", "New Clients12", "Order Placed3", "Order Pickup1", "Repair Placed2", "Repair Pickup0", "Upsale1", "Product Return1"]);
    for (const title of ["Walk-ins by day", "Walk-in Status Distribution", "Not Bought clients", "Branch Breakdown", "CRM Breakdown", "Salesperson Breakdown", "Recent Visits"]) expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Order Placed: 3, 15% of walk-ins. Show the list" })).toBeTruthy();
    expect(screen.getByText("Did not buy")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Asha Mehta" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKV-100021");
  });

  it("opens the visits behind a total with the filters on screen", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/dashboard" search="" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Bandra/ }));
    await waitFor(() => expect(mocks.dashboard).toHaveBeenLastCalledWith({ period: "this_month", branches: [BANDRA] }));
    fireEvent.click(within(screen.getByRole("list", { name: "Totals" })).getByRole("button", { name: /^Not Bought/ }));
    expect(within(await screen.findByRole("dialog")).getByRole("heading", { name: "Not Bought" })).toBeTruthy();
    await waitFor(() => expect(mocks.drill).toHaveBeenCalledWith({ period: "this_month", branches: [BANDRA] }, "not_bought", 0));
  });

  it("says when a period has no walk-ins, and keeps the open Not Bought clients", async () => {
    mocks.dashboard.mockResolvedValue({ ...numbers, totals: {}, branches: [], crms: [], recent: [], trend: { by: "day", rows: [] } });
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/dashboard" search="" />);
    expect(await screen.findByText("No walk-ins in this period")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Not Bought clients" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Recent Visits" })).toBeNull();
  });
});

describe("CRM V2 Client database (migration 0556)", () => {
  it("is the Client database list over CRM V2's own customers", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients" search="" />);
    expect(await screen.findByRole("heading", { name: "Client database" })).toBeTruthy();
    await waitFor(() => expect(mocks.list).toHaveBeenCalledWith(expect.anything(), 0, "v2"));
    await waitFor(() => expect(mocks.listFilters).toHaveBeenCalledWith(expect.anything(), "v2"));
    expect(screen.getByPlaceholderText("Find a customer: name, phone or MKV")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Open Asha Mehta" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKV-100021");
  });
});

describe("Client 360", () => {
  it("shows identity, the journey and what is next", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKV-000123" search="" />);
    expect(await screen.findByRole("heading", { name: "Asha Mehta" })).toBeTruthy();
    expect(mocks.client360).toHaveBeenCalledWith("MKV-000123");
    const identity = screen.getByRole("region", { name: "Client" });
    for (const text of ["MKV-000123", "+91 98200 53101", "Verified"]) expect(identity.textContent).toContain(text);
    expect(screen.getByRole("region", { name: "Contact" }).textContent).toContain("Khar, Mumbai, Maharashtra, 400052");
    const journey = screen.getByRole("region", { name: "History with us" });
    for (const text of ["All contacts4", "Branches visited2", "1 (1 open)"]) expect(journey.textContent).toContain(text);
    fireEvent.click(screen.getByRole("button", { name: "Where the data came from" }));
    expect(screen.getByText("Store of the first purchase").nextSibling?.textContent).toBe("Bandra");
    expect(screen.getByText("Original source").nextSibling?.textContent).toBe("Instagram FMS");
    const likes = screen.getByRole("region", { name: "What they like" });
    for (const text of ["Bangles", "Seen 1, bought 1"]) expect(likes.textContent).toContain(text);
    for (const text of ["Andheri", "Liked bangles"]) expect(screen.getByRole("region", { name: "Recent visit" }).textContent).toContain(text);
    for (const text of ["Hot", "Show the new necklace"]) expect(screen.getByRole("region", { name: "Next follow-up" }).textContent).toContain(text);
    fireEvent.click(within(identity).getByRole("button", { name: "Add walk-in" }));
    expect(navigate).toHaveBeenCalledWith("/crm/v2?q=9820053101");
  });

  it("sums up the client for the CRM above every tab, without waiting for it", async () => {
    const answer = (key: string, value: unknown) => ({ key, label: key, type: "select", section: null, value, options: null, validation: null, names: {} });
    const read = mocks.activity.getMockImplementation()!;
    mocks.activity.mockImplementation(async (code: string, interaction: string) => {
      if (interaction === "INT-b") throw new Error("Not now");
      const record = await read(code, interaction);
      return { ...record, answers: [answer("not_bought_reasons", "price_too_high"), answer("beverage", "masala_tea"), answer("engagement_instagram", "yes"), answer("snack", null)] };
    });
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKV-000123" search="" />);
    const card = await screen.findByRole("region", { name: "Client summary" });
    expect(screen.getByTestId("client-tiles")).toBeTruthy();
    await waitFor(() => expect(card.textContent).toContain("Asha has bought once, on 5 Dec 2026."));
    // What the visits say, each in its own place.
    const facts: Record<string, string> = { "Why not bought": "Price too high", "Offer them": "Masala tea", Instagram: "Follows us" };
    for (const [label, value] of Object.entries(facts)) expect((await screen.findByText(label)).nextElementSibling?.textContent).toContain(value);
    expect(screen.getByRole("region", { name: "What they like" }).textContent).toContain("Chain Gold");
    expect(screen.getByRole("region", { name: "Last remark" }).textContent).toContain("demo");
    expect(card.textContent).toContain("Some contacts could not be read");
    fireEvent.click(screen.getByRole("button", { name: /^Timeline/ }));
    expect(screen.getByRole("region", { name: "Client summary" })).toBeTruthy();
  });

  it("keeps the page usable when the client summary cannot be read", async () => {
    mocks.timeline.mockRejectedValueOnce(new Error("Timeline is down"));
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKV-000123" search="" />);
    const card = await screen.findByRole("region", { name: "Client summary" });
    await waitFor(() => expect(card.textContent).toContain("Timeline is down"));
    expect(screen.getByTestId("client-tiles")).toBeTruthy();
  });

  it("opens the customer who absorbed a merged code", async () => {
    mocks.client360.mockResolvedValue({ merged_into: "MKV-000777" });
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKV-000123" search="" />);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKV-000777"));
  });

  it("says when a code is not found", async () => {
    mocks.client360.mockRejectedValue(Object.assign(new Error("Client not found"), { code: "P0002" }));
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKV-000404" search="" />);
    expect(await screen.findByText("Customer not found")).toBeTruthy();
  });

  it("groups the timeline by month, filters on the server, and expands every contact", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKV-000123" search="" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Timeline/ }));
    const journey = await screen.findByRole("region", { name: "Customer journey" });
    await waitFor(() => expect(document.getElementById("entry-INT-b")).toBeTruthy());
    expect(mocks.timeline).toHaveBeenLastCalledWith("MKV-000123", { kind: "all", from: null, to: null, branch: null, order: "newest" }, 0);
    expect(within(journey).getAllByRole("heading", { level: 3 }).map((item) => item.textContent)).toEqual(["December 2026", "November 2026"]);
    expect(document.getElementById("entry-INT-a")!.textContent).toMatch(/^5 Dec/);
    fireEvent.click(within(journey).getByRole("button", { name: "Expand all" }));
    // Each opened entry reads its whole record (0562): the form's questions and answers, and where it came from.
    await waitFor(() => expect(mocks.activity).toHaveBeenCalledTimes(2));
    expect(mocks.activity).toHaveBeenCalledWith("MKV-000123", "INT-a");
    // Only useful facts, in plain words; a question left empty and the record's IDs are not shown.
    const summary = (await within(journey).findAllByLabelText("Summary"))[0]!;
    expect(within(summary).getByText("Remark").nextElementSibling?.textContent).toBe("demo");
    expect(within(summary).getByText("Result").nextElementSibling?.textContent).toBe("Did not buy");
    expect(within(summary).getByText("Looking for").nextElementSibling?.textContent).toBe("Chain Gold");
    for (const gone of ["Not captured", "Budget", "Submission ID", "Activity ID"]) expect(journey.textContent).not.toContain(gone);
    // Every answered question stays one press away.
    const all = within(journey).getAllByText("All form answers (1)")[0]!.closest("details")!;
    expect(all.open).toBe(false);
    expect(within(all).getByText("Product category").nextElementSibling?.textContent).toBe("Chain Gold");
    fireEvent.change(within(journey).getByLabelText("Branch"), { target: { value: "Bandra" } });
    fireEvent.change(within(journey).getByLabelText("Order"), { target: { value: "oldest" } });
    await waitFor(() => expect(mocks.timeline).toHaveBeenLastCalledWith("MKV-000123", { kind: "all", from: null, to: null, branch: "Bandra", order: "oldest" }, 0));
  });
});

const event = (id: string, at: string, over: Partial<ClientPersona["events"][number]> = {}): ClientPersona["events"][number] =>
  ({ id, at, type: "remark", text: `Remark ${id}`, by: "Riya", state: null, due_at: null, kind: null, ...over });
const persona: ClientPersona = {
  facts: { beverage: { label: "Beverage", value: "Masala tea", at: "2026-12-05T07:00:00Z" }, client_category: { label: "Ticket size", value: "5 - 10 Lakh", at: "2026-12-05T07:00:00Z" } },
  birthday: null, anniversary: { month: 11, day: 2, year: null },
  journey: { first_contact_at: "2026-11-30T07:00:00Z", first_source: "Walk-in form", last_contact_at: "2026-12-05T07:00:00Z", last_reached_at: "2026-12-05T07:00:00Z", first_visit_at: "2026-11-30T07:00:00Z",
    last_visit_at: "2026-12-05T07:00:00Z", first_purchase_at: null, last_purchase_at: null, purchases: 0, visits: 2, calls: 0, calls_reached: 0, messages: 0, undated: 0 },
  bought_days: 0, last_came_at: "2026-12-05T07:00:00Z", came_days: 2, stores: [{ name: "Bandra", n: 2 }], staff: [], reasons: [{ name: "Price", n: 2 }],
  times: { n: 2, weekend: 1, morning: 2, afternoon: 0, evening: 0 }, reached: [], categories: [], family: 1, referred_by: null, referrals: 0, do_not_call: false, segment: null,
  events: [event("r1", "2026-12-02T07:00:00Z", { text: "Likes temple designs", state: "important" })],
};

describe("someone without walk-in access", () => {
  it("is told in a few words what to ask for, and can still find a client", async () => {
    mocks.access.permissions = { "crm.view": true };
    const { unmount } = render(<CrmWorkspacePage navigate={navigate} path="/crm/walkins" search="" />);
    expect(await screen.findByText("You cannot add walk-ins yet")).toBeTruthy();
    expect(screen.getByText("Ask an admin to give you walk-in access.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Find a client" })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).not.toMatch(/look people up|needs walk-in access/);
    unmount();
    // Allowed, but with no store of their own.
    mocks.access.permissions = { "crm.view": true, "crm.walkin": true };
    render(<CrmWorkspacePage navigate={navigate} path="/crm/walkins" search="" />);
    expect(await screen.findByText("Ask an admin to set your store.")).toBeTruthy();
  });
});

describe("client persona on the timeline", () => {
  const openTimeline = async (code = "MKV-000123") => {
    render(<CrmWorkspacePage navigate={navigate} path={code.startsWith("MKC-") ? `/crm/clients/${code}` : `/crm/v2/clients/${code}`} search="" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Timeline/ }));
    return screen.findByRole("region", { name: "Customer journey" });
  };

  it("tells who the client is, then shows their remarks between the contacts", async () => {
    mocks.persona.mockResolvedValue(persona);
    const journey = await openTimeline();
    const card = await within(journey).findByRole("region", { name: "Client persona" });
    expect(card.textContent).toContain("Looks, not bought yet");
    // Closed at first: the timeline is what was asked for.
    expect(within(card).queryByText("Beverage & snack")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Show persona" }));
    expect(within(card).getByText("Beverage & snack").nextElementSibling?.textContent).toBe("Masala tea");
    expect(within(card).getByText("Store visits").nextElementSibling?.textContent).toBe("Came 2 times, bought nothing yet");
    expect(within(within(journey).getByRole("region", { name: "Journey" })).getByText("2 visits")).toBeTruthy();
    expect(mocks.persona).toHaveBeenCalledTimes(1);
    const days = () => within(journey).getAllByRole("heading", { level: 3 }).map((item) => item.textContent).filter((text) => /2026/.test(text ?? ""));
    await waitFor(() => expect(days()).toEqual(["December 2026", "November 2026"]));
    expect(within(journey).getByText("Likes temple designs")).toBeTruthy();
    // Only contacts have a kind: the remark goes when one is chosen. The persona stays and is not read again.
    fireEvent.click(within(within(journey).getByRole("group", { name: "Kind of contact" })).getByRole("button", { name: /Store visits/ }));
    await waitFor(() => expect(within(journey).queryByText("Likes temple designs")).toBeNull());
    expect(mocks.persona).toHaveBeenCalledTimes(1);
    fireEvent.click(within(card).getByRole("button", { name: "Hide persona" }));
    expect(within(card).queryByText("Beverage & snack")).toBeNull();
  });

  it("opens without the persona before migration 0569, and says when it cannot be read", async () => {
    let journey = await openTimeline();
    await waitFor(() => expect(document.getElementById("entry-INT-a")).toBeTruthy());
    expect(within(journey).queryByRole("region", { name: "Client persona" })).toBeNull();
    cleanup();
    mocks.persona.mockRejectedValue(new Error("Profile is down"));
    journey = await openTimeline();
    await waitFor(() => expect(journey.textContent).toContain("The client persona could not be read. Profile is down"));
    await waitFor(() => expect(document.getElementById("entry-INT-a")).toBeTruthy());
  });

  it("says what was done in a form or an FMS, and names it under the entry", async () => {
    const base = { timezone: "Asia/Kolkata", total: 2, counts: { all: 2, purchase: 0, visit: 0, call: 0, message: 0, other: 2 } };
    const filled = (id: string, over: Record<string, unknown>) => ({ ...entry(id, "2026-12-05T07:00:00Z"), kind: "other", purpose: "other", channel: "not_recorded", outcome: null, notes: null, result: "neutral", products: [], ...over });
    mocks.timeline.mockResolvedValue({ ...base, entries: [
      filled("f", { source: "app_fms", process_name: "Feedback form", fms: { name: "Feedback FMS", reference: "FB-7", stage: "Call the client" } }), filled("g", { source: "app_form", process_name: "Exhibition enquiry" })] });
    await openTimeline();
    const row = (id: string) => document.getElementById(`entry-INT-${id}`)!.textContent!;
    await waitFor(() => expect(document.getElementById("entry-INT-f")).toBeTruthy());
    expect(row("f")).toContain("Call the client"); expect(row("g")).toContain("Exhibition enquiry");
    for (const gone of ["Feedback FMS", "FB-7", "Not recorded", "Neutral", "Reached"]) expect(row("f") + row("g")).not.toContain(gone);
    fireEvent.click(within(document.getElementById("entry-INT-f")!).getByRole("button", { name: "Call the client" }));
    expect(row("f")).toContain("Feedback FMS · Feedback form · Step: Call the client · FB-7");
  });

  it("puts calls about which nothing was written into one line that opens them", async () => {
    const call = (id: string, at: string, over: Record<string, unknown> = {}) => ({ ...entry(id, at), kind: "call", purpose: "other", channel: "call", outcome: null, notes: null, result: "neutral", products: [], follow_ups: [], appointments: [], staff: "RIYA", ...over });
    mocks.timeline.mockResolvedValue({ timezone: "Asia/Kolkata", total: 4, counts: { all: 4, purchase: 0, visit: 0, call: 4, message: 0, other: 0 }, entries: [
      call("p", "2026-12-06T07:00:00Z"), call("q", "2026-12-05T07:00:00Z", { result: "not_connected", outcome: "Not contacted" }), call("r", "2026-12-04T07:00:00Z", { notes: "Wants earrings" }), call("s", "2026-12-03T07:00:00Z")] });
    const journey = await openTimeline();
    const run = await within(journey).findByRole("button", { name: "2 calls, nothing written down: 1 answered, 1 not" });
    expect(run.closest("li")!.textContent).toContain("5–6 Dec");
    expect(document.getElementById("entry-INT-p")).toBeNull();
    expect(document.getElementById("entry-INT-r")!.textContent).toContain("Wants earrings");
    // One alone is not folded, and nothing is lost: pressing the line shows both.
    expect(document.getElementById("entry-INT-s")).toBeTruthy();
    fireEvent.click(run);
    expect(document.getElementById("entry-INT-p")!.textContent).toContain("Spoke on the phone");
    expect(document.getElementById("entry-INT-q")!.textContent).toContain("Did not answer");
  });

  it("keeps what is older than the loaded contacts for the next page", () => {
    // The fixture's result is a plain string; the rows are whole timeline entries otherwise.
    const entries = [entry("a", "2026-12-05T07:00:00Z"), entry("b", "2026-11-30T07:00:00Z")] as unknown as Parameters<typeof withEvents>[0];
    const events = [event("old", "2026-11-01T07:00:00Z"), event("new", "2026-12-10T07:00:00Z"), event("mid", "2026-12-02T07:00:00Z")];
    const ids = (order: "newest" | "oldest", more: boolean, list = entries) => withEvents(list, events, order, more).map((item) => item.entry?.interaction_id ?? item.event!.id);
    const [a, b] = entries.map((item) => item.interaction_id);
    expect(ids("newest", true)).toEqual(["new", a, "mid", b]);
    expect(ids("newest", false)).toEqual(["new", a, "mid", b, "old"]);
    expect(ids("oldest", false, [...entries].reverse())).toEqual(["old", b, "mid", a, "new"]);
    // Contacts without a date come after everything dated.
    expect(ids("newest", true, [entries[0]!, { ...entries[1]!, date_given: false }])).toEqual(["new", a, "mid", "old", b]);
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
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKV-000123" search="" />);
    await screen.findByRole("heading", { name: "Asha Mehta" });
  }
  /** Closed at the bottom of the page. */
  const openConsent = () => { fireEvent.click(screen.getByRole("button", { name: /^Marketing consent/ })); return screen.findByTestId("crm-v2-consent"); };

  it("does not show a CRM V1 customer, even by address (0566)", async () => {
    render(<CrmWorkspacePage navigate={navigate} path="/crm/v2/clients/MKC-000123" search="" />);
    expect(await screen.findByText("No CRM V2 customer has the ID MKC-000123.")).toBeTruthy();
    expect(mocks.client360).not.toHaveBeenCalled();
  });

  it("opens the Timeline from the recent visit card, not a Client database page", async () => {
    await open360();
    const card = screen.getByText("Recent visit").closest("section")!;
    fireEvent.click(within(card).getByRole("button", { name: /Andheri/ }));
    await waitFor(() => expect(mocks.timeline).toHaveBeenCalled());
    expect(navigate).not.toHaveBeenCalledWith(expect.stringMatching(/^\/crm\/master\/i\//));
  });

  it("keeps purchases and orders apart and marks visits that bought", async () => {
    await open360();
    fireEvent.click(screen.getByRole("button", { name: /^Visits/ }));
    const workspace = screen.getByRole("region", { name: "Client views" });
    await waitFor(() => expect(within(workspace).getByText("Looked only")).toBeTruthy());
    expect(within(workspace).getByText("Bought")).toBeTruthy();
    expect(within(workspace).getAllByText("Did not buy")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /^Purchases/ }));
    const purchases = await screen.findByRole("heading", { name: /^Purchases/ });
    expect(purchases.textContent).toContain("1");
    expect(await screen.findByText("Bought: Bangles, Tag GB-1")).toBeTruthy();
    expect(screen.getByText("Ordered: Ring")).toBeTruthy();
    expect(mocks.tab).toHaveBeenCalledWith("MKV-000123", "orders");
  });

  it("shows enquiries with their stage and the family with who referred them", async () => {
    await open360();
    fireEvent.click(screen.getByRole("button", { name: "Enquiries" }));
    expect(await screen.findByText(/Stage: Call back/)).toBeTruthy();
    expect(screen.getByText(/Next: Visit/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Family & referrals" }));
    const me = (await screen.findByText("This customer")).closest("li")!;
    expect(me.textContent).toContain("Asha Mehta");
    expect(me.textContent).toContain("Billing mobile");
    expect(me.textContent).toContain("Visits2");
    expect(screen.getByRole("region", { name: "Needs a check" }).textContent).toContain("Shares a mobile number with Ravi Mehta");
    expect(screen.getByText("· Brother")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Ravi Mehta" })[0]!);
    expect(navigate).toHaveBeenCalledWith("/crm/v2/clients/MKV-000200");
  });

  it("creates a follow-up for someone else and reads the tab again", async () => {
    mocks.createFollowUp.mockResolvedValue({ code: "MKFU-2" });
    await open360();
    fireEvent.click(screen.getByRole("button", { name: /^Follow-ups/ }));
    await screen.findByText("Show bridal set");
    const before = mocks.tab.mock.calls.filter((call) => call[1] === "follow_ups").length;
    fireEvent.click(within(screen.getByRole("region", { name: "Client views" })).getByRole("button", { name: "Create follow-up" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Kind"), { target: { value: "call_later" } });
    fireEvent.change(within(dialog).getByLabelText("Date"), { target: { value: "2030-12-12" } });
    fireEvent.change(within(dialog).getByLabelText("Time"), { target: { value: "16:30" } });
    fireEvent.change(within(dialog).getByLabelText("What is it for"), { target: { value: "Share the ring sketch" } });
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "Neha Jaiswal" })).toBeTruthy());
    fireEvent.change(within(dialog).getByLabelText("Who follows up"), { target: { value: "u2" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Save follow-up" })); });
    expect(mocks.createFollowUp).toHaveBeenCalledWith({ clientCode: "MKV-000123", kind: "call_later", dueAt: "2030-12-12T11:00:00.000Z", reason: "Share the ring sketch", assignedTo: "u2" });
    await waitFor(() => expect(mocks.tab.mock.calls.filter((call) => call[1] === "follow_ups").length).toBeGreaterThan(before));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not send a follow-up without a reason", async () => {
    await open360();
    fireEvent.click(within(screen.getByRole("region", { name: "Client" })).getByRole("button", { name: "Create follow-up" }));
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
    expect(mocks.addRemark).toHaveBeenCalledWith("MKV-000123", "Likes antique finish", true);
    await act(async () => { fireEvent.click(within(screen.getByTestId("crm-v2-remarks")).getByRole("button", { name: "Withdraw" })); });
    expect(mocks.withdrawRemark).toHaveBeenCalledWith("r1");
  });

  it("shows marketing consent per channel and kind of message, Not asked by default", async () => {
    mocks.consent.mockResolvedValue(consent({ agreed: ["whatsapp.greetings", "sms.greetings"], optedOut: ["whatsapp.offers"] }));
    await open360();
    const card = await openConsent();
    await waitFor(() => expect(within(card).getByRole("table")).toBeTruthy());
    expect(within(card).getByText(/WhatsApp Offers: Opted out on/)).toBeTruthy();
    expect(within(card).getByText(/WhatsApp Greetings: Agreed on/)).toBeTruthy();
    expect(within(card).getByText("Email Events: Not asked")).toBeTruthy();
    expect(card.textContent).not.toContain("do not contact list");
  });

  it("warns when the customer is on the do not contact list", async () => {
    mocks.consent.mockResolvedValue(consent({ doNotContact: true, agreed: ["whatsapp.offers"] }));
    await open360();
    const card = await openConsent();
    await waitFor(() => expect(card.textContent).toContain("On the do not contact list: no marketing on any channel"));
  });

  it("records a decision for the chosen channels and kinds of message, then reads again", async () => {
    mocks.recordConsent.mockResolvedValue(consent());
    await open360();
    const card = await openConsent();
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
      clientCode: "MKV-000123", channels: ["whatsapp", "sms"], purposes: ["offers"], status: "opted_out", method: "phone_call", effectiveAt: null, note: "Asked to stop",
    });
    await waitFor(() => expect(mocks.consent.mock.calls.length).toBeGreaterThan(before));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not send a decision without a channel, nor Other without a note", async () => {
    await open360();
    const card = await openConsent();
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
    const card = await openConsent();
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
