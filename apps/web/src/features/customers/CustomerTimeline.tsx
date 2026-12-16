import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, CalendarOff, ChevronDown, ClipboardList, ExternalLink, MessageCircle, Package, Phone, ShoppingBag, Store, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui";
import { errorMessage, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { callPartsLabel, callSummary, customerActivityTier, type CustomerActivityTier, type CustomerJourney, type CustomerTimelineSort } from "@jewelos/core";
import { CUSTOMER_TIMELINE_PAGE_SIZE, loadCustomerTimelinePage, type CustomerTimelineEntry, type CustomerTimelineFilter, type CustomerTimelinePage } from "./api";
import { onCrmSessionReset } from "./crmSessionReset";
import { EmptyState, ErrorPanel, SkeletonRows } from "./crmUi";
import { appointmentLabel, channelLabel, followUpLabel, formatDate, RESULT_LABEL } from "./format";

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
const RESULT_TEXT: Record<CustomerTimelineEntry["result"], string> = {
  positive: "text-success", negative: "text-danger", not_connected: "text-task-text-muted", neutral: "text-task-text-muted",
};

/** The time of day in India; sheets that give only a day are stored at midnight, and then only the day is shown. */
function when(iso: string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("en-IN", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
  const day = `${date.toLocaleDateString("en-IN", { timeZone: ZONE, weekday: "short" })}, ${date.toLocaleDateString("en-IN", { timeZone: ZONE, day: "numeric", month: "short", year: "numeric" })}`;
  return time === "00:00" ? day : `${day}, ${date.toLocaleTimeString("en-IN", { timeZone: ZONE, hour: "numeric", minute: "2-digit" })}`;
}
const monthOf = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: ZONE, month: "long", year: "numeric" });
const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: ZONE, day: "numeric", month: "short", year: "numeric" });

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

/** A form filled in JewelOS (Forms Library, a task or an FMS step): it has no channel of its own, so it goes by its form. */
const formKind = (entry: CustomerTimelineEntry) => entry.source === "app_fms" ? "FMS" : entry.source === "app_form" ? "Form" : null;
/** The FMS (or the form), its step and its reference: what a contact was part of. */
function processOf(entry: CustomerTimelineEntry): string | null {
  const stage = entry.fms?.stage ?? entry.fms_stage;
  return [entry.fms?.name ?? entry.process_name, stage ? `Step: ${stage}` : null, entry.fms?.reference].filter(Boolean).join(" · ") || null;
}

function iconOf(entry: CustomerTimelineEntry): LucideIcon {
  if (entry.kind === "purchase" || entry.purpose === "purchase") return ShoppingBag;
  if (entry.kind === "visit") return Store;
  if (entry.purpose === "order") return Package;
  if (entry.kind === "message") return MessageCircle;
  if (formKind(entry)) return ClipboardList;
  return Phone;
}

function titleOf(entry: CustomerTimelineEntry, tier: CustomerActivityTier): string {
  const purpose = PURPOSE_LABEL[entry.purpose] ?? titleCase(entry.purpose);
  if (tier === 1) return entry.kind === "purchase" || entry.purpose === "purchase" ? "Purchase" : entry.kind === "visit" ? "Store visit" : purpose || "Order";
  if (formKind(entry)) return entry.outcome ?? entry.fms?.name ?? entry.process_name ?? "JewelOS form";
  return entry.outcome ?? (purpose || (entry.successful ? "Reached" : "Not reached"));
}

/**
 * One contact on the Timeline. Milestones (purchases, visits, orders) stand
 * out; conversations that went somewhere are a normal row; tries that did
 * not reach the customer are one quiet line. Everything else about the
 * contact opens under it, and the interaction's own page holds the rest.
 */
