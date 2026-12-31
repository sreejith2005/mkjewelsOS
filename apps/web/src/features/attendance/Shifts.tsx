import { useState } from "react";
import { shiftMonths, type SalaryUnit, type ShiftKind } from "@jewelos/core/attendance";
import { loadAttendancePeople, loadShifts, removeShift, saveShift, type AttendancePerson, type AttendanceSettings, type ShiftSetup } from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { Pencil, Plus } from "@/components/icons";
import { Button, Modal, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { Segmented } from "@/components/kit";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { dayLabel, indiaToday, useAttendanceLoad } from "./parts";
import { clockTime, hoursText, SHIFT_KIND, shiftText } from "./shift";

const KINDS: readonly Readonly<{ id: ShiftKind; hint: string }>[] = [
  { id: "fixed", hint: "A start and an end time. Late after the start." },
  { id: "days", hint: "Any time of the day. Paid by days." },
  { id: "hours", hint: "Any time of the day. Paid by the hours worked." },
];

/** Shifts and who is in them: how a person's day is counted and what their salary is counted by (0671). */
export function Shifts({ settings }: Readonly<{ settings: AttendanceSettings }>) {
  const state = useAttendanceLoad(() => Promise.all([loadShifts(), loadAttendancePeople(null)]), "shifts");
  const [open, setOpen] = useState<ShiftSetup | "new" | null>(null);
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.reload()} />;
  if (!state.data) return <SkeletonRows rows={4} />;
  const [shifts, people] = state.data;
  return <SectionCard action={<Button onClick={() => setOpen("new")}><Plus className="size-4" />Add shift</Button>} title="Shifts">
    {!shifts.length ? <EmptyState title="No shifts yet">Everyone is counted by the times under Rules.</EmptyState> : <ul className="grid gap-2 lg:grid-cols-2">{shifts.map((shift) => <li key={shift.id}>
      <button className="flex w-full items-start gap-3 rounded-2xl border border-task-border p-4 text-left hover:border-gold/50" onClick={() => setOpen(shift)} type="button">
        <span className="min-w-0 flex-1"><span className="block break-words font-semibold text-task-text">{shift.name}</span>
          <span className="block text-sm text-task-text-muted">{shiftText(shift)}{shift.kind === "fixed" ? `, full day ${hoursText(shift.full_day_minutes)}, paid by ${shift.pay_by === "hours" ? "hours" : "days"}` : ""}</span>
          <span className="mt-1 block break-words text-sm text-task-text-muted">{shift.members.length ? `${shift.members.length} ${shift.members.length === 1 ? "person" : "people"}: ${shift.members.slice(0, 4).map((person) => person.name).join(", ")}${shift.members.length > 4 ? "…" : ""}` : "Nobody in it yet"}</span></span>
        <Pencil aria-hidden className="mt-1 size-4 shrink-0 text-task-text-muted" />
      </button></li>)}</ul>}
    {open ? <ShiftDialog onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void state.reload(); }} people={people} settings={settings} shift={open === "new" ? null : open} shifts={shifts} /> : null}
  </SectionCard>;
}

type Draft = Readonly<{ name: string; kind: ShiftKind; start: string; end: string; grace: string; full: string; half: string; pay: SalaryUnit }>;
const minutes = (hours: string) => Math.round(Number(hours) * 60);

/** What a day of this shift pays, in words. */
function dayRule({ kind, start, grace, full, half, pay }: Draft): string {
  const [f, h] = [hoursText(minutes(full)), hoursText(minutes(half))];
  if (kind === "hours") return `Paid for the hours worked. A week off or holiday counts as ${f}.`;
  const byHours = kind === "fixed" && pay === "hours";
  const [hour = 0, minute = 0] = start.split(":").map(Number); const late = hour * 60 + minute + (Number(grace) || 0);
  const after = clockTime(`${String(Math.floor(late / 60) % 24).padStart(2, "0")}:${String(late % 60).padStart(2, "0")}`);
  return `${byHours ? `Paid for the hours worked: ${f} is one full day's salary. A week off or holiday counts as ${f}.` : `${f} or more is a full day, from ${h} it is a half day, and less than ${h} is not paid.`}${kind === "fixed" ? ` A check-in after ${after} is late.` : ""}`;
}

