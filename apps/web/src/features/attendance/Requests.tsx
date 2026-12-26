import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { useState } from "react";
import { BriefcaseBusiness, Check, FilePenLine, X } from "@/components/icons";
import type { AttendanceHome, AttendanceRequest } from "@jewelos/core/attendance";
import { cancelAttendanceRequest, decideAttendanceRequest, loadAttendanceRequests } from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { Button, Modal, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CorrectionDialog } from "./MyDays";
import { OnDutyDialog } from "./OnDuty";
import { clock, dayLabel, Segmented, useAttendanceLoad } from "./parts";

const STATUS_STYLE: Readonly<Record<AttendanceRequest["status"], string>> = {
  pending: "border-gold/40 bg-tint-gold text-tint-gold-ink", approved: "border-success/40 bg-tint-green text-tint-green-ink",
  rejected: "border-task-overdue/40 bg-tint-rose text-tint-rose-ink", cancelled: "border-task-border bg-task-muted text-task-text-muted",
};

export function Requests({ home, onChanged }: Readonly<{ home: AttendanceHome; onChanged: () => void }>) {
  const [view, setView] = useState<"mine" | "review">(home.can.review && home.pending_review ? "review" : "mine");
  const [status, setStatus] = useState<"pending" | "all">("pending");
  const [asking, setAsking] = useState<"correction" | "on_duty" | null>(null);
  const [deciding, setDeciding] = useState<Readonly<{ request: AttendanceRequest; approve: boolean }> | null>(null);
  const state = useAttendanceLoad(() => loadAttendanceRequests(view, status), `${view}:${status}`);
  const done = () => { void state.reload(); onChanged(); };

  return (
    <SectionCard
      action={<div className="flex flex-wrap gap-2"><Button onClick={() => setAsking("on_duty")} variant="secondary"><BriefcaseBusiness className="size-4" />Tour / On duty</Button><Button onClick={() => setAsking("correction")}><FilePenLine className="size-4" />Ask for correction</Button></div>}
      title="Requests"
    >
      <div className="mb-3 flex flex-wrap gap-2">
        {home.can.review ? <Segmented historyKey="attendance-requests" label="Whose requests" onChange={setView} options={[{ id: "mine", label: "Mine" }, { id: "review", label: "To review", badge: home.pending_review }]} value={view} /> : null}
        <Segmented label="Status" onChange={setStatus} options={[{ id: "pending", label: "Waiting" }, { id: "all", label: "All" }]} value={status} />
      </div>
      {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={3} /> : !state.data.length ? (
        <EmptyState title={view === "review" ? "Nothing to review" : "No requests"}>{view === "mine" ? "Forgot to check in or out? Ask for a correction." : null}</EmptyState>
      ) : (
        <ul className="divide-y divide-task-border/70">
          {state.data.map((request) => (
            <li className="flex gap-3 py-3.5" key={request.id}>{view === "review" ? <PersonAvatar id={request.user_id} name={request.name} size={42} viewable /> : null}<div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {view === "review" ? <span className="text-base font-bold text-task-text">{request.name}</span> : null}
                <span className="rounded-full bg-task-muted px-2 py-0.5 text-xs font-semibold text-task-text-muted">{request.kind === "on_duty" ? "Tour / On duty" : "Correction"}</span>
                <span className="text-sm font-medium text-task-text">{dayLabel(request.day)}{request.kind === "on_duty" && request.to_day && request.to_day !== request.day ? ` – ${dayLabel(request.to_day)}` : ""}</span>
                <span className={cn("rounded-full border px-2 py-0.5 text-xs font-semibold capitalize", STATUS_STYLE[request.status])}>{request.status === "pending" ? "Waiting" : request.status}</span>
                {view === "review" && request.branch ? <span className="text-xs text-task-text-muted">{request.branch}</span> : null}
              </div>
              {request.kind === "on_duty" ? <p className="mt-1 text-sm text-task-text">At <strong>{request.place}</strong></p> : <p className="mt-1 text-sm text-task-text">
                {request.check_in ? <>In <strong>{clock(request.check_in)}</strong></> : null}
                {request.check_in && request.check_out ? " · " : null}
                {request.check_out ? <>Out <strong>{clock(request.check_out)}</strong></> : null}
                {request.recorded && (request.recorded.in || request.recorded.out) ? <span className="text-task-text-muted"> (recorded {clock(request.recorded.in) || "–"} – {clock(request.recorded.out) || "–"})</span> : <span className="text-task-text-muted"> (nothing recorded)</span>}
              </p>}
              <p className="mt-1 text-sm text-task-text-muted">{request.reason}</p>
              {request.review_note || request.reviewer ? <p className="mt-1 text-xs text-task-text-muted">{request.reviewer ? `${request.reviewer}: ` : ""}{request.review_note}</p> : null}
              {request.status === "pending" ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {view === "review" ? (
                    <>
                      <Button className="min-h-9" onClick={() => setDeciding({ request, approve: true })}><Check className="size-4" />Approve</Button>
                      <Button className="min-h-9" onClick={() => setDeciding({ request, approve: false })} variant="secondary"><X className="size-4" />Reject</Button>
                    </>
                  ) : <Button className="min-h-9" onClick={() => { cancelAttendanceRequest(request.id).then(() => { toast.success("Cancelled"); done(); }).catch((cause: unknown) => toast.error(errorMessage(cause))); }} variant="ghost">Cancel</Button>}
                </div>
              ) : null}
            </div></li>
          ))}
        </ul>
      )}
      {asking === "correction" ? <CorrectionDialog day={null} existing={null} onClose={() => setAsking(null)} onSaved={() => { setAsking(null); setView("mine"); done(); }} /> : null}
      {asking === "on_duty" ? <OnDutyDialog onClose={() => setAsking(null)} onSaved={() => { setAsking(null); setView("mine"); done(); }} /> : null}
      {deciding ? <DecideDialog approve={deciding.approve} onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); done(); }} request={deciding.request} /> : null}
    </SectionCard>
  );
}

