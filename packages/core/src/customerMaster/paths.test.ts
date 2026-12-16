import { describe, expect, it } from "vitest";
import {
  CRM_OVERVIEW_PATH, crmCustomerPath, crmInteractionPath, customerInteractionPath, customerProfilePath,
  crmFollowUpTaskClientPath, crmV2SourceLabel, isCrmV2ClientCode, parseCrmWorkspacePath, parseCustomerMasterPath,
} from "./paths";

describe("customer master links", () => {
  it("builds and reads a customer page address", () => {
    expect(customerProfilePath(" mkc-100234 ")).toBe("/crm/master/c/MKC-100234");
    expect(parseCustomerMasterPath("/crm/master/c/MKC-100234")).toEqual({ view: "client", code: "MKC-100234" });
    expect(parseCustomerMasterPath("/crm/master/review")).toEqual({ view: "review" });
    expect(parseCustomerMasterPath("/crm/master/table")).toEqual({ view: "table" });
    expect(parseCustomerMasterPath("/crm/master/standards")).toEqual({ view: "standards" });
    expect(parseCustomerMasterPath("/crm/master/c/mkc-100234")).toEqual({ view: "client", code: "MKC-100234" });
  });

  it("builds and reads an interaction page address", () => {
    expect(customerInteractionPath("MKI-1000001")).toBe("/crm/master/i/MKI-1000001");
    expect(parseCustomerMasterPath(customerInteractionPath("MKI-1000001"))).toEqual({ view: "interaction", code: "MKI-1000001" });
  });

  it("treats the root and anything malformed as the list", () => {
    expect(parseCustomerMasterPath("/crm/master")).toEqual({ view: "list" });
    expect(parseCustomerMasterPath(CRM_OVERVIEW_PATH)).toEqual({ view: "home" });
    // /crm is the CRM workspace Dashboard (2026-12-07), not a Client database page.
    expect(parseCustomerMasterPath("/crm")).toBeNull();
    expect(parseCustomerMasterPath("/crm/master/c/not-a-code")).toEqual({ view: "list" });
    expect(parseCustomerMasterPath("/crm/master/c/MKI-1000001")).toEqual({ view: "list" });
    expect(parseCustomerMasterPath("/crm/master/c/%E0%A4%A")).toEqual({ view: "list" });
    expect(parseCustomerMasterPath("/crm/master/x")).toEqual({ view: "list" });
  });

  it("ignores addresses outside the customer master", () => {
    expect(parseCustomerMasterPath("/crm/masterplan")).toBeNull();
    expect(parseCustomerMasterPath("/tasks")).toBeNull();
  });

  it("reads the CRM workspace addresses", () => {
    const id = "3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b";
    expect(parseCrmWorkspacePath("/crm")).toEqual({ section: "v1", view: "dashboard" });
    expect(parseCrmWorkspacePath("/crm/")).toEqual({ section: "v1", view: "dashboard" });
    expect(parseCrmWorkspacePath("/crm/unknown")).toEqual({ section: "v1", view: "dashboard" });
    // Walk-ins live in CRM V2 since 2026-12-14: the older addresses open there.
    expect(parseCrmWorkspacePath("/crm/walk-in")).toEqual({ section: "v2", view: "home" });
    expect(parseCrmWorkspacePath("/crm/walk-in/queue")).toEqual({ section: "v2", view: "home" });
    expect(parseCrmWorkspacePath("/crm/walk-in/availability")).toEqual({ section: "v2", view: "availability" });
    expect(parseCrmWorkspacePath(`/crm/walk-in/visit/${id.toUpperCase()}`)).toEqual({ section: "v2", view: "visit", queueId: id });
    expect(parseCrmWorkspacePath("/crm/walk-in/visit/not-an-id")).toEqual({ section: "v2", view: "home" });
    expect(parseCrmWorkspacePath(`/crm/purchase-shifted/${id}`)).toEqual({ section: "v1", view: "purchase_shifted", branchId: id });
    expect(parseCrmWorkspacePath("/crm/purchase-shifted")).toEqual({ section: "v1", view: "purchase_shifted", branchId: null });
    expect(parseCrmWorkspacePath("/crm/not-bought")).toEqual({ section: "v1", view: "not_bought" });
    expect(parseCrmWorkspacePath("/crm/referrals")).toEqual({ section: "v1", view: "referrals" });
    expect(parseCrmWorkspacePath("/crm/offer-gifts")).toEqual({ section: "v1", view: "gifts" });
    expect(parseCrmWorkspacePath("/crm/master")).toEqual({ section: "database" });
    expect(parseCrmWorkspacePath("/crm/master/c/MKC-1")).toEqual({ section: "database" });
    expect(parseCrmWorkspacePath("/crmx")).toBeNull();
    expect(parseCrmWorkspacePath("/tasks")).toBeNull();
  });
});

