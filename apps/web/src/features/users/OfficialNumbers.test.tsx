// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Department, DropdownMaster, UserProfile } from "@/types";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc }) }));
import { OfficialNumbers, PersonNumbers } from "./OfficialNumbers";

const person = (id: string, name: string) => ({ id, employee_name: name, account_status: "active", department_id: "accounts", designation_id: "ea" }) as UserProfile;
const lists = { people: [person("u1", "ASHA DEMO"), person("u2", "MEERA DEMO")], departments: [{ id: "accounts", name: "Accounts", branch_id: null } as Department], designations: [{ id: "ea", label: "EA", is_active: true, master_type: "designation" } as DropdownMaster], branches: [] };
const number = { id: "n", phone: "9820044444", belongs_to: "designation", user_id: null, department_id: null, designation_id: "ea", label: null, moves: true, note: null, name: "EA", branch: null, can_edit: true, users: [{ id: "u1", name: "ASHA DEMO", since: "2026-12-01T00:00:00Z" }], before: [{ name: "OLD USER", from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" }] };
const elsewhere = { ...number, id: "x", phone: "9820099999", designation_id: "other", name: "MIS", users: [], before: [] };
beforeEach(() => { rpc.mockImplementation((name: string) => Promise.resolve({ data: name === "official_numbers_list" ? [number, elsewhere] : null, error: null })); });
afterEach(() => { cleanup(); rpc.mockReset(); });

it("hands a shared phone over and keeps who had it", async () => {
  render(<OfficialNumbers canAdd lists={lists} />);
  fireEvent.click(await screen.findByRole("button", { name: "Change 9820044444" }));
  expect(screen.getByText(/OLD USER/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove ASHA DEMO" }));
  fireEvent.change(screen.getByLabelText("Used now by", { selector: "select" }), { target: { value: "u2" } });
  fireEvent.click(screen.getByRole("button", { name: "Save number" }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("official_number_save", { p: expect.objectContaining({ id: "n", users: ["u2"], moves: true, designation_id: "ea" }) as unknown }));
});

it("adds a number for a team, and asks for what is missing", async () => {
  render(<OfficialNumbers canAdd lists={lists} />);
  fireEvent.click(await screen.findByRole("button", { name: "Add number" }));
  fireEvent.click(screen.getByRole("button", { name: "Save number" }));
  expect(screen.getByText("Enter a valid phone number.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "9820033333" } });
  fireEvent.change(screen.getByLabelText("Belongs to"), { target: { value: "team" } });
  fireEvent.click(screen.getByRole("button", { name: "Save number" }));
  expect(screen.getByText("Choose who the number belongs to.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Team name"), { target: { value: "Accounts team" } });
  fireEvent.click(screen.getByRole("button", { name: "Save number" }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("official_number_save", { p: expect.objectContaining({ belongs_to: "team", label: "Accounts team" }) as unknown }));
});

it("shows a person only the numbers they are reached on, and adds a second one of their own", async () => {
  const submit = vi.fn((event: Event) => event.preventDefault());
  render(<form onSubmit={(event) => submit(event.nativeEvent)}><PersonNumbers canAdd lists={lists} person={lists.people[0]!} /></form>);
  expect(await screen.findByText("9820044444")).toBeTruthy();
  expect(screen.queryByText("9820099999")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add number" }));
  expect(screen.queryByLabelText("Belongs to")).toBeNull();
  fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "9820055555" } });
  fireEvent.click(screen.getByRole("button", { name: "Save number" }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("official_number_save", { p: expect.objectContaining({ belongs_to: "person", user_id: "u1", phone: "9820055555" }) as unknown }));
  expect(submit).not.toHaveBeenCalled();
});

it("shows nothing in the editor before the database has it, and no change buttons without the right", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "no function" } });
  const { container, unmount } = render(<PersonNumbers canAdd lists={lists} person={lists.people[0]!} />);
  await waitFor(() => expect(rpc).toHaveBeenCalled());
  expect(container.textContent).toBe("");
  unmount();
  rpc.mockResolvedValue({ data: [{ ...number, can_edit: false }], error: null });
  render(<OfficialNumbers canAdd={false} lists={lists} />);
  expect(await screen.findByText("9820044444")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
