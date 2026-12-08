import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({
  getSupabase: () => ({ rpc: api.rpc }),
}));

import { loadHomePinnedEmployees, saveHomePinnedEmployees } from "./homePins";

beforeEach(() => api.rpc.mockReset());

describe("loadHomePinnedEmployees", () => {
  it("maps rows in server order and keeps missing labels empty", async () => {
    api.rpc.mockResolvedValue({
      data: [
        { user_profile_id: "u1", employee_name: "Neha", branch_id: "b1", branch_name: "Main", department_id: "d1", department_name: "Sales", designation: "Executive", position: 0, in_progress_scope: true },
        { user_profile_id: "u2", employee_name: "Sumil", branch_id: "b2", branch_name: "Other", department_id: null, department_name: null, designation: null, position: 1, in_progress_scope: false },
      ],
      error: null,
    });
    await expect(loadHomePinnedEmployees()).resolves.toEqual([
      { id: "u1", name: "Neha", branchId: "b1", branchName: "Main", departmentId: "d1", departmentName: "Sales", designation: "Executive", countsVisible: true },
      { id: "u2", name: "Sumil", branchId: "b2", branchName: "Other", departmentId: null, departmentName: null, designation: null, countsVisible: false },
    ]);
    expect(api.rpc).toHaveBeenCalledWith("get_home_pinned_employees");
  });

  it("surfaces a refused read", async () => {
    const refusal = { code: "42501", message: "Quick delegation is not authorized" };
    api.rpc.mockResolvedValue({ data: null, error: refusal });
    await expect(loadHomePinnedEmployees()).rejects.toBe(refusal);
  });
});

describe("saveHomePinnedEmployees", () => {
  it("sends the whole ordered list", async () => {
    api.rpc.mockResolvedValue({ data: null, error: null });
    await saveHomePinnedEmployees(["u2", "u1"]);
    expect(api.rpc).toHaveBeenCalledWith("save_home_pinned_employees", { p_user_ids: ["u2", "u1"] });
  });

  it("surfaces a validation error", async () => {
    const refusal = { code: "22023", message: "Pin at most 20 people" };
    api.rpc.mockResolvedValue({ data: null, error: refusal });
    await expect(saveHomePinnedEmployees([])).rejects.toBe(refusal);
  });
});
