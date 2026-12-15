// Client details in every form (owner request 2026-11-04): typing a phone number fills the form
// with what the customer master database knows about that person; a pincode fills city, state
// and country. Since 2026-11-20 this reads the customer database, not the retired CRM project.
import { CLIENT_PROFILE_KEYS, isMaskedPhone, type ClientProfileKey, type FormCrmServices } from "@jewelos/core";
import { lookupCustomerForForm } from "@jewelos/data/customers/api";

const PROFILE_KEYS: ReadonlySet<string> = new Set(CLIENT_PROFILE_KEYS);

export const customerFormServices: FormCrmServices = {
  lookup: async (kind, value) => {
    try {
      const found = await lookupCustomerForForm(kind, value);
      if (!found) return null;
      const details: Partial<Record<ClientProfileKey, string | null>> = {};
      // A masked number (0557) is never typed into a form: the person types it themselves.
      for (const [key, text] of Object.entries(found)) if (PROFILE_KEYS.has(key) && !isMaskedPhone(text)) details[key as ClientProfileKey] = text;
      const code = found.client_code;
      return code ? { details, clientCode: code } : { details };
    } catch {
      return null;
    }
  },
};
