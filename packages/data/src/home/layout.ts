import { getSupabase } from "@jewelos/api-client/client";
import { isMissingRpc, markRpcMissing, rpcKnownMissing } from "./missingRpc";

export type HomeLayout = Readonly<{ hidden: readonly string[]; order: readonly string[] }>;

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** The Home sections a person has hidden (migration 0519). A permission manager may read or set someone else's. */
export async function loadHomeLayout(profileId?: string | null, signal?: AbortSignal): Promise<string[]> {
  let request = getSupabase().rpc("get_home_layout", profileId ? { p_profile: profileId } : {});
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  return strings(data);
}

export async function saveHomeLayout(profileId: string | null, hidden: readonly string[]): Promise<void> {
  const { error } = await getSupabase().rpc("save_home_layout", { p_profile: profileId, p_hidden: [...hidden] });
  if (error) throw error;
}

/** Hidden sections and their order (migration 0521); an empty order means the default. */
export async function loadHomeLayoutV2(profileId?: string | null, signal?: AbortSignal): Promise<HomeLayout> {
  // Before 0521 is applied the order cannot be stored; the hidden sections still can (0519).
  if (rpcKnownMissing("get_home_layout_v2")) return { hidden: await loadHomeLayout(profileId, signal), order: [] };
  let request = getSupabase().rpc("get_home_layout_v2", profileId ? { p_profile: profileId } : {});
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) {
    if (!isMissingRpc(error)) throw error;
    markRpcMissing("get_home_layout_v2");
    return { hidden: await loadHomeLayout(profileId, signal), order: [] };
  }
  const value = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
  return { hidden: strings(value.hidden), order: strings(value.order) };
}

/** What a save kept: `orderSaved` is false while the server has no 0521 yet (only hidden sections were saved). */
export type HomeLayoutSaveResult = Readonly<{ orderSaved: boolean }>;

export async function saveHomeLayoutV2(profileId: string | null, layout: HomeLayout): Promise<HomeLayoutSaveResult> {
  if (!rpcKnownMissing("save_home_layout_v2")) {
    const { error } = await getSupabase().rpc("save_home_layout_v2", { p_profile: profileId, p_hidden: [...layout.hidden], p_order: [...layout.order] });
    if (!error) return { orderSaved: true };
    if (!isMissingRpc(error)) throw error;
    markRpcMissing("save_home_layout_v2");
  }
  // 0519's save accepts the same section keys.
  await saveHomeLayout(profileId, layout.hidden);
  return { orderSaved: false };
}
