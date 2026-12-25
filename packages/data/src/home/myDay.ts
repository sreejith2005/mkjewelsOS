import { getSupabase } from "@jewelos/api-client/client";

export type HomeMyWorkRange = "today" | "overall";

/**
 * The signed-in person's own work for Home's card (owner, 2026-12-09): tasks
 * and FMS steps together. total = pending + done + overdue.
 * - today: due today, still open from an earlier day, or completed today
 * - overall: everything ever given to the person
 * Both are the assignments every other figure counts (0618), so the person's report shows the same work.
 */
export type HomeMyWork = Readonly<{ total: number; pending: number; done: number; overdue: number }>;

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** An answer that cannot be read is an error, never a zero. */
export async function loadHomeMyWork(range: HomeMyWorkRange, signal?: AbortSignal): Promise<HomeMyWork> {
  let request = getSupabase().rpc("get_home_my_work", { p_range: range });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  const value = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
  const { total, pending, done, overdue } = value;
  if (!isCount(total) || !isCount(pending) || !isCount(done) || !isCount(overdue) || total !== pending + done + overdue) throw new Error("Your figures could not be read.");
  return { total, pending, done, overdue };
}
