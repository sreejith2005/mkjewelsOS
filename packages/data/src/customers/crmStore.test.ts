import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc: mocks.rpc }) }));
vi.mock("@jewelos/api-client/readRetry", () => ({ retryInterruptedRead: (read: () => unknown) => read() }));
import { lookupCustomerForForm } from "./api";
import { loadCrmAnalytics } from "./crmAnalytics";
import { dialCrmV2Clients, loadCrmV2Client360, lookupCrmV2Walkin } from "./crmV2";
import { loadCrmDashboard, loadCrmWalkinEntry, registerCrmWalkin, saveCrmWalkinDraft } from "./crmWorkspace";

const at = (pathname: string) => vi.stubGlobal("location", { pathname });
const called = () => mocks.rpc.mock.calls.map((call) => call[0] as string);
beforeEach(() => {
  mocks.rpc.mockReset();
  mocks.rpc.mockImplementation(() => Object.assign(Promise.resolve({ data: { rows: [], total: 0 }, error: null }), { abortSignal: () => Promise.resolve({ data: { rows: [], total: 0 }, error: null }) }));
});
afterEach(() => vi.unstubAllGlobals());

/** Everything a page of the CRM on screen asks for. */
async function ask() {
  await loadCrmDashboard({ period: "today" });
  await loadCrmAnalytics({ period: "today" });
  await lookupCrmV2Walkin("98200");
  await dialCrmV2Clients("98200", 0, new AbortController().signal);
  await registerCrmWalkin({ branch_id: "b", client_name: "Asha", phone: "9820053101", idempotency_key: "k" });
  await lookupCustomerForForm("client_phone", "9820053101");
}

describe("each CRM calls only its own functions (migration 0566)", () => {
  it("CRM V1 reads and writes the main client database", async () => {
    at("/crm/walkins");
    await ask();
    expect(called()).toEqual(["crm_v1_dashboard", "crm_v1_analytics", "crm_v1_walkin_lookup", "customer_list", "crm_v1_walkin_register", "crm_v1_form_lookup"]);
  });

  it("CRM V2, and every page outside CRM, uses CRM V2", async () => {
    for (const path of ["/crm/v2/dashboard", "/tasks/checklist", "/forms", "/"]) {
      at(path); mocks.rpc.mockClear();
      await ask();
      expect(called()).toEqual(["crm_dashboard", "crm_v2_analytics", "crm_v2_walkin_lookup", "crm_v2_customer_list", "crm_walkin_register", "crm_form_lookup"]);
    }
  });

  it("reads a customer in the CRM the Client ID belongs to, wherever it is opened", async () => {
    at("/tasks/checklist");
    await loadCrmV2Client360("MKC-1");
    at("/crm");
    await loadCrmV2Client360("MKV-1");
    expect(called()).toEqual(["crm_v1_client_360", "crm_v2_client_360"]);
  });

  it("saves a draft to the CRM its walk-in was opened in, also after leaving the page", async () => {
    at("/crm/walkins/q-1");
    await loadCrmWalkinEntry("q-1");
    at("/crm/v2/dashboard");
    await saveCrmWalkinDraft("q-1", "t", {}, 1);
    await loadCrmWalkinEntry("q-2");
    at("/crm");
    await saveCrmWalkinDraft("q-2", "t", {}, 1);
    expect(called()).toEqual(["crm_v1_walkin_entry", "crm_v1_walkin_save_draft", "crm_walkin_entry", "crm_walkin_save_draft"]);
  });
});
