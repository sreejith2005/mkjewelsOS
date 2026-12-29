import type { PermissionKey } from "../permissions/catalog.ts";
import {
  CRM_OVERVIEW_PATH, CUSTOMER_MASTER_PATH, CUSTOMER_REVIEW_PATH, CUSTOMER_STANDARDS_PATH, CUSTOMER_VERIFIED_PATH, parseCrmWorkspacePath, parseCustomerMasterPath,
  type CrmStorePaths, type CrmWorkspaceRoute, type CustomerMasterRoute,
} from "./paths.ts";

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

export type ClientPage = Exclude<CustomerMasterRoute["view"], "client" | "interaction">;
/**
 * The pages of CRM V1's Client Database, behind the "Clients" button (owner 2026-12-29). These are their names
 * everywhere: the menu, the page's title, Back, the browser tab, Ctrl K and Ask Kiara. The database checks the same permissions.
 */
export const CLIENT_PAGES: readonly Readonly<{ id: ClientPage; label: string; hint: string; path: string; permission?: PermissionKey }>[] = [
  { id: "list", label: "All clients", hint: "Search, filter and export everyone", path: CUSTOMER_MASTER_PATH },
  { id: "home", label: "Client overview", hint: "Totals and what needs attention", path: CRM_OVERVIEW_PATH },
  { id: "verified", label: "Verified data", hint: "Clients whose details were checked", path: CUSTOMER_VERIFIED_PATH },
  { id: "standards", label: "Clean up data", hint: "Fix spellings and wrong values", path: CUSTOMER_STANDARDS_PATH, permission: "customers.view_data_quality" },
  { id: "review", label: "Review duplicates", hint: "The same person saved twice", path: CUSTOMER_REVIEW_PATH, permission: "customers.review_duplicates" },
];
export const clientPageLabel = (view: ClientPage): string => CLIENT_PAGES.find((page) => page.id === view)!.label;

/** What a Back link calls the CRM page at an address; null outside the CRM. */
export function crmPageName(path: string): string | null {
  const route = parseCustomerMasterPath(path);
  if (route) return route.view === "client" || route.view === "interaction" ? route.code : clientPageLabel(route.view);
  const workspace = parseCrmWorkspacePath(path);
  if (!workspace) return null;
  if (workspace.section !== "database" && workspace.view === "client") return workspace.clientCode;
  const id = crmMenuPageOf(workspace);
  return CRM_MENU_PAGES.find((page) => page.id === id)!.label;
}
