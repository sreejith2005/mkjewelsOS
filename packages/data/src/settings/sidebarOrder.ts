import { getSupabase } from "@jewelos/api-client/client";

export async function loadSidebarOrder(profileId: string, signal: AbortSignal): Promise<string[]> {
  const { data, error } = await getSupabase().from("user_preferences")
    .select("sidebar_order").eq("user_profile_id", profileId).abortSignal(signal).maybeSingle();
  if (error) throw error;
  return data?.sidebar_order ?? [];
}

export async function saveSidebarOrder(order: readonly string[]): Promise<string[]> {
  const { data, error } = await getSupabase().rpc("save_sidebar_order", { p_order: [...order] });
  if (error) throw error;
  return data;
}
