import { useMemo } from "react";
import { Plus, UserRound } from "@/components/icons";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { templateFrequencyLabel, type TaskTemplateDirectoryRow } from "@/features/taskTemplates/api";

export type FrequencyFilter = string | null;

/**
 * Task Control > Templates for a non-technical manager (owner 2026-12-19): pick one person and see every
 * repeating task and duty they have, narrow by how often it repeats, and add a task for that person.
 * It only sets the shared person filter; what the list shows still comes from the audited directory RPC.
 */
export function PersonTasksBar({ users, personId, onPerson, rows, frequency, onFrequency, onAdd, adding }: Readonly<{
  users: readonly Readonly<{ id: string; employee_name: string | null }>[];
  personId: string;
  onPerson: (id: string) => void;
  /** The rows for the chosen person (before the frequency filter). */
  rows: readonly TaskTemplateDirectoryRow[];
  frequency: FrequencyFilter;
  onFrequency: (next: FrequencyFilter) => void;
  onAdd?: (() => void) | undefined;
  adding: boolean;
}>) {
  const sorted = useMemo(() => [...users].filter((user) => user.employee_name).sort((a, b) => (a.employee_name ?? "").localeCompare(b.employee_name ?? "")), [users]);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of rows) map.set(templateFrequencyLabel(row), (map.get(templateFrequencyLabel(row)) ?? 0) + 1);
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const active = rows.filter((row) => row.is_active).length;
  const name = sorted.find((user) => user.id === personId)?.employee_name ?? null;
  const chip = (selected: boolean) => cn(
    "inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold capitalize transition-colors",
    selected ? "border-gold bg-gold/15 text-task-text" : "border-task-border bg-task-bg text-task-text-muted hover:border-gold/50 hover:text-task-text",
  );
  return (
    <div className="rounded-2xl border border-task-border bg-task-bg p-3 sm:p-4" data-testid="person-tasks-bar">
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <label className="min-w-0 md:w-80">
          <span className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-task-text-muted"><UserRound aria-hidden className="size-3.5" />Show the tasks of</span>
          <select aria-label="Show the tasks of" className="task-field" onChange={(event) => onPerson(event.target.value)} value={personId}>
            <option value="">Everyone</option>
            {sorted.map((user) => <option key={user.id} value={user.id}>{user.employee_name}</option>)}
          </select>
        </label>
        <p className="flex-1 text-sm text-task-text">
          <span className="font-semibold">{rows.length.toLocaleString("en-IN")}</span> task{rows.length === 1 ? "" : "s"}{name ? ` for ${name}` : ""}
          <span className="text-task-text-muted"> · {active.toLocaleString("en-IN")} active</span>
        </p>
        {onAdd && name ? <Button disabled={adding} onClick={onAdd}><Plus className="size-4" />{`Add a task for ${name.split(" ")[0] ?? name}`}</Button> : null}
      </div>
      {counts.length > 1 ? (
        <div aria-label="How often" className="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto" role="group">
          <button aria-pressed={frequency === null} className={chip(frequency === null)} onClick={() => onFrequency(null)} type="button">All <span className="opacity-70">{rows.length}</span></button>
          {counts.map(([label, count]) => (
            <button aria-pressed={frequency === label} className={chip(frequency === label)} key={label} onClick={() => onFrequency(frequency === label ? null : label)} type="button">
              {label.toLowerCase()} <span className="opacity-70">{count}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
