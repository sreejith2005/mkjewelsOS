import type { ReactNode } from "react";
import type { PcAssignment, PcResponsibilityKind } from "@jewelos/core/processCoordinators";

export type CoordinatorTick = Readonly<{ id: string; name: string; hint?: ReactNode }>;

/**
 * A tick list where each ticked row says how it is held: Primary, Shared or Backup (with its order). Used for the
 * workflows of one coordinator (Users) and the coordinators of one workflow (FMS), which save the same rows (0641).
 */
export function CoordinatorTicks({ disabled = false, items, label, onChange, value }: Readonly<{
  disabled?: boolean; items: readonly CoordinatorTick[]; label: string; onChange: (value: PcAssignment[]) => void; value: readonly PcAssignment[];
}>) {
  const selected = new Map(value.map((item) => [item.id, item]));
  const put = (next: PcAssignment) => onChange(selected.has(next.id) ? value.map((item) => (item.id === next.id ? next : item)) : [...value, next]);
  return (
    <ul aria-label={label} className="grid gap-1.5 sm:grid-cols-2">
      {items.map((item) => {
        const current = selected.get(item.id);
        return (
          <li className="rounded-lg border border-gold/15 p-2" key={item.id}>
            <label className="flex min-h-11 items-center gap-2">
              <input checked={!!current} className="size-4" disabled={disabled} onChange={() => (current ? onChange(value.filter((row) => row.id !== item.id)) : put({ id: item.id, responsibility: "primary", backup_rank: null }))} type="checkbox" />
              <span className="min-w-0 flex-1"><span className="block break-words text-white">{item.name}</span>{item.hint ? <span className="block text-[0.6875rem] text-soft-grey">{item.hint}</span> : null}</span>
            </label>
            {current ? (
              <div className="mt-1 flex flex-wrap items-center gap-2 pl-6">
                <select aria-label={`${item.name} responsibility`} className="field h-11 min-h-11 w-auto py-0 text-xs" disabled={disabled} onChange={(event) => { const responsibility = event.target.value as PcResponsibilityKind; put({ id: item.id, responsibility, backup_rank: responsibility === "backup" ? current.backup_rank ?? 1 : null }); }} value={current.responsibility}>
                  <option value="primary">Primary</option><option value="shared">Shared</option><option value="backup">Backup</option>
                </select>
                {current.responsibility === "backup" ? (
                  <select aria-label={`${item.name} backup order`} className="field h-11 min-h-11 w-auto py-0 text-xs" disabled={disabled} onChange={(event) => put({ ...current, backup_rank: Number(event.target.value) })} value={current.backup_rank ?? 1}>
                    <option value={1}>First backup</option><option value={2}>Second backup</option><option value={3}>Third backup</option>
                  </select>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Whether two lists hold the same rows. */
export function sameAssignments(a: readonly PcAssignment[], b: readonly PcAssignment[]): boolean {
  const key = (rows: readonly PcAssignment[]) => rows.map((row) => `${row.id}:${row.responsibility}:${row.backup_rank ?? ""}`).sort().join("|");
  return key(a) === key(b);
}
