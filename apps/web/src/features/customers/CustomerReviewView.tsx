import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Link2, ListChecks, PanelLeftClose, PanelLeftOpen, RefreshCw } from "@/components/icons";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CustomerFamilyDetails } from "@jewelos/core";
import { decideCustomerReview, decideCustomerRuleItems, loadCustomerReviewList, loadCustomerReviewQueue, type CustomerReviewItem, type CustomerReviewQueueItem } from "./api";
import { invalidateSharedListFilters, loadSharedListFilters, recallView, rememberView } from "./crmSession";
import { onCrmSessionReset } from "./crmSessionReset";
import { compactCount, CrmPageHeader, Disclosure, Drawer, EmptyState, ErrorPanel, Pill, SkeletonRows } from "./crmUi";
import { CustomerRuleReview } from "./CustomerRuleReview";
import { FamilyPicker } from "./FamilyPicker";
import { Comparison, ProfilePreview, profiles, type Item, type Preview, type ReviewTab } from "./reviewCompare";
import { useBackTab } from "@/lib/backStack";

const RESULT_TEXT: Record<string, string> = {
  merged: "Merged into one customer.",
  kept_separate: "Kept as two customers.",
  kept_joined: "Kept as one customer.",
  separated: "Separated into two customers.",
  kept_names: "Kept as one customer with both names.",
  split: "Split off as its own customer in the same family.",
};

/** The tabs that read a queue of pairs (By rule has its own screen). */
type QueueTab = Exclude<ReviewTab, "rules">;
const TABS: readonly Readonly<{ key: ReviewTab; label: string; help: string }>[] = [
  { key: "rules", label: "By rule", help: "Every case sorted into a rule with a suggestion. Approve or reject one, several, or all of a rule at once. Nothing is merged or separated; every decision can be undone." },
  { key: "possible", label: "Possibly same person", help: "Two records whose numbers appeared together on a sheet row, and records joined automatically because they shared an old name." },
  { key: "same_name", label: "Same name, different numbers", help: "Two records with the same full name and their own numbers. A pair decided once is not asked again." },
  { key: "shared_phone", label: "One number, different names", help: "One number that was written down with another person's name. The other name is not a separate customer unless you split it off." },
];

const fromList = (item: CustomerReviewItem): Item => ({ id: item.id, tab: "possible", group: item.kind, note: item.note, a: item.a, b: item.b, otherName: null, otherNameRows: null, linking: item.linking_rows });
const fromQueue = (item: CustomerReviewQueueItem): Item => ({ id: item.id, tab: item.kind, group: "queue", note: item.note, a: item.a, b: item.b, otherName: item.other_name, otherNameRows: item.other_name_rows, linking: null });
const pairName = (item: Item) => item.b ? `${item.a.client_code} and ${item.b.client_code}` : `${item.a.client_code} and ${item.otherName ?? ""}`;
/**
 * The decisions of each kind, worded as the server carries them out: Same person / Different people
 * (migrations 0438, 0453), and since 0571 "Family member" (with the relation) in every kind but an
 * automatic join, and "Not a person" for a name on someone's number. Family and Not a person only
 * record the decision (nothing is merged or split) and can be undone under By rule, Recent decisions.
 */
type Choice = Readonly<{ key: "same" | "different" | "family" | "not_a_person"; label: string; means: string; primary?: boolean }>;
function choicesOf(item: Item): Choice[] {
  const other = item.b?.name ?? item.otherName ?? "the other person";
  const family: Choice = { key: "family", label: "Family member", means: `Different people in one family: choose how ${other} is related (or "Not known"). Nothing is merged.` };
  if (item.group === "joined") return [
    { key: "same", label: "Same person", means: "Keeps them joined as one customer.", primary: true },
    { key: "different", label: "Different people", means: `Separates ${item.b?.client_code ?? "the joined record"} into its own customer again; the two are never joined again.` },
  ];
  if (item.tab === "possible" || item.tab === "same_name") return [
    { key: "same", label: "Same person (merge)", means: "One person: joins them into one customer; every number, name and detail of both is kept.", primary: true },
    { key: "different", label: "Different people", means: "Not related: keeps them apart. The pair is not asked again." },
    { ...family, means: `${family.means} Both go into one family.` },
  ];
  return [
    { key: "same", label: "Same person (keep name)", means: `Keeps "${item.otherName ?? "the other name"}" as another name of ${item.a.client_code}.`, primary: true },
    { key: "different", label: "Different people (split off)", means: `Makes "${item.otherName ?? "the other name"}" its own customer in the same family, with the ${item.otherNameRows ?? 0} sheet row${item.otherNameRows === 1 ? "" : "s"} written under it; the number stays with ${item.a.client_code}.` },
    { ...family, means: `${family.means} The name stays on ${item.a.client_code}'s number as family.` },
    { key: "not_a_person", label: "Not a person", means: "A shop, an address or words that are not a name. Nothing changes; the case closes." },
  ];
}

