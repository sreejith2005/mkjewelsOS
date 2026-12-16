import { Suspense, useEffect, useState, type ReactNode } from "react";
import { Ban, Database, Gauge, Gift, ShoppingBag, UserPlus, Users, type LucideIcon } from "lucide-react";
import { CRM_STORE_PATHS, crmCustomerPath, crmStoreOfClient, hasPermission, type CrmStore, type CrmStorePaths, type CrmWorkspaceRoute, type PermissionKey } from "@jewelos/core";
import { visitResultLabel } from "@jewelos/core/activityBrief";
import { useOptionalAuth } from "@/auth/AuthContext";
import { lazyPage } from "@/lib/lazyPage";
import { EmptyState, SkeletonRows } from "@/features/customers/crmUi";
import { useCrmWorkspace } from "@/features/crm/CrmShared";
import { CrmV2Frame, NewWalkinButton } from "./CrmV2Frame";
import { CrmV2Walkin } from "./CrmV2Walkin";
import { NewWalkin, type NewWalkinStart } from "./NewWalkin";
import { Client360 } from "./Client360";

// Each page loads when it is opened.
const CustomerMasterPage = lazyPage("crm-customer-master", () => import("@/pages/CustomerMasterPage").then((module) => ({ default: module.CustomerMasterPage })));
const CustomerMasterList = lazyPage("crm-v2-customer-master", () => import("@/pages/CustomerMasterPage").then((module) => ({ default: module.CustomerMasterList })));
const CrmV2Dashboard = lazyPage("crm-v2-dashboard", () => import("./CrmV2Dashboard").then((module) => ({ default: module.CrmV2Dashboard })));
const CrmWalkinVisit = lazyPage("crm-v2-walkin-visit", () => import("@/features/crm/CrmWalkinVisit").then((module) => ({ default: module.CrmWalkinVisit })));
const CrmPurchaseShiftedView = lazyPage("crm-purchase-shifted", () => import("@/features/crm/CrmListsView").then((module) => ({ default: module.CrmPurchaseShiftedView })));
const CrmNotBoughtView = lazyPage("crm-not-bought", () => import("@/features/crm/CrmListsView").then((module) => ({ default: module.CrmNotBoughtView })));
const CrmReferralsView = lazyPage("crm-referrals", () => import("@/features/crm/CrmReferralsView").then((module) => ({ default: module.CrmReferralsView })));
const CrmGiftsView = lazyPage("crm-gifts", () => import("@/features/crm/CrmGiftsView").then((module) => ({ default: module.CrmGiftsView })));

type Page = "dashboard" | "walkin" | "purchase_shifted" | "not_bought" | "referrals" | "gifts" | "clients";

const PAGES: readonly Readonly<{ id: Page; label: string; path: keyof CrmStorePaths; Icon: LucideIcon; permission?: PermissionKey }>[] = [
  { id: "dashboard", label: "Dashboard", path: "dashboard", Icon: Gauge },
  { id: "walkin", label: "Walk-in", path: "walkin", Icon: Users },
  { id: "purchase_shifted", label: "Purchase Shifted", path: "purchaseShifted", Icon: ShoppingBag },
  { id: "not_bought", label: "Not Bought", path: "notBought", Icon: Ban },
  { id: "referrals", label: "Add Referrals", path: "referrals", Icon: UserPlus, permission: "crm.referrals" },
  { id: "gifts", label: "Offer Gift Data", path: "gifts", Icon: Gift, permission: "crm.gift_entries" },
  { id: "clients", label: "Client Database", path: "database", Icon: Database },
];

function pageOf(route: CrmWorkspaceRoute): Page {
  if (route.section === "database") return "clients";
  switch (route.view) {
    case "home": case "availability": case "form_setup": case "visit": return "walkin";
    case "client": return "clients";
    default: return route.view;
  }
}