const listed = (names: readonly string[]) => names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
/** From which day the ticked people are in the shift, and the unticked ones no longer. */
function ChangeStart({ joining, leaving, from, onChange }: Readonly<{ joining: readonly string[]; leaving: readonly string[]; from: string; onChange: (day: string) => void }>) {
  const today = indiaToday(); const month = `${today.slice(0, 8)}01`; const next = shiftMonths(today, 1);
  const choices = [{ day: month, label: "Start of this month" }, ...(today === month ? [] : [{ day: today, label: "Today" }]), { day: next, label: "Start of next month" }];
  const [other, setOther] = useState(false);
  const pick = (checked: boolean, label: string, hint: string, choose: () => void) => <label className={cn("flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-sm", checked ? "border-gold bg-tint-gold/50" : "border-task-border bg-task-bg")} key={label}>
    <input checked={checked} className="size-4 shrink-0 accent-gold" name="shift-from" onChange={choose} type="radio" /><span><span className="block font-medium text-task-text">{label}</span>{hint ? <span className="block text-xs text-task-text-muted">{hint}</span> : null}</span></label>;
  return <fieldset className="mt-4 rounded-2xl border border-gold/50 p-3 sm:p-4">
    <legend className="px-1 text-sm font-semibold text-task-text">From which day does this change count?</legend>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{choices.map((choice) => pick(!other && from === choice.day, choice.label, dayLabel(choice.day), () => { setOther(false); onChange(choice.day); }))}{pick(other, "Another day", "", () => setOther(true))}</div>
    {other ? <label className="mt-3 block max-w-xs"><span className="label">Day</span><input className="field" onChange={(event) => onChange(event.target.value)} required type="date" value={from} /></label> : null}
    {from ? <ul className="mt-3 space-y-1 text-sm text-task-text">
      {joining.length ? <li><b>Joining:</b> {listed(joining)}. From {dayLabel(from)} their late marks, full and half days and salary are counted by this shift.</li> : null}
      {leaving.length ? <li><b>Leaving:</b> {listed(leaving)}. From {dayLabel(from)} they are counted by the company times, unless you put them in another shift.</li> : null}
      <li className="text-task-text-muted">Days before that, and published slips, stay as they are.</li>
    </ul> : null}
  </fieldset>;
}