/* ---------------------------------------------------------------------------
 * Queue state, per kind. Kept in memory for this person's session (never
 * stored) so that coming back from a customer finds the same pair selected,
 * without asking the server again unless the queue is old or refreshed.
 * ------------------------------------------------------------------------- */
type QueueState = { items: Item[]; total: number; loadedAt: number; selectedId: string | null };
const FRESH_MS = 5 * 60_000;
const queues = new Map<ReviewTab, QueueState>();
onCrmSessionReset(() => { queues.clear(); });

function useReviewQueue(tab: QueueTab) {
  const kept = queues.get(tab);
  const [state, setState] = useState<QueueState | null>(kept && Date.now() - kept.loadedAt < FRESH_MS ? kept : null);
  const [selectedId, setSelectedId] = useState<string | null>(kept?.selectedId ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef(0);
  const moreRunning = useRef(false);

  const save = useCallback((next: QueueState) => { queues.set(tab, next); setState(next); }, [tab]);

  const load = useCallback(async () => {
    // One read at a time per kind; a newer read makes this one obsolete.
    const mine = ++request.current;
    setLoading(true); setError(null); setMoreError(null);
    try {
      let items: Item[]; let total: number;
      if (tab === "possible") {
        items = (await loadCustomerReviewList()).map(fromList);
        total = items.length;
      } else {
        const page = await loadCustomerReviewQueue(tab);
        items = page.items.map(fromQueue);
        total = page.total;
      }
      if (mine !== request.current) return;
      setSelectedId((current) => current && items.some((item) => item.id === current) ? current : items[0]?.id ?? null);
      save({ items, total, loadedAt: Date.now(), selectedId: null });
    } catch (reason) {
      // A statement timeout is not retried by itself: the person chooses when to try again.
      if (mine === request.current) setError(errorMessage(reason));
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [tab, save]);

  useEffect(() => { if (!state) void load(); }, [state, load]);
  useEffect(() => { const kept = queues.get(tab); if (kept) kept.selectedId = selectedId; }, [tab, selectedId, state]);

  const more = useCallback(async () => {
    if (tab === "possible" || !state || moreRunning.current) return;
    moreRunning.current = true; setLoadingMore(true); setMoreError(null);
    const asked = request.current;
    try {
      // Decided items have left the server's queue, so the next page starts after the ones still shown.
      const page = await loadCustomerReviewQueue(tab, state.items.length);
      if (asked !== request.current) return;
      const seen = new Set(state.items.map((item) => item.id));
      save({ ...state, items: [...state.items, ...page.items.map(fromQueue).filter((item) => !seen.has(item.id))], total: page.total });
    } catch (reason) {
      if (asked === request.current) setMoreError(errorMessage(reason));
    } finally {
      moreRunning.current = false; setLoadingMore(false);
    }
  }, [tab, state, save]);

  /** A decided item leaves the queue; the next one (or the one before) is selected. */
  const remove = useCallback((id: string) => {
    if (!state) return;
    const index = state.items.findIndex((item) => item.id === id);
    const items = state.items.filter((item) => item.id !== id);
    save({ ...state, items, total: Math.max(0, state.total - 1) });
    setSelectedId(items[Math.min(index, items.length - 1)]?.id ?? null);
  }, [state, save]);

  return { state, selectedId, setSelectedId, error, loading, load, more, moreError, loadingMore, remove };
}

/** Why this pair is here, in one strip. */
function Evidence({ item }: { item: Item }) {
  const rows = item.linking ?? [];
  const parts: ReactNode[] = [];
  if (item.group === "joined") parts.push(<li key="joined">Joined automatically because the two shared an old name. {item.note ? `(${item.note})` : ""}</li>);
  if (rows.length) parts.push(<li key="rows">Linked by {rows.length === 1 ? "1 sheet row" : `${rows.length} sheet rows`}: {rows.map((row) => `${row.source}${row.sheet_row ? ` row ${row.sheet_row}` : ""}`).join(", ")}</li>);
  if (item.tab === "shared_phone") parts.push(<li key="other">"{item.otherName ?? "Unnamed"}" is written on {item.otherNameRows === 1 ? "1 sheet row" : `${item.otherNameRows ?? 0} sheet rows`} with this number.</li>);
  if (item.tab === "same_name") parts.push(<li key="same">Both records have the same full name and numbers of their own.</li>);
  if (item.note && item.group !== "joined") parts.push(<li key="note">{item.note}</li>);
  return parts.length ? (
    <section aria-label="Evidence" className="flex items-start gap-3 border-b border-task-border py-3">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-tint-gold text-tint-gold-ink"><Link2 aria-hidden className="h-4 w-4" /></span>
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-task-text">Why these two are here</h3>
        <ul className="mt-0.5 space-y-0.5 text-sm text-task-text">{parts}</ul>
      </div>
    </section>
  ) : null;
}

/**
 * The decision, always in reach: under the page header on a computer, and
 * along the bottom (above the app's own bar) on a phone.
 */
function DecisionBar({ choices, busy, onDecide, onSkip, canSkip }: {
  choices: readonly Choice[]; busy: boolean; onDecide: (key: Choice["key"]) => void; onSkip: () => void; canSkip: boolean;
}) {
  return (
    <section aria-label="Decision" className={cn(
      "fixed bottom-[calc(4.5rem_+_env(safe-area-inset-bottom))] left-0 right-[5.25rem] z-30 rounded-tr-xl border-r border-t border-task-border bg-task-bg py-2 pl-4 pr-2 shadow-card",
      "md:sticky md:inset-x-auto md:bottom-auto md:right-auto md:top-16 md:z-20 md:flex md:min-h-[4.5rem] md:items-center md:gap-4 md:rounded-none md:border-b md:border-r-0 md:border-t-0 md:px-0 md:py-2 md:shadow-none",
    )}>
      <div className="hidden min-w-0 md:block">
        <h3 className="text-base font-extrabold tracking-[-0.02em] text-task-text">Your decision</h3>
        <p className="text-xs text-task-text-muted" role={busy ? "status" : undefined}>{busy ? "Saving…" : "Same person and different people take effect at once."}</p>
      </div>
      <span className="hidden flex-1 md:block" />
      <div className="grid grid-cols-2 items-start gap-2 md:flex md:flex-wrap md:justify-end md:gap-3">
        {choices.map((choice) => (
          <div className="min-w-0 md:w-44" key={choice.key}>
            <Button className="min-h-11 w-full px-2 md:min-h-10" disabled={busy} onClick={() => onDecide(choice.key)} variant={choice.primary ? "primary" : "secondary"}>{choice.label}</Button>
            <p className="mt-0.5 hidden truncate text-xs text-task-text-muted md:block" title={choice.means}>{choice.means}</p>
          </div>
        ))}
        <Button aria-label="Skip for now" className="col-span-2 min-h-10 px-2 text-[13px] md:col-span-1 md:min-h-10 md:px-3" disabled={busy || !canSkip} onClick={onSkip} variant="ghost">
          Skip for now<ChevronRight aria-hidden className="h-4 w-4" />
        </Button>
      </div>
    </section>
  );
}

function QueueList({ items, selectedId, onSelect, tab }: { items: readonly Item[]; selectedId: string | null; onSelect: (id: string) => void; tab: ReviewTab }) {
  const [limit, setLimit] = useState(100);
  const sections = tab === "possible"
    ? [{ title: "Joined automatically", list: items.filter((item) => item.group === "joined") }, { title: "To decide", list: items.filter((item) => item.group === "possible") }]
    : [{ title: "To decide", list: items }];
  let shown = 0;
  return (
    <nav aria-label="Review queue">
      {sections.filter((section) => section.list.length).map((section) => (
        <section key={section.title}>
          <h3 className="sticky top-0 z-[1] border-b border-task-border bg-task-muted px-4 py-2 text-xs font-semibold text-task-text-muted">{section.title} ({section.list.length})</h3>
          <ul>
            {section.list.map((item) => {
              if (shown >= limit) return null;
              shown += 1;
              const active = item.id === selectedId;
              return (
                <li key={item.id}>
                  <button aria-current={active ? "true" : undefined} className={cn("block w-full border-b border-l-[3px] border-b-task-border/60 px-4 py-2.5 text-left", active ? "border-l-gold bg-gold/10" : "border-l-transparent hover:bg-task-muted")} onClick={() => onSelect(item.id)} type="button">
                    <span className="block truncate text-[13px] font-semibold text-task-text">{item.a.name ?? "Unnamed"}{item.b ? ` · ${item.b.name ?? "Unnamed"}` : ` · ${item.otherName ?? "Unnamed"}`}</span>
                    <span className="block truncate text-xs tabular-nums text-task-text-muted">{item.a.client_code}{item.b ? ` · ${item.b.client_code}` : " · other name"}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {items.length > limit ? <Button className="m-2 min-h-9" onClick={() => setLimit((value) => value + 100)} variant="ghost">Show {Math.min(100, items.length - limit)} more in this list</Button> : null}
    </nav>
  );
}

/**
 * Review duplicates (/crm/master/review; migrations 0438, 0453): a queue of
 * one kind at a time and the selected pair compared field by field, with the
 * decision the server carries out. The queue, the selected pair and the
 * comparison mode survive opening a customer and coming back.
 */
export function CustomerReviewView({ onOpenClient }: { onOpenClient: (clientCode: string) => void }) {
  const [tab, setTabState] = useState<ReviewTab>(() => recallView<ReviewTab>("review-tab") ?? "rules");
  const [counts, setCounts] = useState<Partial<Record<ReviewTab, number | undefined>>>({});
  const setTab = (next: ReviewTab) => { rememberView("review-tab", next); setTabState(next); };
  // Each tab switch is one step: Back shows the previous tab (lib/backStack).
  const selectTab = useBackTab("customer-review", tab, setTab, TABS.map((item) => item.key));
  const current = TABS.find((item) => item.key === tab)!;
  useEffect(() => {
    // The counts the CRM bar already read (shared, not asked again).
    let live = true;
    loadSharedListFilters("all").then((options) => {
      if (!live) return;
      const known = (value: number | null | undefined) => typeof value === "number" ? value : undefined;
      setCounts({ possible: known(options.duplicates_to_review), same_name: known(options.same_name_to_review), shared_phone: known(options.shared_phone_to_review) });
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return (
    <section className="w-full pb-20 md:pb-0">
      <CrmPageHeader meta={current.help} title="Review duplicates" />
      <div aria-label="Kinds of duplicates" className="mb-3 grid grid-cols-4 rounded-[1.375rem] bg-task-muted p-1 ring-1 ring-inset ring-task-border" role="tablist">
        {TABS.map((item) => {
          const count = counts[item.key];
          return (
            <button aria-selected={tab === item.key} className={cn(
              "flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-1.5 py-1.5 text-center text-xs font-semibold leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold sm:flex-row sm:gap-2 sm:text-sm",
              tab === item.key ? "bg-task-bg text-task-text shadow-card" : "text-task-text-muted hover:text-task-text",
            )} key={item.key} onClick={() => selectTab(item.key)} role="tab" type="button">
              <span>{item.label}</span>
              {count !== undefined ? <span className="rounded-full bg-task-muted px-1.5 text-xs font-semibold tabular-nums text-task-text-muted">{compactCount(count)}</span> : null}
            </button>
          );
        })}
      </div>
      {tab === "rules" ? <CustomerRuleReview onOpenClient={onOpenClient} /> : <Workbench key={tab} onOpenClient={onOpenClient} tab={tab} />}
    </section>
  );
}

/** Whether the queue column is shown on a wide screen; kept for the visit only. */
let queueColumnShown = true;

function Workbench({ tab, onOpenClient }: { tab: QueueTab; onOpenClient: (code: string) => void }) {
  const queue = useReviewQueue(tab);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [done, setDone] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [decided, setDecided] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [showQueue, setShowQueueState] = useState(queueColumnShown);
  const setShowQueue = (next: boolean) => { queueColumnShown = next; setShowQueueState(next); };
  const items = queue.state?.items ?? [];
  const index = items.findIndex((item) => item.id === queue.selectedId);
  const item = index >= 0 ? items[index]! : null;
  const choices = useMemo(() => item ? choicesOf(item) : null, [item]);
  const [familyOpen, setFamilyOpen] = useState(false);

  const select = (id: string) => { setQueueOpen(false); setFailure(null); setFamilyOpen(false); queue.setSelectedId(id); };
  const step = (by: number) => { const next = items[index + by]; if (next) select(next.id); };

  const decide = async (key: Choice["key"], family: CustomerFamilyDetails | null = null) => {
    // One decision at a time: a second press while the first is saving does nothing.
    if (!item || busyRef.current) return;
    if (key === "family" && !family) { setFamilyOpen(true); return; }
    busyRef.current = true; setBusy(true); setFailure(null); setDone(null);
    try {
      let text: string;
      if (key === "same" || key === "different") {
        const result = await decideCustomerReview(item.id, key === "same");
        text = RESULT_TEXT[result.result] ?? "Saved.";
      } else {
        // Migration 0571: recorded like a rule decision (undo under By rule, Recent decisions).
        const result = await decideCustomerRuleItems([item.id], key, null, family);
        if (!result.done) throw new Error("This case was already decided. The queue is being read again.");
        text = key === "family" ? "Saved as family. It shows on the customer's page." : "Saved as not a person.";
      }
      for (const code of [item.a.client_code, item.b?.client_code]) if (code) profiles.delete(code);
      invalidateSharedListFilters();
      queue.remove(item.id);
      setFamilyOpen(false);
      setDecided((value) => value + 1);
      setDone(`${pairName(item)}: ${text}`);
    } catch (reason) {
      // The answer did not arrive: read the queue again before anything else is decided.
      setFailure(`${errorMessage(reason)} The queue is being read again to check whether it was saved.`);
      await queue.load();
    } finally {
      busyRef.current = false; setBusy(false);
    }
  };

  const total = queue.state?.total ?? 0;
  const position = item ? `${(index + 1).toLocaleString("en-IN")} of ${items.length.toLocaleString("en-IN")}` : "";
  const queuePanel = queue.state ? (
    <>
      <QueueList items={items} onSelect={select} selectedId={queue.selectedId} tab={tab} />
      {queue.moreError ? <div className="p-2"><ErrorPanel message={queue.moreError} onRetry={() => void queue.more()} /></div> : null}
      {tab !== "possible" && items.length < total ? (
        <Button className="m-2 min-h-9" disabled={queue.loadingMore} onClick={() => void queue.more()} variant="secondary">{queue.loadingMore ? "Loading…" : "Show more"}</Button>
      ) : null}
    </>
  ) : null;
  const columnShown = showQueue && items.length > 0;

  return (
    <>
      <div className="-mx-4 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-task-border px-4 py-1.5 sm:-mx-6 sm:px-6">
        {queue.state && items.length ? (
          <>
            <Button className="min-h-9 px-3 text-[13px] lg:hidden" onClick={() => setQueueOpen(true)} variant="secondary"><ListChecks aria-hidden className="h-4 w-4" />Queue</Button>
            <Button aria-pressed={showQueue} className="hidden min-h-9 px-3 text-[13px] lg:inline-flex" onClick={() => setShowQueue(!showQueue)} variant="ghost">
              {showQueue ? <PanelLeftClose aria-hidden className="h-4 w-4" /> : <PanelLeftOpen aria-hidden className="h-4 w-4" />}{showQueue ? "Hide queue" : "Show queue"}
            </Button>
            <div className="flex items-center gap-0.5">
              <Button aria-label="Previous pair" className="min-h-9 px-2" disabled={index <= 0 || busy} onClick={() => step(-1)} variant="ghost"><ChevronLeft aria-hidden className="h-4 w-4" /></Button>
              <span aria-live="polite" className="min-w-16 text-center text-sm font-semibold tabular-nums text-task-text">{position}</span>
              <Button aria-label="Next pair" className="min-h-9 px-2" disabled={index >= items.length - 1 || busy} onClick={() => step(1)} variant="ghost"><ChevronRight aria-hidden className="h-4 w-4" /></Button>
            </div>
          </>
        ) : null}
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          {queue.state ? <span className="text-sm text-task-text"><span className="font-semibold">{total.toLocaleString("en-IN")} to decide</span>{decided ? <span className="text-task-text-muted"> · {decided} decided now</span> : null}</span> : <span className="text-sm text-task-text-muted">Reading the queue…</span>}
          {queue.state ? <span className="hidden text-xs text-task-text-muted sm:inline">Read {new Date(queue.state.loadedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</span> : null}
        </div>
        <span className="flex-1" />
        {item?.group === "joined" ? <Pill tone="neutral">Joined automatically</Pill> : null}
        <Button className="min-h-9 px-3 text-[13px]" disabled={queue.loading || busy} onClick={() => void queue.load()} variant="ghost"><RefreshCw aria-hidden className={cn("h-4 w-4", queue.loading && "animate-spin motion-reduce:animate-none")} />Refresh</Button>
      </div>
      {queue.error ? <div className="mt-3"><ErrorPanel message={queue.error} onRetry={() => void queue.load()} retrying={queue.loading} /></div> : null}
      {done ? <div className="mt-3"><Notice tone="success">{done}</Notice></div> : null}
      {failure ? <div className="mt-3"><Notice tone="danger">{failure}</Notice></div> : null}
      {!queue.state && queue.loading ? <SkeletonRows label="Loading the review" rows={6} /> : null}
      {queue.state && items.length === 0 ? <div className="py-6"><EmptyState title="Nothing to review.">{total > 0 ? "Press Show more or Refresh to read the next ones." : "New possible duplicates appear here as they are found."}</EmptyState>{tab !== "possible" && total > 0 ? <div className="pb-4 text-center"><Button onClick={() => void queue.more()} variant="secondary">Show more</Button></div> : null}</div> : null}

      {queue.state && items.length > 0 ? (
        <div className={cn("grid items-start", columnShown && "lg:grid-cols-[19rem_minmax(0,1fr)]")}>
          <aside aria-label="Queue" className={cn("-ml-4 hidden h-[calc(100dvh-4rem)] overflow-y-auto border-r border-task-border sm:-ml-6 lg:sticky lg:top-16", columnShown && "lg:block")}>{queuePanel}</aside>
          {item && choices ? (
            <article aria-label={pairName(item)} className={cn("min-w-0", columnShown && "lg:pl-6")}>
              <DecisionBar busy={busy} canSkip={index < items.length - 1} choices={choices} onDecide={(key) => void decide(key)} onSkip={() => step(1)} />
              {familyOpen ? (
                <FamilyPicker busy={busy} className="mt-3" key={item.id} of={item.a.name ?? item.a.client_code} onCancel={() => setFamilyOpen(false)}
                  onSave={(details) => void decide("family", details)} other={item.b?.name ?? item.otherName ?? "The other person"} />
              ) : null}
              <Evidence item={item} />
              <Comparison item={item} key={item.id} onPreview={setPreview} />
              <Disclosure className="mt-4" title="How these decisions work">
                <ul className="space-y-1 pb-2 text-sm text-task-text-muted">
                  {choices.map((choice) => <li key={choice.key}><span className="font-semibold text-task-text">{choice.label}:</span> {choice.means}</li>)}
                  <li>Records are never joined automatically (since 10 December 2026). A pair decided once is not asked again. Merging keeps every number, name, address, visit, remark and detail of both records; nothing written in the sheets is deleted, and a merge can be undone. "Family member" and "Not a person" can be undone under By rule, Recent decisions.</li>
                </ul>
              </Disclosure>
            </article>
          ) : null}
        </div>
      ) : null}

      {queueOpen ? <Drawer onClose={() => setQueueOpen(false)} title="Review queue">{queuePanel}</Drawer> : null}
      {preview ? <ProfilePreview code={preview.code} note={preview.note} onClose={() => setPreview(null)} onOpenClient={(code) => { setPreview(null); onOpenClient(code); }} /> : null}
    </>
  );
}