export function TimelineEntry({ entry, onOpen, expanded: controlled, onToggle, details, facts = [] }: {
  // Without onOpen the code is shown as text: a CRM V2 customer's visits have no page of their own (migration 0535).
  entry: CustomerTimelineEntry; onOpen?: ((code: string) => void) | undefined; expanded?: boolean; onToggle?: () => void;
  /** CRM V2 (0561): the entry's whole record, shown in place of the short details when opened. */
  details?: ReactNode;
  /** Short facts shown without opening it (Client 360). */
  facts?: readonly Readonly<{ key: string; label: string; value: string }>[];
}) {
  const [own, setOwn] = useState(false);
  const expanded = controlled ?? own;
  const toggle = onToggle ?? (() => setOwn((value) => !value));
  const tier = customerActivityTier(entry);
  const Icon = iconOf(entry);
  const led = [...entry.follow_ups.map((item) => `${followUpLabel(item.kind)} on ${formatDate(item.due_at)}`), ...entry.appointments.map((item) => `${appointmentLabel(item.type)} on ${formatDate(item.scheduled_at)}`)];
  const who = [entry.staff ? `By ${entry.staff}` : null, entry.attended_by ? `Attended by ${entry.attended_by}` : null, entry.branch].filter(Boolean).join(" · ");
  const purpose = PURPOSE_LABEL[entry.purpose] ?? titleCase(entry.purpose);
  const form = formKind(entry);
  const kind = form ?? (entry.kind ? KIND_LABEL[entry.kind] : null);
  const title = titleOf(entry, tier);
  // A form says which FMS, step and form it was; its title is not said twice.
  const process = processOf(entry)?.split(" · ").filter((part) => part !== title).join(" · ") || null;
  const how = [form ? (entry.fms?.name && entry.process_name ? `Form: ${entry.process_name}` : null) : entry.channel === "not_recorded" && process ? null : channelLabel(entry.channel), process].filter(Boolean).join(" · ");
  const purchase = entry.kind === "purchase" || entry.purpose === "purchase";
  const named = (items: CustomerTimelineEntry["products"]) => items.map((item) => [item.category, item.code ? `Tag ${item.code}` : null].filter(Boolean).join(", ")).filter(Boolean).join("; ");
  const isBought = (interest: string) => interest === "bought" || (purchase && interest !== "ordered" && interest !== "seen");
  const products = [
    ["Bought", named(entry.products.filter((item) => isBought(item.interest)))],
    ["Ordered", named(entry.products.filter((item) => item.interest === "ordered"))],
    ["Looked at", named(entry.products.filter((item) => !isBought(item.interest) && item.interest !== "ordered"))],
  ].filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join(" · ");
  const undated = entry.date_given === false;
  const parts = callPartsLabel(entry);
  const date = undated ? <span className="inline-flex items-center gap-1"><CalendarOff aria-hidden className="h-3.5 w-3.5" />No date (sheet read {formatDate(entry.occurred_at)})</span> : when(entry.occurred_at);
  const source = entry.sheets && entry.sheets.length > 1 ? `In ${entry.sheets.length} sheets: ${entry.sheets.join(", ")}` : entry.source_label ? `From: ${entry.source_label}` : null;
  const hasMore = details !== undefined || Boolean(entry.notes || led.length || (products.length && tier !== 1) || parts || source || who);
  const detailsId = `timeline-${entry.interaction_id}`;
  return (
    <li className={cn("relative pl-8", tier === 3 ? "py-0.5" : "py-1")} id={`entry-${entry.interaction_code}`}>
      <span aria-hidden className={cn("absolute left-0 top-2.5 flex items-center justify-center rounded-full border",
        tier === 1 ? "h-6 w-6 border-gold bg-gold/15 text-gold-secondary" : tier === 2 ? "left-0.5 h-5 w-5 border-task-border bg-task-bg text-task-text" : "left-1 h-4 w-4 border-task-border bg-task-muted text-task-text-muted")}>
        <Icon className={tier === 3 ? "h-2.5 w-2.5" : "h-3 w-3"} />
      </span>
      <div className={cn("min-w-0 rounded-lg", tier === 1 ? "border border-gold/40 bg-gold/5 px-3 py-2" : tier === 2 ? "border border-task-border bg-task-bg px-3 py-2" : "px-1 py-1")}>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className={cn("min-w-0 truncate", tier === 1 ? "text-sm font-semibold text-task-text" : tier === 2 ? "text-sm font-medium text-task-text" : "text-[13px] text-task-text")}>
            {tier !== 1 && kind ? <span className="text-task-text-muted">{kind} · </span> : null}
            {title}{entry.non_contact_reason ? ` (${entry.non_contact_reason})` : ""}
            {tier !== 1 && purpose && entry.outcome && purpose !== kind ? <span className="font-normal text-task-text-muted"> · {purpose}</span> : null}
          </span>
          {form && entry.result === "neutral" ? null : <span className={cn("text-xs font-semibold", RESULT_TEXT[entry.result])}>{RESULT_LABEL[entry.result]}</span>}
          <span className="flex-1" />
          <span className="whitespace-nowrap text-xs text-task-text-muted">{date}</span>
        </div>
        {tier !== 3 ? (
          <p className="break-words text-xs text-task-text-muted">{[how, who].filter(Boolean).join(" · ")}</p>
        ) : null}
        {tier === 1 && products ? <p className="mt-0.5 text-[13px] text-task-text">{products}</p> : null}
        {facts.length && !expanded ? <p className="mt-0.5 text-[13px] text-task-text">{facts.map((fact, index) => <span key={fact.key}>{index ? " · " : ""}<span className="text-task-text-muted">{fact.label}:</span> {fact.value}</span>)}</p> : null}
        {tier === 1 && source && !expanded ? <p className="text-xs text-task-text-muted">{source}</p> : null}
        {(tier === 2 || facts.length) && entry.notes && !expanded ? <p className="mt-0.5 line-clamp-1 text-[13px] text-task-text">{entry.notes}</p> : null}
        {parts && !expanded ? <p className="mt-0.5 text-xs text-task-text-muted">{parts} · {callSummary(entry.call)}</p> : null}
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3">
          {hasMore ? (
            <button aria-controls={detailsId} aria-expanded={expanded} className="inline-flex min-h-11 items-center gap-1 text-xs font-semibold text-task-text-muted hover:text-task-text sm:min-h-8" onClick={toggle} type="button">
              <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 transition-transform motion-reduce:transition-none", !expanded && "-rotate-90")} />{details !== undefined ? expanded ? "Hide details" : "View details" : expanded ? "Less" : "More"}
            </button>
          ) : null}
          {onOpen ? (
            <button aria-label={`Open interaction ${entry.interaction_code}`} className="inline-flex min-h-8 items-center gap-1 text-xs font-semibold text-gold-secondary hover:underline" onClick={() => onOpen(entry.interaction_code)} type="button">
              <ExternalLink aria-hidden className="h-3.5 w-3.5" />{entry.interaction_code}
            </button>
          ) : <span className="inline-flex min-h-8 items-center text-xs text-task-text-muted">{entry.interaction_code}</span>}
        </div>
        {expanded && details !== undefined ? <div className="mb-1 border-t border-task-border/70 pt-2" id={detailsId}>{details}</div> : null}
        {expanded && details === undefined ? (
          <div className="mb-1 space-y-1 border-t border-task-border/70 pt-1.5 text-[13px]" id={detailsId}>
            {tier === 3 && who ? <p className="text-task-text-muted">{[how, who].filter(Boolean).join(" · ")}</p> : null}
            {tier !== 1 && products ? <p className="text-task-text">{products}</p> : null}
            {parts ? (
              <p className="text-task-text-muted">
                <span className="mr-2 rounded border border-task-border px-1.5 py-0.5 text-xs font-semibold text-task-text">{parts}</span>
                {callSummary(entry.call)}
              </p>
            ) : null}
            {entry.notes ? <p className="whitespace-pre-wrap break-words rounded-md bg-task-muted p-2 text-task-text">{entry.notes}</p> : null}
            {led.length ? <p className="text-task-text-muted">Led to: {led.join(", ")}</p> : null}
            {source ? <p className="text-xs text-task-text-muted">{source}</p> : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/* ---------------------------------------------------------------------------
 * Loading. One customer and one kind is one scope: a page read for another
 * scope is dropped, "Show older" runs one at a time and appends only to the
 * scope it was asked for, and entries are kept once by their id. A loaded
 * Timeline is kept in memory for a few minutes (never stored, forgotten on
 * sign-out), so Back from an interaction shows it as it was.
 * ------------------------------------------------------------------------- */

type Loaded = Readonly<{ scope: string; total: number; undated: number; counts: CustomerTimelinePage["counts"]; journey: CustomerJourney | null; entries: readonly CustomerTimelineEntry[]; lastFull: boolean }>;
const KEEP_MS = 5 * 60_000;
const kept = new Map<string, { at: number; loaded: Loaded }>();
const kinds = new Map<string, CustomerTimelineFilter>();
const sorts = new Map<string, CustomerTimelineSort>();
onCrmSessionReset(() => { kept.clear(); kinds.clear(); sorts.clear(); });

function keep(loaded: Loaded) {
  kept.delete(loaded.scope);
  kept.set(loaded.scope, { at: Date.now(), loaded });
  // A few customers at most.
  while (kept.size > 6) kept.delete(kept.keys().next().value!);
}
function keptFor(scope: string): Loaded | null {
  const hit = kept.get(scope);
  return hit && Date.now() - hit.at < KEEP_MS ? hit.loaded : null;
}

function mergeEntries(existing: readonly CustomerTimelineEntry[], more: readonly CustomerTimelineEntry[]): CustomerTimelineEntry[] {
  const seen = new Set(existing.map((item) => item.interaction_id));
  return [...existing, ...more.filter((item) => !seen.has(item.interaction_id))];
}

export type CustomerTimelineState = Readonly<{
  kind: CustomerTimelineFilter; setKind: (kind: CustomerTimelineFilter) => void;
  sort: CustomerTimelineSort; setSort: (sort: CustomerTimelineSort) => void;
  data: Loaded | null; error: string | null; loadingMore: boolean; moreError: string | null;
  hasMore: boolean; loadMore: () => void; retry: () => void;
}>;

/** A customer's Timeline (migration 0508), read only while `enabled`. */
export function useCustomerTimeline(clientId: string | null, enabled: boolean, defaultSort: CustomerTimelineSort = "latest", onSort?: (sort: CustomerTimelineSort) => void): CustomerTimelineState {
  const [kind, setKindState] = useState<CustomerTimelineFilter>(() => (clientId ? kinds.get(clientId) : undefined) ?? "all");
  const [ownSort, setSortState] = useState<CustomerTimelineSort | null>(() => (clientId ? sorts.get(clientId) : undefined) ?? null);
  // The person's saved order applies until they choose one for this customer.
  const sort = ownSort ?? defaultSort;
  // The order is part of the scope: a page read in one order never joins a list in the other.
  const scope = clientId ? `${clientId}:${kind}:${sort}` : "";
  const [data, setData] = useState<Loaded | null>(() => (scope ? keptFor(scope) : null));
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const scopeRef = useRef(scope);
  const moreRunning = useRef(false);
  scopeRef.current = scope;

  useEffect(() => {
    if (!clientId || !enabled) return;
    const hit = keptFor(scope);
    setError(null); setMoreError(null);
    if (hit) { setData(hit); return; }
    setData(null);
    let current = true;
    loadCustomerTimelinePage(clientId, kind, 0, sort)
      .then((page) => {
        if (!current || scopeRef.current !== scope) return;
        const loaded: Loaded = { scope, total: page.total, undated: page.undated, counts: page.counts, journey: page.journey ?? null, entries: mergeEntries([], page.entries), lastFull: page.entries.length >= CUSTOMER_TIMELINE_PAGE_SIZE };
        keep(loaded); setData(loaded);
      })
      .catch((reason: unknown) => { if (current && scopeRef.current === scope) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [clientId, kind, sort, enabled, scope, attempt]);

  const setKind = useCallback((next: CustomerTimelineFilter) => {
    if (clientId) kinds.set(clientId, next);
    setKindState(next);
  }, [clientId]);
  const setSort = useCallback((next: CustomerTimelineSort) => {
    if (clientId) sorts.set(clientId, next);
    setSortState(next);
    onSort?.(next);
  }, [clientId, onSort]);

  const loadMore = useCallback(() => {
    if (!clientId || !data || moreRunning.current || data.scope !== scopeRef.current) return;
    const asked = data.scope;
    moreRunning.current = true;
    setLoadingMore(true); setMoreError(null);
    loadCustomerTimelinePage(clientId, kind, data.entries.length, sort)
      .then((more) => {
        // A different customer or kind by now: this page belongs to neither.
        if (scopeRef.current !== asked) return;
        setData((existing) => {
          if (!existing || existing.scope !== asked) return existing;
          const loaded: Loaded = { ...existing, total: more.total, undated: more.undated, counts: more.counts, journey: more.journey ?? existing.journey, entries: mergeEntries(existing.entries, more.entries), lastFull: more.entries.length >= CUSTOMER_TIMELINE_PAGE_SIZE };
          keep(loaded);
          return loaded;
        });
      })
      .catch((reason: unknown) => { if (scopeRef.current === asked) setMoreError(errorMessage(reason)); })
      .finally(() => { moreRunning.current = false; setLoadingMore(false); });
  }, [clientId, data, kind, sort]);

  const retry = useCallback(() => { if (scope) kept.delete(scope); setAttempt((value) => value + 1); }, [scope]);
  const live = data && data.scope === scope ? data : null;
  // A short last page means the end, whatever the total says.
  const hasMore = live ? live.total > live.entries.length && live.lastFull : false;
  return { kind, setKind, sort, setSort, data: live, error, loadingMore, moreError, hasMore, loadMore, retry };
}

/** The latest contacts, for the customer's Overview. */
export function RecentActivity({ state, onOpen, onShowAll, limit = 5 }: {
  state: CustomerTimelineState; onOpen: (code: string) => void; onShowAll: () => void; limit?: number;
}) {
  if (state.error) return <div className="py-2"><ErrorPanel message={state.error} onRetry={state.retry} /></div>;
  if (!state.data) return <SkeletonRows label="Loading recent activity" rows={3} />;
  if (state.data.total === 0) return <EmptyState title="No contacts recorded yet." />;
  // The Overview always shows the latest of every kind, whatever the Activity tab is filtered to.
  const entries = state.data.entries.filter((entry) => entry.date_given !== false).slice(0, limit);
  return (
    <div className="py-1">
      {state.kind !== "all" ? <p className="py-1 text-xs text-task-text-muted">Showing {FILTERS.find((item) => item.key === state.kind)?.label.toLowerCase()} only (as filtered in Activity).</p> : null}
      {state.sort === "earliest" ? <p className="py-1 text-xs text-task-text-muted">Showing the earliest contacts (Activity is sorted earliest first).</p> : null}
      <ol className="relative">{entries.map((entry) => <TimelineEntry entry={entry} key={entry.interaction_id} onOpen={onOpen} />)}</ol>
      <Button className="mt-1 min-h-9 px-3" onClick={onShowAll} variant="ghost">View all activity ({state.data.counts.all.toLocaleString("en-IN")})</Button>
    </div>
  );
}

/**
 * A customer's whole Timeline (migration 0508): filter by kind with counts,
 * an optional strip of the milestones loaded so far, contacts grouped by
 * month (each month folds away), and contacts whose sheet gave no date in
 * their own group at the end. Older contacts load 50 at a time.
 */
export function CustomerTimeline({ state, onOpen }: { state: CustomerTimelineState; onOpen: (code: string) => void }) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const { data, kind } = state;
  const counts = data?.counts;
  const shown = data?.entries ?? [];
  const all = groups(shown);
  // Many months loaded: the older ones start folded so the page stays short.
  const folded = (key: string, index: number) => collapsed.has(key) !== (shown.length > 150 && index >= 6);
  const toggleMonth = (key: string) => setCollapsed((set) => { const next = new Set(set); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const toggleEntry = (id: string) => setExpanded((set) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return (
    <div className="max-w-4xl">
      {data?.journey ? <JourneySummary journey={data.journey} /> : null}
      <div aria-label="Kind of contact" className="sticky top-[calc(3.5rem_+_env(safe-area-inset-top))] z-10 -mx-1 mb-2 flex gap-1.5 overflow-x-auto bg-obsidian/95 px-1 py-2 backdrop-blur md:top-16" role="group">
        {FILTERS.filter((item) => item.key === "all" || item.key === kind || (counts?.[item.key] ?? 0) > 0).map((item) => (
          <button aria-pressed={kind === item.key} className={cn("min-h-9 shrink-0 rounded-md border px-3 text-[13px] font-medium", kind === item.key ? "border-gold bg-gold/15 text-task-text" : "border-task-border bg-task-bg text-task-text-muted hover:border-gold/50")}
            key={item.key} onClick={() => state.setKind(item.key)} type="button">
            {item.label}{counts ? ` (${counts[item.key] ?? 0})` : ""}
          </button>
        ))}
        <span className="flex-1" />
        <label className="sr-only" htmlFor="timeline-sort">Order</label>
        <select className="field min-h-9 w-auto shrink-0 text-[13px]" id="timeline-sort" onChange={(event) => state.setSort(event.target.value as CustomerTimelineSort)} value={state.sort}>
          <option value="latest">Latest first</option>
          <option value="earliest">Earliest first</option>
        </select>
      </div>

      {kind === "all" ? <Milestones entries={shown} total={data?.total ?? 0} /> : null}

      {state.error ? <ErrorPanel message={state.error} onRetry={state.retry} /> : null}
      {!data && !state.error ? <SkeletonRows label="Loading timeline" rows={5} /> : null}
      {data && data.total === 0 ? <EmptyState title={kind === "all" ? "No contacts recorded yet." : "None of this kind."} /> : null}
      {all.map((group, index) => {
        const isFolded = folded(group.key, index);
        return (
          <section aria-label={group.title} className="mb-3" key={group.key}>
            <h3 className="mb-1">
              <button aria-expanded={!isFolded} className="flex min-h-9 w-full items-center gap-2 text-left text-xs font-semibold uppercase tracking-wide text-task-text-muted hover:text-task-text" onClick={() => toggleMonth(group.key)} type="button">
                <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 transition-transform motion-reduce:transition-none", isFolded && "-rotate-90")} />
                {group.title}
                <span className="font-normal normal-case tracking-normal">{group.undated && data ? data.undated : group.entries.length}</span>
              </button>
            </h3>
            {!isFolded ? (
              <>
                {group.undated ? <p className="mb-1 text-xs text-task-text-muted">These sheets give no date for the row; only the day the sheet was read is known, so they are kept apart.</p> : null}
                <ol className="relative before:absolute before:bottom-2 before:left-[11px] before:top-2 before:w-px before:bg-task-border">
                  {group.entries.map((entry) => (
                    <TimelineEntry entry={entry} expanded={expanded.has(entry.interaction_id)} key={entry.interaction_id} onOpen={onOpen} onToggle={() => toggleEntry(entry.interaction_id)} />
                  ))}
                </ol>
              </>
            ) : null}
          </section>
        );
      })}
      {state.moreError ? <div className="mb-2"><ErrorPanel message={state.moreError} onRetry={state.loadMore} /></div> : null}
      <div className="flex flex-wrap items-center gap-2">
        {state.hasMore ? <Button disabled={state.loadingMore} onClick={state.loadMore} variant="secondary">{state.loadingMore ? "Loading…" : state.sort === "earliest" ? "Show later" : "Show older"}</Button> : null}
        {data && shown.length > 20 ? (
          <Button onClick={() => window.scrollTo?.({ top: 0, behavior: "smooth" })} variant="ghost"><ArrowUp aria-hidden className="h-4 w-4" />{state.sort === "earliest" ? "Back to earliest" : "Back to latest"}</Button>
        ) : null}
        {data && shown.length ? <span className="text-xs text-task-text-muted">{shown.length.toLocaleString("en-IN")} of {data.total.toLocaleString("en-IN")} shown</span> : null}
      </div>
    </div>
  );
}

/** The purchases, visits and orders among the loaded contacts; pressing one goes to it. */
export function Milestones({ entries, total }: { entries: readonly CustomerTimelineEntry[]; total: number }) {
  const milestones = entries.filter((entry) => entry.date_given !== false && customerActivityTier(entry) === 1);
  if (!milestones.length) return null;
  const jump = (code: string) => {
    const target = document.getElementById(`entry-${code}`);
    target?.scrollIntoView?.({ block: "center" });
    (target?.querySelector<HTMLElement>("button[aria-label^='Open interaction']") ?? target?.querySelector("button"))?.focus({ preventScroll: true });
  };
  return (
    <div className="mb-3 border-b border-task-border pb-2">
      <p className="text-xs text-task-text-muted">
        Milestones in the {entries.length.toLocaleString("en-IN")} contacts loaded{total > entries.length ? ` of ${total.toLocaleString("en-IN")}` : ""}
      </p>
      <ol aria-label="Milestones" className="scroll-x no-scrollbar mt-1 flex gap-1.5 pb-0.5">
        {milestones.slice(0, 24).map((entry) => {
          const Icon = iconOf(entry);
          return (
            <li className="shrink-0" key={entry.interaction_id}>
              <button className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-gold/40 bg-gold/5 px-2 text-xs font-medium text-task-text hover:border-gold sm:min-h-8" onClick={() => jump(entry.interaction_code)} type="button">
                <Icon aria-hidden className="h-3.5 w-3.5 text-gold-secondary" />{titleOf(entry, 1)} · {shortDay(entry.occurred_at)}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The whole history in a few facts (migration 0548), whatever the list below is filtered to. */
export function JourneySummary({ journey }: { journey: CustomerJourney }) {
  const facts: { label: string; value: string; hint?: string }[] = [
    { label: "First contact", value: journey.first_contact_at ? shortDay(journey.first_contact_at) : "None", ...(journey.first_source ? { hint: journey.first_source } : {}) },
    { label: "First visit", value: journey.first_visit_at ? shortDay(journey.first_visit_at) : "None", hint: `${journey.visits} visit${journey.visits === 1 ? "" : "s"}` },
    { label: "First purchase", value: journey.first_purchase_at ? shortDay(journey.first_purchase_at) : "None", hint: journey.last_purchase_at && journey.last_purchase_at !== journey.first_purchase_at ? `Last ${shortDay(journey.last_purchase_at)}` : `${journey.purchases} purchase${journey.purchases === 1 ? "" : "s"}` },
    { label: "Calls", value: journey.calls.toLocaleString("en-IN"), hint: `${journey.calls_reached} reached` },
    { label: "Last reached", value: journey.last_reached_at ? shortDay(journey.last_reached_at) : "Never" },
  ];
  return (
    <section aria-label="Journey" className="mb-3">
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-task-text-muted">Journey</h3>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {facts.map((fact) => (
          <div className="rounded-lg border border-task-border bg-task-bg px-3 py-2" key={fact.label}>
            <dt className="text-xs text-task-text-muted">{fact.label}</dt>
            <dd className="text-sm font-semibold tabular-nums text-task-text">{fact.value}</dd>
            {fact.hint ? <dd className="truncate text-xs text-task-text-muted">{fact.hint}</dd> : null}
          </div>
        ))}
      </dl>
      {journey.undated ? <p className="mt-1 text-xs text-task-text-muted">{journey.undated} contact{journey.undated === 1 ? " has" : "s have"} no date in the sheet and {journey.undated === 1 ? "is" : "are"} not counted in the dates.</p> : null}
    </section>
  );
}
