import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc: mocks.rpc }) }));
vi.mock("@jewelos/api-client/readRetry", () => ({ retryInterruptedRead: (read: () => unknown) => read() }));
import { crmV2TimelineFilterPayload, findCrmV2ByPhone, isCrmV2Merged, loadCrmV2Client360, loadCrmV2Timeline } from "./crmV2";

beforeEach(() => mocks.rpc.mockReset());

it("searches a number through crm_v2_find_by_phone", async () => {
  mocks.rpc.mockResolvedValue({ data: { phone: "919820053101", valid: true, matches: [] }, error: null });
  expect(await findCrmV2ByPhone("98200 53101")).toEqual({ phone: "919820053101", valid: true, matches: [] });
  expect(mocks.rpc).toHaveBeenCalledWith("crm_v2_find_by_phone", { p_phone: "98200 53101" });
});

it("sends only the timeline filters that are set", async () => {
  expect(crmV2TimelineFilterPayload({ kind: "all", order: "newest" })).toEqual({});
  expect(crmV2TimelineFilterPayload({ kind: "visit", from: "2026-12-01", to: "2026-12-10", branch: "Bandra", order: "oldest" }))
    .toEqual({ kind: "visit", from: "2026-12-01", to: "2026-12-10", branch: "Bandra", order: "oldest" });
  mocks.rpc.mockResolvedValue({ data: { timezone: "Asia/Kolkata", total: 0, counts: {}, entries: [] }, error: null });
  await loadCrmV2Timeline("MKC-1", { kind: "purchase" }, 40);
  expect(mocks.rpc).toHaveBeenCalledWith("crm_v2_timeline", { p_client_code: "MKC-1", p_filters: { kind: "purchase" }, p_offset: 40, p_limit: 40 });
});

it("tells a merged code apart from a Client 360, and passes errors through", async () => {
  mocks.rpc.mockResolvedValue({ data: { merged_into: "MKC-9" }, error: null });
  const merged = await loadCrmV2Client360("MKC-1");
  expect(isCrmV2Merged(merged)).toBe(true);
  mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "You cannot open CRM V2" } });
  await expect(loadCrmV2Client360("MKC-1")).rejects.toMatchObject({ code: "42501" });
});
