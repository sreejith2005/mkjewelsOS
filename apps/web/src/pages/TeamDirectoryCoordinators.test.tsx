// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ manage: true, permissions: {} as Record<string, boolean>, update: vi.fn() }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ access: { profileId: "actor", permissions: { "users.manage": mocks.manage, ...mocks.permissions } }, profile: { tenant_id: "tenant", user_role: "admin" } }) }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: vi.fn() }));
vi.mock("@/lib/useMediaQuery", () => ({ useMediaQuery: () => true }));
vi.mock("@/pages/UserManagementPage", () => ({ AddUserForm: () => null, EditUser: () => null }));
vi.mock("@jewelos/data/users/api", () => ({ updateUserProfile: mocks.update }));
vi.mock("@jewelos/api-client", () => ({ supabase: { from: (table: string) => {
  const person = (id: string, name: string, account_status: string, working_status = "active") => ({ id, employee_name: name, employee_code: id, email: `${id}@example.invalid`, department_id: "dept", branch_id: "branch", account_status, working_status, user_role: "staff" });
  const records: Record<string, unknown[]> = {
    user_profiles: [person("asha", "Asha", "active"), person("ravi", "Ravi", "inactive"), person("old", "Old", "suspended"), person("actor", "Actor", "active")],
    departments: [{ id: "dept", branch_id: "branch", name: "Sales" }], branches: [{ id: "branch", name: "Branch" }], dropdown_masters: [],
  };
  const chain = { select: () => chain, eq: () => chain, is: () => chain, order: async () => ({ data: records[table] ?? [], error: null }) }; return chain;
} } }));
vi.mock("@/features/users/ProcessCoordinatorManager", () => ({ ProcessCoordinatorManager: ({ onClose }: { onClose?: () => void }) => <section aria-label="Process Coordinators panel"><button onClick={onClose} type="button">Close</button></section> }));
import { TeamDirectoryPage } from "./TeamDirectoryPage";
afterEach(() => { cleanup(); vi.resetAllMocks(); mocks.permissions = {}; window.history.replaceState({}, "", "/"); });

it("opens Process Coordinators from the Users header for people who may manage them", async () => {
  mocks.permissions = { "supervision.manage": true };
  render(<TeamDirectoryPage />); await act(async () => {});
  expect(screen.queryByRole("region", { name: "Process Coordinators panel" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Process Coordinators" }));
  expect(screen.getByRole("region", { name: "Process Coordinators panel" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("region", { name: "Process Coordinators panel" })).toBeNull();
});

it("opens it directly from a coverage link and hides it from everyone else", async () => {
  mocks.permissions = { "supervision.view_all": true };
  window.history.replaceState({}, "", "/users?tab=process-coordinators");
  render(<TeamDirectoryPage />); await act(async () => {});
  expect(screen.getByRole("region", { name: "Process Coordinators panel" })).toBeTruthy();
  cleanup(); mocks.permissions = {};
  render(<TeamDirectoryPage />); await act(async () => {});
  expect(screen.queryByRole("button", { name: "Process Coordinators" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Process Coordinators panel" })).toBeNull();
});
