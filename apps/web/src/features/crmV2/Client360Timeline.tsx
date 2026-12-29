import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronsDownUp, ChevronsUpDown } from "@/components/icons";
import type { CustomerTimelineFilter } from "@jewelos/data/customers/api";
import { timelineLine, type TimelineLine } from "@jewelos/core/timelineLine";
import { timelineEntryFacts, type ClientPersonaEvent } from "@jewelos/core/clientPersona";
import { CRM_V2_TIMELINE_PAGE_SIZE, loadCrmV2Timeline, type CrmV2TimelineFilters, type CrmV2TimelinePage } from "@jewelos/data/customers/crmV2";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { EmptyState, ErrorPanel, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { dayMonth, RoutineRun, TimelineEntry } from "@/features/customers/CustomerTimeline";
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
const monthTitle = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: ZONE, month: "long", year: "numeric" });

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

type Contact = Readonly<{ entry: CrmV2TimelinePage["entries"][number]; line: TimelineLine }>;
type TimelineBlock = Readonly<{ contacts: readonly Contact[]; event?: undefined } | { event: ClientPersonaEvent; contacts?: undefined }>;
/** Calls in a row about which nothing was written go together (owner, 2026-12-29); everything else stands alone. */
export function foldRoutine(items: readonly TimelineItem[], today: string): readonly TimelineBlock[] {
  const out: ({ contacts: Contact[]; event?: undefined } | { event: ClientPersonaEvent; contacts?: undefined })[] = [];
  for (const item of items) {
    if (!item.entry) { out.push({ event: item.event }); continue; }
    const contact = { entry: item.entry, line: timelineLine(item.entry, today) }, last = out.at(-1);
    if (contact.line.routine && last?.contacts?.at(-1)!.line.routine) last.contacts.push(contact); else out.push({ contacts: [contact] });
  }
  return out;
}

