// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formatPhone } from "@jewelos/core";
import type { CustomerClientPage, CustomerInteractionPage, CustomerTimelineEntry, CustomerTimelinePage } from "./api";

const mocks = vi.hoisted(() => ({ clientPage: vi.fn(), interactionPage: vi.fn(), timeline: vi.fn(), wide: true }));
vi.mock("./api", () => ({ loadCustomerClientPage: mocks.clientPage, loadCustomerInteractionPage: mocks.interactionPage, loadCustomerTimelinePage: mocks.timeline, CUSTOMER_TIMELINE_PAGE_SIZE: 50, loadCustomerMerges: () => Promise.resolve([]), loadCustomerViewPrefs: () => Promise.resolve({}), saveCustomerViewPrefs: (prefs: unknown) => Promise.resolve(prefs), loadCustomerSourcesSummary: () => Promise.resolve([]),
  loadCustomerFamilyLinks: () => Promise.resolve({ can_edit: false, links: [] }),
  loadCustomerRelationships: () => Promise.resolve({
    client_code: "MKC-100001", household_code: "MKF-100001", can_edit: false,
    members: [{ client_code: "MKC-100001", name: "Asha Jain", self: true, main: true, phone: null, segment: "lead", status: "self", evidence: [] },
      { client_code: "MKC-100002", name: "Ayush Jain", self: false, main: false, phone: null, segment: "lead", status: "imported", evidence: [] }],
    counts: { total: 2, others: 1, confirmed: 0, imported: 1, possible: 0, archived_hidden: 0 }, possible: [], family_ids: [],
    referred_by: [{ client_code: "MKC-100009", name: "Kiran Rao", current: true, evidence: [] }], referred: [], history: [] }) }));
vi.mock("@/lib/useMediaQuery", () => ({ useMediaQuery: () => mocks.wide }));

import { CustomerInteractionView } from "./CustomerInteractionView";
import { CustomerProfileView, TimelineEntry } from "./CustomerProfileView";
import { resetCrmSessionState } from "./crmSessionReset";

const answer = (field_key: string, label: string, value: string, is_current = true, has_column = true) =>
  ({ field_key, label, value, source: "runo", source_label: "Runo calling", observed_at: "2026-11-02T11:00:00Z", is_current, needs_review: false, has_column });
const client: CustomerClientPage = {
  client: { id: "c1", client_code: "MKC-100001", referral_code: "MKREF-100001", primary_name: "Asha Jain", city: "Mumbai", segment: "lead", lifecycle_stage: "engaged",
    first_seen_at: "2026-11-01T04:30:00Z", first_source: "runo", last_contacted_at: null, last_attempt_at: "2026-11-01T04:30:00Z", interaction_count: 2, successful_interaction_count: 1, do_not_call: false },
  family: { household_code: "MKF-100001", main_client_id: "c1", members: [{ client_id: "c1", client_code: "MKC-100001", name: "Asha Jain" }, { client_id: "c2", client_code: "MKC-100002", name: "Ayush Jain" }] },
  phones: [{ phone: "919820008001", kind: "primary" }, { phone: "919820008002", kind: "billing" }],
  names: [{ name: "Asha Jain", source: "runo", last_seen_at: "2026-11-02T11:00:00Z" }, { name: "Asha", source: "runo", last_seen_at: "2026-11-01T04:30:00Z" }],
  identifiers: [{ type: "runo_customer_id", value: "RUNO-77" }], referred_by: { client_id: "c9", client_code: "MKC-100009", name: "Kiran Rao" }, field_sources: {}, needs_review_count: 0,
  answers: [answer("city", "City", "Mumbai"), answer("city", "City", "Thane", false), answer("dob", "Date of birth", "--04-12"), answer("instagram_status", "Instagram Status", "Calendar", true, false)],
  follow_ups: [{ code: "MKFU-100002", kind: "hot", due_at: "2026-11-06T00:00:00Z", status: "pending", reason: null, assigned_to: "Priya Nair", origin_interaction_code: "MKI-1000002", closed_at: null, closed_by_interaction_code: null }],
  appointments: [{ code: "MKA-100001", type: "store", scheduled_at: "2026-11-08T11:30:00Z", status: "booked", branch: "MK Bandra", origin_interaction_code: "MKI-1000002", visit_interaction_code: null }],
  products: [{ code: "MK-NK-1015", category: "Necklace", interest: "interested", interaction_code: "MKI-1000002", occurred_at: "2026-11-02T11:00:00Z" }],
  sheet_rows: [{ source: "runo", label: "Runo live interactions", rows: 2 }], archived: false, archive_reason: null,
};
const entry: CustomerTimelineEntry = { interaction_id: "i2", interaction_code: "MKI-1000002", occurred_at: "2026-11-02T11:00:00Z", channel: "call", direction: "outbound", purpose: "other",
  outcome: "Invited to Store", result: "positive", successful: true, non_contact_reason: null, notes: "Wants a bridal set", source: "runo", staff: "Priya Nair", attended_by: "Rahul", branch: "MK Bandra",
  products: [], follow_ups: [{ code: "MKFU-100002", kind: "hot", due_at: "2026-11-06T00:00:00Z", status: "pending" }], appointments: [] };
