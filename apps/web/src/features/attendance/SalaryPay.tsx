import { useState } from "react";
import { salaryRates, type SalaryPeople, type SalaryPerson, type SalaryUnit } from "@jewelos/core/attendance";
import { loadSalaryHistory, loadSalaryPeople, saveSalaryPay, type SalaryChange } from "@jewelos/data/attendance/salary";
import { toast } from "sonner";
import { History } from "@/components/icons";
import { Button, Modal, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { errorMessage } from "@/lib/format";
import { indiaToday, rupees, useAttendanceLoad } from "./parts";
import { hoursText } from "./shift";

type Draft = Readonly<{ unit: SalaryUnit; gross: string; joined_on: string; group_id: string }>;
const draftOf = (person: SalaryPerson): Draft => ({ unit: person.unit, gross: person.gross === null ? "" : String(person.gross), joined_on: person.joined_on ?? "", group_id: person.group_id ?? "" });
const same = (a: Draft, b: Draft) => (Object.keys(a) as (keyof Draft)[]).every((key) => a[key] === b[key]);
const amount = (text: string) => text.trim() === "" ? null : Number(text);
const round = (value: number) => Math.round(value * 100) / 100;

/** The one amount entered per person: the monthly gross. The rates per day and hour follow from it. */
export function SalaryPay() {
  const state = useAttendanceLoad(() => loadSalaryPeople(), "pay");
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.reload()} />;
  if (!state.data) return <SkeletonRows rows={6} />;
  return <PayList data={state.data} onSaved={() => state.reload()} />;
}

