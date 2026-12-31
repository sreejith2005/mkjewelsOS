// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PermissionAdminContext, UserAccessBreakdown } from "./api";
import { PermissionManagementPage } from "./PermissionManagementPage";

const mocks = vi.hoisted(() => ({ context: vi.fn(), departmentSave: vi.fn(), breakdown: vi.fn(), save: vi.fn(), refresh: undefined as (() => Promise<void>) | undefined }));
vi.mock("./api", () => ({ fetchPermissionAdminContext: mocks.context, fetchUserAccessBreakdown: mocks.breakdown, saveDesignationPermissions: vi.fn(), saveRolePermissions: vi.fn(), saveUserAccess: mocks.save, saveDepartmentPermissions: mocks.departmentSave }));
vi.mock("@jewelos/data/attendance/salary", () => ({ loadSalaryAccess: vi.fn(async () => { throw new Error("not a salary master"); }), removeSalaryAccess: vi.fn(), saveSalaryAccess: vi.fn() }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ access: { permissions: { "permissions.manage": true }, profileId: "actor", baseRole: "super_admin" }, profile: { tenant_id: "tenant" }, refreshAccess: vi.fn() }) }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: ({ refresh }: { refresh: () => Promise<void> }) => { mocks.refresh = refresh; } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); mocks.refresh = undefined; });

const context: PermissionAdminContext = { crmByDepartment: true, departments: [], departmentOverrides: {}, roles: ["staff"], rolePermissions: {}, designations: [], designationOverrides: {}, users: [{ id: "target", employeeName: "Synthetic User", employeeCode: "TEST", role: "staff", designationId: null, departmentId: null, accountStatus: "active", dashboardAuthority: null, overrideCount: 0 }] };
const breakdown: UserAccessBreakdown = { profileId: "target", employeeName: "Synthetic User", employeeCode: "TEST", baseRole: "staff", departmentId: null, departmentName: null, designationId: null, designationLabel: null, dashboardAuthority: null, effectiveRole: "staff", rows: [{ key: "tasks.view", roleDefault: true, roleConfigured: false, department: null, designation: null, user: null, effective: true }] };

const card = (title: string) => fireEvent.click(screen.getByRole("button", { name: `Rights in ${title}` }));
const right = (name: string) => screen.getByRole("switch", { name });
const isOn = (name: string) => right(name).getAttribute("aria-checked");
const back = () => fireEvent.click(screen.getByRole("button", { name: "People" }));

const openTasks = async () => { fireEvent.click(await screen.findByRole("button", { name: /^Synthetic User/ })); await act(async () => {}); card("Tasks"); };
const show = async () => { render(<PermissionManagementPage onBack={() => {}} />); await act(async () => {}); };

it("opens on giving access to one person, a role, a department or a designation", async () => {
  mocks.context.mockResolvedValue(context); mocks.breakdown.mockResolvedValue(breakdown);
  await show();
  expect(within(screen.getByRole("group", { name: "Permission management" })).getAllByRole("button").map((item) => item.textContent)).toEqual(["Give access", "Who has access", "Quick delegation"]);
  const kinds = within(screen.getByRole("region", { name: "Whose access" })).getAllByRole("button");
  expect(kinds.map((item) => item.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);
  expect(kinds.map((item) => item.textContent)).toEqual([expect.stringMatching(/^One person/), expect.stringMatching(/^Role/), expect.stringMatching(/^Department/), expect.stringMatching(/^Designation/)]);
});

it("gives a whole section, view only, or one right, and says where each answer comes from", async () => {
  mocks.context.mockResolvedValue(context); mocks.breakdown.mockResolvedValue(breakdown); mocks.save.mockResolvedValue(breakdown);
  await show(); await openTasks();
  expect(isOn("Open Tasks for Synthetic User")).toBe("true"); expect(screen.getAllByText("From role Staff").length).toBeGreaterThan(0);
  const attendance = within(screen.getByRole("group", { name: "Attendance for Synthetic User" }));
  fireEvent.click(attendance.getByRole("button", { name: "View only" }));
  expect(attendance.getByRole("button", { name: "View only" }).getAttribute("aria-pressed")).toBe("true");
  card("Attendance");
  // Somebody who only looks still checks in for themselves, and sets up nothing.
  expect(isOn("Check in and out for Synthetic User")).toBe("true"); expect(isOn("See team attendance for Synthetic User")).toBe("true");
  expect(isOn("Set up attendance for Synthetic User")).toBe("false"); expect(isOn("Change attendance rules for Synthetic User")).toBe("false");
  fireEvent.click(screen.getByRole("button", { name: /^Save \d+ changes?$/ })); await act(async () => {});
  const [, authority, sent] = mocks.save.mock.calls[0]!;
  expect(authority).toBe("unchanged"); expect(sent["attendance.view_team"]).toBe("grant");
  // What the role gives or refuses anyway is not stored again.
  expect(sent).not.toHaveProperty(["attendance.check_in"]); expect(sent).not.toHaveProperty(["attendance.manage"]);
});

it("explains someone who is treated as another role, and gives their own role back", async () => {
  mocks.context.mockResolvedValue(context);
  mocks.breakdown.mockResolvedValue({ ...breakdown, baseRole: "hr", dashboardAuthority: "staff", effectiveRole: "staff" }); mocks.save.mockResolvedValue({ ...breakdown, baseRole: "hr", effectiveRole: "hr" });
  await show(); await openTasks();
  expect(screen.getByText("The role is HR, but this person is treated as Staff.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Use the rights of HR" }));
  fireEvent.click(screen.getByRole("button", { name: "Save 1 change" })); await act(async () => {});
  expect(mocks.save).toHaveBeenCalledWith("target", null, {});
});

