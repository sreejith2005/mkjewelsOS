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
  await loadCrmV2Timeline("MKV-1", { kind: "purchase" }, 40);
  expect(mocks.rpc).toHaveBeenCalledWith("crm_v2_timeline", { p_client_code: "MKV-1", p_filters: { kind: "purchase" }, p_offset: 40, p_limit: 40 });
});

it("tells a merged code apart from a Client 360, and passes errors through", async () => {
  mocks.rpc.mockResolvedValue({ data: { merged_into: "MKV-9" }, error: null });
  const merged = await loadCrmV2Client360("MKV-1");
  expect(isCrmV2Merged(merged)).toBe(true);
  mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "You cannot open CRM V2" } });
  await expect(loadCrmV2Client360("MKV-1")).rejects.toMatchObject({ code: "42501" });
});

it("reads a tab and the family, and sends the writes with their arguments", async () => {
  const { loadCrmV2Tab, loadCrmV2Family, createCrmV2FollowUp, closeCrmV2FollowUp, addCrmV2Remark, withdrawCrmV2Remark } = await import("./crmV2");
  mocks.rpc.mockResolvedValue({ data: { tab: "orders", total: 0, rows: [] }, error: null });
  await loadCrmV2Tab("MKV-1", "orders", 30);
  expect(mocks.rpc).toHaveBeenLastCalledWith("crm_v2_client_tab", { p_client_code: "MKV-1", p_tab: "orders", p_offset: 30, p_limit: 30 });
  mocks.rpc.mockResolvedValue({ data: { tab: "family", total: null, rows: { household: null, referred_by: null, referred_by_entries: [], referrals_given: [] } }, error: null });
  expect((await loadCrmV2Family("MKV-1")).household).toBeNull();
  mocks.rpc.mockResolvedValue({ data: { code: "MKFU-1" }, error: null });
  await createCrmV2FollowUp({ clientCode: "MKV-1", kind: "hot", dueAt: "2026-12-12T05:30:00.000Z", reason: "Call back" });
  expect(mocks.rpc).toHaveBeenLastCalledWith("crm_v2_create_follow_up", { p_client_code: "MKV-1", p_kind: "hot", p_due_at: "2026-12-12T05:30:00.000Z", p_reason: "Call back", p_assigned_to: null });
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  await closeCrmV2FollowUp("MKFU-1", "done");
  expect(mocks.rpc).toHaveBeenLastCalledWith("crm_v2_close_follow_up", { p_follow_up_code: "MKFU-1", p_status: "done", p_note: null });
  mocks.rpc.mockResolvedValue({ data: { id: "r1" }, error: null });
  await addCrmV2Remark("MKV-1", "Prefers evenings", true);
  expect(mocks.rpc).toHaveBeenLastCalledWith("crm_v2_add_remark", { p_client_code: "MKV-1", p_body: "Prefers evenings", p_important: true });
  mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "no" } });
  await expect(withdrawCrmV2Remark("r1")).rejects.toMatchObject({ code: "42501" });
});

it("reads consent and records a decision with every argument", async () => {
  const { loadCrmV2Consent, recordCrmV2Consent } = await import("./crmV2");
  mocks.rpc.mockResolvedValue({ data: { do_not_contact: false, statuses: [], history_total: 0, history: [] }, error: null });
  expect(isCrmV2Merged(await loadCrmV2Consent("MKV-1"))).toBe(false);
  expect(mocks.rpc).toHaveBeenLastCalledWith("crm_v2_consent", { p_client_code: "MKV-1" });
  await recordCrmV2Consent({ clientCode: "MKV-1", channels: ["whatsapp", "sms"], purposes: ["offers"], status: "opted_out", method: "phone_call", note: "Asked to stop" });
  expect(mocks.rpc).toHaveBeenLastCalledWith("crm_v2_record_consent", {
    p_client_code: "MKV-1", p_channels: ["whatsapp", "sms"], p_purposes: ["offers"], p_status: "opted_out", p_method: "phone_call",
    p_effective_at: null, p_note: "Asked to stop",
  });
  mocks.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "Choose at least one channel" } });
  await expect(recordCrmV2Consent({ clientCode: "MKV-1", channels: [], purposes: ["offers"], status: "opted_in", method: "in_person" })).rejects.toMatchObject({ code: "22023" });
});

it("reads the persona from the CRM the client belongs to, and nothing before migration 0569", async () => {
  const { loadCrmClientPersona } = await import("./crmV2");
  mocks.rpc.mockResolvedValue({ data: { tab: "persona", total: null, rows: { came_days: 2 } }, error: null });
  expect(await loadCrmClientPersona("MKC-1")).toEqual({ came_days: 2 });
  expect(mocks.rpc).toHaveBeenLastCalledWith("crm_v1_client_tab", { p_client_code: "MKC-1", p_tab: "persona" });
  mocks.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "Unknown tab" } });
  expect(await loadCrmClientPersona("MKV-1")).toBeNull();
  mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Not allowed" } });
  await expect(loadCrmClientPersona("MKV-1")).rejects.toMatchObject({ code: "42501" });
});
