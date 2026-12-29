import { describe, expect, it } from "vitest";
import { CLIENT_PAGES, CRM_MENU_PAGES, crmMenuPageOfPath, crmPageName } from "./crmMenu";
import { CRM_STORE_PATHS, parseCustomerMasterPath } from "./paths";

describe("a CRM's pages in the main menu (owner 2026-12-17)", () => {
  it("lists Walk-in first and Offer Gift Data last, in the owner's order (Calls is a section of its own since 0591)", () => {
    expect(CRM_MENU_PAGES.map((page) => page.label)).toEqual(["Walk-in", "Dashboard", "Follow-ups", "Purchase Shifted", "Not Bought", "Add Referrals", "Client Database", "Offer Gift Data"]);
  });
  it("marks the page an address belongs to, in either CRM", () => {
    for (const store of ["v1", "v2"] as const) {
      for (const page of CRM_MENU_PAGES) expect(crmMenuPageOfPath(CRM_STORE_PATHS[store][page.path])).toBe(page.id);
    }
    expect(crmMenuPageOfPath("/crm/master/c/MKC-100001")).toBe("clients");
    expect(crmMenuPageOfPath("/crm/v2/walk-in/22222222-2222-4222-8222-222222222222")).toBe("walkin");
    expect(crmMenuPageOfPath("/tasks")).toBeNull();
  });
});

describe("the client pages of CRM V1 (owner 2026-12-29)", () => {
  it("lists five pages, All clients first, each at its own address", () => {
    expect(CLIENT_PAGES.map((page) => page.label)).toEqual(["All clients", "Client overview", "Verified data", "Clean up data", "Review duplicates"]);
    for (const page of CLIENT_PAGES) expect(parseCustomerMasterPath(page.path)?.view).toBe(page.id);
  });
  it("asks for the permissions the database checks: 5, 4 or 3 pages", () => {
    const seen = (...allowed: string[]) => CLIENT_PAGES.filter((page) => !page.permission || allowed.includes(page.permission)).map((page) => page.id);
    expect(seen("customers.view_data_quality", "customers.review_duplicates")).toHaveLength(5);
    expect(seen("customers.review_duplicates")).toEqual(["list", "home", "verified", "review"]);
    expect(seen()).toEqual(["list", "home", "verified"]);
  });
  it("names the page Back goes to", () => {
    expect(["/crm/master", "/crm/master/review", "/crm", "/crm/v2/not-bought", "/crm/v2/clients", "/crm/master/c/MKC-100001", "/tasks"].map(crmPageName))
      .toEqual(["All clients", "Review duplicates", "Dashboard", "Not Bought", "Client Database", "MKC-100001", null]);
  });
});
