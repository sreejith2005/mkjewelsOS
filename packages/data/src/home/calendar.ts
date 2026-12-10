import { getSupabase } from "@jewelos/api-client/client";
import { isMissingRpc, markRpcMissing, rpcKnownMissing } from "./missingRpc";

/** One open task on Home's calendar card: the person's own, or one they gave someone else. */
export type HomeCalendarTask = Readonly<{
  id: string;
  title: string;
  due: string;
  status: string;
  priority: string | null;
  overdue: boolean;
  /** Created by the person for someone else (not assigned to them). */
  delegated: boolean;
  assignees: string | null;
}>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function parseTask(value: unknown): HomeCalendarTask | null {
  if (!isRecord(value) || typeof value.task_id !== "string" || typeof value.title !== "string" || typeof value.due !== "string") return null;
  return {
    id: value.task_id,
    title: value.title,
    due: value.due,
    status: typeof value.status === "string" ? value.status : "pending",
    priority: typeof value.priority === "string" ? value.priority : null,
    overdue: value.overdue === true,
    delegated: value.delegated === true,
    assignees: typeof value.assignees === "string" ? value.assignees : null,
  };
}

/**
 * get_home_calendar (migration 0527): the open tasks due from `from` up to
 * `to` (YYYY-MM-DD, tenant days) that the person does or gave to someone else,
 * the same set the Google Calendar sync writes. Null until 0527 is applied, so
 * the card keeps its older sources in that window.
 */
export async function loadHomeCalendar(from: string, to: string, signal?: AbortSignal): Promise<HomeCalendarTask[] | null> {
  if (rpcKnownMissing("get_home_calendar")) return null;
  let request = getSupabase().rpc("get_home_calendar", { p_from: from, p_to: to });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) {
    if (!isMissingRpc(error)) throw error;
    markRpcMissing("get_home_calendar");
    return null;
  }
  const tasks = isRecord(data) && Array.isArray(data.tasks) ? data.tasks : [];
  return tasks.map(parseTask).filter((task): task is HomeCalendarTask => task !== null);
}
