// CRM V1 and CRM V2 are two separate CRMs with the same functions (migration 0566): crm_v1_<name> runs in the main
// client database, the crm_ / crm_v2_ one in CRM V2. This is the only place that chooses between them.
import { crmStoreOfClient, currentCrmStore, type CrmStore } from "@jewelos/core";

/** The function of `name` for one CRM; by default the CRM on screen. */
export function crmRpc<Name extends `crm_${string}`>(name: Name, store: CrmStore = currentCrmStore()): Name {
  // Same arguments and result in both (generated from one body in 0566), so the type of `name` holds for either.
  return store === "v1" ? name.replace(/^crm_(v2_)?/, "crm_v1_") as Name : name;
}

/** The function for the CRM a customer is in, whatever page asks. */
export function clientRpc<Name extends `crm_${string}`>(name: Name, clientCode: string): Name {
  return crmRpc(name, crmStoreOfClient(clientCode));
}

// A walk-in being filled in stays with the CRM it was opened in, so a late save after leaving the page goes there too.
const visits = new Map<string, CrmStore>();

export function rememberVisitStore(queueId: string): void {
  visits.set(queueId, currentCrmStore());
}

export function visitRpc<Name extends `crm_${string}`>(name: Name, queueId: string): Name {
  return crmRpc(name, visits.get(queueId));
}
