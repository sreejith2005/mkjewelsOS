// Marketing analytics and CRM performance (migration 0565), of the CRM on screen (0566). Read only: permission-checked RPCs, masked numbers.
import { getSupabase as db } from "@jewelos/api-client/client";
import type { Json } from "@jewelos/api-client";
import type { CrmStore } from "@jewelos/core";
import type { CrmFilterList, CrmPerformanceFigure, CrmServerFilters } from "@jewelos/core/crmAnalytics";
import { crmRpc } from "./crmStore";
import { CRM_PAGE_SIZE, type CrmPage, type CrmVisitRow } from "./crmWorkspace";

const asJson = (value: unknown): Json => value as Json;

export type CrmDim = "state" | "city" | "source" | "community" | "branch" | "salesperson" | "zone";
/** One place, source, community, store or person. A client counts once in a row. */
export type CrmDimRow = Readonly<{
  key: string; label: string; walkins: number; clients: number; new_clients: number; buyers: number; non_buyers: number; new_buyers: number;
  leads: number; leads_converted: number; clients_total: number;
}>;
export type CrmPerformanceRow = Readonly<{
  key: string; label: string; walkins: number; clients: number; new_clients: number; buyers: number; non_buyers: number; sales: number;
  thank_you_note: number; companions: number; referrals: number; referral_givers: number;
} & Record<CrmPerformanceFigure, number>>;

export type CrmAnalytics = Readonly<{
  period: Readonly<{ from: string | null; to: string | null; today: string }>;
  database: Readonly<{ clients: number; buyers: number; non_buyers: number; leads: number; leads_converted: number; leads_open: number }>;
  totals: Readonly<Record<string, number>>;
  dims: Readonly<Partial<Record<CrmDim, readonly CrmDimRow[]>>>;
  reasons: readonly Readonly<{ label: string; clients: number; new_clients: number }>[];
  reasons_missing: number;
  reasons_by: readonly Readonly<{ reason: string; dim: "source" | "city" | "category"; label: string; clients: number }>[];
  categories: readonly Readonly<{ label: string; viewed: number; bought: number; ordered: number }>[];
  products: readonly Readonly<{ label: string; viewed: number; bought: number }>[];
  products_total: number;
  referrals: Readonly<{
    givers: number; received: number; came: number; bought: number; sales: number; family: number;
    top: readonly Readonly<{ client_code: string; client_name: string | null; given: number; came: number; bought: number }>[];
  }>;
  family: Readonly<{
    families: number; clients: number; members: number; members_new: number; walkins: number; buyers: number; sales: number; companions: number;
    top: readonly Readonly<{ household: string; client_code: string; client_name: string | null; members: number; walkins: number; buyers: number }>[];
  }>;
  crms: readonly CrmPerformanceRow[];
}>;

export type CrmFilterOption = Readonly<{ value: string; label: string; count: number }>;
export type CrmFilterOptions = Readonly<Partial<Record<CrmFilterList, readonly CrmFilterOption[]>>>;

/** The database does not have migrations 0565 and 0566 yet. */
export class CrmAnalyticsNotReady extends Error {
  constructor() { super("This report needs the database updates 0565 and 0566. Ask the person who runs JewelOS updates to apply it."); this.name = "CrmAnalyticsNotReady"; }
}
function failure(error: { code?: string; message: string }): Error {
  return error.code === "PGRST202" || error.code === "42883" ? new CrmAnalyticsNotReady() : error as Error;
}

/** For the CRM on screen, or for the one asked for (Reports reads each CRM by itself). */
export async function loadCrmAnalytics(filters: CrmServerFilters, store?: CrmStore): Promise<CrmAnalytics> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_analytics", store), { p_filters: asJson(filters) });
  if (error) throw failure(error);
  // Shape fixed by migration 0565.
  return data as unknown as CrmAnalytics;
}

export async function loadCrmAnalyticsOptions(): Promise<CrmFilterOptions> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_analytics_options"), {});
  if (error) throw failure(error);
  return data as unknown as CrmFilterOptions;
}

/** Which table row a figure is in. */
export type CrmAnalyticsRow = Readonly<{ dim: CrmDim | "crm" | "reason" | "category" | "product"; key: string }>;

export async function loadCrmAnalyticsDrill(filters: CrmServerFilters, key: string, row: CrmAnalyticsRow | undefined, page: number): Promise<CrmPage<CrmVisitRow>> {
  const { data, error } = await db().rpc(crmRpc("crm_v2_analytics_drill"), { p_filters: asJson(row ? { ...filters, row } : filters), p_key: key, p_offset: page * CRM_PAGE_SIZE, p_limit: CRM_PAGE_SIZE });
  if (error) throw failure(error);
  return data as unknown as CrmPage<CrmVisitRow>;
}
