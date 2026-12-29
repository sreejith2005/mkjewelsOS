// @vitest-environment jsdom
// Correcting, deleting and putting back clients without opening them (0661).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerEditForm, CustomerListRow } from "@jewelos/core";

const mocks = vi.hoisted(() => ({
  list: vi.fn(), read: vi.fn(), form: vi.fn(), save: vi.fn(), preview: vi.fn(), remove: vi.fn(), restore: vi.fn(), deletions: vi.fn(),
  access: { permissions: {} as Record<string, boolean> },
}));
vi.mock("./api", async (original) => ({
  ...await original<object>(), loadCustomerList: mocks.list, loadCustomerListFilters: () => Promise.resolve({ total: 90, cities: [], communities: [], first_sources: [], segments: {}, import: [] }), loadCustomerTableFields: () => Promise.resolve([]),
  loadCustomerSavedFilters: () => Promise.reject(new Error("Not here")), loadCustomerDataSuggest: () => Promise.resolve({ text: "", words: [], values: [], index: null }), loadCustomerDataWords: () => Promise.resolve([]),
  loadCustomerDataCounts: () => Promise.resolve(null), loadCustomerDataWhy: () => Promise.resolve({}),
  loadCustomerProfileRead: mocks.read, loadCustomerEditForm: mocks.form, saveCustomerEdits: mocks.save,
  previewCustomerDelete: mocks.preview, deleteCustomers: mocks.remove, restoreCustomers: mocks.restore, loadCustomerDeletions: mocks.deletions,
}));
vi.mock("@/lib/useMediaQuery", () => ({ useMediaQuery: () => true }));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));

import { CustomerMasterList, resetCustomerMasterListState } from "@/pages/CustomerMasterPage";

const fixture = (file: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, "../crmV2", file), "utf8"));
const row = (n: number, name: string): CustomerListRow => ({
  client_id: `id-${n}`, client_code: `MKC-10000${n}`, household_code: null, primary_name: name, primary_phone: `91982005400${n}`, segment: "lead", lifecycle_stage: "lead", city: "Mumbai", community: null,
  first_source: "runo", first_seen_at: null, last_contacted_at: null, last_attempt_at: null, interaction_count: 0, successful_interaction_count: 0, next_follow_up_at: null,
});
const preview = (more = {}) => ({ clients: 3, too_many: false, limit: 2000, buyers: 0, visited: 0, follow_ups: 0, names: ["Asha", "Bina", "Chetan"], ...more });
const allow = (...keys: string[]) => { mocks.access.permissions = Object.fromEntries(keys.map((key) => [key, true])); };
const show = async () => { render(<CustomerMasterList onOpenClient={vi.fn()} />); await screen.findByRole("link", { name: "Open Asha" }); };
const ticked = { franchise: "all", include_data_problems: true, show_kept_out: true };

