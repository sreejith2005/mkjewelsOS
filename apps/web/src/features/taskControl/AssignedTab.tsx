import { useEffect, useMemo, useState } from "react";
import { assignmentTotal, filterAssignmentPeople, type AssignedTask, type AssignmentFilter, type AssignmentPerson, type AssignmentShow, type OffTask } from "@jewelos/core/taskAssignments";
import { ASSIGNED_KINDS, ASSIGNED_KIND_LABELS, type AssignedKind } from "@jewelos/core/taskType";
import { fetchTaskAssignments } from "@jewelos/data/tasks/assignments";
import { ChevronDown, Plus, Search, Upload } from "@/components/icons";
import { Chip, Pills } from "@/components/kit";
import { Button } from "@/components/ui";
import { ErrorPanel, LoadingPanels } from "@/features/analytics/components";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { AssignedTaskList } from "@/features/tasks/AssignedTaskList";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";

const GRID = "md:grid md:grid-cols-[minmax(0,1fr)_repeat(3,6.5rem)_16.5rem] md:items-center md:gap-3";
const ALL: AssignmentFilter = { show: "all", search: "", branchId: "", departmentId: "" };
const number = (value: number) => value.toLocaleString("en-IN");
/** The stores or departments of the people shown, by name. */
const places = (people: readonly AssignmentPerson[], id: "branch_id" | "department_id", name: "branch" | "department") =>
  [...new Map(people.flatMap((person) => person[id] ? [[person[id], person[name] ?? "—"] as const] : []))].sort((a, b) => a[1].localeCompare(b[1]));

/**
 * Task Control > Assigned (owner 2026-12-30): every person with how many recurring, one-time and as-needed tasks they have, 0 included.
 * A person opens to the tasks themselves, and a task is added for them from the same row. No dates and no scores here.
 */
