import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EMPTY_CUSTOMER_LIST_FILTERS } from "@jewelos/core";
import { DEFAULT_CUSTOMER_EXPORT_SETTINGS } from "@jewelos/core/customerExport";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc }) }));
import { loadCustomerList, startCustomerExport } from "./api";

beforeEach(() => { rpc.mockResolvedValue({ data: { total: 0, rows: [], rules: 1, id: "e" }, error: null }); });
afterEach(() => { vi.resetAllMocks(); });
const filters = { ...EMPTY_CUSTOMER_LIST_FILTERS, city: "Pune" };
const start = () => startCustomerExport({ filters, pick: { exceptCodes: ["MKC-1"] }, columns: ["name", "phone"], settings: DEFAULT_CUSTOMER_EXPORT_SETTINGS, name: "x", reason: "reason", proof: true });

it("sends the list and its export the same request", async () => {
  await loadCustomerList(filters, 1, "main", ["store"]);
  expect(rpc).toHaveBeenLastCalledWith("customer_list", { p_filters: { cities: ["Pune"], franchise: "all", columns: ["store"] }, p_limit: 50, p_offset: 50 });
  await start();
  expect(rpc).toHaveBeenLastCalledWith("customer_export_start", { p_request: expect.objectContaining({
    table: { sort: "recent", cities: ["Pune"], franchise: "all", except_codes: ["MKC-1"], skip_do_not_call: true }, options: { phone_style: "plus", every_number: false, proof: true } }) });
});

it("refuses to show or export the wrong clients from a database without the update, and leaves the plain list working", async () => {
  rpc.mockResolvedValue({ data: { total: 3, rows: [], id: "e" }, error: null });
  await expect(loadCustomerList(filters, 0)).resolves.toMatchObject({ total: 3 });
  await expect(loadCustomerList(filters, 0, "main", ["store"])).rejects.toThrow("latest database update");
  await expect(loadCustomerList({ ...filters, columnSort: [{ field: "city", dir: "asc" }] }, 0)).rejects.toThrow("latest database update");
  await expect(start()).rejects.toThrow("latest database update");
});
