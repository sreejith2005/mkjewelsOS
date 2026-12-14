import { Suspense, useEffect, useMemo } from "react";
import { crmLegacyWalkinRedirect, hasPermission, parseCrmWorkspacePath, type CrmWorkspaceRoute } from "@jewelos/core";
import { useOptionalAuth } from "@/auth/AuthContext";
import { lazyPage } from "@/lib/lazyPage";
import { EmptyState, SkeletonRows } from "@/features/customers/crmUi";
import { CrmNavigation } from "@/features/crm/CrmNavigation";
import { CustomerWatermark } from "@/features/customers/CustomerWatermark";

// Each section loads when it is opened, so the Dashboard does not carry the
// walk-in form engine or the Client database.
const CustomerMasterPage = lazyPage("crm-customer-master", () => import("@/pages/CustomerMasterPage").then((module) => ({ default: module.CustomerMasterPage })));
const CrmDashboardView = lazyPage("crm-dashboard", () => import("@/features/crm/CrmDashboardView").then((module) => ({ default: module.CrmDashboardView })));
const CrmPurchaseShiftedView = lazyPage("crm-purchase-shifted", () => import("@/features/crm/CrmListsView").then((module) => ({ default: module.CrmPurchaseShiftedView })));
const CrmNotBoughtView = lazyPage("crm-not-bought", () => import("@/features/crm/CrmListsView").then((module) => ({ default: module.CrmNotBoughtView })));
const CrmReferralsView = lazyPage("crm-referrals", () => import("@/features/crm/CrmReferralsView").then((module) => ({ default: module.CrmReferralsView })));
const CrmGiftsView = lazyPage("crm-gifts", () => import("@/features/crm/CrmGiftsView").then((module) => ({ default: module.CrmGiftsView })));
// CRM V2 (owner, 2026-12-10): its own screens over the same customer master.
const CrmV2Workspace = lazyPage("crm-v2", () => import("@/features/crmV2/CrmV2Workspace").then((module) => ({ default: module.CrmV2Workspace })));

const SECTION_PERMISSION = { referrals: "crm.referrals", gifts: "crm.gift_entries", v2: "crm.version_two" } as const;

/**
 * The CRM workspace (owner brief 2026-12-07): /crm opens the Dashboard; the
 * walk-in queue, Purchase Shifted, Not Bought, referrals and gift data sit
 * beside the Client database (/crm/master, unchanged). Hiding a section is a
 * convenience: every RPC behind it checks permission again.
 */
export function CrmWorkspacePage(props: { path: string; search: string; navigate: (to: string) => void }) {
  // Every CRM and customer page carries the viewer's watermark (CRM data protection, step E).
  return <><CustomerWatermark /><CrmWorkspaceContent {...props} /></>;
}

function CrmWorkspaceContent({ path, search, navigate }: { path: string; search: string; navigate: (to: string) => void }) {
  const auth = useOptionalAuth();
  const route: CrmWorkspaceRoute = useMemo(() => parseCrmWorkspacePath(path) ?? { section: "dashboard" }, [path]);
  const needed = route.section in SECTION_PERMISSION ? SECTION_PERMISSION[route.section as keyof typeof SECTION_PERMISSION] : null;
  const allowed = !needed || (!!auth?.access && hasPermission(auth.access, needed));
  // Walk-ins moved to CRM V2 (2026-12-14): an older /crm/walk-in address (a notification, a bookmark) is replaced by its CRM V2 one.
  const redirect = crmLegacyWalkinRedirect(path, search);
  useEffect(() => {
    if (!redirect) return;
    window.history.replaceState({}, "", redirect);
    navigate(redirect);
  }, [navigate, redirect]);
  // CRM V2 is its own menu entry with its own bar (2026-12-14), not a page of CRM's.
  if (route.section === "v2") {
    return (
      <Suspense fallback={<SkeletonRows label="Loading" rows={6} />}>
        {!allowed ? <EmptyState title="You cannot open CRM V2">Ask an admin if you need it.</EmptyState> : <CrmV2Workspace navigate={navigate} route={route} search={search} />}
      </Suspense>
    );
  }
  return (
    <CrmNavigation current={route.section} navigate={navigate}>
      <Suspense fallback={<SkeletonRows label="Loading" rows={6} />}>
        {!allowed ? <EmptyState title="You cannot open this CRM section">Ask an admin if you need it.</EmptyState> : renderSection(route, path, search, navigate)}
      </Suspense>
    </CrmNavigation>
  );
}

function renderSection(route: CrmWorkspaceRoute, path: string, search: string, navigate: (to: string) => void) {
  switch (route.section) {
    case "database": return <CustomerMasterPage navigate={navigate} path={path} />;
    case "purchase_shifted": return <CrmPurchaseShiftedView branchId={route.branchId} navigate={navigate} />;
    case "not_bought": return <CrmNotBoughtView navigate={navigate} />;
    case "referrals": return <CrmReferralsView navigate={navigate} />;
    case "gifts": return <CrmGiftsView navigate={navigate} />;
    case "dashboard": return <CrmDashboardView navigate={navigate} />;
    case "v2": return <CrmV2Workspace navigate={navigate} route={route} search={search} />;
  }
}
