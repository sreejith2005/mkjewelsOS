import { useState } from "react";
import { loadAttendancePeople, removeAttendanceHoliday, saveHoliday, type AttendancePerson, type AttendanceSetup, type Holiday, type HolidayScope } from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { ChevronDown, Pencil, Plus, Trash2 } from "@/components/icons";
import { Button, Modal, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { dayLabel, indiaToday, useAttendanceLoad } from "./parts";

const NOBODY: HolidayScope = { department_ids: [], person_ids: [], except_ids: [] };
const scopeOf = (holiday: Partial<HolidayScope> | null): HolidayScope => ({ department_ids: holiday?.department_ids ?? [], person_ids: holiday?.person_ids ?? [], except_ids: holiday?.except_ids ?? [] });
const isSome = (scope: HolidayScope) => scope.department_ids.length > 0 || scope.person_ids.length > 0;
const has = (scope: HolidayScope, person: AttendancePerson) => scope.person_ids.includes(person.id) || (person.department_id !== null && scope.department_ids.includes(person.department_id) && !scope.except_ids.includes(person.id));

/** Setup > Holidays: for everyone, one store, or chosen departments and people (0674). */
export function Holidays({ setup, onChanged }: Readonly<{ setup: AttendanceSetup; onChanged: () => void }>) {
  const [open, setOpen] = useState<Holiday | "new" | null>(null);
  const forWhom = (holiday: Holiday) => {
    const scope = scopeOf(holiday);
    if (!isSome(scope)) return holiday.branch ?? holiday.franchise ?? "All stores";
    return [...scope.department_ids.map((id) => setup.departments.find((item) => item.id === id)?.name ?? "A department"), scope.person_ids.length ? `${scope.person_ids.length} ${scope.person_ids.length === 1 ? "person" : "people"}` : null].filter(Boolean).join(", ")
      + (scope.except_ids.length ? ` (without ${scope.except_ids.length})` : "");
  };
  return <SectionCard action={<Button onClick={() => setOpen("new")}><Plus className="size-4" />Add holiday</Button>} title="Holidays">
    {!setup.holidays.length ? <EmptyState title="No holidays yet" /> : <ul className="divide-y divide-task-border rounded-xl border border-task-border">{setup.holidays.map((holiday) => <li className="flex items-center gap-2 py-1 pl-3 text-sm" key={holiday.id}>
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3"><span className="block w-36 shrink-0 text-task-text-muted">{dayLabel(holiday.day)}</span><span className="block break-words font-medium text-task-text sm:flex-1">{holiday.name}</span><span className="block break-words text-xs text-task-text-muted">{forWhom(holiday)}</span></div>
      <Button aria-label={`Change ${holiday.name}`} className="size-11 min-h-11 shrink-0 p-0" onClick={() => setOpen(holiday)} variant="ghost"><Pencil className="size-4" /></Button>
      <Button aria-label={`Remove ${holiday.name}`} className="size-11 min-h-11 shrink-0 p-0" onClick={() => { if (window.confirm(`Remove ${holiday.name}?`)) removeAttendanceHoliday(holiday.id).then(onChanged).catch((cause: unknown) => toast.error(errorMessage(cause))); }} variant="ghost"><Trash2 className="size-4" /></Button></li>)}</ul>}
    {open ? <HolidayDialog holiday={open === "new" ? null : open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); onChanged(); }} setup={setup} /> : null}
  </SectionCard>;
}

