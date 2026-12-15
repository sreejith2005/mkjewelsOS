import { Suspense } from "react";
import { CrmV2ModeNote } from "./CrmV2ModeNote";
import {
  CRM_V2_CLIENTS_PATH, CRM_V2_GIFTS_PATH, CRM_V2_NOT_BOUGHT_PATH, CRM_V2_PATH, CRM_V2_PURCHASE_SHIFTED_PATH, CRM_V2_REFERRALS_PATH,
  crmV2ClientPath, crmV2PurchaseShiftedPath, hasPermission, type CrmWorkspaceRoute, type PermissionKey,
} from "@jewelos/core";
import { useOptionalAuth } from "@/auth/AuthContext";
import { lazyPage } from "@/lib/lazyPage";
import { EmptyState, SkeletonRows } from "@/features/customers/crmUi";
import { SectionBar } from "@/features/crm/CrmNavigation";
import { CrmV2Walkin } from "./CrmV2Walkin";
import { Client360 } from "./Client360";

// Each page loads when it is opened.
const CustomerMasterList = lazyPage("crm-v2-customer-master", () => import("@/pages/CustomerMasterPage").then((module) => ({ default: module.CustomerMasterList })));
const CrmWalkinVisit = lazyPage("crm-v2-walkin-visit", () => import("@/features/crm/CrmWalkinVisit").then((module) => ({ default: module.CrmWalkinVisit })));
const CrmPurchaseShiftedView = lazyPage("crm-purchase-shifted", () => import("@/features/crm/CrmListsView").then((module) => ({ default: module.CrmPurchaseShiftedView })));
const CrmNotBoughtView = lazyPage("crm-not-bought", () => import("@/features/crm/CrmListsView").then((module) => ({ default: module.CrmNotBoughtView })));
const CrmReferralsView = lazyPage("crm-referrals", () => import("@/features/crm/CrmReferralsView").then((module) => ({ default: module.CrmReferralsView })));
const CrmGiftsView = lazyPage("crm-gifts", () => import("@/features/crm/CrmGiftsView").then((module) => ({ default: module.CrmGiftsView })));

export type CrmV2View = Extract<CrmWorkspaceRoute, { section: "v2" }>;
type Page = "walkin" | "purchase_shifted" | "not_bought" | "referrals" | "gifts" | "clients";

const PAGES: readonly Readonly<{ id: Page; label: string; href: string; permission?: PermissionKey }>[] = [
  { id: "walkin", label: "Walk-in", href: CRM_V2_PATH },
  { id: "purchase_shifted", label: "Purchase shifted", href: CRM_V2_PURCHASE_SHIFTED_PATH },
  { id: "not_bought", label: "Not bought", href: CRM_V2_NOT_BOUGHT_PATH },
  { id: "referrals", label: "Add referrals", href: CRM_V2_REFERRALS_PATH, permission: "crm.referrals" },
  { id: "gifts", label: "Offer gift data", href: CRM_V2_GIFTS_PATH, permission: "crm.gift_entries" },
  { id: "clients", label: "Client database", href: CRM_V2_CLIENTS_PATH },
];

function pageOf(route: CrmV2View): Page {
  switch (route.view) {
    case "home": case "availability": case "form_setup": case "visit": return "walkin";
    case "client": return "clients";
    default: return route.view;
  }
}

/**
 * CRM V2 (owner 2026-12-10; own customer store 0535; own menu entry and its walk-ins, lists and Client
 * database 2026-12-14), over CRM V2's customers only. The route and `crm.version_two` are checked by the CRM
 * workspace; every read and write checks them again on the server.
 */
export function CrmV2Workspace({ route, search, navigate }: { route: CrmV2View; search: string; navigate: (to: string) => void }) {
  const access = useOptionalAuth()?.access;
  const pages = PAGES.filter((item) => !item.permission || (access ? hasPermission(access, item.permission) : false));
  const current = pageOf(route);
  const allowed = pages.some((item) => item.id === current);
  return (
    <SectionBar current={current} items={pages} label="CRM V2" navigate={navigate}>
      <CrmV2ModeNote />
      <Suspense fallback={<SkeletonRows label="Loading" rows={6} />}>
        {!allowed ? <EmptyState title="You cannot open this page">Ask an admin if you need it.</EmptyState>
          : route.view === "client" ? <Client360 clientCode={route.clientCode} key={route.clientCode} navigate={navigate} />
          : route.view === "clients" ? <CustomerMasterList onOpenClient={(code) => navigate(crmV2ClientPath(code))} store="v2" />
          : route.view === "visit" ? <CrmWalkinVisit backPath={CRM_V2_PATH} key={route.queueId} navigate={navigate} queueId={route.queueId} />
          : route.view === "purchase_shifted" ? <CrmPurchaseShiftedView branchId={route.branchId} navigate={navigate} storePath={crmV2PurchaseShiftedPath} />
          : route.view === "not_bought" ? <CrmNotBoughtView navigate={navigate} />
          : route.view === "referrals" ? <CrmReferralsView navigate={navigate} />
          : route.view === "gifts" ? <CrmGiftsView navigate={navigate} />
          : <CrmV2Walkin key={search} navigate={navigate} search={search} tab={route.view === "availability" ? "availability" : route.view === "form_setup" ? "setup" : "walkins"} />}
      </Suspense>
    </SectionBar>
  );
}
