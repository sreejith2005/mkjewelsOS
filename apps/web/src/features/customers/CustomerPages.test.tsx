// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerInteractionPage, CustomerTimelineEntry } from "./api";

const mocks = vi.hoisted(() => ({ interactionPage: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerInteractionPage: mocks.interactionPage }));

import { CustomerInteractionView } from "./CustomerInteractionView";
import { timelineLine } from "@jewelos/core/timelineLine";
import { TimelineEntry } from "./CustomerTimeline";
import { resetCrmSessionState } from "./crmSessionReset";

const entry: CustomerTimelineEntry = { interaction_id: "i2", interaction_code: "MKI-1000002", occurred_at: "2026-11-02T11:00:00Z", channel: "call", direction: "outbound", purpose: "other",
  outcome: "Invited to Store", result: "positive", successful: true, non_contact_reason: null, notes: "Wants a bridal set", source: "runo", staff: "Priya Nair", attended_by: "Rahul", branch: "MK Bandra",
  products: [], follow_ups: [{ code: "MKFU-100002", kind: "hot", due_at: "2026-11-06T00:00:00Z", status: "pending" }], appointments: [] };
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

beforeEach(() => {
  resetCrmSessionState();
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-07T06:00:00Z"));
  mocks.interactionPage.mockResolvedValue(interaction);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.useRealTimers(); });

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

it("leads with what was said, and keeps how a Runo call was recorded under the entry", () => {
  const runo: CustomerTimelineEntry = { ...entry, kind: "call", has_interaction_form: true, sheets: ["Runo interactions (LIVE RUNO 26-11-2026)", "Runo call log (LIVE RUNO 26-11-2026)"], call: { duration_seconds: 95, type: "Outgoing", tag: "Connected" } };
  const show = (expanded: boolean) => <TimelineEntry details={<p>The record</p>} entry={runo} expanded={expanded} line={timelineLine(runo, "2026-12-29")} onOpen={() => undefined} onToggle={() => undefined} />;
  const { rerender, container } = render(show(false));
  expect(screen.getByRole("button", { name: "Invited to store" }).getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByText("Wants a bridal set")).toBeTruthy();
  expect(container.textContent).toContain("Call, 1 min 35 s");
  expect(container.textContent).not.toMatch(/Call log|sheets|MKI-/);
  rerender(show(true));
  expect(container.textContent).toMatch(/The record.*MKI-1000002.*Call log \+ interaction form · Outgoing · 1 min 35 s · Connected.*In 2 sheets:/);
});