function PayList({ data, onSaved }: Readonly<{ data: SalaryPeople; onSaved: () => Promise<void> }>) {
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({});
  const [query, setQuery] = useState("");
  const [store, setStore] = useState("");
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [history, setHistory] = useState<SalaryPerson | null>(null);
  const today = indiaToday();
  const monthDays = (rate: SalaryPeople["month_days"]) => rate === "fixed_30" ? 30 : new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
  const stores = [...new Set(data.people.map((person) => person.branch).filter((name): name is string => Boolean(name)))].sort();
  const shown = data.people.filter((person) => (!store || person.branch === store) && (!missing || person.gross === null) && `${person.name} ${person.code ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const changed = data.people.filter((person) => { const draft = drafts[person.id]; return draft && !same(draft, draftOf(person)); });
  const wrong = changed.find((person) => { const draft = drafts[person.id]!; return (amount(draft.gross) ?? 0) < 0; });
  const save = () => {
    if (wrong) { setFailure(`${wrong.name}: the monthly salary cannot be below zero.`); return; }
    setBusy(true); setFailure(null);
    saveSalaryPay(changed.map((person) => { const draft = drafts[person.id]!; return { user_id: person.id, unit: draft.unit, gross: amount(draft.gross), joined_on: draft.joined_on || null, group_id: draft.group_id || null }; }))
      .then(async (count) => { toast.success(`${count} saved`); await onSaved(); setDrafts({}); }).catch((cause: unknown) => setFailure(errorMessage(cause))).finally(() => setBusy(false));
  };
  return <SectionCard title="Monthly salary">
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <select aria-label="Store" className="field w-auto min-w-36" onChange={(event) => setStore(event.target.value)} value={store}><option value="">All stores</option>{stores.map((name) => <option key={name}>{name}</option>)}</select>
      <input aria-label="Find a person" className="field w-52" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" type="search" value={query} />
      <label className="flex min-h-11 items-center gap-2 text-sm"><input checked={missing} className="size-4 accent-gold" onChange={(event) => setMissing(event.target.checked)} type="checkbox" />Not set yet ({data.people.filter((person) => person.gross === null).length})</label>
    </div>
    {!shown.length ? <EmptyState title="Nobody here" /> : <ul className="divide-y divide-task-border/70">{shown.map((person) => {
      const draft = drafts[person.id] ?? draftOf(person);
      const set = (patch: Partial<Draft>) => setDrafts((current) => ({ ...current, [person.id]: { ...draft, ...patch } }));
      const gross = amount(draft.gross);
      const rates = salaryRates(gross ?? 0, monthDays(person.month_days ?? data.month_days), person.shift ? person.shift.full_day_minutes / 60 : person.full_day_hours ?? data.full_day_hours);
      return <li className="grid gap-x-3 gap-y-2 py-3 sm:grid-cols-2 xl:grid-cols-[minmax(12rem,1.5fr)_7rem_10rem_9rem_minmax(8rem,1fr)_9.5rem_2.75rem] xl:items-end" key={person.id}>
        <div className="flex min-w-0 items-center gap-3 sm:col-span-2 xl:col-span-1 xl:self-center"><PersonAvatar id={person.id} name={person.name} size={38} viewable /><span className="min-w-0"><span className="block break-words font-semibold text-task-text">{person.name}</span><span className="block break-words text-xs text-task-text-muted">{[person.designation, person.branch].filter(Boolean).join(" · ")}</span></span></div>
        <fieldset className="contents" disabled={!person.can_change}>
          {person.shift ? <div className="min-w-0 text-sm xl:pb-1"><span className="label">Paid by</span><b className="block font-semibold text-task-text">{person.shift.kind === "hours" ? "Hours" : "Days"}</b><span className="block break-words text-xs text-task-text-muted">{person.shift.name}, {hoursText(person.shift.full_day_minutes)}</span></div>
          : <label className="block"><span className="label">Paid by</span><select aria-label={`Paid by, ${person.name}`} className="field" onChange={(event) => set({ unit: event.target.value === "hours" ? "hours" : "days" })} value={draft.unit}><option value="days">Days</option><option value="hours">Hours</option></select></label>}
          <label className="block"><span className="label">Monthly gross (₹)</span><input aria-label={`Monthly gross, ${person.name}`} className="field tabular-nums" inputMode="decimal" min={0} onChange={(event) => set({ gross: event.target.value })} step="0.01" type="number" value={draft.gross} /></label>
          <div className="text-sm xl:pb-2.5"><span className="label xl:sr-only">Rate</span>{gross ? <span className="tabular-nums text-task-text-muted"><b className="text-task-text">{rupees(round(rates.day))}</b> a day<br /><b className="text-task-text">{rupees(round(rates.hour))}</b> an hour</span> : "—"}</div>
          <label className="block"><span className="label">PF / PT group</span><select aria-label={`PF / PT group, ${person.name}`} className="field" onChange={(event) => set({ group_id: event.target.value })} value={draft.group_id}><option value="">No deductions</option>{data.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
          <label className="block"><span className="label">Date of joining</span><input aria-label={`Date of joining, ${person.name}`} className="field" onChange={(event) => set({ joined_on: event.target.value })} type="date" value={draft.joined_on} /></label>
        </fieldset>
        <Button aria-label={`Earlier changes, ${person.name}`} className="min-h-11 px-2" onClick={() => setHistory(person)} title="Earlier changes" type="button" variant="ghost"><History className="size-4" /></Button>
      </li>;
    })}</ul>}
    {failure ? <div className="mt-3"><Notice tone="danger">{failure}</Notice></div> : null}
    {changed.length ? <div className="sticky bottom-20 z-20 mt-3 flex items-center justify-end gap-2 rounded-2xl border border-gold/50 bg-task-bg p-3 shadow-lift md:bottom-4"><span className="mr-auto text-sm font-semibold">{changed.length} changed</span><Button disabled={busy} onClick={() => { setDrafts({}); setFailure(null); }} variant="secondary">Discard</Button><Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save changes"}</Button></div> : null}
    {history ? <HistoryDialog onClose={() => setHistory(null)} person={history} /> : null}
  </SectionCard>;
}

const FIELD: Readonly<Record<string, string>> = { shift: "Shift", shift_from: "From", unit: "Paid by", basis: "Paid by", rate: "Rate", gross: "Monthly gross", cheque: "Cheque", joined_on: "Date of joining", group: "PF / PT group", incentive: "Incentive", arrears_a: "Arrears", voucher_a: "Voucher / expense", ot_a: "OT", balance_a: "Last month balance", other_deduction: "Other deductions", note: "Note" };
const lines = (change: SalaryChange) => [...new Set([...Object.keys(change.old ?? {}), ...Object.keys(change.new ?? {})])].filter((key) => FIELD[key] && JSON.stringify(change.old?.[key] ?? null) !== JSON.stringify(change.new?.[key] ?? null) && !(change.old === null && !change.new?.[key]))
  .map((key) => `${FIELD[key] ?? key}: ${String(change.old?.[key] ?? "none")} → ${String(change.new?.[key] ?? "none")}`);
function HistoryDialog({ person, onClose }: Readonly<{ person: SalaryPerson; onClose: () => void }>) {
  const state = useAttendanceLoad(() => loadSalaryHistory(person.id), person.id);
  return <Modal onClose={onClose} title={`Salary changes · ${person.name}`} tone="light">
    {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={3} /> : !state.data.length ? <EmptyState title="No changes yet" /> : <ul className="divide-y divide-task-border/70 text-sm">{state.data.map((change) => <li className="py-2.5" key={change.id}><p className="text-xs text-task-text-muted">{change.actor ?? "JewelOS"}, {new Date(change.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}{change.action === "month_changed" ? ` · for ${String(change.new?.["month"] ?? "").slice(0, 7)}` : change.action === "slip_unpublished" ? ` · salary slip for ${String(change.old?.["month"] ?? "").slice(0, 7)} unpublished` : ""}</p>{lines(change).map((line) => <p className="break-words text-task-text" key={line}>{line}</p>)}</li>)}</ul>}
  </Modal>;
}
