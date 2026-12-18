import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc: mocks.rpc }) }));
vi.mock("@jewelos/api-client/readRetry", () => ({ retryInterruptedRead: (read: () => unknown) => read() }));
import { mergeCustomerRulePairs, unmergeCustomerRulePairs } from "./api";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `pair-${i + 1}`);
const timeout = { code: "57014", message: "The request took too long. Please try again in a moment." };

beforeEach(() => { mocks.rpc.mockReset(); });

it("merges a few pairs per call so each call ends inside the time limit", async () => {
  mocks.rpc.mockImplementation((_name: string, args: { p_ids: string[] }) => Promise.resolve({ data: { merged: args.p_ids.length, skipped: 0 }, error: null }));
  const progress: number[] = [];
  expect(await mergeCustomerRulePairs(ids(12), (done) => progress.push(done))).toBe(12);
  expect(mocks.rpc.mock.calls.map(([, args]) => (args as { p_ids: string[] }).p_ids.length)).toEqual([5, 5, 2]);
  expect(progress).toEqual([5, 10, 12]);
});

it("sends a call that ran out of time again one pair at a time", async () => {
  mocks.rpc.mockImplementation((_name: string, args: { p_ids: string[] }) => Promise.resolve(args.p_ids.length > 1
    ? { data: null, error: timeout }
    : { data: { merged: 1, skipped: 0 }, error: null }));
  expect(await mergeCustomerRulePairs(ids(3))).toBe(3);
  expect(mocks.rpc.mock.calls.map(([, args]) => (args as { p_ids: string[] }).p_ids)).toEqual([["pair-1", "pair-2", "pair-3"], ["pair-1"], ["pair-2"], ["pair-3"]]);
});

it("stops on any other error, and on a single pair that still runs out of time", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Section access denied" } });
  await expect(mergeCustomerRulePairs(ids(7))).rejects.toMatchObject({ code: "42501" });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  mocks.rpc.mockReset();
  mocks.rpc.mockResolvedValue({ data: null, error: timeout });
  await expect(mergeCustomerRulePairs(ids(1))).rejects.toMatchObject({ code: "57014" });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it("undoes merges the same way", async () => {
  mocks.rpc.mockImplementation((_name: string, args: { p_ids: string[] }) => Promise.resolve({ data: { undone: args.p_ids.length }, error: null }));
  expect(await unmergeCustomerRulePairs(ids(6))).toBe(6);
  expect(mocks.rpc.mock.calls.map(([name, args]) => [name, (args as { p_ids: string[] }).p_ids.length])).toEqual([["customer_rule_unmerge", 5], ["customer_rule_unmerge", 1]]);
});