function HolidayDialog({ holiday, setup, onClose, onSaved }: Readonly<{ holiday: Holiday | null; setup: AttendanceSetup; onClose: () => void; onSaved: () => void }>) {
  const [day, setDay] = useState(holiday?.day ?? indiaToday());
  const [name, setName] = useState(holiday?.name ?? "");
  const [scope, setScope] = useState<HolidayScope>(() => scopeOf(holiday));
  // "" everyone, "some" chosen departments and people, or the id of a franchise or store.
  const [who, setWho] = useState(isSome(scope) ? "some" : holiday?.branch_id ?? holiday?.franchise_id ?? "");
  const franchise = setup.franchises?.some((item) => item.id === who) ?? false;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const some = who === "some";
  const save = () => {
    if (some && !isSome(scope)) { setFailure("Choose at least one department or person."); return; }
    setBusy(true); setFailure(null);
    saveHoliday({ id: holiday?.id ?? null, day, name: name.trim(), branch_id: some || franchise ? null : who || null, ...(setup.franchises ? { franchise_id: franchise ? who : null } : {}), some, ...(some ? scope : NOBODY) }).then(() => { toast.success("Holiday saved"); onSaved(); }).catch((cause: unknown) => { setFailure(errorMessage(cause)); setBusy(false); });
  };
  return <Modal onClose={onClose} title={holiday ? "Change holiday" : "Add holiday"} tone="light" wide><form className="space-y-4" onSubmit={(event) => { event.preventDefault(); save(); }}>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="block"><span className="label">Date</span><input className="field" onChange={(event) => setDay(event.target.value)} required type="date" value={day} /></label>
      <label className="block"><span className="label">Name</span><input className="field" maxLength={80} minLength={2} onChange={(event) => setName(event.target.value)} placeholder="e.g. Jain New Year" required value={name} /></label>
      <label className="block"><span className="label">For</span><select className="field" onChange={(event) => setWho(event.target.value)} value={who}><option value="">Everyone</option><option value="some">Departments or people</option>{setup.franchises?.map((item) => <option key={item.id} value={item.id}>{item.name} (every store)</option>)}{setup.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    </div>
    {some ? <WhoHasIt onChange={setScope} scope={scope} setup={setup} /> : null}
    {failure ? <Notice tone="danger">{failure}</Notice> : null}
    <div className="flex justify-end gap-2"><Button onClick={onClose} type="button" variant="secondary">Cancel</Button><Button disabled={busy} type="submit">{busy ? "Saving…" : "Save"}</Button></div>
  </form></Modal>;
}

/** Ticking a department takes everyone in it, also people who join it later; each person can still be unticked. */
function WhoHasIt({ setup, scope, onChange }: Readonly<{ setup: AttendanceSetup; scope: HolidayScope; onChange: (scope: HolidayScope) => void }>) {
  const state = useAttendanceLoad(() => loadAttendancePeople(null), "holiday-people");
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<readonly string[]>(scope.department_ids);
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.reload()} />;
  if (!state.data) return <SkeletonRows rows={4} />;
  const people = state.data;
  const needle = query.trim().toLowerCase();
  const names = setup.departments.map((item) => item.name);
  const groups = [...setup.departments.map((item) => ({ id: item.id as string | null, name: names.filter((name) => name === item.name).length > 1 && item.branch ? `${item.name}, ${item.branch}` : item.name })), { id: null, name: "No department" }]
    .map((group) => ({ ...group, people: people.filter((person) => person.department_id === group.id) }))
    .filter((group) => (group.people.length || (group.id && scope.department_ids.includes(group.id))) && (!needle || group.name.toLowerCase().includes(needle) || group.people.some((person) => person.name.toLowerCase().includes(needle))));
  const total = people.filter((person) => has(scope, person)).length;
  const department = (id: string, members: readonly AttendancePerson[], on: boolean) => {
    const ids = members.map((person) => person.id);
    const others = { person_ids: scope.person_ids.filter((item) => !ids.includes(item)), except_ids: scope.except_ids.filter((item) => !ids.includes(item)) };
    onChange({ ...others, department_ids: on ? [...new Set([...scope.department_ids, id])] : scope.department_ids.filter((item) => item !== id) });
    if (on) setOpened((current) => [...new Set([...current, id])]);
  };
  const one = (person: AttendancePerson, on: boolean, members: readonly AttendancePerson[]) => {
    if (person.department_id === null || !scope.department_ids.includes(person.department_id)) { onChange({ ...scope, person_ids: on ? [...scope.person_ids, person.id] : scope.person_ids.filter((id) => id !== person.id) }); return; }
    const except_ids = on ? scope.except_ids.filter((id) => id !== person.id) : [...scope.except_ids, person.id];
    // The last one unticked: the department itself goes too.
    if (members.every((item) => except_ids.includes(item.id))) { department(person.department_id, members, false); return; }
    onChange({ ...scope, except_ids, person_ids: scope.person_ids.filter((id) => id !== person.id) });
  };
  return <section aria-label="Who has this holiday">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-task-text">{total} {total === 1 ? "person" : "people"}</h3><input aria-label="Find a department or person" className="field sm:w-72" onChange={(event) => setQuery(event.target.value)} placeholder="Find a department or person" type="search" value={query} /></div>
    <ul className="mt-2 max-h-96 divide-y divide-task-border overflow-y-auto rounded-xl border border-task-border">{groups.map((group) => {
      const count = group.people.filter((person) => has(scope, person)).length; const all = count > 0 && count === group.people.length;
      const key = group.id ?? "none"; const shown = Boolean(needle) || opened.includes(key);
      return <li key={key}><div className="flex items-center">
        <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 text-sm font-semibold text-task-text">{group.id ? <input aria-label={`Everyone in ${group.name}`} checked={all} className="size-4 shrink-0 accent-gold" onChange={(event) => { if (group.id) department(group.id, group.people, event.target.checked); }} ref={(box) => { if (box) box.indeterminate = count > 0 && !all; }} type="checkbox" /> : null}<span className="min-w-0 break-words">{group.name}</span></label>
        <button aria-expanded={shown} aria-label={`People in ${group.name}`} className="flex min-h-12 shrink-0 items-center gap-1.5 px-3 text-xs tabular-nums text-task-text-muted" onClick={() => setOpened(shown ? opened.filter((id) => id !== key) : [...opened, key])} type="button">{count} of {group.people.length}<ChevronDown aria-hidden className={cn("size-4 transition-transform", shown && "rotate-180")} /></button></div>
        {shown ? <ul className="grid border-t border-task-border bg-task-muted/60 py-1 sm:grid-cols-2">{group.people.filter((person) => !needle || group.name.toLowerCase().includes(needle) || person.name.toLowerCase().includes(needle)).map((person) => <li key={person.id}><label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 pl-8 text-sm text-task-text"><input checked={has(scope, person)} className="size-4 shrink-0 accent-gold" onChange={(event) => one(person, event.target.checked, group.people)} type="checkbox" /><span className="min-w-0 break-words">{person.name}</span></label></li>)}</ul> : null}</li>;
    })}</ul>
  </section>;
}
