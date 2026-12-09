// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ context: vi.fn(), load: vi.fn() }));
vi.mock("./api", () => ({ fetchPermissionAdminContext: mocks.context, fetchUserAccessBreakdown: vi.fn(), saveDesignationPermissions: vi.fn(), saveRolePermissions: vi.fn(), saveUserAccess: vi.fn(), saveDepartmentPermissions: vi.fn() }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ access: { permissions: { "permissions.manage": true }, profileId: "actor" }, profile: { id: "actor", tenant_id: "tenant" }, refreshAccess: vi.fn() }) }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: () => undefined }));
vi.mock("@jewelos/data/tasks/delegation", () => ({ loadQuickDelegationAccess: mocks.load, saveQuickDelegationAccess: vi.fn() }));

import { PermissionManagementPage } from "./PermissionManagementPage";

afterEach(cleanup);

it("has a Quick delegation tab with a switch per person, open straight away", async () => {
  mocks.context.mockReturnValue(new Promise(() => {}));
  mocks.load.mockResolvedValue([{ id: "ram", name: "Ram Rai Malani", code: null, role: "director", branchName: "Bandra", departmentName: null, designation: "Director", enabled: true }]);
  render(<PermissionManagementPage onBack={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Quick delegation" }));
  expect(await screen.findByRole("switch", { name: "Quick delegation for Ram Rai Malani" })).toBeTruthy();
  expect(screen.getByText(/1 person has it: Ram Rai Malani/)).toBeTruthy();
});
