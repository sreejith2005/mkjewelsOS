import type { PermissionKey } from "../permissions/catalog.ts";
import { parseCrmWorkspacePath, type CrmStorePaths, type CrmWorkspaceRoute } from "./paths.ts";

/** A CRM's pages, as the main menu lists them (owner brief 2026-12-17). */
export type CrmMenuPage = "walkin" | "dashboard" | "follow_ups" | "purchase_shifted" | "not_bought" | "referrals" | "clients" | "gifts";

/**
 * The order of a CRM's pages in the main menu: Walk-in (where the CRM opens), Dashboard, Follow-ups (premium design, 2026-12-22), Purchase Shifted,
 * Not Bought, Add Referrals, Client Database, and Offer Gift Data last (owner 2026-12-17). Calls was here from 0588
 * and is a section of its own since 0591 (owner 2026-12-21): /crm/calls opens /calls. The same list for
 * CRM V1 and CRM V2; each opens its own addresses (CRM_STORE_PATHS).
 */
export const CRM_MENU_PAGES: readonly Readonly<{ id: CrmMenuPage; label: string; path: keyof CrmStorePaths; permission?: PermissionKey }>[] = [
  { id: "walkin", label: "Walk-in", path: "walkin" },
  { id: "dashboard", label: "Dashboard", path: "dashboard" },
  { id: "follow_ups", label: "Follow-ups", path: "followUps" },
  { id: "purchase_shifted", label: "Purchase Shifted", path: "purchaseShifted" },
  { id: "not_bought", label: "Not Bought", path: "notBought" },
  { id: "referrals", label: "Add Referrals", path: "referrals", permission: "crm.referrals" },
  { id: "clients", label: "Client Database", path: "database" },
  { id: "gifts", label: "Offer Gift Data", path: "gifts", permission: "crm.gift_entries" },
];

/** The menu page an address belongs to: a walk-in visit is under Walk-in, a customer under Client Database. */
export function crmMenuPageOf(route: CrmWorkspaceRoute): CrmMenuPage {
  if (route.section === "database") return "clients";
  switch (route.view) {
    case "home": case "availability": case "form_setup": case "visit": return "walkin";
    case "client": case "clients": return "clients";
    // The old CRM address of Calls (0588) opens the Calls section; until it does, Dashboard is marked.
    case "calls": return "dashboard";
    default: return route.view;
  }
}

/** The same from an address; null outside the CRM. */
export function crmMenuPageOfPath(path: string): CrmMenuPage | null {
  const route = parseCrmWorkspacePath(path);
  return route ? crmMenuPageOf(route) : null;
}
