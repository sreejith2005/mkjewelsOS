import { lazy, Suspense } from "react";
import { CRM_V2_CLIENTS_PATH, CRM_V2_PATH, crmV2ClientPath } from "@jewelos/core";
import { SkeletonRows } from "@/features/customers/crmUi";
import { SectionBar } from "@/features/crm/CrmNavigation";
import { CrmV2Walkin } from "./CrmV2Walkin";
import { Client360 } from "./Client360";

// The Client database and the walk-in form engine load only when opened.
const CustomerMasterList = lazy(() => import("@/pages/CustomerMasterPage").then((module) => ({ default: module.CustomerMasterList })));
const CrmWalkinVisit = lazy(() => import("@/features/crm/CrmWalkinVisit").then((module) => ({ default: module.CrmWalkinVisit })));

export type CrmV2View =
  | Readonly<{ view: "home" }>
  | Readonly<{ view: "clients" }>
  | Readonly<{ view: "visit"; queueId: string }>
  | Readonly<{ view: "client"; clientCode: string }>;

const PAGES = [
  { id: "walkin", label: "Walk-in", href: CRM_V2_PATH },
  { id: "clients", label: "Client database", href: CRM_V2_CLIENTS_PATH },
] as const;

/**
 * CRM V2 (owner 2026-12-10; own customer store 0535; own menu entry 2026-12-14): Walk-in and its Client
 * database, over CRM V2's customers only. The route and `crm.version_two` are checked by the CRM workspace;
 * every read and write checks them again on the server.
 */
export function CrmV2Workspace({ route, search, navigate }: { route: CrmV2View; search: string; navigate: (to: string) => void }) {
  const current = route.view === "clients" || route.view === "client" ? "clients" : "walkin";
  return (
    <SectionBar current={current} items={PAGES} label="CRM V2" navigate={navigate}>
      <Suspense fallback={<SkeletonRows label="Loading" rows={6} />}>
        {route.view === "client" ? <Client360 clientCode={route.clientCode} key={route.clientCode} navigate={navigate} />
          : route.view === "clients" ? <CustomerMasterList onOpenClient={(code) => navigate(crmV2ClientPath(code))} store="v2" />
          : route.view === "visit" ? <CrmWalkinVisit backPath={CRM_V2_PATH} key={route.queueId} navigate={navigate} queueId={route.queueId} />
          : <CrmV2Walkin key={search} navigate={navigate} search={search} />}
      </Suspense>
    </SectionBar>
  );
}
