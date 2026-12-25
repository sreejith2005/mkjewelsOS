import { useMemo, useRef, useState } from "react";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { ChevronLeft, ChevronRight, Printer, Send } from "@/components/icons";
import { shiftMonths, type OldSalarySlip, type SalaryAdjust, type SalaryLetterhead, type SalarySheet } from "@jewelos/core/attendance";
import { loadLetterhead, loadPayslips, loadSalary, publishSalary, saveSalaryAdjust } from "@jewelos/data/attendance/salary";
import { toast } from "sonner";
import { Button, Modal, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { printDocument } from "@/features/marketing/kit";
import { errorMessage } from "@/lib/format";
import { indiaToday, monthLabel, rupees, Segmented, useAttendanceLoad } from "./parts";
import { SalaryAccessList } from "./SalaryAccess";
import { SalaryGroups } from "./SalaryGroups";
import { SalaryPay } from "./SalaryPay";
import { SalarySlipDetails } from "./SalarySlipDetails";
import { SalarySheetView, SHEET_PRINT } from "./SalarySheetView";

type View = "payroll" | "pay" | "groups" | "details" | "access" | "mine";

/** `level` and `all` come from the database (0625): 0 own slips only, 1 sees, 2 changes, 3 decides who does; `all` the same over every store. */
export function Salary({ level, all, search, navigate }: Readonly<{ level: number; all: number; search: string; navigate: (to: string) => void }>) {
  const views: readonly Readonly<{ id: View; label: string }>[] = [
    ...(level >= 1 ? [{ id: "payroll" as const, label: "Payroll" }, { id: "pay" as const, label: "Monthly salary" }] : []),
    ...(all >= 2 ? [{ id: "groups" as const, label: "PF and PT" }, { id: "details" as const, label: "Slip details" }] : []),
    ...(level >= 3 ? [{ id: "access" as const, label: "Who sees salary" }] : []),
    { id: "mine", label: "My slips" },
  ];
  const asked = new URLSearchParams(search).get("view");
  const view = views.find((item) => item.id === asked)?.id ?? views[0]!.id;
  return (
    <div className="space-y-3">
      {views.length > 1 ? <Segmented label="Salary view" onChange={(next) => navigate(`/attendance?tab=salary&view=${next}`)} options={views} value={view} /> : null}
      {view === "payroll" ? <Payroll /> : view === "pay" ? <SalaryPay /> : view === "groups" ? <SalaryGroups /> : view === "details" ? <SalarySlipDetails /> : view === "access" ? <SalaryAccessList onChanged={(gone) => { if (gone) window.location.assign("/attendance?tab=salary"); }} /> : <MySlips />}
    </div>
  );
}

function MySlips() {
  const state = useAttendanceLoad(() => Promise.all([loadPayslips(), loadLetterhead()]), "mine");
  const [open, setOpen] = useState<SalarySheet | OldSalarySlip | null>(null);
  const [slips, letterhead] = state.data ?? [null, {}];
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
      {open ? <SlipDialog letterhead={letterhead} onClose={() => setOpen(null)} slip={open} /> : null}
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
  const pages = useRef<HTMLDivElement>(null);
  const state = useAttendanceLoad(() => loadSalary(month), month);
  const head = useAttendanceLoad(() => loadLetterhead(), "letterhead");
  const letterhead = head.data ?? {};
  const stores = useMemo(() => [...new Set((state.data ?? []).map((slip) => slip.branch).filter((name): name is string => Boolean(name)))].sort(), [state.data]);
  const slips = (state.data ?? []).filter((slip) => (!store || slip.branch === store) && slip.name.toLowerCase().includes(query.trim().toLowerCase()));
  const ready = slips.filter((slip) => slip.ready);
  const mine = ready.filter((slip) => slip.can_change);
  const ended = month < indiaToday().slice(0, 8) + "01";
  const shown = (state.data ?? []).find((slip) => slip.user_id === open) ?? null;
  const publish = () => {
    if (!window.confirm(`Publish ${mine.length} salary slip(s) for ${monthLabel(month)}? Each person will see theirs. Publishing again replaces them.`)) return;
    setBusy(true);
    publishSalary(month, mine.map((slip) => slip.user_id)).then((count) => { toast.success(`${count} slip(s) published`); void state.reload(); })
      .catch((cause: unknown) => toast.error(errorMessage(cause))).finally(() => setBusy(false));
  };
  const printAll = () => { setPrinting(true); window.setTimeout(() => { printDocument(pages.current, `Salary slips ${monthLabel(month)}`, SHEET_PRINT); setPrinting(false); }, 50); };
  const sum = (pick: (slip: SalarySheet) => number) => rupees(Math.round(ready.reduce((total, slip) => total + pick(slip), 0) * 100) / 100);
  return (
    <SectionCard
      action={<div className="flex flex-wrap gap-2"><Button disabled={!ready.length || printing} onClick={printAll} variant="secondary"><Printer className="size-4" />Print all slips</Button><Button disabled={!ended || busy || !mine.length} onClick={publish} title={ended ? undefined : "Slips are published after the month ends"}><Send className="size-4" />Publish slips</Button></div>}
      title="Payroll"
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button aria-label="Previous month" className="min-h-9 px-2" onClick={() => setMonth(shiftMonths(month, -1))} variant="ghost"><ChevronLeft className="size-4" /></Button>
        <span className="min-w-32 text-center text-sm font-semibold text-task-text">{monthLabel(month)}</span>
        <Button aria-label="Next month" className="min-h-9 px-2" disabled={!ended} onClick={() => setMonth(shiftMonths(month, 1))} variant="ghost"><ChevronRight className="size-4" /></Button>
        <select aria-label="Store" className="field w-auto min-w-36" onChange={(event) => setStore(event.target.value)} value={store}><option value="">All stores</option>{stores.map((name) => <option key={name}>{name}</option>)}</select>
        <input aria-label="Find a person" className="field w-48" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" type="search" value={query} />
      </div>
      {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={5} /> : !slips.length ? <EmptyState title="Nobody here" /> : (
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full min-w-[52rem] text-sm">
            <thead><tr className="border-b border-task-border text-left text-xs text-task-text-muted">
              {["Person", "Monthly gross", "Effective", "Earned", "Deductions", "Additions", "Part A – cheque", "Part B", "Payable", "Published"].map((label) => <th className="px-3 py-2 font-semibold first:pl-4 sm:first:pl-5" key={label} scope="col">{label}</th>)}
            </tr></thead>
            <tbody>
              {slips.map((slip) => (
                <tr className="cursor-pointer border-b border-task-border/60 hover:bg-gold/5" key={slip.user_id} onClick={() => setOpen(slip.user_id)}>
                  <td className="py-2 pl-4 pr-3 sm:pl-5"><button className="flex items-center gap-3 text-left font-medium text-task-text" type="button"><PersonAvatar id={slip.user_id} name={slip.name} size={34} /><span>{slip.name}<span className="block text-xs font-normal text-task-text-muted">{slip.branch}</span></span></button></td>
                  {slip.ready ? <>
                    <td className="px-3 py-2 tabular-nums">{rupees(slip.gross)}</td>
                    <td className="px-3 py-2 tabular-nums">{slip.units.effective} {slip.unit === "hours" ? "h" : "days"}</td>
                    <td className="px-3 py-2 tabular-nums">{rupees(slip.earned[2])}</td>
                    <td className="px-3 py-2 tabular-nums">{rupees(slip.deductions.total)}</td>
                    <td className="px-3 py-2 tabular-nums">{rupees(slip.additions.total[0] + slip.additions.total[1])}</td>
                    <td className="px-3 py-2 tabular-nums">{rupees(slip.payable[0])}</td>
                    <td className="px-3 py-2 tabular-nums">{rupees(slip.payable[1])}</td>
                    <td className="px-3 py-2 font-semibold tabular-nums text-task-text">{rupees(slip.net)}</td>
                  </> : <td className="px-3 py-2 text-task-overdue" colSpan={8}>Monthly salary not set</td>}
                  <td className="px-3 py-2 text-xs text-task-text-muted">{slip.published ? `${rupees(slip.published.net)}${slip.published.net !== slip.net ? " (changed since)" : ""}` : "—"}</td>
                </tr>
              ))}
              {ready.length > 1 ? <tr className="font-semibold text-task-text"><td className="py-2.5 pl-4 pr-3 sm:pl-5">Total of {ready.length}</td><td className="px-3 tabular-nums">{sum((slip) => slip.gross)}</td><td /><td className="px-3 tabular-nums">{sum((slip) => slip.earned[2])}</td><td className="px-3 tabular-nums">{sum((slip) => slip.deductions.total)}</td><td className="px-3 tabular-nums">{sum((slip) => slip.additions.total[0] + slip.additions.total[1])}</td><td className="px-3 tabular-nums">{sum((slip) => slip.payable[0])}</td><td className="px-3 tabular-nums">{sum((slip) => slip.payable[1])}</td><td className="px-3 tabular-nums">{sum((slip) => slip.net)}</td><td /></tr> : null}
            </tbody>
          </table>
        </div>
      )}
      {printing ? <div aria-hidden className="hidden"><div ref={pages}>{ready.map((slip) => <SalarySheetView key={slip.user_id} letterhead={letterhead} sheet={slip} />)}</div></div> : null}
      {shown ? <SlipDialog letterhead={letterhead} onChanged={() => state.reload()} onClose={() => setOpen(null)} slip={shown} /> : null}
    </SectionCard>
  );
}

export function SlipDialog({ slip, letterhead, onClose, onChanged }: Readonly<{ slip: SalarySheet | OldSalarySlip; letterhead: SalaryLetterhead; onClose: () => void; onChanged?: () => Promise<void> | void }>) {
  const page = useRef<HTMLDivElement>(null);
  const [changing, setChanging] = useState(false);
  if (!slip.sheet) return <Modal onClose={onClose} title={`Salary slip · ${monthLabel(slip.month)}`} tone="light"><dl className="grid gap-2 text-sm">{([["Paid days", String(slip.paid_days)], ["Gross", rupees(slip.gross)], ["Net pay", rupees(slip.net)]] as const).map(([label, value]) => <div className="flex justify-between" key={label}><dt className="text-task-text-muted">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}</dl></Modal>;
  return (
    <Modal onClose={onClose} title={`Salary slip · ${slip.name} · ${monthLabel(slip.month)}`} tone="light" wide>
      <div className="mb-3 flex flex-wrap justify-end gap-2">
        {onChanged && slip.can_change && slip.ready ? <Button onClick={() => setChanging((value) => !value)} variant="secondary">Change this month</Button> : null}
        <Button disabled={!slip.ready} onClick={() => printDocument(page.current, `Salary slip ${slip.name} ${monthLabel(slip.month)}`, SHEET_PRINT)}><Printer className="size-4" />Print or save as PDF</Button>
      </div>
      {changing && slip.adjust ? <MonthChanges key={slip.month} month={slip.month} onSaved={async () => { await onChanged?.(); setChanging(false); }} start={slip.adjust} userId={slip.user_id} /> : null}
      <div className="-mx-2 overflow-x-auto rounded-xl border border-task-border sm:mx-0"><div className="min-w-[40rem]" ref={page}><SalarySheetView letterhead={letterhead} sheet={slip} /></div></div>
    </Modal>
  );
}

const PAIRS = [["arrears", "Previous month arrears"], ["voucher", "Approved voucher / expense"], ["ot", "Approved OT"], ["balance", "Last month balance"]] as const;
/** What is added or cut in one month only. */
function MonthChanges({ start, userId, month, onSaved }: Readonly<{ start: SalaryAdjust; userId: string; month: string; onSaved: () => Promise<void> }>) {
  const [value, setValue] = useState<Readonly<Record<keyof SalaryAdjust, string>>>(() => Object.fromEntries(Object.entries(start).map(([key, amount]) => [key, amount === 0 ? "" : String(amount)])) as Record<keyof SalaryAdjust, string>);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const number = (key: keyof SalaryAdjust, label: string) => <input aria-label={label} className="field" inputMode="decimal" onChange={(event) => setValue((current) => ({ ...current, [key]: event.target.value }))} step="0.01" type="number" value={value[key]} />;
  const save = () => {
    setBusy(true); setFailure(null);
    const { note, ...amounts } = value;
    saveSalaryAdjust(userId, month, { ...Object.fromEntries(Object.entries(amounts).map(([key, amount]) => [key, Number(amount) || 0])), note } as SalaryAdjust)
      .then(async () => { toast.success("Saved"); await onSaved(); }).catch((cause: unknown) => { setFailure(errorMessage(cause)); setBusy(false); });
  };
  return <section aria-label="Change this month" className="mb-4 space-y-2 rounded-xl border border-task-border p-3 text-sm">
    {failure ? <Notice tone="danger">{failure}</Notice> : null}
    <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
      <span /><span className="text-xs font-semibold text-task-text-muted">Part A (₹)</span><span className="text-xs font-semibold text-task-text-muted">Part B (₹)</span>
      {PAIRS.map(([key, label]) => <div className="contents" key={key}><span>{label}</span>{number(`${key}_a`, `${label}, Part A`)}{number(`${key}_b`, `${label}, Part B`)}</div>)}
      <span>Other deductions</span>{number("other_deduction", "Other deductions, Part A")}<span />
    </div>
    <label className="block"><span className="label">Note on the slip (optional)</span><input className="field" maxLength={300} onChange={(event) => setValue((current) => ({ ...current, note: event.target.value }))} value={value.note} /></label>
    <div className="flex justify-end"><Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save this month"}</Button></div>
  </section>;
}
