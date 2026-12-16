// Settings > CRM V2 data (migrations 0535 and 0560): CRM V2's own clients, and forms whose customer was not captured.
import { getSupabase as db } from "@jewelos/api-client/client";

export type CrmV2StoreCounts = Readonly<Record<string, number>>;
export type CrmV2StoreReport = Readonly<{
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

export type CustomerCaptureProblem = Readonly<{ submission_id: string; form: string | null; at: string; result: "failed" | "skipped"; error: string | null; /** The CRM it did not reach (migration 0567). */ crm?: string }>;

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