describe("CRM V2 paths", () => {
  it("opens CRM V2 home and a customer's Client 360", async () => {
    const { CRM_V2_PATH, crmV2ClientPath } = await import("./paths");
    expect(parseCrmWorkspacePath(CRM_V2_PATH)).toEqual({ section: "v2", view: "home" });
    expect(parseCrmWorkspacePath("/crm/v2/")).toEqual({ section: "v2", view: "home" });
    expect(parseCrmWorkspacePath("/crm/v2/dashboard")).toEqual({ section: "v2", view: "dashboard" });
    expect(parseCrmWorkspacePath(crmV2ClientPath("MKC-000123"))).toEqual({ section: "v2", view: "client", clientCode: "MKC-000123" });
    expect(parseCrmWorkspacePath("/crm/v2/clients/mkc-000123")).toEqual({ section: "v2", view: "client", clientCode: "MKC-000123" });
    expect(parseCrmWorkspacePath("/crm/v2/clients/%3Cscript%3E")).toEqual({ section: "v2", view: "clients" });
    expect(parseCrmWorkspacePath("/crm/v2/clients")).toEqual({ section: "v2", view: "clients" });
  });

  it("opens CRM V2's walk-in, a walk-in's visit form and its Client database (0556)", async () => {
    const { CRM_V2_CLIENTS_PATH, crmV2WalkinPath, crmV2WalkinVisitPath } = await import("./paths");
    const id = "0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4a";
    expect(parseCrmWorkspacePath(CRM_V2_CLIENTS_PATH)).toEqual({ section: "v2", view: "clients" });
    expect(parseCrmWorkspacePath(crmV2WalkinVisitPath(id.toUpperCase()))).toEqual({ section: "v2", view: "visit", queueId: id });
    expect(parseCrmWorkspacePath("/crm/v2/walk-in/not-an-id")).toEqual({ section: "v2", view: "home" });
    expect(crmV2WalkinPath(" 98200 12345 ")).toBe("/crm/v2?q=98200%2012345");
    expect(crmV2WalkinPath("")).toBe("/crm/v2");
    expect(crmV2WalkinPath("9820012345", { branch: "b1", origin: "i1" })).toBe("/crm/v2?q=9820012345&branch=b1&origin=i1");
  });

  it("puts CRM's lists inside CRM V2 and moves older walk-in addresses there", async () => {
    const { crmLegacyWalkinRedirect, crmV2PurchaseShiftedPath } = await import("./paths");
    const id = "0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4a";
    expect(parseCrmWorkspacePath("/crm/v2/availability")).toEqual({ section: "v2", view: "availability" });
    expect(parseCrmWorkspacePath("/crm/v2/form-setup")).toEqual({ section: "v2", view: "form_setup" });
    expect(parseCrmWorkspacePath(crmV2PurchaseShiftedPath(id))).toEqual({ section: "v2", view: "purchase_shifted", branchId: id });
    expect(parseCrmWorkspacePath("/crm/v2/purchase-shifted")).toEqual({ section: "v2", view: "purchase_shifted", branchId: null });
    expect(parseCrmWorkspacePath("/crm/v2/not-bought")).toEqual({ section: "v2", view: "not_bought" });
    expect(parseCrmWorkspacePath("/crm/v2/referrals")).toEqual({ section: "v2", view: "referrals" });
    expect(parseCrmWorkspacePath("/crm/v2/offer-gifts")).toEqual({ section: "v2", view: "gifts" });
    expect(crmLegacyWalkinRedirect(`/crm/walk-in/visit/${id}`, "")).toBe(`/crm/v2/walk-in/${id}`);
    expect(crmLegacyWalkinRedirect("/crm/walk-in/availability", "")).toBe("/crm/v2/availability");
    expect(crmLegacyWalkinRedirect("/crm/walk-in", "?phone=98200%2012345&name=Asha&branch=b1&origin=i1")).toBe("/crm/v2?q=98200%2012345&branch=b1&origin=i1");
    expect(crmLegacyWalkinRedirect("/crm/walk-in/queue", "")).toBe("/crm/v2");
    expect(crmLegacyWalkinRedirect("/crm/not-bought", "")).toBeNull();
  });
});

