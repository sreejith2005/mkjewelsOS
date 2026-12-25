// @vitest-environment jsdom
// The call's interaction form opens filled in, with the real form renderer (migration 0624). Synthetic data only.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FormFieldDefinition } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ loadTaskForms: vi.fn(), submitForm: vi.fn(), lookup: vi.fn(), me: "u-asha", branch: { id: "b-ban", code: "BAN", name: "Bandra" } }));
vi.mock("@/features/forms/api", () => ({
  loadTaskForms: mocks.loadTaskForms, submitForm: mocks.submitForm,
  loadFormDynamicOptions: async () => ({
    users: [{ id: "u-asha", label: "Asha" }, { id: "u-meera", label: "Meera" }], branches: [{ id: "b-ban", label: "Bandra" }, { id: "b-and", label: "Andheri" }], departments: [], masters: [],
  }),
  uploadFormFile: vi.fn(), signedFormFileUrl: vi.fn(), loadFormUserOptions: async () => [],
}));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ profile: { id: mocks.me, branch_id: mocks.branch.id }, branch: mocks.branch }) }));
vi.mock("@/features/forms/crmServicesContext", () => ({ useFormCrmServices: () => ({ lookup: mocks.lookup }) }));
vi.mock("@jewelos/data/customers/api", () => ({ lookupCustomerForVerify: async () => [], verifyCustomerInForm: vi.fn() }));
import { CallForm } from "./CallForm";

const fields: FormFieldDefinition[] = [
  { key: "phone_number", label: "Phone Number", type: "phone", sortOrder: 0, required: true },
  { key: "name", label: "Name", type: "text", sortOrder: 1 },
  { key: "store", label: "Store", type: "select", sortOrder: 2, options: [{ value: "BAN", label: "Bandra" }, { value: "AND", label: "Andheri" }] },
  { key: "attended_by", label: "Attended By", type: "user_dropdown", sortOrder: 3 },
];
const ravi = { phone: "919820052801", clientName: "Ravi Shah", store: "v1" as const };

