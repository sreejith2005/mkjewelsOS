// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerEditForm } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ form: vi.fn(), values: vi.fn(), save: vi.fn(), revert: vi.fn(), history: vi.fn() }));
vi.mock("./api", () => ({
  loadCustomerEditForm: mocks.form, loadCustomerEditValues: mocks.values, saveCustomerEdits: mocks.save,
  revertCustomerEdit: mocks.revert, loadCustomerEditHistory: mocks.history,
}));

import { CustomerEditDrawer, CustomerEditHistoryPanel } from "./CustomerEditDrawer";

const form: CustomerEditForm = {
  client_code: "MKC-100001", version: 3, can_edit_identity: true, name: "Rina Shah",
  names: [{ name: "Rina Shah", source: "Walk-in", person: false }], phones: [{ phone: "919820054501", kind: "primary" }, { phone: "919820054599", kind: "secondary" }],
  segment: "lead", segment_correction: null, billing_purchase: false, buyer_marks: [],
  fields: [
    { key: "address", label: "Address", card: "Address", type: "text", domain: null, choose: false, multi: false, sensitive: false, value: "Old flat, Thane", code: null, sheet_value: "Old flat, Thane", correction: null },
    { key: "feedback", label: "Feedback", card: "Feedback and reviews", type: "text", domain: null, choose: false, multi: false, sensitive: false, value: "Loved it", code: null, sheet_value: "Loved it", correction: null },
    { key: "city", label: "City", card: "Address", type: "text", domain: "place", choose: true, multi: false, sensitive: false, value: "Thane", code: "place:thane", sheet_value: "THANE", correction: null },
  ],
};

beforeEach(() => { mocks.form.mockResolvedValue(form); mocks.save.mockResolvedValue({ version: 4, saved: 4 }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("changes, clears and chooses values, shows a summary, then saves once with the version it started from", async () => {
  const onSaved = vi.fn();
  mocks.values.mockResolvedValue([{ code: "place:ulhasnagar", label: "Ulhasnagar", parent: "Thane" }]);
  render(<CustomerEditDrawer clientCode="MKC-100001" onClose={vi.fn()} onSaved={onSaved} />);
  fireEvent.change(await screen.findByLabelText("Address"), { target: { value: "Flat 12, Ulhasnagar 3" } });
  fireEvent.click(screen.getByRole("button", { name: "Clear Feedback" }));
  fireEvent.focus(screen.getByLabelText("City"));
  fireEvent.mouseDown(await screen.findByText("Ulhasnagar"));
  fireEvent.change(screen.getByLabelText("Client or lead"), { target: { value: "buyer" } });
  fireEvent.click(screen.getByRole("button", { name: "Make main" }));
  fireEvent.click(screen.getByRole("button", { name: "Review 5 changes" }));
  expect(screen.getByText("Flat 12, Ulhasnagar 3")).toBeTruthy();
  expect(screen.getByText("Cleared")).toBeTruthy();
  expect(screen.getByText("Client")).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Why/), { target: { value: "Called the customer" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(mocks.save).toHaveBeenCalledTimes(1);
  expect(mocks.save).toHaveBeenCalledWith("MKC-100001", 3, expect.arrayContaining([
    { type: "field", key: "address", value: "Flat 12, Ulhasnagar 3" },
    { type: "field", key: "feedback", value: null },
    { type: "field", key: "city", value: "Ulhasnagar", code: "place:ulhasnagar" },
    { type: "segment", value: "buyer" },
    { type: "primary_phone", phone: "919820054599" },
  ]), "Called the customer");
});

it("shows why a save was refused and keeps the changes", async () => {
  mocks.save.mockRejectedValue(new Error("Someone else saved changes to this customer. Reload the page to see them, then edit again."));
  render(<CustomerEditDrawer clientCode="MKC-100001" onClose={vi.fn()} onSaved={vi.fn()} />);
  fireEvent.change(await screen.findByLabelText("Address"), { target: { value: "New" } });
  fireEvent.click(screen.getByRole("button", { name: "Review 1 change" }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByText(/Someone else saved changes/)).toBeTruthy();
  expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe("New");
});

it("lists corrections and undoes one", async () => {
  mocks.history.mockResolvedValue({ version: 4, items: [
    { id: "m1", kind: "field", field: "address", label: "Address", from: "Old flat, Thane", to: "Flat 12", cleared: false, sheet_value: "Old flat, Thane",
      reason: "Called", by: "Boss", at: "2026-12-12T10:00:00Z", in_force: true, reverted_at: null, reverted_by: null, can_undo: true },
  ] });
  mocks.revert.mockResolvedValue({ version: 5 });
  const onChanged = vi.fn();
  render(<CustomerEditHistoryPanel clientCode="MKC-100001" onChanged={onChanged} refresh={0} />);
  expect(await screen.findByText("Why: Called")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Use the sheet value again/ }));
  await waitFor(() => expect(mocks.revert).toHaveBeenCalledWith("m1", 4));
  expect(onChanged).toHaveBeenCalled();
});
