/** The parts of Reports that came from Home (owner 2026-12-23). They are addressed by ?view=, because Management insights uses ?tab= itself. */
export type ReportView = "em" | "insights" | "supervision";

/** Keys only a Management insights link carries. Such a link (or a saved view) still opens insights. */
const INSIGHTS_ONLY_KEYS = ["metric", "group", "groupBy", "preset", "tab", "designation_id", "category_id", "stage_id", "task_type", "priority", "status", "source"];

/** The view a /reports address asks for. */
export function reportViewOf(search: string): ReportView | null {
  const view = new URLSearchParams(search).get("view");
  return view === "em" || view === "insights" || view === "supervision" ? view : null;
}

/**
 * Where an older Dashboard address (a notification, a bookmark, a saved view) lives now: insights, supervision and
 * everyone's performance in Reports. Null: it is the person's own performance, which stays on Home.
 */
export function movedDashboardPath(search: string): string | null {
  const params = new URLSearchParams(search);
  const view = params.get("view");
  if (view === "insights" || view === "supervision") return `/reports?${params}`;
  if (params.get("scope") === "team") { params.set("view", "em"); return `/reports?${params}`; }
  if (view !== "performance" && INSIGHTS_ONLY_KEYS.some((key) => params.has(key))) { params.set("view", "insights"); return `/reports?${params}`; }
  return null;
}
