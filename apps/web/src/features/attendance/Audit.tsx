import { useState } from "react";
import { alertDetail, ATTENDANCE_ALERT, changedFields, changeTitle, shiftDays, type AttendanceAlert, type AttendanceChange } from "@jewelos/core/attendance";
import { checkAttendanceAlert, loadAttendanceAlerts, loadAttendanceHistory, loadAttendancePunches } from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { ChevronLeft, ChevronRight } from "@/components/icons";
import { Card, Chip } from "@/components/kit";
import { Button, Modal, Notice } from "@/components/ui";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { FacePhoto } from "./Faces";
import { PinLink, PunchPlace } from "./PunchPlace";
import { clock, dayLabel, indiaToday, Segmented, useAttendanceLoad } from "./parts";

const indiaDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
const when = (iso: string) => `${dayLabel(indiaDay(iso))}, ${clock(iso)}`;
type View = "alerts" | "places" | "changes";

/** Attendance > Audit (0620): signs of misuse, where everyone checked in, and every change with who made it. */
export function Audit() {
  const [view, setView] = useState<View>("alerts");
  return <div className="space-y-4">
    <h1 className="sr-only">Attendance audit</h1>
    <div><Segmented label="Audit view" onChange={setView} options={[{ id: "alerts", label: "Alerts" }, { id: "places", label: "Check-in places" }, { id: "changes", label: "Change history" }]} value={view} /></div>
    {view === "alerts" ? <Alerts /> : view === "places" ? <Places /> : <Changes />}
  </div>;
}

function Alerts() {
  const [all, setAll] = useState(false);
  const [checking, setChecking] = useState<AttendanceAlert | null>(null);
  const state = useAttendanceLoad(() => loadAttendanceAlerts(!all), `alerts:${all}`);
  const alerts = state.data?.alerts ?? [];
  const groups = all ? [{ title: "All alerts", items: alerts }] : [{ title: "Critical", items: alerts.filter((alert) => alert.severity === "critical") }, { title: "Warnings", items: alerts.filter((alert) => alert.severity === "warning") }];
  return <>
    <div><Segmented label="Which alerts" onChange={(next) => setAll(next === "all")} options={[{ id: "open", label: "To check" }, { id: "all", label: "All" }]} value={all ? "all" : "open"} /></div>
    {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={5} /> : !alerts.length ? <Card><EmptyState title={all ? "No alerts yet" : "Nothing to check"} /></Card>
      : <div className="grid items-start gap-4 xl:grid-cols-2">{groups.filter((group) => group.items.length).map((group) => <Card action={<Chip tone={group.title === "Critical" ? "rose" : "amber"}>{group.items.length}</Chip>} key={group.title} title={group.title}>
        <ul className="divide-y divide-task-border/70">{group.items.map((alert) => <AlertRow alert={alert} key={alert.id} onCheck={() => setChecking(alert)} />)}</ul>
      </Card>)}</div>}
    {checking ? <CheckDialog alert={checking} onClose={() => setChecking(null)} onDone={() => { setChecking(null); void state.reload(); }} /> : null}
  </>;
}

function AlertRow({ alert, onCheck }: Readonly<{ alert: AttendanceAlert; onCheck: () => void }>) {
  const detail = alertDetail(alert);
  return <li className="py-3.5 first:pt-0 last:pb-0">
    <div className="flex items-start gap-3">
      <PersonAvatar id={alert.user_id} name={alert.name} size={38} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2"><span className="text-[15px] font-bold text-task-text">{ATTENDANCE_ALERT[alert.kind]}</span><Chip tone={alert.severity === "critical" ? "rose" : "amber"}>{alert.accepted ? "Accepted" : "Refused"}</Chip></p>
        <p className="break-words text-sm text-task-text">{alert.name}{alert.branch ? <span className="text-task-text-muted">, {alert.branch}</span> : null}</p>
        <p className="text-[13px] text-task-text-muted">{alert.punch === "out" ? "Check out" : "Check in"}, {when(alert.at)}{alert.tries > 1 ? `, ${alert.tries} tries` : ""}</p>
        {detail ? <p className="mt-0.5 break-words text-sm text-task-text">{detail}</p> : null}
        <PinLink latitude={alert.latitude} longitude={alert.longitude} />
        {alert.checked_at ? <p className="text-[13px] text-task-text-muted">Checked by {alert.checked_by ?? "someone"}, {when(alert.checked_at)}{alert.note ? `: ${alert.note}` : ""}</p> : null}
      </div>
      {alert.check ? <div className="flex shrink-0 gap-1.5"><FacePhoto className="size-16" label={`${alert.name}, registered`} user={alert.user_id} /><FacePhoto check={alert.check} className="size-16" label={`${alert.name}, selfie`} /></div> : null}
    </div>
    {alert.checked_at ? null : alert.mine ? <p className="mt-2 text-[13px] text-task-text-muted">Your own alert: someone else checks it.</p> : <Button aria-label={`Mark as checked: ${ATTENDANCE_ALERT[alert.kind]}, ${alert.name}`} className="mt-2.5 rounded-xl border-transparent bg-tint-slate" onClick={onCheck} variant="secondary">Mark as checked</Button>}
  </li>;
}

