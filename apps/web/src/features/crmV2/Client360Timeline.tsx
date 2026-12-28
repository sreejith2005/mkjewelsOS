import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronsDownUp, ChevronsUpDown } from "@/components/icons";
import type { CustomerTimelineFilter } from "@jewelos/data/customers/api";
import { timelineEntryFacts, type ClientPersonaEvent } from "@jewelos/core/clientPersona";
import { CRM_V2_TIMELINE_PAGE_SIZE, loadCrmV2Timeline, type CrmV2TimelineFilters, type CrmV2TimelinePage } from "@jewelos/data/customers/crmV2";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { EmptyState, ErrorPanel, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { Milestones, TimelineEntry } from "@/features/customers/CustomerTimeline";
import { CrmV2ActivityDetail } from "./CrmV2ActivityDetail";
import { indiaToday } from "@/features/crm/CrmShared";
import { ClientPersonaCard, PersonaEventRow } from "./ClientPersonaCard";
import type { PersonaRead } from "./clientFacts";
import { CallRecordingPlayer } from "@/features/calling/CallRecordingPlayer";

export type TimelinePeriod = "all" | "today" | "yesterday" | "7" | "30" | "90" | "custom";

const PERIODS: readonly Readonly<{ value: TimelinePeriod; label: string }>[] = [
  { value: "all", label: "All time" }, { value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" },
  { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" }, { value: "custom", label: "Custom dates" },
];
const KINDS: readonly Readonly<{ value: CustomerTimelineFilter; label: string }>[] = [
  { value: "all", label: "All" }, { value: "purchase", label: "Purchases" }, { value: "visit", label: "Store visits" },
  { value: "call", label: "Calls" }, { value: "message", label: "Messages" }, { value: "other", label: "Other" },
];

/** A YYYY-MM-DD day moved by whole days. */
export function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The from/to days of a period, in India, both inclusive. */
export function periodRange(period: TimelinePeriod, today: string, custom: Readonly<{ from: string; to: string }>): Readonly<{ from: string | null; to: string | null }> {
  switch (period) {
    case "all": return { from: null, to: null };
    case "today": return { from: today, to: today };
    case "yesterday": return { from: shiftDay(today, -1), to: shiftDay(today, -1) };
    case "custom": return { from: custom.from || null, to: custom.to || null };
    default: return { from: shiftDay(today, -(Number(period) - 1)), to: today };
  }
}

const ZONE = "Asia/Kolkata";
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: ZONE });
const dayTitle = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" });

type Loaded = Readonly<{ scope: string; page: CrmV2TimelinePage; entries: CrmV2TimelinePage["entries"] }>;
type TimelineItem = Readonly<{ entry: CrmV2TimelinePage["entries"][number]; event?: undefined } | { event: ClientPersonaEvent; entry?: undefined }>;

/**
 * Contacts with the remarks, follow-ups, appointments, referrals and gifts (migration 0569) put between them by
 * time. While older (or, oldest first, newer) contacts are still to be loaded, what lies beyond the last one
 * loaded waits for them. Contacts without a date stay last.
 */
export function withEvents(entries: CrmV2TimelinePage["entries"], events: readonly ClientPersonaEvent[], order: "newest" | "oldest", hasMore: boolean): TimelineItem[] {
  const before = (a: string, b: string) => order === "newest" ? Date.parse(a) > Date.parse(b) : Date.parse(a) < Date.parse(b);
  const waiting = [...events].sort((a, b) => before(a.at, b.at) ? -1 : before(b.at, a.at) ? 1 : 0);
  const out: TimelineItem[] = [];
  for (const entry of entries) {
    while (waiting.length && (entry.date_given === false || before(waiting[0]!.at, entry.occurred_at))) out.push({ event: waiting.shift()! });
    out.push({ entry });
  }
  if (!hasMore) out.push(...waiting.map((event) => ({ event })));
  return out;
}

/**
 * The customer journey (CRM V2): every contact on the customer, grouped by
 * day, newest or oldest first, filtered by period, kind and branch on the
 * server, a page at a time, under who the customer is (migration 0569). Contacts whose sheet gave no date come last, as
 * on the Client database Timeline.
 */
export function Client360Timeline({ clientCode, branches, onOpen, startKind = "all", persona }: { /** Read once by the page for the client, whatever the list below is filtered to; null until migration 0569 is applied. */ persona: PersonaRead; startKind?: CustomerTimelineFilter; clientCode: string; branches: readonly string[]; onOpen?: ((code: string) => void) | undefined }) {
  const [period, setPeriod] = useState<TimelinePeriod>("all");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [kind, setKind] = useState<CustomerTimelineFilter>(startKind);
  const [branch, setBranch] = useState("");
  const [order, setOrder] = useState<"newest" | "oldest">("newest");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [round, setRound] = useState(0);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const range = useMemo(() => periodRange(period, indiaToday(), custom), [period, custom]);
  const filters: CrmV2TimelineFilters = useMemo(() => ({ kind, from: range.from, to: range.to, branch: branch || null, order }), [kind, range, branch, order]);
  const scope = `${clientCode}|${JSON.stringify(filters)}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const customIncomplete = period === "custom" && (!custom.from || !custom.to);

  useEffect(() => {
    if (customIncomplete) return;
    let live = true;
    setError(null);
    loadCrmV2Timeline(clientCode, filters, 0)
      .then((page) => { if (live) { setLoaded({ scope, page, entries: page.entries }); setExpanded(new Set()); } })
      .catch((caught: unknown) => { if (live) setError(errorMessage(caught)); });
    return () => { live = false; };
  }, [clientCode, filters, scope, round, customIncomplete]);

  const current = loaded && loaded.scope === scope ? loaded : null;
  const hasMore = !!current && current.entries.length < current.page.total;

  const loadMore = useCallback(() => {
    if (!current || loadingMore) return;
    const asked = current.scope;
    setLoadingMore(true);
    loadCrmV2Timeline(clientCode, filters, current.entries.length)
      .then((page) => {
        if (scopeRef.current !== asked) return;
        setLoaded((previous) => {
          if (!previous || previous.scope !== asked) return previous;
          const seen = new Set(previous.entries.map((entry) => entry.interaction_id));
          return { ...previous, entries: [...previous.entries, ...page.entries.filter((entry) => !seen.has(entry.interaction_id))] };
        });
      })
      .catch((caught: unknown) => setError(errorMessage(caught)))
      .finally(() => setLoadingMore(false));
  }, [clientCode, current, filters, loadingMore]);

  const groups = useMemo(() => {
    const out: { key: string; title: string; items: TimelineItem[] }[] = [];
    if (!current) return out;
    // They have no kind of contact, and not every one has a branch, so they show only without those filters.
    const events = kind === "all" && !branch
      ? (persona.data?.events ?? []).filter((event) => (!range.from || dayOf(event.at) >= range.from) && (!range.to || dayOf(event.at) <= range.to)) : [];
    for (const item of withEvents(current.entries, events, order, hasMore)) {
      const undated = item.entry?.date_given === false;
      const at = item.entry ? item.entry.occurred_at : item.event.at;
      const key = undated ? "undated" : dayOf(at);
      const last = out.at(-1);
      if (last && last.key === key) last.items.push(item);
      else out.push({ key, title: undated ? "Date not given in the sheet" : dayTitle(at), items: [item] });
    }
    return out;
  }, [current, persona.data, kind, branch, range, order, hasMore]);

  const counts = current?.page.counts;
  const allIds = (current?.entries ?? []).map((entry) => entry.interaction_id);
  const toggle = (id: string) => setExpanded((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <section aria-label="Customer journey">
      {persona.data ? <ClientPersonaCard persona={persona.data} />
        : persona.error ? <div className="mb-4"><ErrorPanel message={`The client persona could not be read. ${persona.error}`} onRetry={persona.reload} /></div>
        : persona.loading ? <div className="mb-4"><SkeletonRows label="Loading the client persona" rows={3} /></div> : null}
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[10rem]">
          <span className="label">Period</span>
          <select className="field" onChange={(event) => setPeriod(event.target.value as TimelinePeriod)} value={period}>
            {PERIODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        {period === "custom" ? (
          <>
            <label><span className="label">From</span><input className="field" max={custom.to || undefined} onChange={(event) => setCustom((value) => ({ ...value, from: event.target.value }))} type="date" value={custom.from} /></label>
            <label><span className="label">To</span><input className="field" min={custom.from || undefined} onChange={(event) => setCustom((value) => ({ ...value, to: event.target.value }))} type="date" value={custom.to} /></label>
          </>
        ) : null}
        {branches.length ? (
          <label className="min-w-[10rem]">
            <span className="label">Branch</span>
            <select className="field" onChange={(event) => setBranch(event.target.value)} value={branch}>
              <option value="">All branches</option>
              {branches.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        ) : null}
        <Segmented label="Order" onChange={setOrder} options={[{ value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }]} value={order} />
      </div>
      <Segmented className="mt-2" label="Kind of contact" onChange={setKind}
        options={KINDS.map((item) => ({ value: item.value, label: item.label, count: counts ? counts[item.value] : undefined }))} value={kind} />

      {customIncomplete ? <p className="mt-4 text-sm text-task-text-muted">Choose both dates to see that period.</p> : null}
      {error ? <div className="mt-3"><ErrorPanel message={error} onRetry={() => setRound((value) => value + 1)} /></div> : null}
      {!customIncomplete && !current && !error ? <div className="mt-3"><SkeletonRows label="Loading the journey" rows={5} /></div> : null}

      {current ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-task-text-muted">
            <span>Showing {current.entries.length} of {current.page.total}</span>
            <span className="flex-1" />
            <Button disabled={!allIds.length} onClick={() => setExpanded(new Set(allIds))} className="px-2 sm:px-4" type="button" variant="ghost"><ChevronsUpDown aria-hidden className="hidden h-4 w-4 sm:block" />Expand all</Button>
            <Button disabled={!expanded.size} onClick={() => setExpanded(new Set())} className="px-2 sm:px-4" type="button" variant="ghost"><ChevronsDownUp aria-hidden className="hidden h-4 w-4 sm:block" />Collapse all</Button>
          </div>
          {kind === "all" ? <div className="mt-2"><Milestones entries={current.entries} total={current.page.total} /></div> : null}
          {!groups.length ? (
            <EmptyState title="No contacts in this view">Change the period, kind or branch to see more of the journey.</EmptyState>
          ) : (
            <div className="mt-2 space-y-4">
              {groups.map((group) => (
                <section aria-label={group.title} key={group.key}>
                  <h3 className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 md:top-16 bg-task-bg/95 py-1 text-xs font-semibold text-task-text-muted">{group.title}</h3>
                  <ol className="relative mt-1 space-y-1 border-l border-task-border/70 pl-2">
                    {group.items.map(({ entry, event }) => event ? <PersonaEventRow event={event} key={event.id} /> : (
                      <TimelineEntry details={<>{entry.source === "app_call" ? <CallRecordingPlayer clientCode={clientCode} interactionId={entry.interaction_id} /> : null}<CrmV2ActivityDetail clientCode={clientCode} interactionCode={entry.interaction_code} /></>}
                        entry={entry} expanded={expanded.has(entry.interaction_id)} facts={timelineEntryFacts(entry)} key={entry.interaction_id}
                        onOpen={onOpen} onToggle={() => toggle(entry.interaction_id)} />
                    ))}
                  </ol>
                </section>
              ))}
            </div>
          )}
          {hasMore ? (
            <div className="mt-3 flex justify-center">
              <Button disabled={loadingMore} onClick={loadMore} type="button" variant="secondary">
                {loadingMore ? "Loading…" : `Show ${Math.min(CRM_V2_TIMELINE_PAGE_SIZE, current.page.total - current.entries.length)} more`}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
