import { Suspense, useEffect, useMemo } from "react";
import { crmLegacyWalkinRedirect, hasPermission, parseCrmWorkspacePath, type CrmStore, type CrmWorkspaceRoute } from "@jewelos/core";
import { useOptionalAuth } from "@/auth/AuthContext";
import { lazyPage } from "@/lib/lazyPage";
import { EmptyState, SkeletonRows } from "@/features/customers/crmUi";
import { Reading } from "@/components/reading";
import { CustomerWatermark } from "@/features/customers/CustomerWatermark";
import { replaceUrl } from "@/lib/backStack";

// CRM V1 and CRM V2 are the same pages, each over its own customers (owner 2026-12-16, migration 0566).
const CrmV2Workspace = lazyPage("crm-v2", () => import("@/features/crmV2/CrmV2Workspace").then((module) => ({ default: module.CrmV2Workspace })));

/**
 * The CRM section: CRM V1 (/crm) over the main client database and CRM V2 (/crm/v2) over its own customers. Hiding a
 * page is a convenience: every RPC behind it checks permission again, and reads one CRM only.
 */
export function CrmWorkspacePage(props: { path: string; search: string; navigate: (to: string) => void }) {
  // Every CRM and customer page carries the viewer's watermark (CRM data protection, step E).
  return <><CustomerWatermark /><Reading><CrmWorkspaceContent {...props} /></Reading></>;
}

function CrmWorkspaceContent({ path, search, navigate }: { path: string; search: string; navigate: (to: string) => void }) {
  const access = useOptionalAuth()?.access;
  const route: CrmWorkspaceRoute = useMemo(() => parseCrmWorkspacePath(path) ?? { section: "v1", view: "dashboard" }, [path]);
  // Walk-ins moved to CRM V2 (2026-12-14): an older /crm/walk-in address (a notification, a bookmark) is replaced by its CRM V2 one.
  const redirect = crmLegacyWalkinRedirect(path, search);
  useEffect(() => {
    if (!redirect) return;
    replaceUrl(redirect);
    navigate(redirect);
  }, [navigate, redirect]);
  const store: CrmStore = route.section === "v2" ? "v2" : "v1";
  const allowed = store === "v1" || (!!access && hasPermission(access, "crm.version_two"));
  return (
    <Suspense fallback={<SkeletonRows label="Loading" rows={6} />}>
      {!allowed ? <EmptyState title="You cannot open CRM V2">Ask an admin if you need it.</EmptyState> : <CrmV2Workspace key={store} navigate={navigate} path={path} route={route} search={search} store={store} />}
    </Suspense>
  );
}