function CheckDialog({ alert, onClose, onDone }: Readonly<{ alert: AttendanceAlert; onClose: () => void; onDone: () => void }>) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  return <Modal onClose={onClose} title="Mark as checked" tone="light"><form className="space-y-3" onSubmit={(event) => {
    event.preventDefault(); setBusy(true); setFailure(null);
    checkAttendanceAlert(alert.id, note).then(() => { toast.success("Marked as checked"); onDone(); }).catch((cause: unknown) => setFailure(errorMessage(cause))).finally(() => setBusy(false));
  }}>
    <p className="text-sm text-task-text">{ATTENDANCE_ALERT[alert.kind]}, {alert.name}, {when(alert.at)}</p>
    <label className="block"><span className="label">Note (optional)</span><textarea className="field min-h-20" maxLength={500} onChange={(event) => setNote(event.target.value)} value={note} /></label>
    {failure ? <Notice tone="danger">{failure}</Notice> : null}
    <div className="flex justify-end gap-2"><Button onClick={onClose} type="button" variant="ghost">Cancel</Button><Button disabled={busy} type="submit">{busy ? "Saving…" : "Mark as checked"}</Button></div>
  </form></Modal>;
}

/** Every check-in and check-out of one day, newest first. */
function Places() {
  const today = indiaToday();
  const [day, setDay] = useState(today);
  const [query, setQuery] = useState("");
  const state = useAttendanceLoad(() => loadAttendancePunches(day, day, null), `places:${day}`);
  const shown = (state.data ?? []).filter((punch) => punch.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <Card>
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <Button aria-label="Day before" className="px-2.5" onClick={() => setDay(shiftDays(day, -1))} variant="ghost"><ChevronLeft size={18} /></Button>
      <input aria-label="Day" className="field w-auto" max={today} onChange={(event) => { if (event.target.value) setDay(event.target.value); }} type="date" value={day} />
      <Button aria-label="Day after" className="px-2.5" disabled={day >= today} onClick={() => setDay(shiftDays(day, 1))} variant="ghost"><ChevronRight size={18} /></Button>
      <input aria-label="Find a person" className="field min-w-40 flex-1 sm:ml-auto sm:max-w-60" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" value={query} />
    </div>
    {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data || (state.loading && !shown.length) ? <SkeletonRows rows={5} /> : !shown.length ? <EmptyState title="No check-ins to show" /> : <ul className="divide-y divide-task-border/70">{shown.map((punch) => <PunchPlace key={punch.id} person punch={punch} />)}</ul>}
  </Card>;
}

const label = (field: string) => field.replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase());
/** A recorded value in words: dates and times in India time. */
export function valueText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "none";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "string") {
    if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return when(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dayLabel(value);
    return value.length > 160 ? `${value.slice(0, 160)}…` : value;
  }
  if (Array.isArray(value)) return value.length ? value.every((item) => typeof item === "string" && !/^[0-9a-f-]{36}$/.test(item)) ? value.join(", ") : `${value.length}` : "none";
  return typeof value === "object" ? JSON.stringify(value).slice(0, 160) : String(value);
}

function Changes() {
  const today = indiaToday();
  const [from, setFrom] = useState(shiftDays(today, -29));
  const [to, setTo] = useState(today);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const state = useAttendanceLoad(() => loadAttendanceHistory(from, to, page * 50), `changes:${from}:${to}:${page}`);
  const words = query.trim().toLowerCase();
  const rows = (state.data?.rows ?? []).filter((row) => !words || `${row.actor ?? ""} ${row.person ?? ""} ${changeTitle(row.action)}`.toLowerCase().includes(words));
  const choose = (set: (day: string) => void) => (value: string) => { if (value) { set(value); setPage(0); } };
  return <Card>
    <div className="mb-4 flex flex-wrap items-end gap-2">
      <label className="block"><span className="label">From</span><input className="field w-auto" max={to} onChange={(event) => choose(setFrom)(event.target.value)} type="date" value={from} /></label>
      <label className="block"><span className="label">To</span><input className="field w-auto" max={today} min={from} onChange={(event) => choose(setTo)(event.target.value)} type="date" value={to} /></label>
      <input aria-label="Find on this page" className="field min-w-40 flex-1 sm:ml-auto sm:max-w-60" onChange={(event) => setQuery(event.target.value)} placeholder="Find on this page" value={query} />
    </div>
    {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={6} /> : !rows.length ? <EmptyState title="No changes to show" /> : <ul className="divide-y divide-task-border/70">{rows.map((row) => <Change change={row} key={row.id} />)}</ul>}
    {page > 0 || state.data?.more ? <div className="mt-4 flex items-center justify-between gap-2"><Button disabled={page === 0 || state.loading} onClick={() => setPage(page - 1)} variant="secondary">Newer</Button><Button disabled={!state.data?.more || state.loading} onClick={() => setPage(page + 1)} variant="secondary">Older</Button></div> : null}
  </Card>;
}

function Change({ change }: Readonly<{ change: AttendanceChange }>) {
  const fields = changedFields(change);
  return <li className="py-3 first:pt-0 last:pb-0">
    <p className="text-[15px] font-bold text-task-text">{changeTitle(change.action)}{change.person && change.person_id !== change.actor_id ? <span className="font-semibold"> for {change.person}</span> : null}</p>
    <p className="text-[13px] text-task-text-muted">{change.actor ?? "JewelOS"}, {when(change.at)}</p>
    {fields.length ? <details className="mt-1 text-sm"><summary className="min-h-8 cursor-pointer py-1 text-[13px] font-semibold text-task-text">{fields.length === 1 ? "1 detail" : `${fields.length} details`}</summary>
      <dl className="mt-1 space-y-1">{fields.map((item) => <div className="flex flex-wrap gap-x-2" key={item.field}><dt className="text-task-text-muted">{label(item.field)}</dt><dd className="min-w-0 break-words text-task-text">{change.old && item.before !== null ? <><span className="text-task-text-muted line-through">{valueText(item.before)}</span> → </> : null}{valueText(item.after)}</dd></div>)}</dl>
    </details> : null}
  </li>;
}
