import type { CustomerListFilterOptions } from "@jewelos/core";
import { loadCustomerViewPrefs, saveCustomerViewPrefs } from "./api";
import { clientsWaiting } from "./crmSession";

/** What the "Clients" button needs from the server: read after the page, never before it (useClientPages). */

/** Pairs waiting across the three duplicate reviews; null counts (no permission) add nothing. */
export function reviewCount(options: CustomerListFilterOptions | null): number {
  return (options?.duplicates_to_review ?? 0) + (options?.same_name_to_review ?? 0) + (options?.shared_phone_to_review ?? 0);
}
export const loadWaiting = async (): Promise<number> => reviewCount(await clientsWaiting());

/** The note is one of the parts of the CRM this person has put away (migration 0548), so it is gone on their other devices too. */
const NOTE = "client_pages_note";
export const noteSeen = async (): Promise<boolean> => ((await loadCustomerViewPrefs()).hidden ?? []).includes(NOTE);
export async function markNoteSeen(): Promise<void> {
  const prefs = await loadCustomerViewPrefs();
  if (!prefs.hidden?.includes(NOTE)) await saveCustomerViewPrefs({ ...prefs, hidden: [...prefs.hidden ?? [], NOTE] });
}
