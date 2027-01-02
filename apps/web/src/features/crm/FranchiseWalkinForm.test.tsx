// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadPublishedForms: vi.fn(), loadFormVersion: vi.fn(), loadCrmFranchiseForm: vi.fn(), saveCrmFormBinding: vi.fn(), saveCrmSettings: vi.fn() }));
const setup = vi.hoisted(() => ({ loadFranchiseSetup: vi.fn(), copyFranchiseDefinition: vi.fn() }));
vi.mock("./api", async (original) => ({ ...(await original<object>()), ...api }));
vi.mock("@jewelos/data/users/franchiseSetup", () => setup);
import { FormSetupPanel } from "./CrmWalkinView";

const map = { primary_name: "client_name", primary_phone: "mobile", visit_status: "visit_status" };
const info = { today: "2027-01-02", branches: [], register_branches: [], staff: [], not_bought_from: "2026-09-09", walkin_form: { purpose: "walkin", configured: true, form_family_id: "f", form_name: "Visit", field_map: map } } as unknown as Parameters<typeof FormSetupPanel>[0]["info"];
beforeEach(() => {
  setup.loadFranchiseSetup.mockResolvedValue({ can_switch: true, separate: ["crm.v1.walkin_form", "crm.v2.walkin_form"], franchises: [{ id: "mum", name: "Mumbai" }, { id: "ahd", name: "Ahmedabad" }] });
  setup.copyFranchiseDefinition.mockResolvedValue({ id: "copy", name: "Visit Ahmedabad" });
  api.loadPublishedForms.mockResolvedValue([]); api.loadFormVersion.mockResolvedValue(null);
  api.loadCrmFranchiseForm.mockResolvedValue({ ...info.walkin_form }); api.saveCrmFormBinding.mockResolvedValue({});
});
afterEach(() => { cleanup(); for (const mock of [...Object.values(api), ...Object.values(setup)]) mock.mockReset(); });

it("duplicates the walk-in form for one franchise with its links, and leaves the original for the others", async () => {
  render(<FormSetupPanel info={info} onSaved={() => undefined} />);
  await screen.findByText("Walk-in form of Mumbai");
  fireEvent.click(screen.getByRole("button", { name: "Ahmedabad" }));
  await screen.findByText("Walk-in form of Ahmedabad");
  fireEvent.click(screen.getByRole("button", { name: "Duplicate for Ahmedabad" }));
  await waitFor(() => expect(api.saveCrmFormBinding).toHaveBeenCalledWith("copy", map, "ahd"));
  expect(setup.copyFranchiseDefinition).toHaveBeenCalledWith("form", "f", null, "ahd");
});

it("keeps today's page while the form is the same for everyone", async () => {
  setup.loadFranchiseSetup.mockResolvedValue({ can_switch: false, separate: [], franchises: [] });
  render(<FormSetupPanel info={info} onSaved={() => undefined} />);
  await screen.findByText("Walk-in form");
  expect(api.loadCrmFranchiseForm).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /Duplicate/ })).toBeNull();
});
