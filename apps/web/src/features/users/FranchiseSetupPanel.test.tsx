// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadFranchiseSetup: vi.fn(), loadFranchiseDefinitions: vi.fn(), saveFranchiseSection: vi.fn(), saveFranchiseDefinition: vi.fn(), copyFranchiseDefinition: vi.fn() }));
vi.mock("@jewelos/data/users/franchiseSetup", () => api);
import { FranchiseSetupPanel } from "./FranchiseSetupPanel";

const form = (id: string, name: string, franchise: string | null = null, link: string | null = null) => ({ kind: "form", id, name, published: true, franchise_id: franchise, link_id: link });
beforeEach(() => {
  api.loadFranchiseSetup.mockResolvedValue({ can_switch: true, separate: ["crm.v2.walkin_form"], franchises: [{ id: "mum", name: "Mumbai" }, { id: "ahd", name: "Ahmedabad" }] });
  api.loadFranchiseDefinitions.mockResolvedValue([form("f1", "Enquiry"), form("f2", "Visit Mumbai", "mum", "l"), form("f3", "Visit Ahmedabad", "ahd", "l"), { ...form("w1", "Order"), kind: "fms" }]);
  for (const save of [api.saveFranchiseSection, api.saveFranchiseDefinition, api.copyFranchiseDefinition]) save.mockResolvedValue({});
});
afterEach(() => { cleanup(); Object.values(api).forEach((mock) => mock.mockReset()); });
const row = async (name: string) => (await screen.findByText(name, { selector: "span" })).closest("li")!;

it("shows which sections differ and switches one", async () => {
  render(<FranchiseSetupPanel />);
  const rules = await row("Attendance rules");
  expect(within(await row("CRM V2 walk-in form")).getByRole("button", { name: "Different" }).getAttribute("aria-pressed")).toBe("true");
  expect(within(rules).getByRole("button", { name: "Same for all" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(within(rules).getByRole("button", { name: "Different" }));
  await waitFor(() => expect(api.saveFranchiseSection).toHaveBeenCalledWith("attendance.rules", true));
});

it("duplicates a shared form for the other franchise", async () => {
  render(<FranchiseSetupPanel />);
  const enquiry = await row("Enquiry");
  fireEvent.click(within(enquiry).getByRole("button", { name: "Different" }));
  expect(within(enquiry).getByLabelText<HTMLSelectElement>("Mumbai uses").value).toBe("f1");
  fireEvent.click(within(enquiry).getByRole("button", { name: "Duplicate for Ahmedabad" }));
  await waitFor(() => expect(api.copyFranchiseDefinition).toHaveBeenCalledWith("form", "f1", "mum", "ahd"));
});

it("links a form that already exists", async () => {
  render(<FranchiseSetupPanel />);
  const enquiry = await row("Enquiry");
  fireEvent.click(within(enquiry).getByRole("button", { name: "Different" }));
  fireEvent.change(within(enquiry).getByLabelText("Ahmedabad uses"), { target: { value: "f3" } });
  fireEvent.click(within(enquiry).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(api.saveFranchiseDefinition).toHaveBeenCalledWith("form", { mum: "f1", ahd: "f3" }));
});

it("shows linked forms as one, with each franchise's", async () => {
  render(<FranchiseSetupPanel />);
  const visit = await row("Visit Mumbai");
  expect(within(visit).getByLabelText<HTMLSelectElement>("Ahmedabad uses").value).toBe("f3");
  expect(within(visit).queryByRole("button", { name: "Save" })).toBeNull();
});

it("is not there before the database has it, or for anyone who may not switch", async () => {
  api.loadFranchiseSetup.mockResolvedValue({ can_switch: false, separate: [], franchises: [] });
  const { container } = render(<FranchiseSetupPanel />);
  await waitFor(() => expect(api.loadFranchiseSetup).toHaveBeenCalled());
  expect(container.textContent).toBe("");
  expect(api.loadFranchiseDefinitions).not.toHaveBeenCalled();
});
