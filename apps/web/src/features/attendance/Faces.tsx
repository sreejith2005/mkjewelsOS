import { useEffect, useState } from "react";
import type { FaceCheckRow, FaceWaiting } from "@jewelos/core/attendance";
import { decideAttendanceFace, loadAttendanceFacePhoto, loadAttendanceFaceReview, markAttendanceFaceCheckSeen } from "@jewelos/data/attendance/api";
import { toast } from "sonner";
import { Camera } from "@/components/icons";
import { Card, Chip } from "@/components/kit";
import { Button } from "@/components/ui";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { clock, dayLabel, useAttendanceLoad } from "./parts";

const indiaDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
const when = (iso: string) => `${dayLabel(indiaDay(iso))}, ${clock(iso)}`;
const RESULT = { matched: ["Matched", "green"], waiting: ["Face not approved yet", "amber"], not_matched: ["Did not match", "rose"], refused: ["Refused", "rose"] } as const;

/** One photo, fetched when it is shown; the database decides who may see it. */
export function FacePhoto({ check, className, label, user }: Readonly<{ check?: string; className?: string; label: string; user?: string }>) {
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    loadAttendanceFacePhoto(check ? { check } : { user: user ?? "" }).then((value) => { if (active) setPhoto(value); }).catch(() => { if (active) setPhoto(null); });
    return () => { active = false; };
  }, [check, user]);
  return photo ? <img alt={label} className={cn("size-20 rounded-2xl object-cover", className)} src={`data:image/jpeg;base64,${photo}`} />
    : <span aria-label={photo === null ? `${label}: no photo` : `${label}: loading`} className={cn("grid size-20 place-items-center rounded-2xl bg-task-muted text-task-text-muted", photo === undefined && "skeleton", className)} role="img"><Camera size={20} /></span>;
}

async function run(action: Promise<unknown>, done: string, after: () => void) {
  try { await action; toast.success(done); after(); } catch (cause) { toast.error(errorMessage(cause)); }
}

/** New faces to approve and selfies that did not match, for the people this person reviews. */
export function FacesToReview({ onChanged }: Readonly<{ onChanged: () => void }>) {
  const state = useAttendanceLoad(() => loadAttendanceFaceReview(null), "faces");
  const after = () => { void state.reload(); onChanged(); };
  const total = (state.data?.waiting.length ?? 0) + (state.data?.checks.length ?? 0);
  return <Card action={total ? <Chip tone="amber">{total} to check</Chip> : null} title="Face check">
    {state.error ? <ErrorPanel message={state.error} onRetry={() => void state.reload()} /> : !state.data ? <SkeletonRows rows={2} /> : !total ? <p className="text-sm text-task-text-muted">No faces to check.</p> : <ul className="divide-y divide-task-border/70">
      {state.data.waiting.map((face) => <Waiting face={face} key={face.user_id} onDone={after} />)}
      {state.data.checks.map((check) => <li className="py-3 first:pt-0 last:pb-0" key={check.id}>
        <div className="flex items-start gap-3">
          <div className="flex shrink-0 gap-1.5"><FacePhoto className="size-16" label={`${check.name}, registered`} user={check.user_id} /><FacePhoto check={check.id} className="size-16" label={`${check.name}, selfie`} /></div>
          <div className="min-w-0"><p className="break-words text-[15px] font-bold text-task-text">{check.name}</p><p className="text-[13px] text-task-text-muted">{check.kind === "in" ? "Check in" : "Check out"}, {when(check.at)}</p><Chip className="mt-1" tone="rose">{RESULT[check.result][0]}</Chip></div>
        </div>
        <Button className="mt-2.5 w-full rounded-xl border-transparent bg-tint-slate" onClick={() => void run(markAttendanceFaceCheckSeen(check.id), "Marked as checked", after)} variant="secondary">Mark as checked</Button>
      </li>)}
    </ul>}
  </Card>;
}

function Waiting({ face, onDone }: Readonly<{ face: FaceWaiting; onDone: () => void }>) {
  return <li className="py-3 first:pt-0 last:pb-0">
    <div className="flex items-center gap-3"><FacePhoto label={`${face.name}, new photo`} user={face.user_id} /><div className="min-w-0"><p className="break-words text-[15px] font-bold text-task-text">{face.name}</p><p className="text-[13px] text-task-text-muted">{[face.branch, `registered ${when(face.at)}`].filter(Boolean).join(", ")}</p></div></div>
    <div className="mt-2.5 flex gap-2"><Button aria-label={`Approve ${face.name}'s face`} className="flex-1 rounded-xl" onClick={() => void run(decideAttendanceFace(face.user_id, "approve"), `${face.name} approved`, onDone)}>Approve</Button><Button aria-label={`Ask ${face.name} for a new photo`} className="flex-1 rounded-xl border-transparent bg-tint-slate" onClick={() => void run(decideAttendanceFace(face.user_id, "renew"), `${face.name} registers again`, onDone)} variant="secondary">New photo</Button></div>
  </li>;
}

/** One person's face check, in their drawer under Team. */
export function PersonFace({ name, userId }: Readonly<{ name: string; userId: string }>) {
  const state = useAttendanceLoad(() => loadAttendanceFaceReview(userId), userId);
  const [shown, setShown] = useState<string | null>(null);
  if (state.error) return null;
  if (!state.data) return <SkeletonRows rows={2} />;
  const { checks, status, waiting } = state.data;
  const after = () => void state.reload();
  const registered = status === "approved" || status === "pending";
  return <Card className="mt-4" title="Face check">
    {waiting[0] ? <ul><Waiting face={waiting[0]} onDone={after} /></ul> : <div className="flex flex-wrap items-center gap-3">
      {registered ? <FacePhoto label={`${name}, registered`} user={userId} /> : null}
      <p className="min-w-40 flex-1 text-sm text-task-text-muted">{status === "excused" ? "Checks in without a selfie." : registered ? "Face registered and approved." : "No face registered yet."}</p>
      {status === "none" ? null : <Button onClick={() => { if (window.confirm(status === "excused" ? `Ask ${name} for a selfie again?` : `Delete ${name}'s registered face? They register again at the next check-in.`)) void run(decideAttendanceFace(userId, "renew"), "Done", after); }} variant="secondary">{status === "excused" ? "Ask for selfies again" : "Register again"}</Button>}
      {status === "excused" ? null : <Button onClick={() => { if (window.confirm(`Let ${name} check in without a selfie? Their registered face is deleted.`)) void run(decideAttendanceFace(userId, "excuse"), "Done", after); }} variant="ghost">Excuse</Button>}
    </div>}
    {checks.length ? <ul className="mt-4 divide-y divide-task-border/70 border-t border-task-border/70">{checks.map((check: FaceCheckRow) => <li className="py-2.5" key={check.id}>
      <div className="flex items-center gap-3 text-sm"><span className="min-w-0 flex-1 text-task-text">{check.kind === "in" ? "Check in" : "Check out"}, {when(check.at)}</span><Chip tone={RESULT[check.result][1]}>{RESULT[check.result][0]}</Chip>{check.photo ? <Button aria-expanded={shown === check.id} className="min-h-9 px-2.5" onClick={() => setShown(shown === check.id ? null : check.id)} variant="ghost">Photo</Button> : null}</div>
      {shown === check.id ? <FacePhoto check={check.id} className="mt-2 size-40" label={`${name}, selfie`} /> : null}
    </li>)}</ul> : registered ? <EmptyState title="No selfies in the last 30 days" /> : null}
  </Card>;
}