const timelinePage = (entries: CustomerTimelineEntry[], total = entries.length, undated = 0): CustomerTimelinePage =>
  ({ total, undated, counts: { all: total, purchase: 0, visit: 0, call: total, message: 0, other: 0 }, entries });
const interaction: CustomerInteractionPage = {
  interaction: { interaction_id: "i2", interaction_code: "MKI-1000002", occurred_at: "2026-11-02T11:00:00Z", channel: "call", direction: "outbound", purpose: "other", outcome: "Invited to Store",
    result: "positive", successful: true, non_contact_reason: null, notes: "Wants a bridal set before December", source: "runo", source_label: "Runo calling", staff: "Priya Nair", staff_as_written: "Priya",
    assigned_by: null, attended_by: "Rahul", branch: "MK Bandra", store_as_written: "MK Bandra", contact_role: "Buyer", customer_type_stated: "New", process_name: null, fms_stage: null, external_ref: "p-2",
    created_at: "2026-11-02T11:05:00Z", updated_at: "2026-11-02T11:05:00Z", archived: false, archive_reason: null },
  client: { client_id: "c1", client_code: "MKC-100001", name: "Asha Jain", phone: "919820008001", city: "Mumbai" },
  products: [{ code: "MK-NK-1015", category: "Necklace", interest: "interested" }],
  follow_ups_created: [{ code: "MKFU-100002", kind: "hot", due_at: "2026-11-06T00:00:00Z", status: "pending", reason: null, assigned_to: "Priya Nair", closed_by_interaction_code: null }],
  follow_ups_closed: [{ code: "MKFU-100001", kind: "retry", due_at: "2026-11-02T04:30:00Z", origin_interaction_code: "MKI-1000001" }],
  appointments_created: [{ code: "MKA-100001", type: "store", scheduled_at: "2026-11-08T11:30:00Z", status: "booked", branch: "MK Bandra" }], appointments_completed: [],
  answers: [{ label: "City", value: "Mumbai" }],
  sheet_row: { source: "runo", label: "Runo live interactions", sheet_row: 3, status: "applied", first_seen_at: "2026-11-02T11:05:00Z", changed_at: "2026-11-02T11:05:00Z",
    columns: [{ header: "callId", value: "p-2", in_sheet: true }, { header: "Notes", value: "Wants a bridal set before December", in_sheet: true }, { header: "Email", value: null, in_sheet: true }, { header: "Old Column", value: "kept", in_sheet: false }] },
};
const handlers = () => ({ onBack: vi.fn(), onOpenClient: vi.fn(), onOpenInteraction: vi.fn() });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((yes) => { resolve = yes; }); return { promise, resolve }; }

