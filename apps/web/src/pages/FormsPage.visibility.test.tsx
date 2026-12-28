// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FormBundle } from "@/features/forms/api";
import type { UserProfile } from "@/types";
import { FormsPage } from "./FormsPage";

const mocks = vi.hoisted(() => ({ loadForms: vi.fn(), setFormLibraryVisibility: vi.fn(), hidden: new Set<string>() as ReadonlySet<string>, role: "super_admin", fillable: null as ReadonlySet<string> | null }));
vi.mock("@/auth/AuthContext", async () => {
  const { builtinAccessContext } = await vi.importActual<typeof import("@jewelos/core")>("@jewelos/core");
  return { useAuth: () => { const profile = { id: "user", tenant_id: "tenant", user_role: mocks.role } as UserProfile; return { profile, access: builtinAccessContext(profile) }; } };
});
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: () => undefined }));
vi.mock("@/features/forms/FormBuilder", () => ({ FormBuilder: () => <div>Builder</div> }));
vi.mock("@/features/forms/FmsStartingForm", () => ({ FmsStartingForm: ({ formId, starterAssignmentId }: { formId: string; starterAssignmentId?: string }) => <div>{starterAssignmentId ? `Assigned form ${formId}` : `Library form ${formId}`}</div> }));
vi.mock("@/features/forms/api", () => ({
  loadFillableFormIds: async () => mocks.fillable, loadForms: mocks.loadForms, setFormLibraryVisibility: mocks.setFormLibraryVisibility,
  loadFormDynamicOptions: async () => ({ users: [], branches: [], departments: [], masters: [] }),
  deletedFormBundle: () => null,
}));
vi.mock("@jewelos/data/forms/audience", () => ({ loadHiddenFormFamilies: async () => mocks.hidden, loadFormAudience: async () => ({ audience: { everyone: true, departments: {}, people: {} }, departments: [] }) }));
const bundle = { id: "work", family_id: "family", name: "Work and Upload", version: 1, lifecycle: "published", library_visible: false, permissions: { roles: ["staff"] }, fields: [], sections: [], submissionCount: 0 } as unknown as FormBundle;
beforeEach(() => { mocks.fillable = null; mocks.hidden = new Set(); mocks.role = "super_admin"; /* 0397: form authoring is Super Admin's by default */ mocks.loadForms.mockResolvedValue({ bundles: [bundle], submissions: [] }); mocks.setFormLibraryVisibility.mockResolvedValue(undefined); window.history.replaceState({}, "", "/forms"); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe("Form library visibility", () => {
  it("opens the form builder from the form tile", async () => {
    render(<FormsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Work and Upload" }));
    expect(screen.getByText("Builder")).toBeTruthy();
  });

  it("lets authors reveal hidden forms and shows the saved state", async () => {
    const user = userEvent.setup(); render(<FormsPage />);
    await user.click(await screen.findByRole("button", { name: "Versions and actions for Work and Upload" }));
    const toggle = await screen.findByRole("switch", { name: /Visible in Forms Library/ });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    mocks.loadForms.mockResolvedValue({ bundles: [{ ...bundle, library_visible: true }], submissions: [] });
    await user.click(toggle);
    await waitFor(() => expect(mocks.setFormLibraryVisibility).toHaveBeenCalledWith("work", true));
    await waitFor(() => expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true"));
  });
  it("keeps the saved visibility when the server refuses the change", async () => {
    mocks.setFormLibraryVisibility.mockRejectedValue(new Error("Visibility change denied"));
    const user = userEvent.setup(); render(<FormsPage />);
    await user.click(await screen.findByRole("button", { name: "Versions and actions for Work and Upload" }));
    await user.click(await screen.findByRole("switch"));
    expect(await screen.findByText(/Visibility change denied/)).toBeTruthy();
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false");
  });
  it("hides readable assigned or historical templates from the staff library", async () => {
    mocks.role = "staff"; render(<FormsPage />);
    expect(await screen.findByText("No forms match these filters.")).toBeTruthy();
    expect(screen.queryByText("Work and Upload")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });
  it("continues to list visible forms for staff", async () => {
    mocks.role = "staff"; mocks.loadForms.mockResolvedValue({ bundles: [{ ...bundle, library_visible: true }], submissions: [] });
    render(<FormsPage />);
    expect(await screen.findByText("Work and Upload")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });
  it("leaves out a form that is not for this person, and shows it to people who manage forms (0655)", async () => {
    const other = { ...bundle, id: "order", family_id: "order-family", name: "Order form", library_visible: true };
    mocks.loadForms.mockResolvedValue({ bundles: [{ ...bundle, library_visible: true }, other], submissions: [] });
    mocks.role = "staff"; mocks.hidden = new Set(["family"]);
    const { unmount } = render(<FormsPage />);
    expect(await screen.findByText("Order form")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Work and Upload")).toBeNull());
    unmount(); mocks.role = "super_admin";
    render(<FormsPage />);
    expect(await screen.findByText("Work and Upload")).toBeTruthy();
  });
  it("opens an exact assigned starter even when its form is hidden from the library", async () => {
    mocks.role = "staff"; window.history.replaceState({}, "", "/forms?fmsStarter=assignment&form=work");
    render(<FormsPage />);
    expect(await screen.findByText("Assigned form work")).toBeTruthy();
    expect(screen.getByText("No forms match these filters.")).toBeTruthy();
  });

  it("offers Fill form only for forms the save will accept (0623)", async () => {
    mocks.role = "staff";
    const other = { ...bundle, id: "insta", family_id: "insta-family", name: "Instagram Assignee", library_visible: true };
    mocks.loadForms.mockResolvedValue({ bundles: [{ ...bundle, library_visible: true }, other], submissions: [] });
    mocks.fillable = new Set(["insta"]);
    render(<FormsPage />);
    expect(await screen.findByText("Instagram Assignee")).toBeTruthy();
    expect(screen.queryByText("Work and Upload")).toBeNull();
    expect(screen.getAllByRole("button", { name: /Fill form/ })).toHaveLength(1);
  });
  it("shows authors every form but no Fill form where they may not fill it", async () => {
    mocks.loadForms.mockResolvedValue({ bundles: [{ ...bundle, library_visible: true }], submissions: [] });
    mocks.fillable = new Set();
    render(<FormsPage />);
    expect(await screen.findByRole("button", { name: "Work and Upload" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Fill form/ })).toBeNull();
  });
  it("does not carry an assigned starter from the address to another form", async () => {
    mocks.role = "staff"; window.history.replaceState({}, "", "/forms?fmsStarter=assignment&form=work");
    const other = { ...bundle, id: "insta", family_id: "insta-family", name: "Instagram Assignee", library_visible: true };
    mocks.loadForms.mockResolvedValue({ bundles: [bundle, other], submissions: [] });
    mocks.fillable = new Set(["insta"]);
    const user = userEvent.setup(); render(<FormsPage />);
    expect(await screen.findByText("Assigned form work")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close dialog" }));
    await user.click(await screen.findByRole("button", { name: /Fill form/ }));
    expect(await screen.findByText("Library form insta")).toBeTruthy();
  });
});