/**
 * One CRM: its dashboard, walk-ins, lists and clients (owner 2026-12-10 and 2026-12-14 for CRM V2). Since
 * 2026-12-16 (migration 0566) CRM V1 has the same pages over the main client database, and the two never read each
 * other: `store` is the CRM the address belongs to. CRM V1's Client database keeps all its own pages
 * (/crm/master). Permissions are checked again by every read and write.
 */
export function CrmV2Workspace({ route, path, search, navigate, store }: { route: CrmWorkspaceRoute; path: string; search: string; navigate: (to: string) => void; store: CrmStore }) {
  const access = useOptionalAuth()?.access;
  const paths = CRM_STORE_PATHS[store];
  const pages = PAGES.filter((item) => !item.permission || (access ? hasPermission(access, item.permission) : false)).map((item) => ({ ...item, href: paths[item.path] }));
  const current = pageOf(route);
  const allowed = pages.some((item) => item.id === current);
  const { info } = useCrmWorkspace();
  const canRegister = !!access && hasPermission(access, "crm.walkin") && !!info?.register_branches.length;
  // The New Walk-in dialog. An address with something typed (?q=, from a Client 360 or Purchase shifted) opens it on
  // the search; moving to another page closes it.
  const [adding, setAdding] = useState<NewWalkinStart | null>(null);
  const view = route.section === "database" ? "database" : route.view;
  useEffect(() => { setAdding(view === "home" && new URLSearchParams(search).get("q") ? "find" : null); }, [view, search]);
  const onNew = () => setAdding("dial");
  const shiftedPath = (branchId: string | null) => (branchId ? `${paths.purchaseShifted}/${encodeURIComponent(branchId)}` : paths.purchaseShifted);
  const page = (): ReactNode => {
    if (route.section === "database") return <div className="pt-4 sm:pt-6"><CustomerMasterPage navigate={navigate} path={path} /></div>;
    switch (route.view) {
      // A customer of the other CRM is nobody here.
      case "client": return crmStoreOfClient(route.clientCode) !== store ? <EmptyState title="Customer not found">No {store === "v1" ? "CRM V1" : "CRM V2"} customer has the ID {route.clientCode}.</EmptyState> : <Client360 clientCode={route.clientCode} key={route.clientCode} navigate={navigate} />;
      case "dashboard": return <CrmV2Dashboard navigate={navigate} />;
      case "clients": return <CustomerMasterList onOpenClient={(code) => navigate(crmCustomerPath(code))} store="v2" />;
      case "visit": return <CrmWalkinVisit backPath={paths.walkin} key={route.queueId} navigate={navigate} queueId={route.queueId} />;
      case "purchase_shifted": return <CrmPurchaseShiftedView branchId={route.branchId} navigate={navigate} storePath={shiftedPath} />;
      case "not_bought": return <CrmNotBoughtView navigate={navigate} statusLabel={visitResultLabel} />;
      case "referrals": return <CrmReferralsView navigate={navigate} />;
      case "gifts": return <CrmGiftsView navigate={navigate} />;
      default: return <CrmV2Walkin canRegister={canRegister} navigate={navigate} onNew={onNew} store={store} tab={route.view === "availability" ? "availability" : route.view === "form_setup" ? "setup" : "walkins"} />;
    }
  };
  return (
    <CrmV2Frame action={info ? <NewWalkinButton canRegister={canRegister} onClick={onNew} /> : null} compact={view === "client" || view === "visit"} current={current} items={pages} navigate={navigate} store={store}>
      <Suspense fallback={<SkeletonRows label="Loading" rows={6} />}>
        {allowed ? page() : <EmptyState title="You cannot open this page">Ask an admin if you need it.</EmptyState>}
      </Suspense>
      {adding && info ? <NewWalkin canRegister={canRegister} info={info} key={search} navigate={navigate} onClose={() => setAdding(null)} search={view === "home" ? search : ""} start={adding} /> : null}
    </CrmV2Frame>
  );
}
