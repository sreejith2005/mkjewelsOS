// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FormFieldDefinition } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ loadTaskForms: vi.fn(), save: vi.fn() }));
vi.mock("@/features/forms/api", () => ({ loadTaskForms: mocks.loadTaskForms }));
vi.mock("@jewelos/data/customers/calling", () => ({ saveInteractionFormAutofill: mocks.save }));
import { CallFormAutofill } from "./CallFormAutofill";

const fields: FormFieldDefinition[] = [
  { key: "phone_number", label: "Phone Number", type: "phone", sortOrder: 0 },
  { key: "name", label: "Name", type: "text", sortOrder: 1 },
  { key: "store", label: "Store", type: "branch_dropdown", sortOrder: 2 },
  { key: "attended_by", label: "Attended By", type: "user_dropdown", sortOrder: 3 },
  { key: "assigned", label: "Assigned To", type: "user_dropdown", sortOrder: 4 },
];
beforeEach(() => { mocks.loadTaskForms.mockResolvedValue({ bundles: [{ id: "f1", fields }], submissions: [] }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("shows the safe matches without saving anything, and saves a correction or None", async () => {
  mocks.save.mockImplementation(async (_id: string, mapping: unknown) => mapping);
  render(<CallFormAutofill formId="f1" saved={{}} />);
  const user = await screen.findByRole("combobox", { name: "Attended by" }) as HTMLSelectElement;
  expect(screen.getByRole("option", { name: "Automatic: Phone Number" })).toBeTruthy();
  expect(screen.getByRole("option", { name: "Automatic: Attended By" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  fireEvent.change(user, { target: { value: "assigned" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Client name" }), { target: { value: "__none" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith("f1", { profile_user: "assigned", call_client_name: null }));
  expect(await screen.findByText("Saved")).toBeTruthy();
});

it("says when a saved question is no longer in the form", async () => {
  render(<CallFormAutofill formId="f1" saved={{ call_phone: "old_mobile" }} />);
  expect(await screen.findByText("The saved question is no longer in this form.")).toBeTruthy();
  expect((screen.getByRole("combobox", { name: "Phone number" }) as HTMLSelectElement).value).toBe("__auto");
});

it("keeps the server's refusal on screen", async () => {
  mocks.save.mockRejectedValue(new Error("You cannot change the interaction form"));
  render(<CallFormAutofill formId="f1" saved={{}} />);
  fireEvent.change(await screen.findByRole("combobox", { name: "Store" }), { target: { value: "__none" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/cannot change the interaction form/)).toBeTruthy();
});
