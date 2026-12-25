import { defaultFmsWorkspaceFilters } from "@jewelos/core";
import { loadFmsTaskWorkspace } from "@jewelos/data/fms/taskWorkspace";
import { ChevronRight, Clock } from "@/components/icons";
import { useFmsRead } from "./useFmsRead";

/**
 * Open FMS work that Today leaves out: due on a later day, or with no date at all. Today never
 * claims it is due now, and never hides that it exists; one tap shows all of it.
 */
export function LaterFmsWork({ actorId, onShowAll, refreshKey, team }: Readonly<{ actorId: string; onShowAll: () => void; refreshKey: number; team: boolean }>) {
  const scope = team ? "all" as const : "mine" as const;
  const { data } = useFmsRead(true, `later|${actorId}|${scope}`, async () => {
    const read = (dateScope: "today" | "overall") => loadFmsTaskWorkspace({ ...defaultFmsWorkspaceFilters(), status: "active", scope, dateScope });
    const [today, all] = await Promise.all([read("today"), read("overall")]);
    return Math.max(0, all.counts.active - today.counts.active);
  }, refreshKey);
  if (!data) return null;
  return <button className="mb-3 flex min-h-12 w-full items-center gap-2.5 rounded-2xl border border-task-border bg-task-bg px-4 py-2.5 text-left text-sm hover:bg-task-muted" onClick={onShowAll} type="button">
    <Clock aria-hidden className="shrink-0 text-task-text-muted" size={18} />
    <span className="min-w-0 flex-1"><strong className="tabular-nums">{data.toLocaleString("en-IN")}</strong> more open, due later or with no date</span>
    <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-gold-secondary">Show<ChevronRight aria-hidden size={14} /></span>
  </button>;
}
