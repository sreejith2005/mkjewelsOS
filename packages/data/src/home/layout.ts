import { getSupabase } from "@jewelos/api-client/client";

/** The Home sections a person has hidden (migration 0519). A permission manager may read or set someone else's. */
export async function loadHomeLayout(profileId?: string | null, signal?: AbortSignal): Promise<string[]> {
  let request = getSupabase().rpc("get_home_layout", profileId ? { p_profile: profileId } : {});
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  return Array.isArray(data) ? data.filter((item): item is string => typeof item === "string") : [];
}

export async function saveHomeLayout(profileId: string | null, hidden: readonly string[]): Promise<void> {
  const { error } = await getSupabase().rpc("save_home_layout", { p_profile: profileId, p_hidden: [...hidden] });
  if (error) throw error;
}
