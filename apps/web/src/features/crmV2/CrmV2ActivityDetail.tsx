import { activityAnswerGroups } from "@jewelos/core";
import { activityBrief } from "@jewelos/core/activityBrief";
import { calmText } from "@jewelos/core/plainWords";
import { loadCrmV2Activity, type CrmV2Activity } from "@jewelos/data/customers/crmV2";
import { titleCase } from "@/lib/format";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { appointmentLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { PlainNote } from "@/features/customers/PlainNote";
import { useServerRead } from "@/features/crm/CrmShared";

const MODULE: Record<CrmV2Activity["source"]["module"], string> = {
  walk_in: "Walk-in form", form: "Forms Library", fms: "FMS", sheet: "Google Sheet", other: "Other",
};

// One record per entry while the page is open, so Expand all and reopening do not read it again.
const records = new Map<string, Promise<CrmV2Activity>>();
export function readCrmV2Activity(clientCode: string, code: string): Promise<CrmV2Activity> {
  const key = `${clientCode}|${code}`;
  let promise = records.get(key);
  if (!promise) {
    promise = loadCrmV2Activity(clientCode, code);
    records.set(key, promise);
    promise.catch(() => records.delete(key));
  }
  return promise;
}
/** Test hook. */
export function resetCrmV2ActivityRecords(): void { records.clear(); }

/**
 * A CRM V2 timeline entry in short (owner request 2026-12-15): only the facts that help to attend the
 * client, picked by rules in @jewelos/core/activityBrief. Nothing empty is shown. The rest of the form's
 * answers stay one press away, closed.
 */
export function CrmV2ActivityDetail({ clientCode, interactionCode }: { clientCode: string; interactionCode: string }) {
  const read = useServerRead(() => readCrmV2Activity(clientCode, interactionCode), [clientCode, interactionCode]);
  if (read.error) return <ErrorPanel message={read.error} onRetry={() => { records.delete(`${clientCode}|${interactionCode}`); read.reload(); }} />;
  if (!read.data) return <SkeletonRows label="Loading the summary" rows={3} />;
  const { activity, source, answers } = read.data;
  const submission = source.submission;
  const brief = activityBrief(activity, answers);
  const nextVisit = brief.some((row) => row.key === "next_visit");
  const open = [
    ...activity.follow_ups.filter((item) => item.status === "pending").map((item) => `${followUpLabel(item.kind)} on ${formatDate(item.due_at)}${item.reason ? ` (${item.reason})` : ""}`),
    // The form's "Next visit date" books the store appointment itself, so it is not said twice.
    ...activity.appointments.filter((item) => item.status === "booked" && !(nextVisit && item.type === "store")).map((item) => `${appointmentLabel(item.type)} on ${formatDateTime(item.scheduled_at)}`),
  ];
  const call = activity.call ? [activity.call.type ? titleCase(activity.call.type) : null, activity.call.status ? titleCase(activity.call.status) : null,
    activity.call.duration_seconds ? `${Math.max(1, Math.round(activity.call.duration_seconds / 60))} min` : null, activity.call.tag].filter(Boolean).join(" · ") : "";
  const rows: BriefLine[] = [
    ...brief,
    ...(open.length ? [{ key: "next_step", label: "Next step", value: open.join("; ") }] : []),
    ...(call ? [{ key: "call", label: "Call", value: call }] : []),
  ];
  const answered = activityAnswerGroups(answers, null).flatMap((group) => group.rows).filter((row) => row.answered);
  const module = source.module === "fms" && source.fms?.name ? `FMS: ${source.fms.name}` : source.module === "other" ? source.label : MODULE[source.module];
  const origin = [
    submission?.form_name ?? module,
    submission?.submitted_by ? `sent by ${submission.submitted_by}` : null,
    submission?.submitted_at ? formatDateTime(submission.submitted_at) : null,
  ].filter(Boolean).join(" · ");

  return (
    <div className="space-y-2 text-[13px]">
      {rows.length ? <BriefList label="Summary" rows={rows} /> : <p className="text-task-text-muted">No useful details were recorded in this entry.</p>}
      {answered.length ? (
        <details>
          <summary className="inline-flex min-h-8 cursor-pointer items-center text-xs font-semibold text-task-text-muted hover:text-task-text">All form answers ({answered.length})</summary>
          {origin ? <p className="mb-1 text-xs text-task-text-muted">{origin}</p> : null}
          <BriefList label="All form answers" written rows={answered.map((row) => ({ key: row.key, label: row.label, value: row.display }))} />
        </details>
      ) : origin ? <p className="text-xs text-task-text-muted">{origin}</p> : null}
    </div>
  );
}

type BriefLine = Readonly<{ key: string; label: string; value: string; note?: string | null }>;

/** Facts as label and value lines; a note (the day it was recorded) sits after the value. */
export function BriefList({ label, rows, written = false }: { label: string; rows: readonly BriefLine[]; /** Exactly as it was recorded. */ written?: boolean }) {
  return (
    <dl aria-label={label} className="grid gap-x-6 gap-y-1.5">
      {rows.map((row) => (
        <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2 sm:grid-cols-[9rem_minmax(0,1fr)]" key={row.key}>
          <dt className="text-task-text-muted">{row.label}</dt>
          <dd className="min-w-0 whitespace-pre-wrap break-words text-task-text">{written ? row.value : row.key === "remark" ? <PlainNote text={row.value} /> : calmText(row.value)}{row.note ? <span className="text-xs text-task-text-muted"> · {row.note}</span> : null}</dd>
        </div>
      ))}
    </dl>
  );
}
