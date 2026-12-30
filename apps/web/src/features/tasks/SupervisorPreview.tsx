import { useEffect, useState } from "react";
import { ShieldCheck } from "@/components/icons";
import { SUPERVISION_ORIGIN_LABELS } from "@jewelos/core/analytics/supervision";
import type { SupervisorPreview as Preview } from "@jewelos/core/processCoordinators";
import { previewSupervisors } from "@jewelos/data/users/processCoordinators";

/**
 * Who will supervise the chosen doers (migration 0497). Informational: the database assigns
 * Process Coordinators itself when the task is saved, by its rules for recurring tasks, delegations and departments. A failed
 * preview is hidden rather than blocking the task.
 */
export function SupervisorPreview({ doerIds, recurring = false, shared = false }: Readonly<{ doerIds: readonly string[]; recurring?: boolean; /** One task for all of them, not one each. */ shared?: boolean }>) {
  const [rows, setRows] = useState<Preview[] | null>(null);
  const key = [...doerIds].sort().join(",");
  useEffect(() => {
    if (!key) { setRows(null); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      previewSupervisors(key.split(","), recurring, shared, controller.signal).then(setRows).catch(() => { if (!controller.signal.aborted) setRows(null); });
    }, 400);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [key, recurring, shared]);
  if (!rows?.length) return null;
  const covered = rows.filter((r) => r.coordinators.length);
  const gaps = rows.filter((r) => !r.coordinators.length);
  return (
    <div className="mt-2 flex items-start gap-2 rounded-lg bg-task-muted px-3 py-2 text-xs text-task-text-muted" data-testid="supervisor-preview">
      <ShieldCheck className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium text-task-text">Process Coordinator (set automatically)</p>
        {covered.map((r) => (
          <p key={r.doer_id}>{rows.length > 1 ? `${r.doer_name}: ` : ""}{r.coordinators.map((c) => `${c.name}${c.origin === "coverage" || c.origin === "backup" ? ` (${SUPERVISION_ORIGIN_LABELS[c.origin]?.toLowerCase()}${c.on_behalf_of_name ? ` for ${c.on_behalf_of_name}` : ""})` : ""}`).join(", ")}</p>
        ))}
        {gaps.length ? <p className="text-warning">{gaps.map((r) => r.doer_name).join(", ")}: no Process Coordinator yet. The task still saves; managers see it under Coverage required.</p> : null}
      </div>
    </div>
  );
}
