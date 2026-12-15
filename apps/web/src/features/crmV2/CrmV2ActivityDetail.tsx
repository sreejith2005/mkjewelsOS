import type { ReactNode } from "react";
import { activityAnswerGroups } from "@jewelos/core";
import { loadCrmV2Activity, type CrmV2Activity } from "@jewelos/data/customers/crmV2";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { appointmentLabel, channelLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { useServerRead } from "@/features/crm/CrmShared";

const NOT_CAPTURED = "Not captured";
const KIND: Record<string, string> = { purchase: "Purchase", visit: "Store visit", call: "Call", message: "Message", other: "Other" };
const MODULE: Record<CrmV2Activity["source"]["module"], string> = {
  walk_in: "Walk-in form", form: "Forms Library", fms: "FMS", sheet: "Google Sheet", other: "Other",
};

// One record per entry while the page is open, so Expand all and reopening do not read it again.
const records = new Map<string, Promise<CrmV2Activity>>();
function readRecord(clientCode: string, code: string): Promise<CrmV2Activity> {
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
 * A CRM V2 timeline entry's whole record (owner brief 2026-12-15, migration 0561): what happened, every
 * question and answer of the walk-in or Forms Library / FMS form as it was sent, where it came from, and
 * when it was recorded. Only what the source holds is shown; a missing fact reads "Not captured".
 */
export function CrmV2ActivityDetail({ clientCode, interactionCode }: { clientCode: string; interactionCode: string }) {
  const read = useServerRead(() => readRecord(clientCode, interactionCode), [clientCode, interactionCode]);
  if (read.error) return <ErrorPanel message={read.error} onRetry={() => { records.delete(`${clientCode}|${interactionCode}`); read.reload(); }} />;
  if (!read.data) return <SkeletonRows label="Loading the full record" rows={3} />;
  const { activity, source, answers, record } = read.data;
  const submission = source.submission;
  const groups = activityAnswerGroups(answers, submission?.sections ?? null);
  const products = activity.products.map((item) => [item.category, item.code ? `Tag ${item.code}` : null, item.interest ? titleCase(item.interest) : null].filter(Boolean).join(" · "));
  const led = [
    ...activity.follow_ups.map((item) => `${followUpLabel(item.kind)} on ${formatDate(item.due_at)}${item.reason ? ` (${item.reason})` : ""} · ${titleCase(item.status)}`),
    ...activity.appointments.map((item) => `${appointmentLabel(item.type)} on ${formatDateTime(item.scheduled_at)} · ${titleCase(item.status)}`),
  ];
  const callLine = activity.call ? [activity.call.type ? titleCase(activity.call.type) : null, activity.call.status ? titleCase(activity.call.status) : null,
    activity.call.duration_seconds != null ? `${Math.round(activity.call.duration_seconds / 60)} min` : null, activity.call.tag].filter(Boolean).join(" · ") : null;
  const formTitle = submission ? `${submission.form_name ?? "Form"}${submission.version ? ` · v${submission.version}` : ""}` : null;

  return (
    <div className="grid gap-4 text-[13px] lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0 space-y-4">
        <Block title="What happened">
          <Facts rows={[
            ["Outcome", activity.outcome ?? (activity.successful === false ? `Not reached${activity.non_contact_reason ? ` (${activity.non_contact_reason})` : ""}` : null)],
            [products.length && activity.purpose === "purchase" ? "Bought" : "Products", products.length ? products.join("; ") : null],
            ["Remarks", activity.notes],
            ["Led to", led.length ? led.join("; ") : null],
            ...(callLine ? [["Call", callLine] as const] : []),
          ]} />
        </Block>
        <Block title={formTitle ? `Captured in the form: ${formTitle}` : "Captured in the form"}>
          {!submission ? (
            <p className="text-task-text-muted">Not available in source: this came from {source.label ?? MODULE[source.module]}, which has no form answers.</p>
          ) : !answers.length ? (
            <p className="text-task-text-muted">The form was sent without any questions answered.</p>
          ) : (
            <div className="space-y-3">
              {groups.map((group) => (
                <section aria-label={group.title ?? "Answers"} key={group.key || "top"}>
                  {group.title ? <h5 className="mb-1 text-xs font-semibold uppercase tracking-wide text-task-text-muted">{group.title}</h5> : null}
                  <dl className="divide-y divide-task-border/60 rounded-lg border border-task-border">
                    {group.rows.map((row) => (
                      <div className="grid gap-0.5 px-3 py-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:gap-3" key={row.key}>
                        <dt className="text-task-text-muted">{row.label}</dt>
                        <dd className={cn("min-w-0 whitespace-pre-wrap break-words", row.answered ? "text-task-text" : "italic text-task-text-muted")}>{row.answered ? row.display : NOT_CAPTURED}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          )}
        </Block>
      </div>
      <div className="min-w-0 space-y-4">
        <Block title="Activity">
          <Facts rows={[
            ["Type", [activity.kind ? KIND[activity.kind] ?? titleCase(activity.kind) : null, channelLabel(activity.channel)].filter(Boolean).join(" · ")],
            ["When", activity.date_given ? formatDateTime(activity.occurred_at) : `No date given (read ${formatDate(activity.occurred_at)})`],
            ["Branch", activity.branch],
            ["Salesperson", activity.staff],
            ["CRM", activity.recorded_by],
            ...(activity.attended_by ? [["Attended by", activity.attended_by] as const] : []),
          ]} />
        </Block>
        <Block title="Source">
          <Facts rows={[
            ["Came from", source.module === "fms" && source.fms?.name ? `FMS: ${source.fms.name}` : MODULE[source.module] === "Other" ? source.label : MODULE[source.module]],
            ...(source.fms ? [["FMS step", [source.fms.stage, source.fms.reference].filter(Boolean).join(" · ") || null] as const] : []),
            ...(submission ? [
              ["Form", formTitle],
              ["Submission ID", submission.id],
              ["Sent by", submission.submitted_by],
              ["Sent on", submission.submitted_at ? formatDateTime(submission.submitted_at) : null],
            ] as const : []),
            ...(source.walkin_token ? [["Walk-in", `${source.walkin_token}${source.walkin_registered_by ? ` · registered by ${source.walkin_registered_by}` : ""}`] as const] : []),
            ["Activity ID", activity.interaction_code],
          ]} />
        </Block>
        <Block title="Record">
          <Facts rows={[
            ["Happened", activity.date_given ? formatDateTime(activity.occurred_at) : null],
            ["Recorded", formatDateTime(record.created_at)],
            ...(record.updated_at && record.updated_at !== record.created_at ? [["Last changed", formatDateTime(record.updated_at)] as const] : []),
          ]} />
        </Block>
      </div>
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gold-secondary">{title}</h4>
      {children}
    </section>
  );
}

function Facts({ rows }: { rows: readonly (readonly [string, string | null | undefined])[] }) {
  return (
    <dl className="grid gap-1.5">
      {rows.map(([label, value]) => (
        <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2" key={label}>
          <dt className="text-task-text-muted">{label}</dt>
          <dd className={cn("min-w-0 whitespace-pre-wrap break-words", value ? "text-task-text" : "italic text-task-text-muted")}>{value || NOT_CAPTURED}</dd>
        </div>
      ))}
    </dl>
  );
}
