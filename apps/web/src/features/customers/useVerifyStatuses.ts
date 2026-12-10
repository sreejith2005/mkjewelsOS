import { useEffect, useState } from "react";
import type { CustomerVerifyStatus } from "@jewelos/core";
import { loadCustomerVerifyStatuses } from "@jewelos/data/customers/api";

/**
 * Verified status of the customers a list shows (migration 0529), read once per
 * set of codes. Optional detail: a failed read only leaves the tags out.
 */
export function useVerifyStatuses(codes: readonly (string | null | undefined)[]): Readonly<Record<string, CustomerVerifyStatus>> {
  const key = [...new Set(codes.filter((code): code is string => Boolean(code)))].sort().join(",");
  const [statuses, setStatuses] = useState<Readonly<Record<string, CustomerVerifyStatus>>>({});
  useEffect(() => {
    if (!key) { setStatuses({}); return; }
    let current = true;
    loadCustomerVerifyStatuses(key.split(",")).then((value) => { if (current) setStatuses(value); }).catch(() => { if (current) setStatuses({}); });
    return () => { current = false; };
  }, [key]);
  return statuses;
}
