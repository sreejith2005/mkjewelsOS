// Settings > Customer data security (migration 0559): limits, the security log, and pausing a
// person's customer access. Every call is authorized on the server (settings.manage_organization).
import { getSupabase as db } from "@jewelos/api-client/client";
import type { Json } from "@jewelos/api-client";

export type CustomerSecurityLimits = Readonly<{ searches_per_minute: number; profiles_per_hour: number; reveals_per_day: number; updated_at?: string | null }>;

export type CustomerSecurityOverview = Readonly<{
  limits: CustomerSecurityLimits;
  today: Readonly<{ refused: number; rate_limited: number; exports: number; revealed: number }>;
  paused: readonly Readonly<{ user_profile_id: string; name: string; reason: string; paused_at: string; paused_by: string | null }>[];
}>;

export const CUSTOMER_SECURITY_KINDS = ["refused", "rate_limited", "export_started", "revealed"] as const;
export type CustomerSecurityKind = (typeof CUSTOMER_SECURITY_KINDS)[number];

export type CustomerSecurityLogRow = Readonly<{
  at: string; kind: CustomerSecurityKind; user_profile_id: string | null; name: string | null; what: string;
  message: string | null; reason: string | null; client_code: string | null; paused: boolean; protected: boolean;
}>;
export type CustomerSecurityLog = Readonly<{ rows: readonly CustomerSecurityLogRow[]; more: boolean }>;

export async function loadCustomerSecurityOverview(): Promise<CustomerSecurityOverview> {
  const { data, error } = await db().rpc("settings_customer_security_overview");
  if (error) throw error;
  // Shape fixed by migration 0559.
  return data as unknown as CustomerSecurityOverview;
}

export async function loadCustomerSecurityLog(kind: CustomerSecurityKind | null, offset: number, limit = 50): Promise<CustomerSecurityLog> {
  const { data, error } = await db().rpc("settings_customer_security_log", { p_kind: kind, p_limit: limit, p_offset: offset });
  if (error) throw error;
  return data as unknown as CustomerSecurityLog;
}

export async function saveCustomerSecurityLimits(limits: CustomerSecurityLimits): Promise<CustomerSecurityOverview> {
  const { searches_per_minute, profiles_per_hour, reveals_per_day } = limits;
  const { data, error } = await db().rpc("settings_customer_security_save_limits", { p_limits: { searches_per_minute, profiles_per_hour, reveals_per_day } as Json });
  if (error) throw error;
  return data as unknown as CustomerSecurityOverview;
}

export async function pauseCustomerAccess(userProfileId: string, reason: string): Promise<CustomerSecurityOverview> {
  const { data, error } = await db().rpc("settings_customer_security_pause", { p_user_profile_id: userProfileId, p_reason: reason });
  if (error) throw error;
  return data as unknown as CustomerSecurityOverview;
}

export async function restoreCustomerAccess(userProfileId: string): Promise<CustomerSecurityOverview> {
  const { data, error } = await db().rpc("settings_customer_security_restore", { p_user_profile_id: userProfileId });
  if (error) throw error;
  return data as unknown as CustomerSecurityOverview;
}
