// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  entry: vi.fn(), version: vi.fn(), save: vi.fn(), submit: vi.fn(), options: vi.fn(), context: vi.fn(), workspace: vi.fn(), v2: vi.fn(),
}));
vi.mock("./api", () => ({
  loadCrmWalkinEntry: mocks.entry, loadFormVersion: mocks.version, saveCrmWalkinDraft: mocks.save, submitCrmWalkin: mocks.submit,
  requestKey: () => "key-1", loadCrmClientContext: mocks.context, loadCrmWorkspace: mocks.workspace,
}));
vi.mock("@jewelos/data/customers/crmV2", () => ({ loadCrmV2Client360: mocks.v2, isCrmV2Merged: (value: object) => "merged_into" in value }));
vi.mock("@/features/forms/api", () => ({ loadFormDynamicOptions: mocks.options }));
// The renderer is tested on its own; here a stub reports answers the way it does.
vi.mock("@/features/forms/FormRenderer", () => ({
  FormRenderer: ({ initialAnswers, onAnswersChange }: { initialAnswers: Record<string, unknown>; onAnswersChange: (answers: Record<string, unknown>) => void }) => (
    <div>
      <p>Form with {Object.keys(initialAnswers).sort().join(", ")}</p>
      <pre data-testid="answers">{JSON.stringify(initialAnswers)}</pre>
      <button onClick={() => onAnswersChange({ ...initialAnswers, budget: "2 lakh" })} type="button">Answer budget</button>
    </div>
  ),
}));

import { CrmWalkinVisit } from "./CrmWalkinVisit";
import { resetCrmWorkspaceCache } from "./CrmShared";
import { resetWalkinFormCache } from "./walkinFormCache";

const TEMPLATE = "44444444-4444-4444-8444-444444444444";
const definition = {
  fields: [
    { key: "name", label: "Client name", type: "text", required: true },
    { key: "phone", label: "Mobile", type: "text", required: true },
    { key: "budget", label: "Budget", type: "text", required: false },
    { key: "notes", label: "Notes", type: "text", required: false },
  ],
};
const baseEntry = {
  id: "22222222-2222-4222-8222-222222222222", token: "BAN-001", branch_id: "b", branch: "Bandra", business_day: "2026-12-07",
  client_name: "Asha", phone: "919820012345", client_code: null as string | null, is_existing_client: false, assigned_user_id: "u1", assigned_name: "Riya",
  status: "pending", registered_at: "2026-12-07T05:00:00Z", registered_by: null, has_draft: false, draft_version: 0, draft_saved_at: null,
  completed_at: null, interaction_code: null, cancel_reason: null, origin_interaction_code: null,
  binding: { purpose: "walkin", configured: true, published_template_id: TEMPLATE, field_map: { primary_name: "name", primary_phone: "phone" } },
  template_stamp: "s1", draft: null as unknown, history: [], can_manage: false,
};

