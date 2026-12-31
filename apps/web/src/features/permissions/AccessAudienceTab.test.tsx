// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PermissionAudience } from "@jewelos/core";

const api = vi.hoisted(() => ({ overview: vi.fn(), audience: vi.fn(), save: vi.fn() }));
vi.mock("./api", () => ({ fetchPermissionAccessOverview: api.overview, fetchPermissionAudience: api.audience, savePermissionAudience: api.save }));
vi.mock("@/lib/useMediaQuery", () => ({ useMediaQuery: () => true }));
const calls = vi.hoisted(() => ({ missing: vi.fn() }));
vi.mock("@jewelos/data/customers/calling", () => ({ loadOfficePhoneMissing: calls.missing }));
import { AccessAudienceTab } from "./AccessAudienceTab";

const person = (id: string, over: Partial<PermissionAudience["people"][number]> = {}) => ({
  id, name: id, code: null, role: "staff" as const, authority: null, branchId: null, departmentId: null, designationId: null, effect: null, scopeAuthorities: [], allowed: false, ...over,
});
const audience: PermissionAudience = {
  key: "attendance.view_team", revision: "r1", sectionEnabled: true, scopeEnforced: false,
  roles: (["admin", "manager", "hr", "crm", "staff", "doer", "housekeeping"] as const).map((role) => ({ role, configured: null })),
  departments: [{ id: "sales", name: "Sales", effect: null, members: 2, isCrm: false }, { id: "ops", name: "Operations", effect: null, members: 1, isCrm: false }],
  designations: [],
  people: [person("Sam", { departmentId: "sales" }), person("Riya", { departmentId: "sales", effect: "grant", allowed: true }), person("Omi", { departmentId: "ops" }), person("Hema", { role: "hr", allowed: true })],
};
beforeEach(() => {
  api.overview.mockResolvedValue({ people: 4, allowed: { "attendance.view_team": 2 } });
  api.audience.mockResolvedValue(audience);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const open = async () => {
  render(<AccessAudienceTab initialKey={null} onSaved={vi.fn().mockResolvedValue(undefined)} selfId="me" />);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: /^See team attendance/ }));
  await act(async () => {});
};

it("lists every permission with how many people have it, and shows who has one and why", async () => {
  await open();
  expect(screen.getAllByText("2/4").length).toBeGreaterThan(0);
  expect(screen.getByText("2 of 4 have it")).toBeTruthy();
  const people = screen.getByRole("heading", { name: "People" }).closest("section")!;
  expect(within(people).getByText("Riya")).toBeTruthy();
  expect(within(people).getByText(/Allowed by name/)).toBeTruthy();
  expect(within(people).getByText(/Role HR \(default\): allowed/)).toBeTruthy();
  fireEvent.click(within(people).getByRole("button", { name: /Without access/ }));
  expect(within(people).getByText("Omi")).toBeTruthy();
});

it("sets everyone except Sales, previews who gains and loses, and saves only the changes", async () => {
  api.save.mockResolvedValue({ ...audience, revision: "r2" });
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Everyone, except…" }));
  const notAllowed = screen.getByText("Not allowed", { selector: "p" }).closest("div")!.parentElement!;
  fireEvent.click(within(notAllowed).getByRole("button", { name: "Add" }));
  fireEvent.click(within(notAllowed).getByRole("button", { name: /^Sales/ }));
  expect(screen.getByText("1 get access · 0 lose access")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
  expect(api.save).toHaveBeenCalledWith("attendance.view_team", "r1", {
    roles: { staff: true, doer: true, housekeeping: true }, departments: { sales: "deny" }, designations: {}, people: {},
  });
});

it("reloads and says so when someone else changed the permission meanwhile", async () => {
  api.save.mockRejectedValue({ code: "PT409", message: "Someone changed this permission; reload and try again" });
  await open();
  const reads = api.audience.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: /Without access/ }));
  fireEvent.change(screen.getByLabelText("See team attendance for Omi"), { target: { value: "grant" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
  expect(api.audience).toHaveBeenCalledTimes(reads + 1);
  expect(screen.getByText(/Someone changed this permission meanwhile/)).toBeTruthy();
});

it("shows Super Admin-only permissions without an editor", async () => {
  api.audience.mockResolvedValue({ ...audience, key: "permissions.manage" });
  render(<AccessAudienceTab initialKey="permissions.manage" onSaved={vi.fn()} selfId="me" />);
  await act(async () => {});
  expect(screen.getByText("Super Admin only", { selector: "span" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Who gets it" })).toBeNull();
});

it("marks who has no office phone for Take calls from the phone's history (0616), and only there", async () => {
  calls.missing.mockResolvedValue(new Map([["Riya", "none"], ["Omi", "same_as_personal"]]));
  api.overview.mockResolvedValue({ people: 4, allowed: { "calls.phone_history": 2 } });
  api.audience.mockResolvedValue({ ...audience, key: "calls.phone_history" });
  render(<AccessAudienceTab initialKey={"calls.phone_history"} onSaved={vi.fn().mockResolvedValue(undefined)} selfId="me" />);
  await act(async () => {});
  expect(calls.missing).toHaveBeenCalledTimes(1);
  expect(screen.getByText("1 with it have no office phone to read")).toBeTruthy();
  const people = screen.getByRole("heading", { name: "People" }).closest("section")!;
  expect(within(people).getByText("No office phone number: not read")).toBeTruthy();
  fireEvent.click(within(people).getByRole("button", { name: /Without access/ }));
  expect(within(people).getByText("Official number is the same as the personal one: not read")).toBeTruthy();
});

it("does not ask about office phones for other permissions", async () => {
  await open();
  expect(calls.missing).not.toHaveBeenCalled();
});
