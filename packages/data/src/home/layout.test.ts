import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc: (name: string, args: unknown) => ({ abortSignal: () => mocks.rpc(name, args), then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => mocks.rpc(name, args).then(resolve, reject) }) }) }));
import { loadHomeLayoutV2, saveHomeLayoutV2 } from "./layout";
import { loadHomeMyWork } from "./myDay";
import { resetMissingRpcsForTests } from "./missingRpc";

const missing = { data: null, error: { code: "PGRST202", message: "Could not find the function", status: 404 } };
beforeEach(() => { mocks.rpc.mockReset(); resetMissingRpcsForTests(); });

it("reads the order when the server has it", async () => {
  mocks.rpc.mockResolvedValue({ data: { hidden: ["work"], order: ["reports", "work"] }, error: null });
  expect(await loadHomeLayoutV2()).toEqual({ hidden: ["work"], order: ["reports", "work"] });
});

it("falls back to the hidden sections before 0521 is applied, and stops asking for the missing function", async () => {
  mocks.rpc.mockImplementation((name: string) => Promise.resolve(name === "get_home_layout" ? { data: ["work"], error: null } : missing));
  expect(await loadHomeLayoutV2()).toEqual({ hidden: ["work"], order: [] });
  expect(await loadHomeLayoutV2()).toEqual({ hidden: ["work"], order: [] });
  expect(mocks.rpc.mock.calls.filter(([name]) => name === "get_home_layout_v2")).toHaveLength(1);
});

it("saves the hidden sections with the older function and says the order is not saved yet", async () => {
  mocks.rpc.mockImplementation((name: string) => Promise.resolve(name === "save_home_layout" ? { data: null, error: null } : missing));
  expect(await saveHomeLayoutV2(null, { hidden: ["reports"], order: ["work"] })).toEqual({ orderSaved: false });
  expect(mocks.rpc).toHaveBeenLastCalledWith("save_home_layout", { p_profile: null, p_hidden: ["reports"] });
});

it("passes a real refusal through instead of falling back", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Only a permission manager can set Home for someone else" } });
  await expect(saveHomeLayoutV2("p2", { hidden: [], order: [] })).rejects.toMatchObject({ code: "42501" });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it("reads the person's own work, tasks and FMS together, from get_home_my_work", async () => {
  mocks.rpc.mockResolvedValue({ data: { range: "today", total: 6, pending: 1, done: 4, overdue: 1, fms: 2 }, error: null });
  expect(await loadHomeMyWork("today")).toEqual({ total: 6, pending: 1, done: 4, overdue: 1 });
  expect(mocks.rpc).toHaveBeenCalledWith("get_home_my_work", { p_range: "today" });
});

it("reads the person's own figures from the one contract", async () => {
  mocks.rpc.mockResolvedValue({ data: { range: "overall", total: 100, pending: 1, done: 99, overdue: 0, fms: 33 }, error: null });
  expect(await loadHomeMyWork("overall")).toEqual({ total: 100, pending: 1, done: 99, overdue: 0 });
  expect(mocks.rpc).toHaveBeenCalledWith("get_home_my_work", { p_range: "overall" });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it.each([["a missing function", missing], ["a refusal", { data: null, error: { code: "42501", message: "Home is switched off" } }], ["an empty answer", { data: null, error: null }], ["figures that do not add up", { data: { total: 5, pending: 1, done: 1, overdue: 1 }, error: null }]])("reports %s as an error, never as zeros or as another list's count", async (_name, answer) => {
  mocks.rpc.mockResolvedValue(answer);
  await expect(loadHomeMyWork("today")).rejects.toBeTruthy();
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