beforeEach(() => {
  resetCrmSessionState();
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-07T06:00:00Z"));
  mocks.wide = true; mocks.clientPage.mockResolvedValue(client); mocks.timeline.mockResolvedValue(timelinePage([entry])); mocks.interactionPage.mockResolvedValue(interaction);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.useRealTimers(); });

it("shows every detail of a customer on one page, with what matters first", async () => {
  render(<CustomerProfileView clientCode="MKC-100001" {...handlers()} />);
  expect(await screen.findByRole("heading", { name: "Asha Jain" })).toBeTruthy();
  expect(mocks.clientPage).toHaveBeenCalledWith("MKC-100001");
  for (const text of ["12 April"]) expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getAllByText("MKF-100001").length).toBeGreaterThan(0);
  expect(screen.getByText(formatPhone("919820008002"))).toBeTruthy();
  expect(screen.getByText("Billing phone")).toBeTruthy();
  // Earlier values stay folded until asked for.
  expect(screen.queryByText("Thane")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "1 earlier value" }));
  expect(screen.getByText("Thane")).toBeTruthy();
  // Every filled section is open (owner 2026-12-12): identifiers, answers without a group of their own, and provenance.
  for (const text of ["MKREF-100001", "RUNO-77", "Calendar", "2 rows"]) expect(screen.getByText(text)).toBeTruthy();
  // Empty fields are one press away, per section or for the whole page.
  expect(screen.queryByText("Occupation")).toBeNull();
  fireEvent.click(screen.getAllByRole("button", { name: /Show \d+ empty fields/ })[0]!);
  expect(screen.getByText("Occupation")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show empty fields" }));
  expect(screen.getByRole("button", { name: "Hide empty fields", pressed: true })).toBeTruthy();
  expect(screen.getByRole("link", { name: /Call/ }).getAttribute("href")).toBe("tel:+919820008001");
  // The latest contacts are on the Overview; the whole Timeline is its own tab.
  expect(await screen.findByText("Wants a bridal set")).toBeTruthy();
  expect(mocks.timeline).toHaveBeenCalledTimes(1);
  expect(mocks.timeline).toHaveBeenCalledWith("c1", "all", 0, "latest");
  fireEvent.click(screen.getByRole("tab", { name: /Activity/ }));
  fireEvent.click(await screen.findByRole("button", { name: "More" }));
  expect(screen.getByText(/Led to: Hot follow-up on/)).toBeTruthy();
  // Switching tabs reuses the Timeline already read.
  expect(mocks.timeline).toHaveBeenCalledTimes(1);
});

it("puts overdue follow-ups first and the next appointment on top, without changing their status", async () => {
  mocks.clientPage.mockResolvedValue({ ...client, follow_ups: [
    ...client.follow_ups,
    { code: "MKFU-100003", kind: "cold", due_at: "2026-11-20T00:00:00Z", status: "pending", reason: "After Diwali", assigned_to: null, origin_interaction_code: null, closed_at: null, closed_by_interaction_code: null },
    { code: "MKFU-100001", kind: "retry", due_at: "2026-10-01T00:00:00Z", status: "done", reason: null, assigned_to: null, origin_interaction_code: null, closed_at: "2026-10-02T00:00:00Z", closed_by_interaction_code: "MKI-1000002" },
  ] });
  render(<CustomerProfileView clientCode="MKC-100001" {...handlers()} />);
  const panel = within((await screen.findByRole("heading", { name: /^Follow-ups/ })).closest("section") as HTMLElement);
  const overdue = within(panel.getByRole("region", { name: "Overdue" }));
  expect(overdue.getByText("Hot follow-up")).toBeTruthy();
  expect(overdue.getByText("Pending · Overdue")).toBeTruthy();
  expect(within(panel.getByRole("region", { name: "Upcoming" })).getByText("Cold follow-up")).toBeTruthy();
  // Completed history is folded.
  expect(panel.queryByText("Try again")).toBeNull();
  fireEvent.click(panel.getByRole("button", { name: /Completed/ }));
  expect(panel.getByText("Try again")).toBeTruthy();
  expect(screen.getByText("Next: Store appointment")).toBeTruthy();
  expect(screen.getByText("1 overdue")).toBeTruthy();
});

