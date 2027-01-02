import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], rpc: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => {
  const query = { select: () => query, order: () => query, range: async () => ({ data: state.rows, error: null }) };
  return { getSupabase: () => ({ from: () => query, rpc: state.rpc }) };
});
import { syncBranchLists } from "./api";

const row = (id: string, master_type: string, label: string, value: string) => ({ id, master_type, label, value, sort_order: 0, is_active: true });
const sent = () => state.rpc.mock.calls.map(([, args]) => args as Record<string, unknown>);
beforeEach(() => {
  state.rpc.mockReset().mockResolvedValue({ data: null, error: null });
  state.rows = [row("c1", "crm_branch", "BANDRA", "BAN"), row("f1", "branch", "Bandra", "bandra"), row("f2", "branch", "CG Road", "cg_road")];
});

describe("branch lists of the CRM and forms", () => {
  it("get a new branch, the CRM with its code", async () => {
    expect(await syncBranchLists(null, { name: "Ra Ra Ru", code: "RARARU", is_active: true })).toEqual(["crm_branch", "branch"]);
    expect(sent()).toEqual([expect.objectContaining({ p_operation: "create", p_master_type: "crm_branch", p_value: "RARARU" }), expect.objectContaining({ p_operation: "create", p_master_type: "branch", p_value: "ra_ra_ru" })]);
  });
  it("follow a new name and a branch that is switched off, and keep the saved code", async () => {
    await syncBranchLists({ name: "BANDRA", code: "BAN", is_active: true }, { name: "BANDRA WEST", code: "BAN", is_active: false });
    expect(sent()).toEqual([expect.objectContaining({ p_record_id: "c1", p_label: "BANDRA WEST", p_value: "BAN", p_is_active: false }), expect.objectContaining({ p_record_id: "f1", p_label: "BANDRA WEST", p_value: "bandra" })]);
  });
  it("add no second name to the forms' list when an older branch is called differently there", async () => {
    const branch = { name: "CG ROAD AHMEDABAD", code: "CGA", is_active: true };
    expect(await syncBranchLists(branch, branch)).toEqual(["crm_branch"]);
  });
  it("leave a company without these lists alone", async () => {
    state.rows = [];
    expect(await syncBranchLists(null, { name: "Pune", code: "PUN", is_active: true })).toEqual([]);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it("keeps a deleted branch choice hidden when the branch is renamed", async () => {
    state.rows = state.rows.map((option) => ({ ...option, is_active: false, removed_at: "2026-12-30" }));
    await syncBranchLists({ name: "Bandra", code: "BAN", is_active: true }, { name: "Bandra West", code: "BAN", is_active: true });
    expect(sent()).toEqual([
      expect.objectContaining({ p_record_id: "c1", p_label: "Bandra West", p_is_active: false }),
      expect.objectContaining({ p_record_id: "f1", p_label: "Bandra West", p_is_active: false }),
    ]);
  });
});
