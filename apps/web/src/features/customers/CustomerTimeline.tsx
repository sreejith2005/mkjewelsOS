import { useEffect, useState } from "react";
import { CalendarOff } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { errorMessage, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { callPartsLabel, callSummary } from "@jewelos/core";
import { CUSTOMER_TIMELINE_PAGE_SIZE, loadCustomerTimelinePage, type CustomerTimelineEntry, type CustomerTimelineFilter, type CustomerTimelinePage } from "./api";
import { appointmentLabel, channelLabel, followUpLabel, formatDate, RESULT_LABEL, RESULT_TONE } from "./format";

const ZONE = "Asia/Kolkata";
const FILTERS: readonly { key: CustomerTimelineFilter; label: string }[] = [
  { key: "all", label: "All" }, { key: "purchase", label: "Purchases" }, { key: "visit", label: "Store visits" },
  { key: "call", label: "Calls" }, { key: "message", label: "Messages" }, { key: "other", label: "Other" },
];
const KIND_LABEL: Record<string, string> = { purchase: "Purchase", visit: "Store visit", call: "Call", message: "Message", other: "Other" };
const PURPOSE_LABEL: Record<string, string> = {
  enquiry: "Enquiry", offer: "Offer", exhibition: "Exhibition", kit: "Keep in touch", birthday: "Birthday", anniversary: "Anniversary",
  follow_up: "Follow-up", not_bought: "Not bought", referral: "Referral", order: "Order", repair: "Repair", visit: "Visit", purchase: "Purchase", other: "",
};

/** The time of day in India; sheets that give only a day are stored at midnight, and then only the day is shown. */
function when(iso: string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("en-IN", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
  const day = `${date.toLocaleDateString("en-IN", { timeZone: ZONE, weekday: "short" })}, ${date.toLocaleDateString("en-IN", { timeZone: ZONE, day: "numeric", month: "short", year: "numeric" })}`;
  return time === "00:00" ? day : `${day}, ${date.toLocaleTimeString("en-IN", { timeZone: ZONE, hour: "numeric", minute: "2-digit" })}`;
}
const monthOf = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: ZONE, month: "long", year: "numeric" });

type Group = { key: string; title: string; undated: boolean; entries: CustomerTimelineEntry[] };
/** Dated contacts by month, newest first; contacts whose sheet gave no date in a group of their own, last. */
function groups(entries: readonly CustomerTimelineEntry[]): Group[] {
  const out: Group[] = [];
  for (const entry of entries) {
    const undated = entry.date_given === false;
    const key = undated ? "undated" : monthOf(entry.occurred_at);
    const last = out.at(-1);
    if (last && last.key === key) last.entries.push(entry);
    else out.push({ key, title: undated ? "Date not given in the sheet" : key, undated, entries: [entry] });
  }
  return out;
}

/** One contact on the Timeline; press it to open the interaction. */
export function TimelineEntry({ entry, onOpen }: { entry: CustomerTimelineEntry; onOpen: (code: string) => void }) {
  const led = [...entry.follow_ups.map((item) => `${followUpLabel(item.kind)} on ${formatDate(item.due_at)}`), ...entry.appointments.map((item) => `${appointmentLabel(item.type)} on ${formatDate(item.scheduled_at)}`)];
  const who = [entry.staff ? `By ${entry.staff}` : null, entry.attended_by ? `Attended by ${entry.attended_by}` : null, entry.branch].filter(Boolean).join(" · ");
  const purpose = PURPOSE_LABEL[entry.purpose] ?? titleCase(entry.purpose);
  const kind = entry.kind ? KIND_LABEL[entry.kind] : null;
  const purchase = entry.kind === "purchase" || entry.purpose === "purchase";
  const products = entry.products.map((item) => [item.category, item.code ? `Tag ${item.code}` : null].filter(Boolean).join(", ")).filter(Boolean);
  const undated = entry.date_given === false;
  return (
    <li className="relative pl-6">
      <span aria-hidden className={cn("absolute left-0 top-5 h-3 w-3 rounded-full border-2 border-task-bg", undated ? "bg-task-border" : entry.result === "positive" ? "bg-success" : entry.result === "negative" ? "bg-danger" : "bg-gold")} />
      <button aria-label={`Open interaction ${entry.interaction_code}`} className="w-full rounded-xl border border-task-border bg-task-bg p-3 text-left shadow-card hover:border-gold/50" onClick={() => onOpen(entry.interaction_code)} type="button">
        <span className="flex flex-wrap items-center gap-2">
          {kind ? <span className="rounded-full bg-gold/15 px-2 py-0.5 text-xs font-semibold text-task-text">{kind}</span> : null}
          <span className="text-sm font-semibold text-task-text">
            {undated ? <span className="inline-flex items-center gap-1"><CalendarOff aria-hidden className="h-4 w-4" />No date (sheet read {formatDate(entry.occurred_at)})</span> : when(entry.occurred_at)}
          </span>
          <span className="flex-1" />
          <span className={cn("rounded-full border px-2 py-0.5 text-xs font-semibold", RESULT_TONE[entry.result])}>{RESULT_LABEL[entry.result]}</span>
        </span>
        <span className="mt-1 block text-[15px] font-medium text-task-text">
          {entry.outcome ?? (purpose || (entry.successful ? "Reached" : "Not reached"))}{entry.non_contact_reason ? ` (${entry.non_contact_reason})` : ""}
          {purpose && entry.outcome && purpose !== kind ? <span className="font-normal text-task-text-muted"> · {purpose}</span> : null}
        </span>
        <span className="mt-0.5 block text-sm text-task-text-muted">{channelLabel(entry.channel)}{who ? ` · ${who}` : ""}</span>
        {products.length ? <span className="mt-1 block text-sm text-task-text">{purchase ? "Bought" : "Looked at"}: {products.join("; ")}</span> : null}
        {callPartsLabel(entry) ? (
          <span className="mt-1 block text-sm text-task-text-muted">
            <span className="mr-2 rounded-full border border-task-border px-2 py-0.5 text-xs font-semibold text-task-text">{callPartsLabel(entry)}</span>
            {callSummary(entry.call)}
          </span>
        ) : null}
        {entry.notes ? <span className="mt-2 block whitespace-pre-wrap break-words rounded-lg bg-task-muted p-2 text-sm text-task-text">{entry.notes}</span> : null}
        {led.length > 0 ? <span className="mt-2 block text-sm text-task-text-muted">Led to: {led.join(", ")}</span> : null}
        {entry.sheets && entry.sheets.length > 1
          ? <span className="mt-1 block text-xs text-task-text-muted">In {entry.sheets.length} sheets: {entry.sheets.join(", ")}</span>
          : entry.source_label ? <span className="mt-1 block text-xs text-task-text-muted">From: {entry.source_label}</span> : null}
      </button>
    </li>
  );
}

