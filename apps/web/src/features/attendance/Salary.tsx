import { useMemo, useRef, useState } from "react";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { Printer, Send, Undo2 } from "@/components/icons";
import { letterheadOf, shiftMonths, type OldSalarySlip, type SalaryAdjust, type SalaryLetterhead, type SalarySlip } from "@jewelos/core/attendance";
import { loadLetterheads, loadPayslips, loadSalary, publishSalary, saveSalaryAdjust, unpublishSalary } from "@jewelos/data/attendance/salary";
import { toast } from "sonner";
import { Button, Modal, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { ActionMenu } from "@/components/ActionMenu";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { printDocument } from "@/features/marketing/kit";
import { errorMessage } from "@/lib/format";
import { indiaToday, monthLabel, rupees, Segmented, useAttendanceLoad } from "./parts";
import { useFeatureOpen } from "@/lib/features";
import { SalaryAccessList } from "./SalaryAccess";
import { SalaryCalculation } from "./SalaryCalculation";
import { MonthNotice, monthEnded, MonthSwitch, salaryMissing } from "./salaryMonth";
import { SalaryGroups } from "./SalaryGroups";
import { SalaryPay } from "./SalaryPay";
import { SalarySlipDetails } from "./SalarySlipDetails";
import { SalarySheetView, SHEET_PRINT, SLIP_FORMATS, type SlipFormat } from "./SalarySheetView";

type View = "payroll" | "calculation" | "pay" | "groups" | "details" | "access" | "mine";

/** `level` and `all` come from the database (0625): 0 own slips only, 1 sees, 2 changes, 3 decides who does; `all` the same over every store. */
export function Salary({ level, all, search, navigate }: Readonly<{ level: number; all: number; search: string; navigate: (to: string) => void }>) {
  const featureOpen = useFeatureOpen();
  const views: readonly Readonly<{ id: View; label: string }>[] = [
    ...(level >= 1 ? [{ id: "payroll" as const, label: "Payroll" }, ...(featureOpen("attendance.salary.calculation") ? [{ id: "calculation" as const, label: "Calculation" }] : []), { id: "pay" as const, label: "Monthly salary" }] : []),
    ...(all >= 2 ? [{ id: "groups" as const, label: "PF and PT" }, { id: "details" as const, label: "Slip details" }] : []),
    ...(level >= 3 ? [{ id: "access" as const, label: "Who sees salary" }] : []),
    { id: "mine", label: "My slips" },
  ];
  const asked = new URLSearchParams(search).get("view");
  const view = views.find((item) => item.id === asked)?.id ?? views[0]!.id;
  return (
    <div className="space-y-3">
      {views.length > 1 ? <Segmented label="Salary view" onChange={(next) => navigate(`/attendance?tab=salary&view=${next}`)} options={views} value={view} /> : null}
      {view === "payroll" ? <Payroll /> : view === "calculation" ? <SalaryCalculation /> : view === "pay" ? <SalaryPay /> : view === "groups" ? <SalaryGroups /> : view === "details" ? <SalarySlipDetails /> : view === "access" ? <SalaryAccessList onChanged={(gone) => { if (gone) window.location.assign("/attendance?tab=salary"); }} /> : <MySlips />}
    </div>
  );
}

function MySlips() {
  const state = useAttendanceLoad(() => Promise.all([loadPayslips(), loadLetterheads()]), "mine");
  const [open, setOpen] = useState<SalarySlip | OldSalarySlip | null>(null);
  const [slips, heads] = state.data ?? [null, {}];
  return (
    <SectionCard title="My salary slips">
      {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !slips ? <SkeletonRows rows={3} /> : !slips.length ? <EmptyState title="No salary slips yet">Slips appear here after they are published for a month.</EmptyState> : (
        <ul className="divide-y divide-task-border rounded-xl border border-task-border">
          {slips.map((slip) => (
            <li key={slip.month}><button className="flex min-h-12 w-full items-center gap-3 px-3 py-3 text-left hover:bg-gold/5" onClick={() => setOpen(slip)} type="button">
              <span className="flex-1 font-medium text-task-text">{monthLabel(slip.month)}</span>
              <span className="font-semibold tabular-nums text-task-text">{rupees(slip.net)}</span>
            </button></li>
          ))}
        </ul>
      )}
      {open ? <SlipDialog letterhead={letterheadOf(heads, open)} onClose={() => setOpen(null)} slip={open} /> : null}
    </SectionCard>
  );
}

function Payroll() {
  const [month, setMonth] = useState(shiftMonths(indiaToday(), -1));
  const [store, setStore] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [format, setFormat] = useState<SlipFormat>("slip");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const pages = useRef<HTMLDivElement>(null);
  const state = useAttendanceLoad(() => loadSalary(month), month);
  const head = useAttendanceLoad(() => loadLetterheads(), "letterhead");
  const heads = head.data ?? {};
  const stores = useMemo(() => [...new Set((state.data ?? []).map((slip) => slip.branch).filter((name): name is string => Boolean(name)))].sort(), [state.data]);
  const slips = (state.data ?? []).filter((slip) => (!store || slip.branch === store) && slip.name.toLowerCase().includes(query.trim().toLowerCase()));
  const ready = slips.filter((slip) => slip.ready);
  // Ticks stay while someone searches for the next person; another month starts without any.
  const chosen = (state.data ?? []).filter((slip) => ticked.has(slip.user_id) && canTick(slip));
  const tickable = slips.filter(canTick);
  const allTicked = tickable.length > 0 && tickable.every((slip) => ticked.has(slip.user_id));
  const tick = (users: readonly SalarySlip[], on: boolean) => setTicked((current) => { const next = new Set(current); for (const { user_id } of users) { if (on) next.add(user_id); else next.delete(user_id); } return next; });
  const goTo = (next: string) => { setMonth(next); setTicked(new Set()); };
  const ended = monthEnded(month);
  const shown = (state.data ?? []).find((slip) => slip.user_id === open) ?? null;
  const run = (action: "publish" | "unpublish", of: readonly SalarySlip[]) => {
    const text = action === "publish" ? "Each person will see theirs. Publishing again replaces them." : "They will no longer see the slip. It can be published again.";
    if (!window.confirm(`${action === "publish" ? "Publish" : "Unpublish"} ${of.length} salary slip(s) for ${monthLabel(month)}?\n${named(of)}\n\n${text}`)) return;
    setBusy(true);
    (action === "publish" ? publishSalary : unpublishSalary)(month, of.map((slip) => slip.user_id)).then((count) => { toast.success(`${count} slip(s) ${action}ed`); setTicked(new Set()); void state.reload(); })
      .catch((cause: unknown) => toast.error(errorMessage(cause))).finally(() => setBusy(false));
  };
  const item = (label: string, action: "publish" | "unpublish", from: readonly SalarySlip[]) => {
    const of = from.filter((slip) => slip.can_change && (action === "publish" ? slip.ready : slip.published));
    return { label: `${label} (${of.length})`, icon: action === "publish" ? Send : Undo2, disabled: !of.length || (action === "publish" && !ended), onSelect: () => run(action, of) };
  };
  const menu = [item("Publish selected", "publish", chosen), item("Unpublish selected", "unpublish", chosen), item("Publish all", "publish", slips), item("Unpublish all", "unpublish", slips)];
  const printAll = () => { setPrinting(true); window.setTimeout(() => { printDocument(pages.current, `Salary slips ${monthLabel(month)}`, SHEET_PRINT); setPrinting(false); }, 50); };
  const sum = (pick: (slip: SalarySlip) => number) => rupees(Math.round(ready.reduce((total, slip) => total + pick(slip), 0) * 100) / 100);
  return (
    <SectionCard
      action={<div className="flex flex-wrap gap-2"><Button disabled={!ready.length || !ended || printing} onClick={printAll} variant="secondary"><Printer className="size-4" />Print all slips</Button><ActionMenu disabled={busy || menu.every((entry) => entry.disabled)} items={menu} label="Publish slips"><Send className="size-4" />Publish slips{chosen.length ? ` (${chosen.length})` : ""}</ActionMenu></div>}
      title="Payroll"
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <MonthSwitch month={month} onChange={goTo} />
        <select aria-label="Store" className="field w-auto min-w-36" onChange={(event) => setStore(event.target.value)} value={store}><option value="">All stores</option>{stores.map((name) => <option key={name}>{name}</option>)}</select>
        <input aria-label="Find a person" className="field w-48" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" type="search" value={query} />
        <Segmented label="Slip format" onChange={setFormat} options={SLIP_FORMATS} value={format} />
      </div>
      <MonthNotice month={month} />
      {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={5} /> : !slips.length ? <EmptyState title="Nobody here" /> : (
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full min-w-[52rem] text-sm">
            <thead><tr className="border-b border-task-border text-left text-xs text-task-text-muted">
              <th className="w-px py-1 pl-4 sm:pl-5" scope="col"><Tick checked={allTicked} disabled={!tickable.length} label="Select everyone shown" onChange={(on) => tick(tickable, on)} some={tickable.some((slip) => ticked.has(slip.user_id))} /></th>
              {["Person", "Monthly gross", "Effective", "Earned", "Deductions", "Additions", "Payable", "Published"].map((label) => <th className="px-3 py-2 font-semibold" key={label} scope="col">{label}</th>)}
            </tr></thead>
            <tbody>
              {slips.map((slip) => (
                <tr className="cursor-pointer border-b border-task-border/60 hover:bg-gold/5" key={slip.user_id} onClick={() => setOpen(slip.user_id)}>
                  <td className="w-px py-1 pl-4 sm:pl-5" onClick={(event) => event.stopPropagation()}><Tick checked={canTick(slip) && ticked.has(slip.user_id)} disabled={!canTick(slip)} label={`Select ${slip.name}`} onChange={(on) => tick([slip], on)} /></td>
                  <td className="px-3 py-2"><button className="flex items-center gap-3 text-left font-medium text-task-text" type="button"><PersonAvatar id={slip.user_id} name={slip.name} size={34} /><span>{slip.name}<span className="block text-xs font-normal text-task-text-muted">{slip.branch}</span></span></button></td>
                  {slip.ready ? <>
                    <td className="px-3 py-2 tabular-nums">{rupees(slip.gross)}</td>
                    <td className="px-3 py-2 tabular-nums">{slip.units.effective} {slip.unit === "hours" ? "h" : "days"}</td>
                    <td className="px-3 py-2 tabular-nums">{rupees(slip.earned)}</td>
                    <td className="px-3 py-2 tabular-nums">{rupees(slip.deductions.total)}</td>
                    <td className="px-3 py-2 tabular-nums">{rupees(additions(slip))}</td>
                    <td className="px-3 py-2 font-semibold tabular-nums text-task-text">{rupees(slip.net)}</td>
                  </> : <td className="px-3 py-2 text-task-overdue" colSpan={6}>{salaryMissing(slip)}</td>}
                  <td className="px-3 py-2 text-xs text-task-text-muted">{slip.published ? `${rupees(slip.published.net)}${!slip.ready || slip.published.net !== slip.net ? " (changed since)" : ""}` : "—"}</td>
                </tr>
              ))}
              {ready.length > 1 ? <tr className="font-semibold text-task-text"><td /><td className="px-3 py-2.5">Total of {ready.length}</td><td className="px-3 tabular-nums">{sum((slip) => slip.gross)}</td><td /><td className="px-3 tabular-nums">{sum((slip) => slip.earned)}</td><td className="px-3 tabular-nums">{sum((slip) => slip.deductions.total)}</td><td className="px-3 tabular-nums">{sum(additions)}</td><td className="px-3 tabular-nums">{sum((slip) => slip.net)}</td><td /></tr> : null}
            </tbody>
          </table>
        </div>
      )}
      {printing ? <div aria-hidden className="hidden"><div ref={pages}>{ready.map((slip) => <SalarySheetView format={format} key={slip.user_id} letterhead={letterheadOf(heads, slip)} sheet={slip} />)}</div></div> : null}
      {shown ? <SlipDialog format={format} letterhead={letterheadOf(heads, shown)} onChanged={() => state.reload()} onClose={() => setOpen(null)} slip={shown} /> : null}
    </SectionCard>
  );
}

/** Has something to publish or to take back, and is this person's to do. */
const canTick = (slip: SalarySlip) => Boolean(slip.can_change && (slip.ready || slip.published));
const named = (slips: readonly SalarySlip[]) => slips.slice(0, 5).map((slip) => slip.name).join(", ") + (slips.length > 5 ? ` and ${slips.length - 5} more` : "");
function Tick({ checked, some = false, disabled, label, onChange }: Readonly<{ checked: boolean; some?: boolean; disabled: boolean; label: string; onChange: (on: boolean) => void }>) {
  return <label className="flex size-10 items-center justify-center"><input aria-label={label} checked={checked} className="size-4 accent-gold disabled:opacity-40" disabled={disabled} onChange={(event) => onChange(event.target.checked)} ref={(box) => { if (box) box.indeterminate = some && !checked; }} type="checkbox" /></label>;
}

/** What is paid or taken besides the salary earned. */
const additions = (slip: SalarySlip) => Math.round((slip.earnings.total - slip.earned + slip.balance) * 100) / 100;

export function SlipDialog({ slip, letterhead, onClose, onChanged, format: first = "slip" }: Readonly<{ format?: SlipFormat; slip: SalarySlip | OldSalarySlip; letterhead: SalaryLetterhead; onClose: () => void; onChanged?: () => Promise<void> | void }>) {
  const page = useRef<HTMLDivElement>(null);
  const [changing, setChanging] = useState(false);
  const [format, setFormat] = useState<SlipFormat>(first);
  if (!slip.sheet) return <Modal onClose={onClose} title={`Salary slip · ${monthLabel(slip.month)}`} tone="light"><dl className="grid gap-2 text-sm">{([["Paid days", String(slip.paid_days)], ["Gross", rupees(slip.gross)], ["Net pay", rupees(slip.net)]] as const).map(([label, value]) => <div className="flex justify-between" key={label}><dt className="text-task-text-muted">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}</dl></Modal>;
  return (
    <Modal onClose={onClose} title={`Salary slip · ${slip.name} · ${monthLabel(slip.month)}`} tone="light" wide>
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        <div className="mr-auto"><Segmented label="Slip format" onChange={setFormat} options={SLIP_FORMATS} value={format} /></div>
        {onChanged && slip.adjust && slip.can_change && slip.ready ? <Button onClick={() => setChanging((value) => !value)} variant="secondary">Change this month</Button> : null}
        <Button disabled={!slip.ready || !monthEnded(slip.month)} onClick={() => printDocument(page.current, `${slip.name} - ${monthLabel(slip.month)} - ${format === "slip" ? "Salary slip" : "Detailed salary slip"}`, SHEET_PRINT)}><Printer className="size-4" />Print or save as PDF</Button>
      </div>
      {slip.ready ? null : <div className="mb-3"><Notice>{salaryMissing(slip)}. There is no slip to print or publish.</Notice></div>}
      {changing && slip.adjust ? <MonthChanges key={slip.month} month={slip.month} onSaved={async () => { await onChanged?.(); setChanging(false); }} start={slip.adjust} userId={slip.user_id} /> : null}
      {slip.ready ? <div className="-mx-2 overflow-x-auto rounded-xl border border-task-border sm:mx-0"><div className="min-w-[40rem]" ref={page}><SalarySheetView format={format} letterhead={letterhead} sheet={slip} /></div></div> : null}
    </Modal>
  );
}

const AMOUNTS = [["incentive", "Incentive"], ["ot_a", "Approved OT"], ["arrears_a", "Previous month arrears"], ["voucher_a", "Approved voucher / expense"], ["balance_a", "Last month balance"], ["other_deduction", "Other deductions"]] as const;
/** What is added or cut in one month only. */
function MonthChanges({ start, userId, month, onSaved }: Readonly<{ start: SalaryAdjust; userId: string; month: string; onSaved: () => Promise<void> }>) {
  const [value, setValue] = useState<Readonly<Record<keyof SalaryAdjust, string>>>(() => Object.fromEntries(Object.entries(start).map(([key, amount]) => [key, amount === 0 ? "" : String(amount)])) as Record<keyof SalaryAdjust, string>);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const save = () => {
    setBusy(true); setFailure(null);
    const { note, ...amounts } = value;
    saveSalaryAdjust(userId, month, { ...Object.fromEntries(Object.entries(amounts).map(([key, amount]) => [key, Number(amount) || 0])), note } as SalaryAdjust)
      .then(async () => { toast.success("Saved"); await onSaved(); }).catch((cause: unknown) => { setFailure(errorMessage(cause)); setBusy(false); });
  };
  return <section aria-label="Change this month" className="mb-4 space-y-2 rounded-xl border border-task-border p-3 text-sm">
    {failure ? <Notice tone="danger">{failure}</Notice> : null}
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{AMOUNTS.map(([key, label]) => <label className="block" key={key}><span className="label">{label} (₹)</span><input className="field" inputMode="decimal" onChange={(event) => setValue((current) => ({ ...current, [key]: event.target.value }))} step="0.01" type="number" value={value[key]} /></label>)}</div>
    <label className="block"><span className="label">Note on the slip (optional)</span><input className="field" maxLength={300} onChange={(event) => setValue((current) => ({ ...current, note: event.target.value }))} value={value.note} /></label>
    <div className="flex justify-end"><Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save this month"}</Button></div>
  </section>;
}
