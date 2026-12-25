import { useMemo, useRef, useState } from "react";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { ChevronLeft, ChevronRight, Printer, Send } from "@/components/icons";
import { shiftMonths, type SalarySlip } from "@jewelos/core/attendance";
import { loadPayslips, loadSalary, publishSalary } from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { Button, Modal, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { printDocument } from "@/features/marketing/kit";
import { errorMessage } from "@/lib/format";
import { indiaToday, monthLabel, rupees, Segmented, useAttendanceLoad } from "./parts";

const BASIS: Readonly<Record<string, string>> = { monthly: "Monthly", daily: "Daily", hourly: "Hourly" };
const COUNTS: readonly Readonly<[string, string]>[] = [["present", "Present"], ["half_day", "Half days"], ["short", "Short days"], ["absent", "Absent"], ["leave", "Leave"], ["half_leave", "Half-day leave"], ["week_off", "Week offs"], ["holiday", "Holidays"], ["off_day_worked", "Worked on off days"], ["late", "Late"]];

export function Salary({ payroll, company }: Readonly<{ payroll: boolean; company: string }>) {
  const [view, setView] = useState<"mine" | "payroll">(payroll ? "payroll" : "mine");
  return (
    <div className="space-y-3">
      {payroll ? <Segmented historyKey="attendance-salary" label="Salary view" onChange={setView} options={[{ id: "payroll", label: "Payroll" }, { id: "mine", label: "My slips" }]} value={view} /> : null}
      {view === "payroll" ? <Payroll company={company} /> : <MySlips company={company} />}
    </div>
  );
}

function MySlips({ company }: Readonly<{ company: string }>) {
  const state = useAttendanceLoad(() => loadPayslips(), "mine");
  const [open, setOpen] = useState<SalarySlip | null>(null);
  return (
    <SectionCard title="My salary slips">
      {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={3} /> : !state.data.length ? <EmptyState title="No salary slips yet">Slips appear here after HR publishes them for a month.</EmptyState> : (
        <ul className="divide-y divide-task-border rounded-xl border border-task-border">
          {state.data.map((slip) => (
            <li key={slip.month}><button className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-gold/5" onClick={() => setOpen(slip)} type="button">
              <span className="flex-1 font-medium text-task-text">{monthLabel(slip.month)}</span>
              <span className="text-sm text-task-text-muted">{slip.paid_days} paid day(s)</span>
              <span className="font-semibold tabular-nums text-task-text">{rupees(slip.net)}</span>
            </button></li>
          ))}
        </ul>
      )}
      {open ? <SlipDialog company={company} onClose={() => setOpen(null)} slip={open} /> : null}
    </SectionCard>
  );
}

function Payroll({ company }: Readonly<{ company: string }>) {
  const lastMonth = shiftMonths(indiaToday(), -1);
  const [month, setMonth] = useState(lastMonth);
  const [store, setStore] = useState("");
  const [open, setOpen] = useState<SalarySlip | null>(null);
  const [busy, setBusy] = useState(false);
  const state = useAttendanceLoad(() => loadSalary(month, null), month);
  const stores = useMemo(() => [...new Set((state.data ?? []).map((slip) => slip.branch).filter((name): name is string => Boolean(name)))].sort(), [state.data]);
  const slips = (state.data ?? []).filter((slip) => !store || slip.branch === store);
  const ready = slips.filter((slip) => slip.basis && slip.rate !== null);
  const ended = month < indiaToday().slice(0, 8) + "01";
  const publish = () => {
    if (!window.confirm(`Publish ${ready.length} salary slip(s) for ${monthLabel(month)}? Each person will see theirs. Publishing again replaces them.`)) return;
    setBusy(true);
    publishSalary(month, ready.map((slip) => slip.user_id)).then((count) => { toast.success(`${count} slip(s) published`); void state.reload(); })
      .catch((cause: unknown) => toast.error(errorMessage(cause))).finally(() => setBusy(false));
  };
  return (
    <SectionCard
      action={<Button disabled={!ended || busy || !ready.length} onClick={publish} title={ended ? undefined : "Slips are published after the month ends"}><Send className="size-4" />Publish slips</Button>}
      title="Payroll"
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button aria-label="Previous month" className="min-h-9 px-2" onClick={() => setMonth(shiftMonths(month, -1))} variant="ghost"><ChevronLeft className="size-4" /></Button>
        <span className="min-w-32 text-center text-sm font-semibold text-task-text">{monthLabel(month)}</span>
        <Button aria-label="Next month" className="min-h-9 px-2" disabled={month >= indiaToday().slice(0, 8) + "01"} onClick={() => setMonth(shiftMonths(month, 1))} variant="ghost"><ChevronRight className="size-4" /></Button>
        <select aria-label="Store" className="field w-auto min-w-36" onChange={(event) => setStore(event.target.value)} value={store}><option value="">All stores</option>{stores.map((name) => <option key={name}>{name}</option>)}</select>
      </div>
      <p className="mb-3 text-xs text-task-text-muted">Deductions (PT and others) are not calculated yet: net is the gross for now. People without a pay basis and rate are listed but not published; set them in Setup &gt; People.</p>
      {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={5} /> : !slips.length ? <EmptyState title="Nobody is set up for attendance yet" /> : (
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full min-w-[44rem] text-sm">
            <thead><tr className="border-b border-task-border text-left text-xs text-task-text-muted">
              {["Person", "Basis", "Rate", "Paid days", "Hours", "Absent", "Gross", "Net", "Published"].map((head) => <th className="px-4 py-2 font-semibold sm:px-5" key={head} scope="col">{head}</th>)}
            </tr></thead>
            <tbody>
              {slips.map((slip) => (
                <tr className="cursor-pointer border-b border-task-border/60 hover:bg-gold/5" key={slip.user_id} onClick={() => setOpen(slip)}>
                  <td className="px-4 py-2 font-medium text-task-text sm:px-5"><span className="flex items-center gap-3"><PersonAvatar id={slip.user_id} name={slip.name} size={34} /><span>{slip.name}<span className="block text-xs font-normal text-task-text-muted">{slip.branch}</span></span></span></td>
                  <td className="px-4 py-2 sm:px-5">{slip.basis ? BASIS[slip.basis] : <span className="text-task-overdue">Not set</span>}</td>
                  <td className="px-4 py-2 tabular-nums sm:px-5">{rupees(slip.rate)}</td>
                  <td className="px-4 py-2 tabular-nums sm:px-5">{slip.paid_days}</td>
                  <td className="px-4 py-2 tabular-nums sm:px-5">{slip.hours}</td>
                  <td className="px-4 py-2 tabular-nums sm:px-5">{slip.counts.absent ?? 0}</td>
                  <td className="px-4 py-2 tabular-nums sm:px-5">{rupees(slip.gross)}</td>
                  <td className="px-4 py-2 font-semibold tabular-nums text-task-text sm:px-5">{rupees(slip.net)}</td>
                  <td className="px-4 py-2 text-xs text-task-text-muted sm:px-5">{slip.published ? `${rupees(slip.published.net)}${slip.published.net !== slip.net ? " (changed since)" : ""}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open ? <SlipDialog company={company} onClose={() => setOpen(null)} slip={open} /> : null}
    </SectionCard>
  );
}

export function SlipDialog({ slip, company, onClose }: Readonly<{ slip: SalarySlip; company: string; onClose: () => void }>) {
  const sheet = useRef<HTMLDivElement>(null);
  return (
    <Modal onClose={onClose} title={`Salary slip · ${monthLabel(slip.month)}`} tone="light" wide>
      <div className="space-y-4" ref={sheet}>
        <header className="flex flex-wrap items-end justify-between gap-2 border-b border-task-border pb-3">
          <div><p className="text-xs text-task-text-muted">{company}</p><h3 className="text-lg font-extrabold tracking-[-0.02em] text-task-text">{slip.name}</h3>{slip.code ? <p className="text-xs text-task-text-muted">{slip.code}</p> : null}</div>
          <div className="text-right text-sm text-task-text-muted"><p>{monthLabel(slip.month)}</p><p>{slip.basis ? `${BASIS[slip.basis]} pay · ${rupees(slip.rate)}` : "Pay not set"}</p></div>
        </header>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
          <div className="flex justify-between gap-2"><dt className="text-task-text-muted">Days in month</dt><dd className="tabular-nums">{slip.month_days}</dd></div>
          <div className="flex justify-between gap-2"><dt className="text-task-text-muted">Paid days</dt><dd className="font-semibold tabular-nums">{slip.paid_days}</dd></div>
          <div className="flex justify-between gap-2"><dt className="text-task-text-muted">Hours worked</dt><dd className="tabular-nums">{slip.hours}</dd></div>
          {COUNTS.filter(([key]) => (slip.counts[key] ?? 0) > 0).map(([key, label]) => <div className="flex justify-between gap-2" key={key}><dt className="text-task-text-muted">{label}</dt><dd className="tabular-nums">{slip.counts[key]}</dd></div>)}
        </dl>
        <table className="w-full text-sm">
          <thead><tr className="border-b border-task-border text-left text-xs text-task-text-muted"><th className="py-1.5" scope="col">Earnings</th><th className="py-1.5 text-right" scope="col">Amount</th></tr></thead>
          <tbody>
            {slip.earnings.map((line) => <tr className="border-b border-task-border/60" key={line.label}><td className="py-1.5">{line.label}</td><td className="py-1.5 text-right tabular-nums">{rupees(line.amount)}</td></tr>)}
            <tr><td className="py-1.5 font-semibold">Gross</td><td className="py-1.5 text-right font-semibold tabular-nums">{rupees(slip.gross)}</td></tr>
            {slip.deductions.map((line) => <tr key={line.label}><td className="py-1.5">{line.label}</td><td className="py-1.5 text-right tabular-nums">−{rupees(line.amount)}</td></tr>)}
            <tr className="border-t-2 border-task-border"><td className="py-2 text-base font-semibold">Net pay</td><td className="py-2 text-right text-base font-semibold tabular-nums">{rupees(slip.net)}</td></tr>
          </tbody>
        </table>
        {slip.notes.length ? <Notice>{slip.notes.join(" ")}</Notice> : null}
      </div>
      <div className="mt-4 flex justify-end gap-2" data-screen><Button onClick={() => printDocument(sheet.current, `Salary slip ${slip.name} ${monthLabel(slip.month)}`)} variant="secondary"><Printer className="size-4" />Print or save as PDF</Button></div>
    </Modal>
  );
}
