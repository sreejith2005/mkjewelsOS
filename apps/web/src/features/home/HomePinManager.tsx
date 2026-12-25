import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { ArrowDown, ArrowUp, Loader2, Pin, Search, X } from "@/components/icons";
import { HOME_PIN_LIMIT, matchesPersonSearch, movePinnedPerson, pinPerson, unpinPerson } from "@jewelos/core";
import { saveHomePinnedEmployees, type HomePinnedEmployee } from "@jewelos/data/tasks/homePins";
import { loadTaskAssignmentUsers } from "@jewelos/data/tasks/api";
import { Button, Modal, Notice } from "@/components/ui";
import { fetchReportingOptions } from "@/features/analytics/api";

type Candidate = Readonly<{ id: string; name: string; code: string; departmentId: string | null; departmentName: string | null }>;

/**
 * Chooses, orders and removes the people on Home quick delegation. The list of
 * people is the server's task assignment roster (list_task_assignment_users),
 * so only people this leader may assign work to can be pinned; the save RPC
 * checks the same rule again.
 */
export function HomePinManager({ onClose, onSaved, pinned }: Readonly<{
  onClose: () => void;
  onSaved: () => void;
  pinned: readonly HomePinnedEmployee[];
}>) {
  const [candidates, setCandidates] = useState<readonly Candidate[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<readonly string[]>(() => pinned.map((person) => person.id));
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const savingRef = useRef(false);

  useEffect(() => {
    let active = true;
    Promise.all([loadTaskAssignmentUsers(), fetchReportingOptions()])
      .then(([users, options]) => {
        if (!active) return;
        const departments = new Map(options.departments.map((row) => [row.id, row.name]));
        setCandidates(users.flatMap((user) => user.id && user.working_status === "active" ? [{
          id: user.id,
          name: user.employee_name,
          code: user.employee_code,
          departmentId: user.department_id ?? null,
          departmentName: user.department_id ? departments.get(user.department_id) ?? null : null,
        }] : []).sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch(() => { if (active) setLoadError("The list of people could not be loaded. Close this and try again."); });
    return () => { active = false; };
  }, []);

  const byId = useMemo(() => {
    const map = new Map<string, { name: string; detail: string | null }>();
    for (const person of pinned) map.set(person.id, { name: person.name, detail: person.departmentName });
    for (const person of candidates ?? []) map.set(person.id, { name: person.name, detail: person.departmentName });
    return map;
  }, [candidates, pinned]);
  const departments = useMemo(() => {
    const seen = new Map<string, string>();
    for (const person of candidates ?? []) if (person.departmentId && person.departmentName) seen.set(person.departmentId, person.departmentName);
    return [...seen].sort((a, b) => a[1].localeCompare(b[1]));
  }, [candidates]);
  const available = useMemo(() => (candidates ?? []).filter((person) => !draft.includes(person.id)
    && (!department || person.departmentId === department)
    && matchesPersonSearch(search, [person.name, person.code, person.departmentName])), [candidates, department, draft, search]);
  const full = draft.length >= HOME_PIN_LIMIT;
  const changed = draft.join() !== pinned.map((person) => person.id).join();

  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await saveHomePinnedEmployees(draft);
      onSaved();
    } catch (caught) {
      const message = caught && typeof caught === "object" && "message" in caught && typeof caught.message === "string" ? caught.message : null;
      setSaveError(message ?? "Your list could not be saved. Try again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal mobileFullscreen onClose={onClose} title="Quick delegation people" tone="light" wide>
      <div className="space-y-4">
        <section aria-labelledby="pin-manager-pinned">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h3 className="text-sm font-semibold" id="pin-manager-pinned">Pinned</h3>
            <span className="text-xs tabular-nums text-task-text-muted">{draft.length} of {HOME_PIN_LIMIT}</span>
          </div>
          {draft.length ? (
            <ol className="divide-y divide-task-border rounded-xl border border-task-border">
              {draft.map((id, index) => {
                const person = byId.get(id);
                const name = person?.name ?? "Unknown person";
                return (
                  <li className="flex min-h-12 items-center gap-2 px-3 py-1.5" key={id}>
                    <span className="w-6 shrink-0 text-xs tabular-nums text-task-text-muted">{index + 1}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{name}</span>{person?.detail ? <span className="block truncate text-xs text-task-text-muted">{person.detail}</span> : null}</span>
                    <IconButton disabled={index === 0} label={`Move ${name} up`} onClick={() => setDraft((list) => movePinnedPerson(list, id, -1))}><ArrowUp aria-hidden className="size-4" /></IconButton>
                    <IconButton disabled={index === draft.length - 1} label={`Move ${name} down`} onClick={() => setDraft((list) => movePinnedPerson(list, id, 1))}><ArrowDown aria-hidden className="size-4" /></IconButton>
                    <IconButton label={`Unpin ${name}`} onClick={() => setDraft((list) => unpinPerson(list, id))}><X aria-hidden className="size-4" /></IconButton>
                  </li>
                );
              })}
            </ol>
          ) : <p className="rounded-xl border border-dashed border-task-border p-4 text-sm text-task-text-muted">No one is pinned yet. Add people from the list below.</p>}
        </section>

        <section aria-labelledby="pin-manager-people">
          <h3 className="mb-2 text-sm font-semibold" id="pin-manager-people">Add people</h3>
          <div className="mb-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <label className="relative block">
              <span className="sr-only">Search people</span>
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" />
              <input className="task-field pl-9" onChange={(event) => setSearch(event.target.value)} placeholder="Search by name, code or department" type="search" value={search} />
            </label>
            <label className="block">
              <span className="sr-only">Department</span>
              <select className="task-field" onChange={(event) => setDepartment(event.target.value)} value={department}>
                <option value="">All departments</option>
                {departments.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          </div>
          {loadError ? <Notice tone="danger">{loadError}</Notice> : candidates === null ? (
            <p className="flex items-center gap-2 p-3 text-sm text-task-text-muted" role="status"><Loader2 aria-hidden className="size-4 animate-spin" />Loading people…</p>
          ) : (
            <ul aria-label="People you can pin" className="max-h-72 divide-y divide-task-border overflow-y-auto rounded-xl border border-task-border">
              {available.slice(0, 200).map((person) => (
                <li className="flex min-h-12 items-center gap-3 px-3 py-1.5" key={person.id}>
                  <PersonAvatar id={person.id} name={person.name} size={36} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{person.name}</span><span className="block truncate text-xs text-task-text-muted">{[person.departmentName, person.code].filter(Boolean).join(" · ")}</span></span>
                  <button aria-label={`Pin ${person.name}`} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-task-border px-3 text-xs font-semibold hover:border-gold/40 hover:bg-gold/5 disabled:opacity-40" disabled={full} onClick={() => setDraft((list) => pinPerson(list, person.id))} type="button"><Pin aria-hidden className="size-3.5" />Pin</button>
                </li>
              ))}
              {available.length === 0 ? <li className="p-3 text-sm text-task-text-muted">No matching people.</li> : null}
            </ul>
          )}
          {full ? <p className="mt-2 text-xs text-task-text-muted">The list is full. Unpin someone to add another person.</p> : null}
        </section>

        {saveError ? <Notice tone="danger">{saveError}</Notice> : null}
        <div className="flex justify-end gap-2 border-t border-task-border pt-3">
          <Button className="border-task-border bg-task-bg text-task-text hover:bg-task-muted" onClick={onClose} type="button" variant="secondary">Cancel</Button>
          <Button disabled={!changed || saving} onClick={() => void save()} type="button">{saving ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}Save list</Button>
        </div>
      </div>
    </Modal>
  );
}

function IconButton({ children, disabled = false, label, onClick }: Readonly<{ children: ReactNode; disabled?: boolean; label: string; onClick: () => void }>) {
  return <button aria-label={label} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-task-text-muted hover:bg-task-muted hover:text-task-text disabled:opacity-30" disabled={disabled} onClick={onClick} title={label} type="button">{children}</button>;
}