it("explicitly promotes a legacy Dashboard authority override to the shared System role", async () => {
  const legacy = { ...breakdown, dashboardAuthority: "super_admin", effectiveRole: "super_admin" } as const;
  const promoted = { ...breakdown, baseRole: "super_admin", effectiveRole: "super_admin" } as const;
  mocks.context.mockResolvedValue(context);
  mocks.breakdown.mockResolvedValueOnce(legacy).mockResolvedValue(promoted);
  mocks.save.mockResolvedValue(promoted);
  await show(); await openTasks();
  fireEvent.click(screen.getByRole("radio", { name: "Super Admin (system role)" }));
  fireEvent.click(screen.getByRole("button", { name: "Save 1 change" })); await act(async () => {});
  expect(mocks.save).toHaveBeenCalledWith("target", "system_super_admin", {});
  expect(screen.getByText(/System role: Super Admin/)).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "Manager" })).toBeNull(); expect(screen.queryByRole("switch", { name: /^Open Tasks/ })).toBeNull();
});

it("saves an assignment denial for a department separately from section access", async () => {
  mocks.context.mockResolvedValue({ ...context, departments: [{ id: "dept", name: "Operations", branchName: null, isCrm: false }] });
  await show();
  fireEvent.click(screen.getByRole("button", { name: /^Department/ })); fireEvent.click(screen.getByRole("button", { name: /^Operations/ })); card("Tasks");
  fireEvent.click(within(screen.getByRole("group", { name: "Assign tasks to other users for Operations" })).getByRole("button", { name: "Off" }));
  fireEvent.click(screen.getByRole("button", { name: "Save 1 change" })); await act(async () => {});
  expect(mocks.departmentSave).toHaveBeenCalledWith("dept", { "tasks.assign_others": "deny" });
});

it("refreshes the person's saved access while keeping what is being changed", async () => {
  mocks.context.mockResolvedValue(context); mocks.breakdown.mockResolvedValue(breakdown);
  await show(); await openTasks();
  fireEvent.click(screen.getByRole("radio", { name: "Manager" })); fireEvent.click(right("Open Tasks for Synthetic User"));
  mocks.context.mockResolvedValue({ ...context });
  mocks.breakdown.mockResolvedValue({ ...breakdown, employeeName: "Updated User", dashboardAuthority: "admin", effectiveRole: "admin" });
  await act(async () => { await mocks.refresh?.(); });
  expect(mocks.breakdown).toHaveBeenCalledTimes(2);
  expect((screen.getByRole("radio", { name: "Manager" }) as HTMLInputElement).checked).toBe(true); expect(isOn("Open Tasks for Updated User")).toBe("false");
});

it("adopts remote authority when nothing is being changed", async () => {
  mocks.context.mockResolvedValue(context); mocks.breakdown.mockResolvedValue(breakdown);
  await show(); await openTasks();
  mocks.context.mockResolvedValue({ ...context }); mocks.breakdown.mockResolvedValue({ ...breakdown, dashboardAuthority: "manager", effectiveRole: "manager" });
  await act(async () => { await mocks.refresh?.(); });
  expect((screen.getByRole("radio", { name: "Manager" }) as HTMLInputElement).checked).toBe(true);
});

const two = { ...context, users: [...context.users, { ...context.users[0]!, id: "other", employeeName: "Other User" }] };
it("ignores a delayed read after another person is opened", async () => {
  let finish: ((value: UserAccessBreakdown) => void) | undefined;
  mocks.context.mockResolvedValue(two);
  mocks.breakdown.mockImplementationOnce(() => new Promise<UserAccessBreakdown>((resolve) => { finish = resolve; })).mockResolvedValueOnce({ ...breakdown, profileId: "other", employeeName: "Other User" });
  await show();
  fireEvent.click(screen.getByRole("button", { name: /^Synthetic User/ })); back(); fireEvent.click(screen.getByRole("button", { name: /^Other User/ })); await act(async () => {});
  await act(async () => { finish?.(breakdown); });
  card("Tasks"); expect(right("Open Tasks for Other User")).toBeTruthy(); expect(screen.queryByRole("switch", { name: "Open Tasks for Synthetic User" })).toBeNull();
});

