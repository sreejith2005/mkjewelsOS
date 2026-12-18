import { getSupabase as db } from "@jewelos/api-client/client";
import { parseCompanyInterfaceSetting, type CompanyInterfaceSetting } from "@jewelos/core";

/**
 * The answer to "which interface does this company use?".
 * - `ok`: the server's confirmed choice.
 * - `unavailable`: the server does not have the setting yet (an older
 *   database). Classic, and no point asking again this session.
 * - `denied`: the account may not read it (inactive, signed out). Fail closed: Classic.
 * Transient failures (network, timeouts) throw, so the caller keeps its last
 * valid choice and retries later.
 */
export type CompanyInterfaceRead =
  | Readonly<{ status: "ok"; setting: CompanyInterfaceSetting }>
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "denied" }>;

type PostgrestLikeError = { code?: string | undefined; message?: string | undefined };

/** PostgREST's "function not found" and Postgres' "undefined function". */
export function isMissingFunctionError(error: PostgrestLikeError | null | undefined): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}

export function isAuthorizationError(error: PostgrestLikeError | null | undefined): boolean {
  return error?.code === "42501" || error?.code === "PGRST301" || error?.code === "PGRST303";
}

export async function readCompanyInterface(): Promise<CompanyInterfaceRead> {
  const { data, error } = await db().rpc("get_company_interface");
  if (error) {
    if (isMissingFunctionError(error)) return { status: "unavailable" };
    if (isAuthorizationError(error)) return { status: "denied" };
    throw error;
  }
  const setting = parseCompanyInterfaceSetting(data);
  // An answer we cannot read is treated like a missing setting: Classic.
  return setting ? { status: "ok", setting } : { status: "unavailable" };
}