describe("CRM links by store (migration 0535)", () => {
  it("sends a customer to Client 360 in the CRM they are in (0566)", () => {
    expect(isCrmV2ClientCode(" mkv-120400 ")).toBe(true);
    expect(isCrmV2ClientCode("MKC-120400")).toBe(false);
    expect(isCrmV2ClientCode(null)).toBe(false);
    expect(crmCustomerPath("mkv-120400")).toBe("/crm/v2/clients/MKV-120400");
    expect(crmCustomerPath("MKC-100234")).toBe("/crm/clients/MKC-100234");
  });

  it("opens a CRM V2 customer's visit on their Client 360, a main visit on its own page", () => {
    expect(crmInteractionPath("MKI-9", "MKV-120400")).toBe("/crm/v2/clients/MKV-120400");
    expect(crmInteractionPath("MKI-9", "MKC-100234")).toBe("/crm/master/i/MKI-9");
    expect(crmInteractionPath("MKI-9", null)).toBe("/crm/master/i/MKI-9");
  });
});

describe("CRM V2 list sources (migration 0539)", () => {
  it("names where a CRM V2 customer came from", () => {
    expect(crmV2SourceLabel("crm_walkin")).toBe("Walk-in form");
    expect(crmV2SourceLabel("crm_referral")).toBe("Referral");
    expect(crmV2SourceLabel("app_form")).toBe("Form");
    expect(crmV2SourceLabel("app_fms")).toBe("FMS");
    expect(crmV2SourceLabel("walkin")).toBe("Other");
    expect(crmV2SourceLabel(null)).toBe("Not recorded");
  });
});

describe("a follow-up's task", () => {
  it("opens the client named at the end of its title, and only for CRM tasks", () => {
    expect(crmFollowUpTaskClientPath({ source: "crm", title: "Hot follow-up: Zzq (Test) (MKV-100021)" })).toBe("/crm/v2/clients/MKV-100021");
    expect(crmFollowUpTaskClientPath({ source: "manual", title: "Call (MKV-100021)" })).toBeNull();
    expect(crmFollowUpTaskClientPath({ source: "crm", title: "Call the client" })).toBeNull();
  });
});

describe("CRM V1 and CRM V2 are separate (migration 0566)", () => {
  it("gives both the same pages at their own addresses", async () => {
    const { CRM_STORE_PATHS, crmStoreVisitPath, crmStoreWalkinPath } = await import("./paths");
    const id = "0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4a";
    for (const store of ["v1", "v2"] as const) {
      const paths = CRM_STORE_PATHS[store];
      expect(parseCrmWorkspacePath(paths.dashboard)).toEqual({ section: store, view: "dashboard" });
      expect(parseCrmWorkspacePath(paths.walkin)).toEqual({ section: store, view: "home" });
      expect(parseCrmWorkspacePath(paths.availability)).toEqual({ section: store, view: "availability" });
      expect(parseCrmWorkspacePath(paths.formSetup)).toEqual({ section: store, view: "form_setup" });
      expect(parseCrmWorkspacePath(crmStoreVisitPath(store, id))).toEqual({ section: store, view: "visit", queueId: id });
      expect(crmStoreWalkinPath(store, "98200 12345")).toBe(`${paths.walkin}?q=98200%2012345`);
    }
  });

  it("knows the CRM from the address, and a customer's from the Client ID", async () => {
    const { crmStoreOfClient, crmStoreOfPath } = await import("./paths");
    for (const path of ["/crm", "/crm/walkins", "/crm/master/c/MKC-1", "/crm/clients/MKC-1"]) expect(crmStoreOfPath(path)).toBe("v1");
    for (const path of ["/crm/v2", "/crm/v2/clients/MKV-1", "/crm/walk-in/visit/x", "/home", "/forms", ""]) expect(crmStoreOfPath(path)).toBe("v2");
    expect([crmStoreOfClient("MKV-100001"), crmStoreOfClient("MKC-1")]).toEqual(["v2", "v1"]);
    expect(crmCustomerPath("mkc-12")).toBe("/crm/clients/MKC-12");
    expect(parseCrmWorkspacePath(crmCustomerPath("MKC-12"))).toEqual({ section: "v1", view: "client", clientCode: "MKC-12" });
  });
});
