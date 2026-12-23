import { getSupabase as db } from "@jewelos/api-client/client";
import { isStaleSaveError, parseCompanyInterfaceSetting, type CompanyInterface, type CompanyInterfaceSetting } from "@jewelos/core";
import { newRequestKey } from "../runtime";
import { isAuthorizationError, isMissingFunctionError } from "./companyInterface";

// Publishing is only for the Super Admin's Settings card, so it is kept apart
// from the read every device makes at startup.
export class CompanyInterfaceConflictError extends Error {
  constructor() {
    super("The company interface was changed by someone else. Check the current choice and confirm again.");
    this.name = "CompanyInterfaceConflictError";
  }
}

/**
 * Publishes the company interface. Only resolves with the server-confirmed
 * value; the database checks that the caller is the actual Super Admin.
 * The same request key replays the first answer, so a double tap is harmless.
 */
export async function publishCompanyInterface(next: CompanyInterface, expectedRevision: number, requestKey: string = newRequestKey()): Promise<CompanyInterfaceSetting> {
  const { data, error } = await db().rpc("set_company_interface_with_audit", { p_interface: next, p_expected_revision: expectedRevision, p_request_key: requestKey });
  if (error) {
    if (isStaleSaveError(error)) throw new CompanyInterfaceConflictError();
    if (isAuthorizationError(error)) throw new Error("Only the Super Admin can change the company interface.");
    if (isMissingFunctionError(error)) throw new Error("The company interface setting is not installed on the server yet.");
    throw new Error("The company interface could not be saved. Check your connection and try again.");
  }
  const setting = parseCompanyInterfaceSetting(data);
  if (!setting) throw new Error("The server's answer could not be read. Refresh to see the current choice.");
  return setting;
}