beforeEach(() => {
  mocks.me = "u-asha"; mocks.branch = { id: "b-ban", code: "BAN", name: "Bandra" };
  mocks.loadTaskForms.mockResolvedValue({ bundles: [{ id: "f1", name: "Interaction Form", description: null, sections: [], fields }], submissions: [] });
  mocks.submitForm.mockResolvedValue("sub-1");
  mocks.lookup.mockResolvedValue(null);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const phoneBox = () => screen.getByRole("textbox", { name: /Phone Number/ }) as HTMLInputElement;
const nameBox = () => screen.getByRole("textbox", { name: /^Name/ }) as HTMLInputElement;
const storeBox = () => screen.getByRole("combobox", { name: /Store/ }) as HTMLSelectElement;

describe("the call's interaction form", () => {
  it("opens with the call's number, the client's name, the person's store and the person, all editable, and sends what is shown", async () => {
    const onSubmitted = vi.fn();
    render(<CallForm call={ravi} onSubmitted={onSubmitted} templateId="f1" />);
    await screen.findByText("Phone Number");
    expect(phoneBox().value).toBe("9820052801");
    expect(nameBox().value).toBe("Ravi Shah");
    expect(storeBox().value).toBe("BAN");
    fireEvent.click(screen.getByRole("button", { name: "Send form" }));
    await waitFor(() => expect(mocks.submitForm).toHaveBeenCalledTimes(1));
    expect(mocks.submitForm).toHaveBeenCalledWith("f1", { phone_number: "+919820052801", name: "Ravi Shah", store: "BAN", attended_by: "u-asha" });
    expect(onSubmitted).toHaveBeenCalledWith("sub-1");
  });

  it("sends the person's changes, and a different number only on the second press", async () => {
    render(<CallForm call={ravi} onSubmitted={vi.fn()} templateId="f1" />);
    await screen.findByText("Phone Number");
    fireEvent.change(nameBox(), { target: { value: "Ravi S." } });
    fireEvent.change(storeBox(), { target: { value: "AND" } });
    fireEvent.change(phoneBox(), { target: { value: "9820052899" } });
    fireEvent.click(screen.getByRole("button", { name: "Send form" }));
    expect(await screen.findByText(/This is not the call's number/)).toBeTruthy();
    expect(mocks.submitForm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send form" }));
    await waitFor(() => expect(mocks.submitForm).toHaveBeenCalledTimes(1));
    expect(mocks.submitForm.mock.calls[0]![1]).toMatchObject({ phone_number: "+919820052899", name: "Ravi S.", store: "AND" });
  });

  it("a new number clears the call's name while nobody changed it, and never looks the number up in the forms' CRM", async () => {
    render(<CallForm call={ravi} onSubmitted={vi.fn()} templateId="f1" />);
    await screen.findByText("Phone Number");
    fireEvent.change(phoneBox(), { target: { value: "9820052899" } });
    await waitFor(() => expect(nameBox().value).toBe(""));
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(mocks.lookup).not.toHaveBeenCalledWith("client_phone", expect.anything());
  });

  it("keeps a name the person typed when the number changes", async () => {
    render(<CallForm call={ravi} onSubmitted={vi.fn()} templateId="f1" />);
    await screen.findByText("Phone Number");
    fireEvent.change(nameBox(), { target: { value: "Ravi Shah Jr" } });
    fireEvent.change(phoneBox(), { target: { value: "9820052899" } });
    expect(nameBox().value).toBe("Ravi Shah Jr");
  });

  it("an incoming call from an unknown client: number filled, name left to type", async () => {
    render(<CallForm call={{ phone: "919811100001", clientName: null, store: "v1" }} onSubmitted={vi.fn()} templateId="f1" />);
    await screen.findByText("Phone Number");
    expect(phoneBox().value).toBe("9811100001");
    expect(nameBox().value).toBe("");
  });

  it("a masked number is never put in the form", async () => {
    render(<CallForm call={{ phone: "••••••2801", clientName: "Ravi Shah", store: "v1" }} onSubmitted={vi.fn()} templateId="f1" />);
    await screen.findByText("Phone Number");
    expect(phoneBox().value).toBe("");
    expect(nameBox().value).toBe("Ravi Shah");
  });

  it("another person at another store opens with their own store and name", async () => {
    mocks.me = "u-meera"; mocks.branch = { id: "b-and", code: "AND", name: "Andheri" };
    render(<CallForm call={ravi} onSubmitted={vi.fn()} templateId="f1" />);
    await screen.findByText("Phone Number");
    expect(storeBox().value).toBe("AND");
    fireEvent.click(screen.getByRole("button", { name: "Send form" }));
    await waitFor(() => expect(mocks.submitForm).toHaveBeenCalled());
    expect(mocks.submitForm.mock.calls[0]![1]).toMatchObject({ attended_by: "u-meera", store: "AND" });
  });

  it("None in Calls > Settings switches a source off", async () => {
    render(<CallForm autofill={{ profile_user: null, call_client_name: null }} call={ravi} onSubmitted={vi.fn()} templateId="f1" />);
    await screen.findByText("Phone Number");
    expect(nameBox().value).toBe("");
    fireEvent.change(nameBox(), { target: { value: "Ravi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send form" }));
    await waitFor(() => expect(mocks.submitForm).toHaveBeenCalled());
    expect(mocks.submitForm.mock.calls[0]![1]).not.toHaveProperty("attended_by");
  });

  it("tells the sheet when the person changes an answer, not when it opens", async () => {
    const onEdited = vi.fn();
    render(<CallForm call={ravi} onEdited={onEdited} onSubmitted={vi.fn()} templateId="f1" />);
    await screen.findByText("Phone Number");
    expect(onEdited).not.toHaveBeenCalled();
    fireEvent.change(nameBox(), { target: { value: "Ravi S." } });
    expect(onEdited).toHaveBeenCalledWith(true);
  });
});