/**
 * The customer journey (CRM V2): every contact on the customer, grouped by
 * month, newest or oldest first, filtered by period, kind and branch on the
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
    if (!current) return [];
    const out: { key: string; title: string; items: TimelineItem[] }[] = [];
    // They have no kind of contact, and not every one has a branch, so they show only without those filters.
    const events = kind === "all" && !branch
      ? (persona.data?.events ?? []).filter((event) => (!range.from || dayOf(event.at) >= range.from) && (!range.to || dayOf(event.at) <= range.to)) : [];
    for (const item of withEvents(current.entries, events, order, hasMore)) {
      const undated = item.entry?.date_given === false;
      const at = item.entry ? item.entry.occurred_at : item.event.at;
      const key = undated ? "undated" : dayOf(at).slice(0, 7);
      const last = out.at(-1);
      if (last && last.key === key) last.items.push(item);
      else out.push({ key, title: undated ? "Date not given in the sheet" : monthTitle(at), items: [item] });
    }
    return out.map((group) => ({ ...group, blocks: foldRoutine(group.items, indiaToday()) }));
  }, [current, persona.data, kind, branch, range, order, hasMore]);

  const counts = current?.page.counts;
  const allIds = (current?.entries ?? []).flatMap((entry) => [entry.interaction_id, `run-${entry.interaction_id}`]);
  const toggle = (id: string) => setExpanded((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const contact = ({ entry, line }: Contact, day: string | null) => (
    <TimelineEntry day={day} details={<>{entry.source === "app_call" ? <CallRecordingPlayer clientCode={clientCode} interactionId={entry.interaction_id} /> : null}<CrmV2ActivityDetail clientCode={clientCode} interactionCode={entry.interaction_code} /></>}
      entry={entry} expanded={expanded.has(entry.interaction_id)} facts={timelineEntryFacts(entry)} key={entry.interaction_id} line={line} onOpen={onOpen} onToggle={() => toggle(entry.interaction_id)} />
  );
  const rows = (blocks: readonly TimelineBlock[], undated: boolean) => {
    let before = "";
    // The day is said once for all that happened on it.
    const day = (at: string) => { const now = undated ? "" : dayMonth(at); const out = now === before ? null : now; before = now; return out; };
    return blocks.map((block) => {
      if (block.event) return <PersonaEventRow day={day(block.event.at)} event={block.event} key={block.event.id} />;
      const first = block.contacts[0]!;
      if (block.contacts.length === 1) return contact(first, day(first.entry.occurred_at));
      const id = `run-${first.entry.interaction_id}`;
      before = "";
      const inside = block.contacts.map((item) => contact(item, day(item.entry.occurred_at)));
      before = "";
      return <RoutineRun entries={block.contacts.map((item) => item.entry)} expanded={expanded.has(id)} key={id} onToggle={() => toggle(id)}>{inside}</RoutineRun>;
    });
  };

  return (
    <section aria-label="Customer journey">
      {persona.data ? <ClientPersonaCard persona={persona.data} />
        : persona.error ? <div className="mb-4"><ErrorPanel message={`The client persona could not be read. ${persona.error}`} onRetry={persona.reload} /></div>
        : persona.loading ? <div className="mb-4"><SkeletonRows label="Loading the client persona" rows={3} /></div> : null}
      <Segmented label="Kind of contact" onChange={setKind}
        options={KINDS.filter((item) => item.value === "all" || item.value === kind || !counts || counts[item.value]).map((item) => ({ value: item.value, label: item.label, count: counts ? counts[item.value] : undefined }))} value={kind} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select aria-label="Period" className="field w-auto min-w-[8.5rem]" onChange={(event) => setPeriod(event.target.value as TimelinePeriod)} value={period}>
          {PERIODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        {period === "custom" ? (
          <>
            <input aria-label="From" className="field w-auto" max={custom.to || undefined} onChange={(event) => setCustom((value) => ({ ...value, from: event.target.value }))} type="date" value={custom.from} />
            <input aria-label="To" className="field w-auto" min={custom.from || undefined} onChange={(event) => setCustom((value) => ({ ...value, to: event.target.value }))} type="date" value={custom.to} />
          </>
        ) : null}
        {branches.length ? (
          <select aria-label="Branch" className="field w-auto min-w-[8.5rem]" onChange={(event) => setBranch(event.target.value)} value={branch}>
            <option value="">All branches</option>
            {branches.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        ) : null}
        <select aria-label="Order" className="field w-auto min-w-[8.5rem]" onChange={(event) => setOrder(event.target.value as "newest" | "oldest")} value={order}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
        </select>
        {current?.entries.length ? <Button className="ml-auto px-3" onClick={() => setExpanded(expanded.size ? new Set() : new Set(allIds))} type="button" variant="ghost">
          {expanded.size ? <ChevronsDownUp aria-hidden className="size-4" /> : <ChevronsUpDown aria-hidden className="size-4" />}{expanded.size ? "Collapse all" : "Expand all"}</Button> : null}
      </div>

      {customIncomplete ? <p className="mt-4 text-sm text-task-text-muted">Choose both dates to see that period.</p> : null}
      {error ? <div className="mt-3"><ErrorPanel message={error} onRetry={() => setRound((value) => value + 1)} /></div> : null}
      {!customIncomplete && !current && !error ? <div className="mt-3"><SkeletonRows label="Loading the journey" rows={5} /></div> : null}

      {current ? (
        <>
          {!groups.length ? (
            <EmptyState title="No contacts in this view">Change the period, kind or branch to see more of the journey.</EmptyState>
          ) : (
            <div className="mt-4 space-y-5">
              {groups.map((group) => (
                <section aria-label={group.title} key={group.key}>
                  <h3 className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 bg-task-bg/95 py-1.5 text-sm font-extrabold text-task-text md:top-16">{group.title}</h3>
                  <ol className="mt-1 space-y-1.5">{rows(group.blocks, group.key === "undated")}</ol>
                </section>
              ))}
            </div>
          )}
          {hasMore ? (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-sm text-task-text-muted"><span>Showing {current.entries.length} of {current.page.total}</span>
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