function ShiftDialog({ shift, shifts, people, settings, onClose, onSaved }: Readonly<{ shift: ShiftSetup | null; shifts: readonly ShiftSetup[]; people: readonly AttendancePerson[]; settings: AttendanceSettings; onClose: () => void; onSaved: () => void }>) {
  const [draft, setDraft] = useState<Draft>(() => ({
    name: shift?.name ?? "", kind: shift?.kind ?? "fixed", start: shift?.shift_start ?? settings.shift_start, end: shift?.shift_end ?? settings.shift_end, grace: String(shift?.kind === "fixed" ? shift.grace_minutes : settings.grace_minutes),
    full: String((shift?.full_day_minutes ?? settings.full_day_minutes) / 60), half: String((shift?.half_day_minutes ?? settings.half_day_minutes) / 60), pay: shift?.pay_by ?? "days",
  }));
  const [first] = useState(draft);
  const before = new Set(shift?.members.map((person) => person.id));
  const [members, setMembers] = useState<ReadonlySet<string>>(before);
  const [from, setFrom] = useState(`${indiaToday().slice(0, 8)}01`);
  const [query, setQuery] = useState("");
  const [department, setDepartment] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  // The shift each person is in now or joins next, and from when if that is still to come.
  const place = new Map(shifts.flatMap((item) => item.members.map((person) => [person.id, { shift: item.id, name: item.name, from: person.from }] as const)));
  const departments = [...new Set(people.map((person) => person.department).filter((name): name is string => Boolean(name)))].sort();
  const shown = people.filter((person) => (!department || person.department === department) && person.name.toLowerCase().includes(query.trim().toLowerCase()));
  const all = shown.length > 0 && shown.every((person) => members.has(person.id));
  const toggle = (ids: readonly string[], on: boolean) => setMembers((current) => { const next = new Set(current); ids.forEach((id) => { if (on) next.add(id); else next.delete(id); }); return next; });
  const add = [...members].filter((id) => !before.has(id));
  const remove = [...before].filter((id) => !members.has(id));
  const names = (ids: readonly string[]) => ids.map((id) => people.find((person) => person.id === id)?.name ?? shift?.members.find((person) => person.id === id)?.name ?? "").filter(Boolean);
  const elsewhere = [...members].filter((id) => !people.some((person) => person.id === id)).length;
  const recounts = shift !== null && (["kind", "start", "end", "grace", "full", "half", "pay"] as const).some((key) => draft[key] !== first[key]);
  const run = (work: () => Promise<unknown>, done: string) => { setBusy(true); setFailure(null); work().then(() => { toast.success(done); onSaved(); }).catch((cause: unknown) => { setFailure(errorMessage(cause)); setBusy(false); }); };
  const save = () => {
    const fixed = draft.kind === "fixed"; const full = minutes(draft.full);
    run(() => saveShift({
      id: shift?.id ?? null, version: shift?.version ?? null, name: draft.name.trim(), kind: draft.kind, shift_start: fixed ? draft.start : null, shift_end: fixed ? draft.end : null, grace_minutes: fixed ? Number(draft.grace) || 0 : 0,
      full_day_minutes: full, half_day_minutes: draft.kind === "hours" ? Math.max(30, Math.round(full / 2)) : minutes(draft.half), ...(fixed && draft.pay !== (shift?.pay_by ?? "days") ? { pay_by: draft.pay } : {}), from, add, remove,
    }), "Shift saved");
  };
  const hours = (key: "full" | "half", label: string) => <label className="block"><span className="label">{label}</span><input className="field" max={24} min={0.5} onChange={(event) => set({ [key]: event.target.value })} required step="any" type="number" value={draft[key]} /></label>;
  return <Modal onClose={onClose} title={shift ? "Change shift" : "Add shift"} tone="light" wide>
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); save(); }}>
      <label className="block"><span className="label">Name</span><input className="field" maxLength={60} minLength={2} onChange={(event) => set({ name: event.target.value })} placeholder="e.g. Morning shift" required value={draft.name} /></label>
      <fieldset className="grid gap-2 sm:grid-cols-3"><legend className="label">How it is counted</legend>{KINDS.map((kind) => <label className={cn("flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5", draft.kind === kind.id ? "border-gold bg-tint-gold/50" : "border-task-border")} key={kind.id}>
        <input checked={draft.kind === kind.id} className="mt-1 size-4 shrink-0 accent-gold" name="shift-kind" onChange={() => set({ kind: kind.id })} type="radio" />
        <span className="text-sm"><span className="block font-medium text-task-text">{SHIFT_KIND[kind.id]}</span><span className="block text-xs text-task-text-muted">{kind.hint}</span></span></label>)}</fieldset>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {draft.kind === "fixed" ? <>
          <label className="block"><span className="label">Start</span><input className="field" onChange={(event) => set({ start: event.target.value })} required type="time" value={draft.start} /></label>
          <label className="block"><span className="label">End</span><input className="field" onChange={(event) => set({ end: event.target.value })} required type="time" value={draft.end} /></label>
          <label className="block"><span className="label">Late after (minutes)</span><input className="field" max={240} min={0} onChange={(event) => set({ grace: event.target.value })} type="number" value={draft.grace} /></label></> : null}
        {hours("full", draft.kind === "hours" ? "Hours in a day" : "Hours for a full day")}
        {draft.kind === "hours" ? null : hours("half", "Hours for a half day")}
      </div>
      {draft.kind === "fixed" ? <div><p className="label">Salary is paid by</p><Segmented<SalaryUnit> label="Salary is paid by" onChange={(pay) => set({ pay })} options={[{ id: "days", label: "Full and half days" }, { id: "hours", label: "Hours worked" }]} value={draft.pay} /></div> : null}
      <p className="text-sm text-task-text-muted">{dayRule(draft)}</p>
      {recounts ? <Notice>Days already worked in this shift are counted again. Published slips do not change.</Notice> : null}
      <section aria-label="People in this shift">
        <h3 className="text-sm font-semibold text-task-text">People ({members.size})</h3>
        <div className="mt-2 grid gap-2 sm:grid-cols-2"><input aria-label="Find a person" className="field" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" type="search" value={query} />
          <select aria-label="Department" className="field" onChange={(event) => setDepartment(event.target.value)} value={department}><option value="">All departments</option>{departments.map((name) => <option key={name}>{name}</option>)}</select></div>
        <label className="mt-2 flex min-h-11 items-center gap-3 text-sm font-semibold"><input checked={all} className="size-4 accent-gold" disabled={!shown.length} onChange={(event) => toggle(shown.map((person) => person.id), event.target.checked)} type="checkbox" />Everyone shown ({shown.length})</label>
        <ul className="max-h-72 divide-y divide-task-border/70 overflow-y-auto rounded-xl border border-task-border">{shown.map((person) => {
          const now = place.get(person.id); const later = now && now.from > indiaToday() ? `from ${dayLabel(now.from)}` : "";
          const note = now && now.shift !== shift?.id ? [now.name, later].filter(Boolean).join(", ") : later;
          return <li key={person.id}><label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-1.5 text-sm hover:bg-task-muted">
            <input aria-label={person.name} checked={members.has(person.id)} className="size-4 shrink-0 accent-gold" onChange={(event) => toggle([person.id], event.target.checked)} type="checkbox" />
            <PersonAvatar id={person.id} name={person.name} size={30} />
            <span className="min-w-0 flex-1"><span className="block break-words font-medium text-task-text">{person.name}</span><span className="block break-words text-xs text-task-text-muted">{[person.department, person.branch].filter(Boolean).join(" · ")}</span></span>
            {note ? <span className="max-w-[40%] shrink-0 break-words text-right text-xs text-task-text-muted">{note}</span> : null}</label></li>;
        })}</ul>
        {elsewhere ? <p className="mt-2 text-xs text-task-text-muted">And {elsewhere} of other stores.</p> : null}
        {add.length || remove.length ? <ChangeStart from={from} joining={names(add)} leaving={names(remove)} onChange={setFrom} /> : null}
      </section>
      {failure ? <Notice tone="danger">{failure}</Notice> : null}
      <div className="flex flex-wrap justify-end gap-2">
        {shift ? <Button className="mr-auto" disabled={busy} onClick={() => { if (window.confirm(`Remove ${shift.name}? From today its people are counted by the times under Rules.`)) run(() => removeShift(shift.id), "Shift removed"); }} type="button" variant="danger">Remove shift</Button> : null}
        <Button onClick={onClose} type="button" variant="secondary">Cancel</Button><Button disabled={busy || draft.name.trim().length < 2} type="submit">{busy ? "Saving…" : "Save"}</Button></div>
    </form>
  </Modal>;
}