export function DecideDialog({ request, approve, onClose, onDone }: Readonly<{ request: AttendanceRequest; approve: boolean; onClose: () => void; onDone: () => void }>) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <Modal onClose={onClose} title={`${approve ? "Approve" : "Reject"} ${request.name}'s ${request.kind === "on_duty" ? "tour / on duty" : "correction"}`} tone="light">
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault(); setBusy(true); setFailure(null);
        decideAttendanceRequest(request.id, approve, note).then(() => { toast.success(approve ? "Approved" : "Rejected"); onDone(); })
          .catch((cause: unknown) => setFailure(errorMessage(cause))).finally(() => setBusy(false));
      }}>
        <p className="text-sm text-task-text">{dayLabel(request.day, "long")}{request.kind === "on_duty" ? `${request.to_day && request.to_day !== request.day ? ` – ${dayLabel(request.to_day, "long")}` : ""}: ${request.place ?? ""}` : ": "}{request.kind === "on_duty" ? null : request.check_in ? `in ${clock(request.check_in)}` : ""}{request.check_in && request.check_out ? ", " : ""}{request.check_out ? `out ${clock(request.check_out)}` : ""}.</p>
        <label className="block"><span className="label">{approve ? "Note (optional)" : "Why is it rejected?"}</span><textarea className="field min-h-20" maxLength={500} onChange={(event) => setNote(event.target.value)} required={!approve} value={note} /></label>
        {failure ? <Notice tone="danger">{failure}</Notice> : null}
        <div className="flex justify-end gap-2"><Button onClick={onClose} type="button" variant="ghost">Cancel</Button><Button disabled={busy || (!approve && note.trim().length < 3)} type="submit">{approve ? "Approve" : "Reject"}</Button></div>
      </form>
    </Modal>
  );
}
