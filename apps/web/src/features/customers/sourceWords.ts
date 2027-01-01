import type { CustomerSourceBasis } from "@jewelos/core";

/** How a standard source is known (customer.client_sources.basis, migration 0681). */
export const CUSTOMER_SOURCE_BASIS: Readonly<Record<CustomerSourceBasis, string>> = {
  corrected: "Corrected in JewelOS",
  written: "Written in the first record",
  sheet: "From the first sheet they were in",
  understood: "Understood from another record",
  none: "No record says it",
};
