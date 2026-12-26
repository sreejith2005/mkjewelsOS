import { beforeEach, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc }) }));

import { loadCustomerProfileRead } from "./api";

beforeEach(() => { rpc.mockReset(); });

it("reads the whole profile in one call", async () => {
  rpc.mockResolvedValue({ data: { overview: { a: 1 }, record: { b: 2 } }, error: null });
  expect(await loadCustomerProfileRead("MKC-100001")).toEqual({ overview: { a: 1 }, record: { b: 2 } });
  expect(rpc.mock.calls).toEqual([["customer_client_profile", { p_client_code: "MKC-100001" }]]);
});

it("reads the two functions it replaces until migration 0648 is applied", async () => {
  rpc.mockImplementation(async (name: string) => name === "customer_client_profile" ? { data: null, error: { code: "PGRST202", message: "not found" } }
    : { data: name === "customer_get_client_page" ? { b: 2 } : { a: 1 }, error: null });
  expect(await loadCustomerProfileRead("MKC-100001")).toEqual({ overview: { a: 1 }, record: { b: 2 } });
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(["customer_client_profile", "crm_v1_client_360", "customer_get_client_page"]);
});

it("passes a refusal on", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "53400", message: "Too many customer pages opened (100 an hour). Try again later." } });
  await expect(loadCustomerProfileRead("MKC-100001")).rejects.toMatchObject({ code: "53400" });
  expect(rpc).toHaveBeenCalledTimes(1);
});
