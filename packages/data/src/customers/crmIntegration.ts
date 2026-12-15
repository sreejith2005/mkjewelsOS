// How CRM V2 relates to the main client database (migration 0560). The mode is decided and
// enforced on the server; the app reads it only to avoid asking for what isolation refuses.
import { getSupabase as db } from "@jewelos/api-client/client";

export type CrmIntegrationMode = "isolated" | "linked" | "unified";

export type CrmIntegrationState = Readonly<{
  mode: CrmIntegrationMode;
  /** True for a Super Admin, who alone may change it; the rest is filled only for them. */
  can_change: boolean;
  version?: number;
  changed_at?: string | null;
  changed_by?: string | null;
  reason?: string | null;
  history?: readonly Readonly<{ from: string; to: string; version: number; at: string; reason: string; by: string | null }>[];
}>;

export async function loadCrmIntegrationMode(): Promise<CrmIntegrationState> {
  const { data, error } = await db().rpc("settings_crm_integration_mode");
  if (error) throw error;
  // Shape fixed by migration 0560.
  return data as unknown as CrmIntegrationState;
}

export async function setCrmIntegrationMode(mode: "isolated" | "linked", reason: string, expectedVersion: number): Promise<CrmIntegrationState> {
  const { data, error } = await db().rpc("settings_crm_integration_mode_set", { p_mode: mode, p_reason: reason, p_expected_version: expectedVersion });
  if (error) throw error;
  return data as unknown as CrmIntegrationState;
}

export type CrmV2StoreCounts = Readonly<Record<string, number>>;
export type CrmV2StoreReport = Readonly<{
  mode: CrmIntegrationMode;
  v2: CrmV2StoreCounts;
  archived: CrmV2StoreCounts;
  v2_by_source: CrmV2StoreCounts;
  moved_from_main_by_0536: number;
  pending_visits: number;
  pending_visits_older_than_today: number;
  referrals_with_v2_customers: number;
  gift_entries_with_v2_customers: number;
  capture_log: CrmV2StoreCounts;
  batches: readonly Readonly<{ action: "archive" | "restore"; at: string; reason: string; counts: CrmV2StoreCounts; by: string | null }>[];
}>;

/** Super Admin: a dry run of the CRM V2 store, or its archive / restore with the exact confirming words. */
export async function crmV2Store(action: "inventory" | "archive" | "restore", confirm: string | null = null, reason: string | null = null): Promise<CrmV2StoreReport> {
  const { data, error } = await db().rpc("settings_crm_v2_store", { p_action: action, p_confirm: confirm, p_reason: reason });
  if (error) throw error;
  return data as unknown as CrmV2StoreReport;
}

export type CustomerCaptureProblem = Readonly<{ submission_id: string; form: string | null; at: string; result: "failed" | "skipped"; error: string | null }>;

export async function loadCustomerCaptureProblems(): Promise<readonly CustomerCaptureProblem[]> {
  const { data, error } = await db().rpc("settings_customer_capture_problems", { p_limit: 50 });
  if (error) throw error;
  return (Array.isArray(data) ? data : []) as unknown as CustomerCaptureProblem[];
}

export async function retryCustomerCapture(submissionId: string): Promise<Readonly<{ result: string; error?: string }>> {
  const { data, error } = await db().rpc("settings_customer_capture_retry", { p_submission_id: submissionId });
  if (error) throw error;
  return data as unknown as Readonly<{ result: string; error?: string }>;
}
