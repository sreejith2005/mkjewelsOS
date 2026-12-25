// @vitest-environment jsdom
// Customer checks chosen in a form are recorded once, only after the form itself is saved.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CustomerVerifyCandidate, FormCrmServices, FormTemplateDefinition } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), verify: vi.fn(), warning: vi.fn() }));
vi.mock("@jewelos/data/customers/api", () => ({ lookupCustomerForVerify: mocks.lookup, verifyCustomerInForm: mocks.verify }));
vi.mock("sonner", () => ({ toast: { warning: mocks.warning, success: vi.fn(), error: vi.fn() } }));
vi.mock("./api", () => ({ uploadFormFile: vi.fn(), signedFormFileUrl: vi.fn() }));
vi.mock("@/auth/AuthContext", async () => {
  const { builtinAccessContext } = await vi.importActual<typeof import("@jewelos/core")>("@jewelos/core");
  const profile = { id: "me", tenant_id: "t", user_role: "super_admin", branch_id: "b1" } as never;
  return { useOptionalAuth: () => ({ profile, access: builtinAccessContext(profile) }) };
});
import { FormRenderer } from "./FormRenderer";
import { FormCrmServicesContext } from "./crmServicesContext";

const asha: CustomerVerifyCandidate = { client_id: "c1", client_code: "MKC-1", name: "Asha Mehta", phone: "919820052801", franchise: "Mumbai", other_names: [], status: null, phone_outcome: null };
const definition: FormTemplateDefinition = { name: "Instagram", fields: [
  { key: "mobile", label: "Customer contact number", type: "phone", sortOrder: 0, required: true },
] };
const crm: FormCrmServices = { choices: () => null, lookup: vi.fn(async () => null), upload: vi.fn(), remove: vi.fn() } as unknown as FormCrmServices;

afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function renderWithCheck(onSubmit: () => Promise<boolean | void>) {
  mocks.lookup.mockResolvedValue([asha]);
  render(<FormCrmServicesContext.Provider value={crm}><FormRenderer definition={definition} initialAnswers={{ mobile: "9820052801" }} onSubmit={onSubmit} templateId="form-1" /></FormCrmServicesContext.Provider>);
  fireEvent.click(await screen.findByRole("button", { name: "Verified" }));
}

describe("customer checks and the form save", () => {
  it("records the chosen check once after the form is saved", async () => {
    mocks.verify.mockResolvedValue({});
    const onSubmit = vi.fn(async () => true);
    await renderWithCheck(onSubmit);
    fireEvent.click(screen.getByRole("button", { name: "Submit form" }));
    await waitFor(() => expect(mocks.verify).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(mocks.verify).toHaveBeenCalledWith("c1", "919820052801", "confirmed", [], null, "form-1", undefined);
  });

  it("records nothing when the form is refused", async () => {
    await renderWithCheck(async () => { throw new Error("You no longer have access to submit this form. Contact your administrator."); });
    fireEvent.click(screen.getByRole("button", { name: "Submit form" }));
    expect(await screen.findByText(/no longer have access/)).toBeTruthy();
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it("records nothing when the hand-off is cancelled", async () => {
    await renderWithCheck(async () => false);
    fireEvent.click(screen.getByRole("button", { name: "Submit form" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Submit form" })).toBeTruthy());
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it("keeps the form saved and leaves a notice when the check fails", async () => {
    mocks.verify.mockRejectedValue(new Error("Check refused"));
    await renderWithCheck(async () => true);
    fireEvent.click(screen.getByRole("button", { name: "Submit form" }));
    await waitFor(() => expect(mocks.warning).toHaveBeenCalledTimes(1));
    expect(mocks.warning.mock.calls[0]![0]).toContain("The form is saved, but the customer check could not be recorded: Check refused");
  });

  it("a form submitted without choosing records no check", async () => {
    mocks.lookup.mockResolvedValue([asha]);
    const onSubmit = vi.fn(async () => true);
    render(<FormCrmServicesContext.Provider value={crm}><FormRenderer definition={definition} initialAnswers={{ mobile: "9820052801" }} onSubmit={onSubmit} templateId="form-1" /></FormCrmServicesContext.Provider>);
    expect(await screen.findByRole("button", { name: "Verified" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Submit form" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(mocks.verify).not.toHaveBeenCalled();
  });
});