const navigate = vi.fn();
beforeEach(() => {
  resetCrmWorkspaceCache(); resetWalkinFormCache();
  mocks.workspace.mockResolvedValue({ today: "2026-12-07", register_branches: [], branches: [], staff: [], walkin_form: { purpose: "walkin", configured: true, published_template_id: TEMPLATE } });
  mocks.version.mockResolvedValue({ definition });
  mocks.options.mockResolvedValue({ users: [], branches: [], departments: [], masters: [] });
  mocks.save.mockResolvedValue({ result: "saved", version: 2, saved_at: "2026-12-07T12:11:00Z" });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("restores a saved draft with how much is filled and when it was saved, without a token", async () => {
  mocks.entry.mockResolvedValue({ ...baseEntry, has_draft: true, draft_version: 1, draft: { template_id: TEMPLATE, template_stamp: "s1", answers: { name: "Asha" }, saved_at: "2026-12-07T12:00:00Z" } });
  render(<CrmWalkinVisit navigate={navigate} queueId={baseEntry.id} />);
  const status = await screen.findByRole("status", { name: "Draft" });
  expect(status.textContent).toMatch(/Draft restored/);
  expect(status.textContent).toMatch(/50% complete/); // name from the draft, phone from the walk-in
  expect(status.textContent).toMatch(/Last saved/);
  expect(screen.getByRole("heading", { name: "Asha" })).toBeTruthy();
  expect(screen.queryByText(/BAN-001/)).toBeNull();
});

it("saves each change and saves at once when the page is left", async () => {
  mocks.entry.mockResolvedValue(baseEntry);
  const view = render(<CrmWalkinVisit navigate={navigate} queueId={baseEntry.id} />);
  const status = await screen.findByRole("status", { name: "Draft" });
  expect(status.textContent).toMatch(/New visit/);
  fireEvent.click(screen.getByRole("button", { name: "Answer budget" }));
  await waitFor(() => expect(status.textContent).toMatch(/75% complete/));
  expect(mocks.save).not.toHaveBeenCalled(); // still inside the typing pause
  view.unmount();
  expect(mocks.save).toHaveBeenCalledWith(baseEntry.id, TEMPLATE, expect.objectContaining({ budget: "2 lakh", name: "Asha" }), 0);
});

it("reads the walk-in form alongside the entry, not after it, and once", async () => {
  let release: (value: unknown) => void = () => undefined;
  mocks.entry.mockReturnValue(new Promise((resolve) => { release = resolve; }));
  render(<CrmWalkinVisit navigate={navigate} queueId={baseEntry.id} />);
  await waitFor(() => expect(mocks.version).toHaveBeenCalledWith(TEMPLATE));
  release(baseEntry);
  expect(await screen.findByText(/Form with/)).toBeTruthy();
  expect(mocks.version).toHaveBeenCalledTimes(1);
  expect(mocks.options).toHaveBeenCalledTimes(1);
});

it("shows a CRM V2 customer's history from CRM V2 beside the form", async () => {
  mocks.entry.mockResolvedValue({ ...baseEntry, client_code: "MKV-100021", is_existing_client: true });
  mocks.v2.mockResolvedValue({
    client: { client_code: "MKV-100021" }, journey: { total: 3 }, categories: [{ category: "Bangles", seen: 1, bought: 0 }],
    recent_visit: { occurred_at: "2026-12-01T06:00:00Z", branch: "Bandra", outcome: "Liked bangles", interaction_code: "I1" }, latest_purchase: null, next_follow_up: null,
  });
  render(<CrmWalkinVisit navigate={navigate} queueId={baseEntry.id} />);
  const card = await screen.findByRole("complementary", { name: "About this client" });
  expect(await within(card).findByText(/Liked bangles/)).toBeTruthy();
  expect(card.textContent).toContain("Bangles");
  expect(mocks.v2).toHaveBeenCalledWith("MKV-100021");
  expect(mocks.context).not.toHaveBeenCalled();
});

it("shows a known client's latest contacts and last purchase beside the form", async () => {
  mocks.entry.mockResolvedValue({ ...baseEntry, client_code: "MKC-000123", is_existing_client: true });
  const page = {
    client: { id: "c1", client_code: "MKC-000123", last_purchase_at: "2026-10-02T00:00:00Z", interaction_count: 7, successful_interaction_count: 5 },
    answers: [], standards: {}, follow_ups: [{ code: "F1", kind: "hot", due_at: "2026-12-20T05:00:00Z", status: "pending" }],
    products: [{ code: null, category: "diamond ring", interest: "high", interaction_code: "I1", occurred_at: "2026-12-01T00:00:00Z" }],
    tags: [], phones: [], sheet_rows: [], family: null, referred_by: null, archived: false, archive_reason: null,
  };
  mocks.context.mockResolvedValue({ page, latest: [{
    interaction_id: "i1", interaction_code: "I-1", occurred_at: "2026-12-05T06:00:00Z", channel: "whatsapp", direction: "inbound", purpose: "enquiry",
    outcome: "asked about price", result: "positive", successful: true, non_contact_reason: null, notes: "Wants the 18k solitaire price", source: "sheet",
    staff: "Riya", attended_by: null, branch: null, products: [], follow_ups: [], appointments: [],
  }] });
  render(<CrmWalkinVisit navigate={navigate} queueId={baseEntry.id} />);
  const card = await screen.findByRole("complementary", { name: "About this client" });
  expect(await within(card).findByText("Wants the 18k solitaire price")).toBeTruthy();
  expect(within(card).getAllByText(/WhatsApp/).length).toBeGreaterThan(0);
  expect(within(card).getByText("Asked About Price")).toBeTruthy();
  expect(within(card).getByText("Diamond Ring")).toBeTruthy();
  expect(mocks.context).toHaveBeenCalledWith("MKC-000123");
});

it("fills a returning CRM V2 customer's profile, never over the draft or the registration, and leaves the visit's own questions empty (0560)", async () => {
  mocks.version.mockResolvedValue({ definition: { fields: [
    ...definition.fields,
    { key: "city", label: "City", type: "text", required: false },
    { key: "gender", label: "Gender", type: "text", required: false },
  ] } });
  mocks.entry.mockResolvedValue({ ...baseEntry, client_code: "MKV-100021", is_existing_client: true, has_draft: true, draft_version: 1,
    draft: { template_id: TEMPLATE, template_stamp: "s1", answers: { gender: "Male" }, saved_at: "2026-12-07T12:00:00Z" },
    prefill: { primary_name: "Asha Old Name", city: "Mumbai", gender: "Female" } });
  mocks.v2.mockResolvedValue({ client: { client_code: "MKV-100021" }, journey: { total: 1 }, categories: [], recent_visit: null, latest_purchase: null, next_follow_up: null });
  render(<CrmWalkinVisit navigate={navigate} queueId={baseEntry.id} />);
  const answers = JSON.parse((await screen.findByTestId("answers")).textContent ?? "{}") as Record<string, unknown>;
  expect(answers.city).toBe("Mumbai");
  expect(answers.gender).toBe("Male");
  expect(answers.name).toBe("Asha");
  expect(answers.budget).toBeUndefined();
  expect(answers.notes).toBeUndefined();
});
