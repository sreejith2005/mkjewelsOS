import { describe, expect, it } from "vitest";
import { CRM_MENU_PAGES, crmMenuPageOfPath } from "./crmMenu";
import { CRM_STORE_PATHS } from "./paths";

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
