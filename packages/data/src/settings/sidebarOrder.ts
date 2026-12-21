import { getSupabase } from "@jewelos/api-client/client";

export async function loadSidebarOrder(signal: AbortSignal): Promise<string[]> {
  const { data, error } = await getSupabase().rpc("get_company_sidebar_order").abortSignal(signal);
  if (error) throw error;
  return data;
}

export async function saveSidebarOrder(order: readonly string[], expected: readonly string[]): Promise<void> {
  const { error } = await getSupabase().rpc("save_company_sidebar_order", {
    p_order: [...order], p_expected_order: [...expected],
  });
  if (error) throw error;
}