export function AssignedTab({ onAdd, onBulk, onEdit, onMore, reloadKey }: Readonly<{
  /** Opens the task form for this person; left out for leaders who add no tasks here. */
  onAdd?: ((person: AssignmentPerson, kind: AssignedKind) => void) | undefined;
  /** Many tasks for this person from a sheet. */
  onBulk?: ((person: AssignmentPerson) => void) | undefined;
  onEdit?: ((task: AssignedTask) => void) | undefined;
  onMore?: ((task: AssignedTask | OffTask, person: AssignmentPerson) => void) | undefined;
  reloadKey: number;
}>) {
  const [people, setPeople] = useState<AssignmentPerson[] | null>(null);
  const [former, setFormer] = useState<AssignmentPerson[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState<AssignmentFilter>(ALL);
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetchTaskAssignments(controller.signal).then((next) => { if (!controller.signal.aborted) { setPeople(next.people); setFormer(next.former); setError(null); } })
      .catch((caught: unknown) => { if (!controller.signal.aborted) setError(errorMessage(caught)); });
    return () => controller.abort();
  }, [reloadKey, retry]);
  const set = (patch: Partial<AssignmentFilter>) => setFilter((current) => ({ ...current, ...patch }));
  const scoped = useMemo(() => people ? filterAssignmentPeople(people, { ...filter, show: "all" }) : [], [people, filter]);
  const rows = useMemo(() => filterAssignmentPeople(scoped, { ...ALL, show: filter.show }), [scoped, filter.show]);

  if (!people) return error ? <ErrorPanel message={error} onRetry={() => { setError(null); setRetry((value) => value + 1); }} /> : <LoadingPanels count={3} />;
  const without = (show: AssignmentShow) => filterAssignmentPeople(scoped, { ...ALL, show }).length;
  const branches = places(people, "branch_id", "branch");
  const departments = places(people, "department_id", "department");
  const row = (person: AssignmentPerson) => {
          const isOpen = openId === person.id;
          const nothing = assignmentTotal(person) === 0;
          const place = [person.department, branches.length > 1 ? person.branch : null].filter(Boolean).join(" · ");
          return <li className={isOpen ? "bg-task-muted/60" : undefined} key={person.id}>
            <div className={cn("relative px-4 py-3", GRID)}>
              <button aria-controls={`assigned-${person.id}`} aria-expanded={isOpen} aria-label={`${person.name}: ${ASSIGNED_KINDS.map((kind) => `${person[kind]} ${ASSIGNED_KIND_LABELS[kind].toLowerCase()}`).join(", ")}. ${isOpen ? "Hide" : "Show"} tasks`}
                className="absolute inset-0 hover:bg-gold/5 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-task-accent" onClick={() => setOpenId(isOpen ? null : person.id)} type="button" />
              <span className="pointer-events-none flex min-w-0 items-center gap-3"><PersonAvatar id={person.id} name={person.name} size={36} />
                <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="break-words text-[15px] font-bold text-task-text">{person.name}</span>{nothing ? <Chip tone="rose">No tasks</Chip> : null}</span>
                  {place ? <span className="block break-words text-[13px] text-task-text-muted">{place}</span> : null}</span>
                <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-task-text-muted transition-transform", isOpen && "rotate-180")} /></span>
              <span className="pointer-events-none mt-3 grid grid-cols-3 gap-2 md:contents">{ASSIGNED_KINDS.map((kind) => <span className="rounded-xl bg-task-muted py-1.5 text-center md:bg-transparent md:py-0" key={kind}>
                <span className={cn("block text-lg font-extrabold tabular-nums", person[kind] ? "text-task-text" : "text-task-text-muted")}>{number(person[kind])}</span><span className="block text-xs text-task-text-muted md:hidden">{ASSIGNED_KIND_LABELS[kind]}</span></span>)}</span>
              {person.can_receive && (onAdd || onBulk) ? <span className="relative mt-3 flex gap-2 md:mt-0">{onAdd ? <Button aria-label={`Add task for ${person.name}`} className="flex-1 whitespace-nowrap px-3" onClick={() => onAdd(person, "recurring")} variant={nothing ? "primary" : "secondary"}><Plus className="size-4" />Add task</Button> : null}{onBulk ? <Button aria-label={`Bulk upload for ${person.name}`} className="flex-1 whitespace-nowrap px-3" onClick={() => onBulk(person)} variant="secondary"><Upload className="size-4" />Bulk upload</Button> : null}</span> : null}
            </div>
            {isOpen ? <div className="border-t border-task-border px-4 pb-4 pt-2" id={`assigned-${person.id}`}><AssignedTaskList actionFor={onEdit ? (task) => ({ label: "Edit", run: () => onEdit(task) }) : undefined} onAdd={onAdd && person.can_receive ? (kind) => onAdd(person, kind) : undefined} onMore={onMore ? (task) => onMore(task, person) : undefined} reloadKey={reloadKey} userId={person.id} /></div> : null}
          </li>;
        };
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative w-full min-w-0 sm:w-64"><span className="sr-only">Search people</span><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" />
        <input className="task-field !pl-9" onChange={(event) => set({ search: event.target.value })} placeholder="Search a name" type="search" value={filter.search} /></label>
      {branches.length > 1 ? <select aria-label="Branch" className="task-field !w-auto min-w-0 max-sm:flex-1" onChange={(event) => set({ branchId: event.target.value })} value={filter.branchId}><option value="">All branches</option>{branches.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select> : null}
      {departments.length > 1 ? <select aria-label="Department" className="task-field !w-auto min-w-0 max-sm:flex-1" onChange={(event) => set({ departmentId: event.target.value })} value={filter.departmentId}><option value="">All departments</option>{departments.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select> : null}
    </div>
    <Pills label="People" onChange={(show) => set({ show })} options={[{ value: "all", label: "Everyone", count: scoped.length }, { value: "none", label: "No tasks", count: without("none"), dot: "bg-task-overdue" }, { value: "recurring", label: "No recurring", count: without("recurring") }]} value={filter.show} />
    {error ? <ErrorPanel message={`The list could not refresh. ${error}`} onRetry={() => setRetry((value) => value + 1)} /> : null}
    {rows.length === 0 ? <p className="ds-card px-4 py-8 text-center text-sm text-task-text-muted">{filter.show !== "all" && scoped.length ? "Everyone here has tasks." : "Nobody matches."} <button className="min-h-11 font-semibold text-gold-secondary hover:underline" onClick={() => setFilter(ALL)} type="button">Show everyone</button></p>
      : <div className="ds-card overflow-hidden">
        <div aria-hidden className={cn("hidden border-b border-task-border px-4 py-2.5 text-[13px] font-semibold text-task-text-muted", GRID)}>
          <span>{rows.length === 1 ? "1 person" : `${number(rows.length)} people`}</span>{ASSIGNED_KINDS.map((kind) => <span className="text-center" key={kind}>{ASSIGNED_KIND_LABELS[kind]}<span className="block text-xs font-medium tabular-nums">{number(rows.reduce((sum, person) => sum + person[kind], 0))} in all</span></span>)}<span />
        </div>
        <ul className="divide-y divide-task-border">{rows.map(row)}</ul>
      </div>}
    {former.length ? <section aria-label="Not active, with tasks" className="ds-card overflow-hidden"><h2 className="border-b border-task-border px-4 py-2.5 text-[13px] font-semibold text-task-text-muted">Not active, still with tasks</h2><ul className="divide-y divide-task-border">{former.map(row)}</ul></section> : null}
  </div>;
}