it("asks before leaving unsaved changes, and ignores a delayed save after leaving", async () => {
  let finish: ((value: UserAccessBreakdown) => void) | undefined; const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  mocks.context.mockResolvedValue(two);
  mocks.breakdown.mockResolvedValueOnce(breakdown).mockResolvedValue({ ...breakdown, profileId: "other", employeeName: "Other User" });
  mocks.save.mockImplementation(() => new Promise<UserAccessBreakdown>((resolve) => { finish = resolve; }));
  await show(); await openTasks(); fireEvent.click(right("Open Tasks for Synthetic User"));
  back(); expect(ask).toHaveBeenCalledTimes(1); expect(right("Open Tasks for Synthetic User")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save 1 change" })); back(); fireEvent.click(screen.getByRole("button", { name: /^Other User/ })); await act(async () => {});
  await act(async () => { finish?.(breakdown); });
  card("Tasks"); expect(right("Open Tasks for Other User")).toBeTruthy(); expect(screen.queryByText(/access saved/)).toBeNull();
});

it("keeps a change made while an earlier save is on its way", async () => {
  let finish: ((value: UserAccessBreakdown) => void) | undefined;
  mocks.context.mockResolvedValue(context); mocks.breakdown.mockResolvedValue(breakdown);
  mocks.save.mockImplementation(() => new Promise<UserAccessBreakdown>((resolve) => { finish = resolve; }));
  await show(); await openTasks();
  fireEvent.click(right("Open Tasks for Synthetic User")); fireEvent.click(screen.getByRole("button", { name: "Save 1 change" })); fireEvent.click(right("Open Tasks for Synthetic User"));
  await act(async () => { finish?.({ ...breakdown, rows: breakdown.rows.map((row) => ({ ...row, user: "deny", effective: false })) }); });
  expect(isOn("Open Tasks for Synthetic User")).toBe("true"); expect(screen.getByRole("button", { name: "Save 1 change" })).toBeTruthy();
});

it("does not replace a successful save with an older background read", async () => {
  let finishRead: ((value: UserAccessBreakdown) => void) | undefined;
  const saved: UserAccessBreakdown = { ...breakdown, rows: breakdown.rows.map((row) => ({ ...row, user: "deny", effective: false })) };
  mocks.context.mockResolvedValueOnce(context).mockResolvedValueOnce({ ...context }).mockImplementation(() => new Promise<PermissionAdminContext>(() => undefined));
  mocks.breakdown.mockResolvedValueOnce(breakdown).mockImplementationOnce(() => new Promise<UserAccessBreakdown>((resolve) => { finishRead = resolve; })).mockResolvedValue(saved);
  mocks.save.mockResolvedValue(saved);
  await show(); await openTasks(); await act(async () => { await mocks.refresh?.(); });
  fireEvent.click(right("Open Tasks for Synthetic User")); await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save 1 change" })); });
  await act(async () => { finishRead?.(breakdown); });
  expect(isOn("Open Tasks for Synthetic User")).toBe("false"); expect(screen.getByText("Taken away by name")).toBeTruthy();
});

it("lets a failed first read be tried again", async () => {
  mocks.context.mockResolvedValue(context); mocks.breakdown.mockRejectedValueOnce(new Error("Temporary read failure")).mockResolvedValueOnce(breakdown);
  await show(); fireEvent.click(screen.getByRole("button", { name: /^Synthetic User/ }));
  expect(await screen.findByText("Temporary read failure")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Retry|Try again/ })); });
  card("Tasks"); expect(right("Open Tasks for Synthetic User")).toBeTruthy();
});

it("ignores a delayed pre-save department context after the committed refresh", async () => {
  const before: PermissionAdminContext = { ...context, departments: [{ id: "sales", name: "Sales", branchName: null, isCrm: false }] };
  const after: PermissionAdminContext = { ...before, departmentOverrides: { sales: { "crm.view": "grant" } } };
  let resolve: ((value: PermissionAdminContext) => void) | undefined;
  mocks.context.mockResolvedValueOnce(before).mockImplementationOnce(() => new Promise<PermissionAdminContext>(r => { resolve = r; })).mockResolvedValue(after);
  await show(); fireEvent.click(screen.getByRole("button", { name: /^Department/ })); fireEvent.click(screen.getByRole("button", { name: /^Sales/ })); card("CRM section (clients and walk-ins)");
  const crm = () => within(screen.getByRole("group", { name: "Use CRM for Sales" })).getByRole("button", { name: "On" });
  let oldRead: Promise<void> | undefined;
  act(() => { oldRead = mocks.refresh?.(); });
  fireEvent.click(crm()); fireEvent.click(screen.getByRole("button", { name: "Save 1 change" })); await act(async () => {});
  await act(async () => { resolve?.(before); await oldRead; });
  expect(crm().getAttribute("aria-pressed")).toBe("true");
});