/**
 * A customer's Timeline (migration 0504): filter by kind, grouped by month,
 * contacts whose sheet gave no date in their own group at the end. Loaded
 * when the tab is first opened.
 */
export function CustomerTimeline({ clientId, onOpen }: { clientId: string; onOpen: (code: string) => void }) {
  const [kind, setKind] = useState<CustomerTimelineFilter>("all");
  const [page, setPage] = useState<CustomerTimelinePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let current = true;
    setPage(null); setError(null);
    loadCustomerTimelinePage(clientId, kind, 0)
      .then((value) => { if (current) setPage(value); })
      .catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [clientId, kind]);

  const loadMore = async () => {
    if (!page) return;
    setLoadingMore(true);
    try {
      const more = await loadCustomerTimelinePage(clientId, kind, page.entries.length);
      setPage((existing) => existing ? { ...more, entries: [...existing.entries, ...more.entries] } : more);
    } catch (reason) { setError(errorMessage(reason)); } finally { setLoadingMore(false); }
  };

  const counts = page?.counts;
  const shown = page?.entries ?? [];
  const more = page ? page.total > shown.length && page.entries.length >= CUSTOMER_TIMELINE_PAGE_SIZE : false;
  return (
    <div className="max-w-3xl">
      <div aria-label="Kind of contact" className="mb-3 flex flex-wrap gap-2" role="group">
        {FILTERS.filter((item) => item.key === "all" || item.key === kind || (counts?.[item.key] ?? 0) > 0).map((item) => (
          <button aria-pressed={kind === item.key} className={cn("min-h-9 rounded-full border px-3 text-sm", kind === item.key ? "border-gold bg-gold/15 text-task-text" : "border-task-border text-task-text-muted hover:border-gold/50")}
            key={item.key} onClick={() => setKind(item.key)} type="button">
            {item.label}{counts ? ` (${counts[item.key] ?? 0})` : ""}
          </button>
        ))}
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {!page && !error ? <p className="text-sm text-task-text-muted">Loading timeline…</p> : null}
      {page && page.total === 0 ? <p className="rounded-xl border border-task-border p-6 text-center text-sm text-task-text-muted">{kind === "all" ? "No contacts recorded yet." : "None of this kind."}</p> : null}
      {groups(shown).map((group) => (
        <section aria-label={group.title} className="mb-4" key={group.key}>
          <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-task-text-muted">
            {group.title}{group.undated && page ? ` (${page.undated})` : ""}
          </h3>
          {group.undated ? <p className="mb-2 text-sm text-task-text-muted">These sheets have no date for the row, so the date the sheet was read is all that is known. They are kept apart, not mixed in with dated contacts.</p> : null}
          <ol className="relative space-y-3 before:absolute before:bottom-2 before:left-[5px] before:top-2 before:w-0.5 before:bg-task-border">
            {group.entries.map((entry) => <TimelineEntry entry={entry} key={entry.interaction_id} onOpen={onOpen} />)}
          </ol>
        </section>
      ))}
      {more ? <Button disabled={loadingMore} onClick={() => void loadMore()} variant="secondary">{loadingMore ? "Loading…" : "Show older"}</Button> : null}
    </div>
  );
}