beforeEach(() => {
  resetCustomerMasterListState(); allow("customers.edit", "customers.edit_identity", "customers.delete");
  mocks.list.mockResolvedValue({ total: 60, rows: [row(1, "Asha"), row(2, "Bina")] });
  const profile = fixture("clientProfile.fixture.json"); profile.record.decisions = { version: 7, final: [], hidden: [] };
  mocks.read.mockResolvedValue(profile);
  mocks.form.mockResolvedValue({ ...fixture("clientEditForm.fixture.json") as CustomerEditForm, version: 7, problems: [], problems_found: ["wrong_number"], status_correction: "ok", stage: "lead", stage_correction: null });
  mocks.save.mockResolvedValue({ version: 8, saved: 1 }); mocks.preview.mockResolvedValue(preview()); mocks.remove.mockResolvedValue({ id: "d1", deleted: 3 }); mocks.restore.mockResolvedValue(3);
  mocks.deletions.mockResolvedValue([{ id: "d1", at: "2026-12-29T10:00:00Z", by: "Boss", reason: "Repair men", clients: 2, still_deleted: 2, people: [{ code: "MKC-100001", name: "Asha" }, { code: "MKC-100002", name: "Bina" }] }]);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("offers each action only to who may do it", async () => {
  allow("customers.edit"); await show();
  expect(screen.getByRole("button", { name: "Edit Asha" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Delete Asha" })).toBeNull(); expect(screen.queryByRole("button", { name: "Deleted" })).toBeNull(); expect(screen.queryByLabelText("Tick Asha")).toBeNull();
  cleanup(); resetCustomerMasterListState(); allow("customers.delete"); await show();
  expect(screen.queryByRole("button", { name: "Edit Asha" })).toBeNull(); expect(screen.getByRole("button", { name: "Delete Asha" })).toBeTruthy();
});

it("corrects the status, the stage and any other detail from the list", async () => {
  await show(); fireEvent.click(screen.getByRole("button", { name: "Edit Asha" }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit Status" }));
  const status = within(await screen.findByRole("dialog", { name: "Status" }));
  expect(status.getByLabelText("As the records say (Wrong number (wrong person))")).toBeTruthy();
  fireEvent.click(status.getByLabelText("Not a customer")); fireEvent.click(status.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mocks.save.mock.calls.at(-1)!.slice(1, 3)).toEqual([7, [{ type: "classify", key: "status", value: "not_customer" }]]));
  expect(await screen.findByText("Status saved")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit Stage" }));
  const stage = within(await screen.findByRole("dialog", { name: "Stage" }));
  fireEvent.click(stage.getByLabelText("Visited")); fireEvent.click(stage.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mocks.save.mock.calls.at(-1)![2]).toEqual([{ type: "classify", key: "lifecycle_stage", value: "visited" }]));
  // Every field the server lets a person correct has its place, and can be found by its name.
  const form = await mocks.form.mock.results[0]!.value as CustomerEditForm;
  for (const field of form.fields) expect(screen.getAllByRole("button", { name: `Edit ${field.key === "client_category" ? "Ticket size" : field.label}` }).length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText("Find a detail"), { target: { value: "pincode" } });
  expect(screen.getByRole("button", { name: "Edit Pincode" })).toBeTruthy(); expect(screen.queryByRole("button", { name: "Edit Email" })).toBeNull();
  // The list is read again once the panel closes.
  const reads = mocks.list.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(mocks.list.mock.calls.length).toBeGreaterThan(reads));
  expect(screen.queryByLabelText("Find a detail")).toBeNull();
});

it("deletes the ticked clients but keeps the buyers, and undoes it", async () => {
  mocks.preview.mockResolvedValue(preview({ buyers: 1, visited: 1, follow_ups: 1 })); mocks.remove.mockResolvedValue({ id: "d1", deleted: 2 });
  await show(); fireEvent.click(screen.getByLabelText("Tick Asha")); fireEvent.click(screen.getByLabelText("Tick Bina"));
  fireEvent.click(screen.getByRole("button", { name: "Delete 2" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Delete 2 clients?" }));
  expect(mocks.preview).toHaveBeenCalledWith({ ...ticked, codes: ["MKC-100001", "MKC-100002"] });
  expect(dialog.getByText("1 visited a store without buying; 1 has an open follow-up.")).toBeTruthy();
  fireEvent.click(dialog.getByLabelText("Keep the one who bought from us")); expect(dialog.getByRole("button", { name: "Delete 3 clients" })).toBeTruthy();
  fireEvent.click(dialog.getByLabelText("Keep the one who bought from us"));
  fireEvent.change(dialog.getByLabelText("Why (optional)"), { target: { value: "Repair men" } });
  fireEvent.click(dialog.getByRole("button", { name: "Delete 2 clients" }));
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith({ ...ticked, codes: ["MKC-100001", "MKC-100002"] }, 2, true, "Repair men"));
  expect(await screen.findByText("2 clients deleted.")).toBeTruthy(); expect(screen.queryByRole("button", { name: "Delete 2" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(mocks.restore).toHaveBeenCalledWith("d1"));
  await waitFor(() => expect(screen.queryByText("2 clients deleted.")).toBeNull());
});

it("deletes every match of a search except the unticked, asking for the number when they are many", async () => {
  mocks.preview.mockResolvedValue(preview({ clients: 59 }));
  await show(); fireEvent.change(screen.getByLabelText("Search customers"), { target: { value: "watchmen" } });
  await waitFor(() => expect(mocks.list.mock.calls.at(-1)![0]).toMatchObject({ query: "watchmen" }));
  fireEvent.click(await screen.findByLabelText("Tick every client on this page")); fireEvent.click(await screen.findByRole("button", { name: /^Tick all 60/ }));
  fireEvent.click(screen.getByLabelText("Tick Bina")); fireEvent.click(screen.getByRole("button", { name: "Delete 59" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Delete 59 clients?" }));
  expect(mocks.preview.mock.calls[0]![0]).toMatchObject({ q: "watchmen", except_codes: ["MKC-100002"] }); expect(mocks.preview.mock.calls[0]![0]).not.toHaveProperty("codes");
  const go = dialog.getByRole("button", { name: "Delete 59 clients" }) as HTMLButtonElement; expect(go.disabled).toBe(true);
  fireEvent.change(dialog.getByLabelText("Type 59 to confirm"), { target: { value: "59" } }); expect(go.disabled).toBe(false);
  // Someone joined the list meanwhile: nothing is deleted, and it is counted again.
  mocks.remove.mockRejectedValue(Object.assign(new Error("The list changed meanwhile: 60 clients match now."), { code: "PT409" })); mocks.preview.mockResolvedValue(preview({ clients: 60 }));
  fireEvent.click(go);
  expect((await dialog.findByRole("alert")).textContent).toContain("The list changed meanwhile"); expect(await dialog.findByLabelText("Type 60 to confirm")).toBeTruthy();
});

it("refuses more than the limit, and deletes one buyer only after saying so", async () => {
  mocks.preview.mockResolvedValue(preview({ clients: 2000, too_many: true }));
  await show(); fireEvent.click(screen.getByRole("button", { name: "Delete Asha" }));
  expect(await screen.findByText(/More than 2,000 clients match/)).toBeTruthy(); fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  mocks.preview.mockResolvedValue(preview({ clients: 1, buyers: 1, names: ["Asha"] }));
  fireEvent.click(screen.getByRole("button", { name: "Delete Asha" }));
  expect(await screen.findByText("This client has bought from us.")).toBeTruthy(); fireEvent.click(screen.getByRole("button", { name: "Delete 1 client" }));
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith({ ...ticked, codes: ["MKC-100001"] }, 1, false, ""));
});

it("lists who was deleted and puts back one or all", async () => {
  await show(); fireEvent.click(screen.getByRole("button", { name: "Deleted" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Deleted clients" }));
  fireEvent.click(await dialog.findByRole("button", { name: "Show" })); fireEvent.click(dialog.getAllByRole("button", { name: "Put back" })[1]!);
  await waitFor(() => expect(mocks.restore).toHaveBeenCalledWith("d1", ["MKC-100002"]));
  await waitFor(() => expect((dialog.getByRole("button", { name: "Put all back" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(dialog.getByRole("button", { name: "Put all back" })); await waitFor(() => expect(mocks.restore).toHaveBeenLastCalledWith("d1", null));
});

it("says how many matches are left out for wrong data, and shows them when asked", async () => {
  mocks.list.mockResolvedValue({ total: 1, rows: [row(1, "Asha")], set_aside: 7 });
  await show(); const line = screen.getByText(/7 more with wrong data/);
  fireEvent.click(within(line).getByRole("button", { name: "Show" }));
  await waitFor(() => expect(mocks.list.mock.calls.at(-1)![0]).toMatchObject({ includeDataProblems: true }));
});