it("opens an interaction, a family member and the referrer from the customer page, and goes back", async () => {
  const on = handlers();
  render(<CustomerProfileView backLabel="Review duplicates" clientCode="MKC-100001" {...on} />);
  fireEvent.click(await screen.findByRole("button", { name: "Ayush Jain" }));
  fireEvent.click(screen.getByRole("button", { name: "Kiran Rao" }));
  expect(on.onOpenClient.mock.calls).toEqual([["MKC-100002"], ["MKC-100009"]]);
  fireEvent.click(await screen.findByRole("button", { name: "Open interaction MKI-1000002" }));
  expect(on.onOpenInteraction).toHaveBeenCalledWith("MKI-1000002");
  fireEvent.click(screen.getByRole("button", { name: "Back to Review duplicates" }));
  expect(on.onBack).toHaveBeenCalled();
});

it("splits the page into Overview and Activity, and remembers the tab for this customer", async () => {
  const first = render(<CustomerProfileView clientCode="MKC-100001" {...handlers()} />);
  await screen.findByRole("heading", { name: "Asha Jain" });
  expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.click(screen.getByRole("tab", { name: "Activity (2)" }));
  expect(await screen.findByRole("region", { name: "November 2026" })).toBeTruthy();
  first.unmount();
  render(<CustomerProfileView clientCode="MKC-100001" {...handlers()} />);
  await screen.findByRole("heading", { name: "Asha Jain" });
  expect(screen.getByRole("tab", { name: "Activity (2)" }).getAttribute("aria-selected")).toBe("true");
  // Back from an interaction: the Timeline read moments ago is shown again, not read again.
  expect(mocks.timeline).toHaveBeenCalledTimes(1);
});

