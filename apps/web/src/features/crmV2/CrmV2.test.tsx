// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  access: { permissions: {} as Record<string, boolean> },
  find: vi.fn(), client360: vi.fn(), timeline: vi.fn(),
}));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));
vi.mock("@jewelos/data/customers/crmV2", () => ({
  CRM_V2_TIMELINE_PAGE_SIZE: 40,
  findCrmV2ByPhone: mocks.find,
  loadCrmV2Client360: mocks.client360,
  loadCrmV2Timeline: mocks.timeline,
  isCrmV2Merged: (value: object) => "merged_into" in value,
}));

import { CrmWorkspacePage } from "@/pages/CrmWorkspacePage";
import { periodRange, shiftDay } from "./Client360Timeline";
import { journeyDays } from "./Client360";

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
beforeEach(() => {
  mocks.access.permissions = { "crm.view": true, "crm.walkin": true, "crm.version_two": true };
  mocks.client360.mockResolvedValue(c360);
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
