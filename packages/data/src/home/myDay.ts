import { getSupabase } from "@jewelos/api-client/client";
import { isMissingRpc, markRpcMissing, rpcKnownMissing } from "./missingRpc";

export type HomeMyDay = Readonly<{ assigned: number; done: number; onTime: number; late: number; overdue: number; open: number }>;

/**
 * The caller's own day (migration 0522): work due today, still open from an
 * earlier day, or finished today, with how much is done. Null while the
 * server does not have the function yet.
 */
export async function loadHomeMyDay(signal?: AbortSignal): Promise<HomeMyDay | null> {
  // Null before 0522 is applied: Home then counts from its own open-task list.
  if (rpcKnownMissing("get_home_my_day")) return null;
  let request = getSupabase().rpc("get_home_my_day");
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) {
    if (!isMissingRpc(error)) throw error;
    markRpcMissing("get_home_my_day");
    return null;
  }
  const value = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
  const count = (key: string) => typeof value[key] === "number" ? value[key] as number : 0;
  return { assigned: count("assigned"), done: count("done"), onTime: count("on_time"), late: count("late"), overdue: count("overdue"), open: count("open") };
}