it("loads older interactions on request", async () => {
  mocks.timeline.mockResolvedValueOnce(timelinePage(Array.from({ length: 50 }, (_, index) => ({ ...entry, interaction_id: `i${index}`, interaction_code: `MKI-10000${String(index).padStart(2, "0")}` })), 51));
  mocks.timeline.mockResolvedValueOnce(timelinePage([{ ...entry, interaction_id: "old", interaction_code: "MKI-999" }], 51));
  render(<CustomerProfileView clientCode="MKC-100001" {...handlers()} />);
  fireEvent.click(await screen.findByRole("tab", { name: /Activity/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Show older" }));
  expect(await screen.findByRole("button", { name: "Open interaction MKI-999" })).toBeTruthy();
  expect(mocks.timeline).toHaveBeenLastCalledWith("c1", "all", 50, "latest");
  expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
}, 20_000);

it("never adds an older page to another kind's Timeline", async () => {
  const full = timelinePage(Array.from({ length: 50 }, (_, index) => ({ ...entry, interaction_id: `i${index}`, interaction_code: `MKI-10000${String(index).padStart(2, "0")}` })), 60);
  const older = deferred<ReturnType<typeof timelinePage>>();
  mocks.timeline.mockResolvedValueOnce({ ...full, counts: { ...full.counts, purchase: 1 } });
  mocks.timeline.mockReturnValueOnce(older.promise);
  mocks.timeline.mockResolvedValueOnce({ total: 1, undated: 0, counts: { ...full.counts, purchase: 1 }, entries: [{ ...entry, interaction_id: "p1", interaction_code: "MKI-5000001", kind: "purchase" as const }] });
  render(<CustomerProfileView clientCode="MKC-100001" {...handlers()} />);
  fireEvent.click(await screen.findByRole("tab", { name: /Activity/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Show older" }));
  // While the older page is on its way, the person switches to Purchases.
  fireEvent.click(screen.getByRole("button", { name: /^Purchases/ }));
  expect(await screen.findByRole("button", { name: "Open interaction MKI-5000001" })).toBeTruthy();
  await act(async () => older.resolve(timelinePage([{ ...entry, interaction_id: "late", interaction_code: "MKI-LATE" }], 60)));
  expect(screen.queryByRole("button", { name: "Open interaction MKI-LATE" })).toBeNull();
  expect(screen.getByRole("button", { name: "Open interaction MKI-5000001" })).toBeTruthy();
}, 20_000);

it("says so when a customer cannot be opened, with a retry and the way back", async () => {
  mocks.clientPage.mockRejectedValueOnce(new Error("Client not found"));
  render(<CustomerProfileView clientCode="MKC-1" {...handlers()} />);
  expect(await screen.findByText("Client not found")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Back to Client database" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("heading", { name: "Asha Jain" })).toBeTruthy();
});

it("keeps a do-not-contact customer's restriction above the contact buttons", async () => {
  mocks.clientPage.mockResolvedValue({ ...client, archived: true, archive_reason: "do_not_contact" });
  render(<CustomerProfileView clientCode="MKC-100001" {...handlers()} />);
  expect(await screen.findByText(/Do not contact this customer/)).toBeTruthy();
});

it("shows every detail of an interaction and its whole sheet row", async () => {
  const on = handlers();
  render(<CustomerInteractionView interactionCode="MKI-1000002" {...on} />);
  expect(await screen.findByRole("heading", { name: "Phone call with Asha Jain" })).toBeTruthy();
  expect(mocks.interactionPage).toHaveBeenCalledWith("MKI-1000002");
  const what = within(screen.getByText("What happened").closest("section") as HTMLElement);
  for (const text of ["Invited to Store", "Priya Nair", "Rahul", "MK Bandra", "Buyer", "We contacted the customer"]) expect(what.getByText(text)).toBeTruthy();
  expect(within(screen.getByText("Remark").closest("section") as HTMLElement).getByText("Wants a bridal set before December")).toBeTruthy();
  expect(screen.getByText(/Created: Hot follow-up, due/)).toBeTruthy();
  expect(screen.getByText(/Closed: Try again that was due/)).toBeTruthy();
  expect(screen.getByText(/Booked: Store appointment/)).toBeTruthy();
  const sheet = within(screen.getByText("Sheet row").closest("section") as HTMLElement);
  expect(sheet.getByText(/Runo live interactions, row 3/)).toBeTruthy();
  expect(sheet.getByText("callId")).toBeTruthy();
  expect(sheet.getByText("Old Column (no longer in the sheet)")).toBeTruthy();
  expect(sheet.queryByText("Email")).toBeNull();
  fireEvent.click(sheet.getByRole("button", { name: "Show 1 empty columns" }));
  expect(sheet.getByText("Email")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "MKI-1000001" }));
  expect(on.onOpenInteraction).toHaveBeenCalledWith("MKI-1000001");
  fireEvent.click(screen.getByRole("button", { name: "Open customer" }));
  expect(on.onOpenClient).toHaveBeenCalledWith("MKC-100001");
  // Opened directly: Back goes to its customer.
  fireEvent.click(screen.getByRole("button", { name: "Back to MKC-100001" }));
  expect(on.onBack).toHaveBeenCalledWith("/crm/master/c/MKC-100001");
});

it("shows a Runo call's call log and interaction form as one timeline entry", () => {
  render(<TimelineEntry entry={{ ...entry, has_interaction_form: true, sheets: ["Runo interactions (LIVE RUNO 26-11-2026)", "Runo call log (LIVE RUNO 26-11-2026)"],
    call: { duration_seconds: 95, type: "Outgoing", tag: "Connected" } }} onOpen={() => undefined} />);
  expect(screen.getByText(/Call log \+ interaction form · Outgoing · 1 min 35 s · Connected/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  expect(screen.getByText("Call log + interaction form")).toBeTruthy();
  expect(screen.getByText(/In 2 sheets:/)).toBeTruthy();
});

it("keeps contacts whose sheet gave no date apart, at the end, marks purchases as milestones, and filters by kind", async () => {
  const sale = { ...entry, interaction_id: "s1", interaction_code: "MKI-2000001", occurred_at: "2026-10-04T18:30:00Z", kind: "purchase" as const, channel: "software", purpose: "purchase",
    outcome: null, notes: null, follow_ups: [], products: [{ code: "T123", category: "DIAMOND RING", interest: "bought" }], source_label: "Sales register" };
  const old = { ...entry, interaction_id: "u1", interaction_code: "MKI-3000001", occurred_at: "2026-12-01T03:30:00Z", date_given: false, notes: null, follow_ups: [] };
  mocks.timeline.mockResolvedValueOnce({ total: 3, undated: 1, counts: { all: 3, purchase: 1, visit: 0, call: 2, message: 0, other: 0 }, entries: [{ ...entry, kind: "call" as const }, sale, old] });
  mocks.timeline.mockResolvedValueOnce({ total: 1, undated: 0, counts: { all: 3, purchase: 1, visit: 0, call: 2, message: 0, other: 0 }, entries: [sale] });
  render(<CustomerProfileView clientCode="MKC-100001" {...handlers()} />);
  fireEvent.click(await screen.findByRole("tab", { name: /Activity/ }));
  expect(await screen.findByRole("region", { name: "November 2026" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "October 2026" })).toBeTruthy();
  const undated = within(screen.getByRole("region", { name: "Date not given in the sheet" }));
  expect(undated.getByText(/No date \(sheet read/)).toBeTruthy();
  expect(screen.getByText("Bought: DIAMOND RING, Tag T123")).toBeTruthy();
  expect(screen.getByText("From: Sales register")).toBeTruthy();
  // The milestone strip says it covers what is loaded, and jumps to the purchase.
  expect(screen.getByText(/Milestones in the 3 contacts loaded/)).toBeTruthy();
  expect(screen.getByRole("button", { name: /Purchase · 5 Oct 2026/ })).toBeTruthy();
  // A sale stored at midnight shows its day only.
  expect(screen.getByText("Mon, 5 Oct 2026")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Store visits/ })).toBeNull();
  // A month folds away and opens again.
  fireEvent.click(screen.getByRole("button", { name: /October 2026/ }));
  expect(screen.queryByText("Bought: DIAMOND RING, Tag T123")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /October 2026/ }));
  fireEvent.click(screen.getByRole("button", { name: "Purchases (1)" }));
  expect(mocks.timeline).toHaveBeenLastCalledWith("c1", "purchase", 0, "latest");
  expect(await screen.findByRole("button", { name: "Open interaction MKI-2000001" })).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Open interaction MKI-3000001" })).toBeNull());
});

it("sorts the timeline earliest first on the server, keeps each order apart, and shows the journey", async () => {
  mocks.timeline.mockImplementation((_id: string, _kind: string, _offset: number, sort: string) => Promise.resolve({
    ...timelinePage([entry]),
    sort, journey: { first_contact_at: "2026-11-01T04:30:00Z", first_source: "Runo calling", last_contact_at: "2026-11-02T11:00:00Z", last_reached_at: "2026-11-02T11:00:00Z",
      first_visit_at: null, last_visit_at: null, first_purchase_at: null, last_purchase_at: null, purchases: 0, visits: 0, calls: 2, calls_reached: 1, messages: 0, undated: 0 },
  }));
  render(<CustomerProfileView clientCode="MKC-100001" {...handlers()} />);
  fireEvent.click(await screen.findByRole("tab", { name: /Activity/ }));
  expect(await screen.findByText("Runo calling")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Journey" })).getByText("1 reached")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Order"), { target: { value: "earliest" } });
  await waitFor(() => expect(mocks.timeline).toHaveBeenLastCalledWith("c1", "all", 0, "earliest"));
  expect(screen.getByLabelText("Order")).toHaveProperty("value", "earliest");
});
