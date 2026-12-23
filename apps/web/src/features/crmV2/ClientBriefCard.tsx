import { Sparkles } from "@/components/icons";
import { activityBrief, clientBrief, clientBriefReads, type ClientBriefRow } from "@jewelos/core/activityBrief";
import { loadCrmV2Timeline, type CrmV2Client360 } from "@jewelos/data/customers/crmV2";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { formatDate } from "@/features/customers/format";
import { useServerRead } from "@/features/crm/CrmShared";
import { BriefList, readCrmV2Activity } from "./CrmV2ActivityDetail";

type Brief = Readonly<{ rows: readonly ClientBriefRow[]; unread: number }>;

/** The newest contacts and the form answers of a few of them. An entry that cannot be opened still counts with what the Timeline gives. */
async function readClientBrief(clientCode: string): Promise<Brief> {
  const { entries } = await loadCrmV2Timeline(clientCode, { order: "newest" }, 0);
  const details = new Map<string, Awaited<ReturnType<typeof readCrmV2Activity>>>();
  let unread = 0;
  await Promise.all(clientBriefReads(entries).map((entry) => readCrmV2Activity(clientCode, entry.interaction_code)
    .then((record) => { details.set(entry.interaction_code, record); }, () => { unread += 1; })));
  const rows = clientBrief(entries.map((entry) => {
    const record = details.get(entry.interaction_code);
    return {
      at: entry.occurred_at, date_given: entry.date_given, visit: entry.kind === "visit", purchase: entry.kind === "purchase" || entry.purpose === "purchase",
      rows: record ? activityBrief(record.activity, record.answers) : activityBrief(entry),
    };
  }));
  return { rows, unread };
}

/**
 * What a CRM needs before attending the client (owner request 2026-12-15): last remark, what they want,
 * what they bought or why not, beverages, Instagram and similar, each from the newest contact that holds
 * it. Rules only, no AI; empty facts are left out.
 */
export function ClientBriefCard({ data }: { data: CrmV2Client360 }) {
  const { client, journey } = data;
  const read = useServerRead(() => readClientBrief(client.client_code), [client.client_code]);
  if (!journey.total) return null;
  const headline = [
    `${journey.total} contact${journey.total === 1 ? "" : "s"}`,
    journey.counts.purchase ? `Bought ${journey.counts.purchase} time${journey.counts.purchase === 1 ? "" : "s"}${journey.last_purchase_at ? `, last on ${formatDate(journey.last_purchase_at)}` : ""}` : "Nothing bought yet",
    journey.latest_interaction_at ? `Last contact ${formatDate(journey.latest_interaction_at)}` : null,
  ].filter(Boolean).join(" · ");
  // The day is said only for a fact older than the last contact.
  const older = (at: string | null) => at && formatDate(at) !== formatDate(journey.latest_interaction_at) ? formatDate(at) : null;
  return (
    <section aria-label="Client summary" className="mb-4 rounded-2xl bg-tint-gold px-4 py-3.5">
      <h2 className="flex items-center gap-1.5 text-base font-extrabold tracking-[-0.02em] text-tint-gold-ink"><Sparkles aria-hidden size={20} weight="duotone" />Client summary</h2>
      <p className="mt-0.5 text-[13px] text-tint-gold-ink">{headline}</p>
      <div className="mt-2 text-sm">
        {read.error && !read.data ? <ErrorPanel message={read.error} onRetry={read.reload} />
          : !read.data ? <SkeletonRows label="Loading the client summary" rows={3} />
          : read.data.rows.length ? <BriefList label="Client summary" rows={read.data.rows.map((row) => ({ key: row.key, label: row.label, value: row.value, note: older(row.at) }))} />
          : <p className="text-task-text-muted">No useful details recorded yet.</p>}
        {read.data?.unread ? <p className="mt-2 text-xs text-task-text-muted">Some entries could not be read, so a detail may be missing.</p> : null}
      </div>
    </section>
  );
}
