import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, History, ListChecks, RefreshCw } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatPhone } from "@jewelos/core";
import {
  decideCustomerReview, loadCustomerClientPage, loadCustomerReviewList, loadCustomerReviewQueue,
  type CustomerClientPage, type CustomerReviewItem, type CustomerReviewQueueItem, type CustomerReviewQueueKind, type CustomerReviewSide,
} from "./api";
import { invalidateSharedListFilters, recallView, rememberView } from "./crmSession";
import { onCrmSessionReset } from "./crmSessionReset";
import { CrmPageHeader, Disclosure, Drawer, EmptyState, ErrorPanel, Pill, Segmented, SkeletonRows } from "./crmUi";
import { formatDate } from "./format";
import { InfoRow, Tags } from "./parts";
import { clientText, PROFILE_GROUPS, profileFact, summaryFacts } from "./profileModel";

const RESULT_TEXT: Record<string, string> = {
  merged: "Merged into one customer.",
  kept_separate: "Kept as two customers.",
  kept_joined: "Kept as one customer.",
  separated: "Separated into two customers.",
  kept_names: "Kept as one customer with both names.",
  split: "Split off as its own customer in the same family.",
};

type ReviewTab = "possible" | CustomerReviewQueueKind;
const TABS: readonly Readonly<{ key: ReviewTab; label: string; help: string }>[] = [
  { key: "possible", label: "Possibly same person", help: "Two records whose numbers appeared together on a sheet row, and records joined automatically because they shared an old name." },
  { key: "same_name", label: "Same name, different numbers", help: "Two records with the same full name and their own numbers. A pair decided once is not asked again." },
  { key: "shared_phone", label: "One number, different names", help: "One number that was written down with another person's name. The other name is not a separate customer unless you split it off." },
];

/** One item of any of the three queues, with what the screen needs to show and decide it. */
type Item = Readonly<{
  id: string; tab: ReviewTab; group: "joined" | "possible" | "queue"; note: string | null;
  a: CustomerReviewSide; b: CustomerReviewSide | null; otherName: string | null; otherNameRows: number | null;
  linking: CustomerReviewItem["linking_rows"];
}>;
const fromList = (item: CustomerReviewItem): Item => ({ id: item.id, tab: "possible", group: item.kind, note: item.note, a: item.a, b: item.b, otherName: null, otherNameRows: null, linking: item.linking_rows });
const fromQueue = (item: CustomerReviewQueueItem): Item => ({ id: item.id, tab: item.kind, group: "queue", note: item.note, a: item.a, b: item.b, otherName: item.other_name, otherNameRows: item.other_name_rows, linking: null });
const pairName = (item: Item) => item.b ? `${item.a.client_code} and ${item.b.client_code}` : `${item.a.client_code} and ${item.otherName ?? ""}`;

/** The two decisions of each kind, worded as the server carries them out (migrations 0438, 0453). */
function decisionsOf(item: Item): { same: string; different: string; sameMeans: string; differentMeans: string } {
  if (item.group === "joined") return {
    same: "Same person", different: "Different people",
    sameMeans: "Keeps them joined as one customer.",
    differentMeans: `Separates ${item.b?.client_code ?? "the joined record"} into its own customer again; the two are never joined again.`,
  };
  if (item.tab === "possible") return {
    same: "Same person", different: "Different people",
    sameMeans: "Merges the two records into one customer; both numbers and names are kept.",
    differentMeans: "Keeps them apart for good; the pair is never flagged or joined again.",
  };
  if (item.tab === "same_name") return {
    same: "Merge", different: "Keep separate",
    sameMeans: "One person with a new number: joins them into one customer and keeps both numbers.",
    differentMeans: "Different people with the same name: keeps them apart. The pair is not asked again.",
  };
  return {
    same: "Same person (keep name)", different: "Different people (split off)",
    sameMeans: `Keeps "${item.otherName ?? "the other name"}" as another name of ${item.a.client_code}.`,
    differentMeans: `Makes "${item.otherName ?? "the other name"}" its own customer in the same family, with the ${item.otherNameRows ?? 0} sheet row${item.otherNameRows === 1 ? "" : "s"} written under it; the number stays with ${item.a.client_code}.`,
  };
}

/* ---------------------------------------------------------------------------
 * Queue state, per kind. Kept in memory for this person's session (never
 * stored) so that coming back from a customer finds the same pair selected,
 * without asking the server again unless the queue is old or refreshed.
 * ------------------------------------------------------------------------- */
type QueueState = { items: Item[]; total: number; loadedAt: number; selectedId: string | null };
const FRESH_MS = 5 * 60_000;
const queues = new Map<ReviewTab, QueueState>();
const profiles = new Map<string, CustomerClientPage>();
onCrmSessionReset(() => { queues.clear(); profiles.clear(); });

function useReviewQueue(tab: ReviewTab) {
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

/* ---------------------------------------------------------------------------
 * The comparison: one row per fact, Record A and Record B side by side.
 * ------------------------------------------------------------------------- */
type SideKind = "active" | "historical" | "alternate";
type Cell = Readonly<{ text: string | null; note?: string }>;
type Row = Readonly<{ key: string; label: string; group: string; a: Cell; b: Cell; key_field?: boolean }>;
type Match = "same" | "different" | "missing" | "unavailable";

const norm = (value: string | null) => (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
function matchOf(row: Row): Match {
  if (row.a.note || row.b.note) return "unavailable";
  if (!row.a.text && !row.b.text) return "missing";
  if (!row.a.text || !row.b.text) return "missing";
  return norm(row.a.text) === norm(row.b.text) ? "same" : "different";
}
const MATCH_TEXT: Record<Match, string> = { same: "Same", different: "Differs", missing: "Missing", unavailable: "—" };
const MATCH_CLASS: Record<Match, string> = { same: "text-success", different: "text-gold-secondary", missing: "text-task-text-muted", unavailable: "text-task-text-muted" };

function sideRows(item: Item, kindB: SideKind, pageA: CustomerClientPage | null, pageB: CustomerClientPage | null): Row[] {
  const a = item.a; const b = item.b;
  const alt = (text: string | null): Cell => kindB === "alternate" ? { text: null, note: "Not a separate record" } : { text };
  const cell = (side: CustomerReviewSide | null, value: (side: CustomerReviewSide) => string | null): Cell => side ? { text: value(side) } : { text: null, note: "Not a separate record" };
  const rows: Row[] = [
    { key: "name", group: "Identity", label: "Name", key_field: true, a: { text: a.name }, b: kindB === "alternate" ? { text: item.otherName } : { text: b?.name ?? null } },
    { key: "code", group: "Identity", label: "Client ID", key_field: true, a: { text: a.client_code }, b: kindB === "alternate" ? { text: null, note: "No client ID: an other name on the same number" } : { text: b?.client_code ?? null } },
    { key: "other_names", group: "Identity", label: "Other names", a: { text: a.other_names.join(", ") || null }, b: cell(b, (side) => side.other_names.join(", ") || null) },
    { key: "phones", group: "Contact", label: "Numbers", key_field: true, a: { text: a.phones.map((phone) => formatPhone(phone)).join(", ") || null },
      b: kindB === "alternate" ? { text: a.phones.map((phone) => formatPhone(phone)).join(", ") || null } : cell(b, (side) => side.phones.map((phone) => formatPhone(phone)).join(", ") || null) },
    { key: "segment", group: "Classification", label: "Type", a: { text: a.segment === "buyer" ? "Client" : a.segment ? "Lead" : null }, b: cell(b, (side) => side.segment === "buyer" ? "Client" : side.segment ? "Lead" : null) },
    { key: "city", group: "Location", label: "City", key_field: true, a: { text: a.city }, b: cell(b, (side) => side.city) },
    { key: "franchise", group: "Location", label: "Franchise", a: { text: a.franchise }, b: cell(b, (side) => side.franchise) },
    { key: "first_source", group: "Source", label: "First source", a: { text: a.first_origin ?? a.first_source }, b: cell(b, (side) => side.first_origin ?? side.first_source) },
    { key: "first_seen", group: "Source", label: "First seen", a: { text: a.first_seen_at ? formatDate(a.first_seen_at) : null }, b: cell(b, (side) => side.first_seen_at ? formatDate(side.first_seen_at) : null) },
    { key: "last_contact", group: "Interactions", label: "Last contact", a: { text: a.last_contacted_at ? formatDate(a.last_contacted_at) : null }, b: cell(b, (side) => side.last_contacted_at ? formatDate(side.last_contacted_at) : null) },
    { key: "contacts", group: "Interactions", label: "Contacts", a: { text: a.interaction_count === null ? null : String(a.interaction_count) }, b: cell(b, (side) => side.interaction_count === null ? null : String(side.interaction_count)) },
    { key: "sheet_rows", group: "Source", label: "Sheet rows", a: { text: String(a.sheet_rows) },
      b: kindB === "alternate" ? { text: item.otherNameRows === null ? null : `${item.otherNameRows} written with this name` } : cell(b, (side) => String(side.sheet_rows)) },
  ];
  // Fuller details, read only for the active records of the selected pair.
  const fullA = pageA ? summaryFacts(pageA) : null;
  const fullB = pageB ? summaryFacts(pageB) : null;
  const detail = (group: string, key: string, label: string, key_field = false): Row => ({
    key, group, label, key_field,
    a: fullA ? { text: fullA[key] ?? null } : { text: null, note: "Loading…" },
    b: kindB !== "active" ? alt(null) : fullB ? { text: fullB[key] ?? null } : { text: null, note: "Loading…" },
  });
  rows.push(
    detail("Contact", "other_phones", "Other phones"), detail("Contact", "email", "Email", true),
    detail("Personal", "dob", "Date of birth", true), detail("Personal", "anniversary", "Anniversary"), detail("Personal", "gender", "Gender"),
    detail("Personal", "occupation", "Occupation"), detail("Personal", "community", "Community"),
    detail("Address", "address", "Address", true), detail("Address", "locality", "Locality / area"), detail("Address", "state", "State"), detail("Address", "pincode", "Pincode"),
    detail("Classification", "stage", "Stage"), detail("Classification", "ticket_size", "Ticket size"),
    detail("Purchases and visits", "first_purchase", "First purchase (billing)"), detail("Purchases and visits", "last_purchase", "Last purchase (billing)"),
    detail("Purchases and visits", "store", "Store"), detail("Purchases and visits", "salesperson", "Salesperson"),
    detail("Family", "family", "Family ID"), detail("Family", "referred_by", "Referred by"),
    detail("Source", "acquisition_source", "How they found us"), detail("Source", "sheets", "Sheets"),
  );
  return rows;
}

const GROUP_ORDER = ["Identity", "Contact", "Personal", "Address", "Location", "Classification", "Purchases and visits", "Interactions", "Family", "Source"];

/** A quick look at an active customer without leaving the review. */
function ProfilePreview({ code, onClose, onOpenClient }: { code: string; onClose: () => void; onOpenClient: (code: string) => void }) {
  const [page, setPage] = useState<CustomerClientPage | null>(() => profiles.get(code) ?? null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (profiles.has(code)) return;
    let current = true;
    loadCustomerClientPage(code).then((value) => { profiles.set(code, value); if (current) setPage(value); }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [code]);
  return (
    <Drawer description="The review stays as it is behind this panel." footer={<>
      <Button onClick={onClose} variant="ghost">Back to the comparison</Button>
      <Button onClick={() => onOpenClient(code)}><ExternalLink aria-hidden className="h-4 w-4" />Open full profile</Button>
    </>} onClose={onClose} title={page ? clientText(page, "primary_name") ?? code : code} width="lg">
      {error ? <ErrorPanel message={error} /> : !page ? <SkeletonRows label="Loading customer" rows={6} /> : (
        <div className="space-y-3">
          <Tags keys={page.tags} segment={clientText(page, "segment")} />
          <dl>
            <InfoRow label="Client ID">{code}</InfoRow>
            {page.phones.map((item) => <InfoRow key={item.phone} label={item.kind === "primary" ? "Mobile" : item.kind === "billing" ? "Billing phone" : "Other phone"}>{formatPhone(item.phone)}</InfoRow>)}
            {page.names.length > 1 ? <InfoRow label="Also known as">{page.names.map((item) => item.name).filter((name) => name !== clientText(page, "primary_name")).join(", ")}</InfoRow> : null}
          </dl>
          {PROFILE_GROUPS.slice(0, 3).map((group) => {
            const facts = group.fields.map((field) => profileFact(page, field)).filter((fact) => fact.value);
            return facts.length ? (
              <section key={group.id}>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-task-text-muted">{group.title}</h3>
                <dl>{facts.map((fact) => <InfoRow earlier={fact.earlier} key={fact.key} label={fact.label}>{fact.value}</InfoRow>)}</dl>
              </section>
            ) : null;
          })}
          <p className="text-xs text-task-text-muted">Every detail, the Timeline and follow-ups are on the full profile; Back from there returns to this pair.</p>
        </div>
      )}
    </Drawer>
  );
}

function SideHeader({ label, side, kind, onPreview, survivor, otherName }: {
  label: string; side: CustomerReviewSide | null; kind: SideKind; onPreview: ((code: string) => void) | null; survivor: string | null; otherName?: string | null;
}) {
  return (
    <div className="min-w-0 px-2 py-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-task-text-muted">{label}</p>
      <p className="truncate text-sm font-semibold text-task-text">{kind === "alternate" ? otherName ?? "Unnamed" : side?.name ?? "Unnamed"}</p>
      {kind === "active" && side ? (
        <p className="flex flex-wrap items-center gap-x-2 text-xs">
          <span className="text-task-text-muted">{side.client_code}</span>
          {onPreview ? <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={() => onPreview(side.client_code)} type="button">View profile</button> : null}
        </p>
      ) : kind === "historical" && side ? (
        <p className="text-xs text-task-text-muted">
          <Pill className="mr-1 h-5" tone="warning"><History aria-hidden className="h-3 w-3" />Historical</Pill>
          {side.client_code}, merged into {survivor}
          {onPreview && survivor ? <> · <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={() => onPreview(survivor)} type="button">View {survivor}</button></> : null}
        </p>
      ) : (
        <p className="text-xs text-task-text-muted"><Pill className="mr-1 h-5" tone="neutral">Other name</Pill>on the same number, not a separate record</p>
      )}
    </div>
  );
}

function Comparison({ item, onPreview }: { item: Item; onPreview: (code: string) => void }) {
  const kindB: SideKind = !item.b ? "alternate" : item.group === "joined" ? "historical" : "active";
  const [mode, setMode] = useState<"all" | "differences" | "key">(() => recallView<"all" | "differences" | "key">("review-mode") ?? "all");
  const [pageA, setPageA] = useState<CustomerClientPage | null>(() => profiles.get(item.a.client_code) ?? null);
  const [pageB, setPageB] = useState<CustomerClientPage | null>(() => item.b && kindB === "active" ? profiles.get(item.b.client_code) ?? null : null);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Full profiles only for this pair's active records, after a short pause (quick next-next skips them).
  useEffect(() => {
    let current = true;
    const codes = [item.a.client_code, ...(item.b && kindB === "active" ? [item.b.client_code] : [])];
    const timer = window.setTimeout(() => {
      for (const [index, code] of codes.entries()) {
        const hit = profiles.get(code);
        if (hit) { (index === 0 ? setPageA : setPageB)(hit); continue; }
        loadCustomerClientPage(code)
          .then((value) => { profiles.set(code, value); if (profiles.size > 12) profiles.delete(profiles.keys().next().value!); if (current) (index === 0 ? setPageA : setPageB)(value); })
          .catch((reason: unknown) => { if (current) setDetailError(errorMessage(reason)); });
      }
    }, 250);
    return () => { current = false; window.clearTimeout(timer); };
  }, [item.a.client_code, item.b, kindB]);

  const rows = sideRows(item, kindB, pageA, pageB);
  const visible = rows.filter((row) => mode === "all" || (mode === "key" ? row.key_field : matchOf(row) === "different" || matchOf(row) === "missing"));
  const groups = GROUP_ORDER.map((group) => ({ group, rows: visible.filter((row) => row.group === group) })).filter((entry) => entry.rows.length);
  const differing = rows.filter((row) => matchOf(row) === "different").length;
  const survivor = kindB === "historical" ? item.a.client_code : null;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Segmented label="Fields to compare" onChange={(next) => { rememberView("review-mode", next); setMode(next); }} options={[
          { value: "all", label: "All fields" }, { value: "differences", label: "Differences", count: differing }, { value: "key", label: "Key fields" },
        ]} value={mode} />
        {kindB === "historical" ? <span className="text-xs text-task-text-muted">Record B is a snapshot from when it was joined; it is no longer an active customer.</span> : null}
      </div>
      {detailError ? <div className="mb-2"><Notice tone="danger">Fuller details could not be read: {detailError}. The fields from the review itself are shown.</Notice></div> : null}
      <div className="overflow-hidden rounded-xl border border-task-border">
        <div className="sticky top-[calc(3.5rem_+_env(safe-area-inset-top))] z-10 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] border-b border-task-border bg-task-muted sm:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)_4.5rem] md:top-16">
          <span className="hidden px-2 py-2 text-xs font-semibold text-task-text-muted sm:block">Field</span>
          <SideHeader kind="active" label="Record A" onPreview={onPreview} side={item.a} survivor={null} />
          <SideHeader kind={kindB} label="Record B" onPreview={kindB === "alternate" ? null : onPreview} otherName={item.otherName} side={item.b} survivor={survivor} />
          <span className="hidden px-2 py-2 text-right text-xs font-semibold text-task-text-muted sm:block">Match</span>
        </div>
        {groups.length === 0 ? <EmptyState title={mode === "differences" ? "No differences in these fields." : "No fields to show."} /> : groups.map(({ group, rows: list }) => (
          <section aria-label={group} key={group}>
            <h3 className="border-b border-task-border bg-task-bg px-2 pt-2 text-[11px] font-semibold uppercase tracking-wide text-task-text-muted">{group}</h3>
            <dl>
              {list.map((row) => {
                const match = matchOf(row);
                return (
                  <div className={cn("grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 border-b border-task-border/70 bg-task-bg px-2 py-1.5 last:border-b-0 sm:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)_4.5rem]", match === "different" && "bg-gold/5")} key={row.key}>
                    <dt className="col-span-2 text-xs text-task-text-muted sm:col-span-1 sm:text-[13px]">
                      {row.label}<span className={cn("ml-2 text-[11px] font-semibold sm:hidden", MATCH_CLASS[match])}>{MATCH_TEXT[match]}</span>
                    </dt>
                    {[row.a, row.b].map((value, index) => (
                      <dd className="min-w-0 break-words text-sm text-task-text" key={index}>
                        {value.note ? <span className="text-xs italic text-task-text-muted">{value.note}</span> : value.text ?? <span aria-label="Not recorded" className="text-task-text-muted">—</span>}
                      </dd>
                    ))}
                    <dd className={cn("hidden text-right text-xs font-semibold sm:block", MATCH_CLASS[match])}>{MATCH_TEXT[match]}</dd>
                  </div>
                );
              })}
            </dl>
          </section>
        ))}
      </div>
      <p className="mt-1 text-xs text-task-text-muted">Matching values are evidence, not proof that two records are one person.</p>
    </div>
  );
}

function Evidence({ item }: { item: Item }) {
  const rows = item.linking ?? [];
  const parts: ReactNode[] = [];
  if (item.group === "joined") parts.push(<li key="joined">Joined automatically because the two shared an old name. {item.note ? `(${item.note})` : ""}</li>);
  if (rows.length) parts.push(<li key="rows">Linked by {rows.length === 1 ? "1 sheet row" : `${rows.length} sheet rows`}: {rows.map((row) => `${row.source}${row.sheet_row ? ` row ${row.sheet_row}` : ""}`).join(", ")}</li>);
  if (item.tab === "shared_phone") parts.push(<li key="other">"{item.otherName ?? "Unnamed"}" is written on {item.otherNameRows === 1 ? "1 sheet row" : `${item.otherNameRows ?? 0} sheet rows`} with this number.</li>);
  if (item.tab === "same_name") parts.push(<li key="same">Both records have the same full name and numbers of their own.</li>);
  if (item.note && item.group !== "joined") parts.push(<li key="note">{item.note}</li>);
  return parts.length ? (
    <section className="mt-3 rounded-xl border border-task-border bg-task-bg px-3 py-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-task-text-muted">Evidence</h3>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[13px] text-task-text">{parts}</ul>
    </section>
  ) : null;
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
          <h3 className="sticky top-0 bg-task-muted px-3 py-1.5 text-xs font-semibold text-task-text-muted">{section.title} ({section.list.length})</h3>
          <ul>
            {section.list.map((item) => {
              if (shown >= limit) return null;
              shown += 1;
              const active = item.id === selectedId;
              return (
                <li key={item.id}>
                  <button aria-current={active ? "true" : undefined} className={cn("block w-full border-b border-task-border/70 px-3 py-2 text-left", active ? "bg-gold/10" : "hover:bg-task-muted")} onClick={() => onSelect(item.id)} type="button">
                    <span className="block truncate text-[13px] font-semibold text-task-text">{item.a.name ?? "Unnamed"}{item.b ? ` · ${item.b.name ?? "Unnamed"}` : ` · ${item.otherName ?? "Unnamed"}`}</span>
                    <span className="block truncate text-xs text-task-text-muted">{item.a.client_code}{item.b ? ` · ${item.b.client_code}` : " · other name"}</span>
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
  const [tab, setTabState] = useState<ReviewTab>(() => recallView<ReviewTab>("review-tab") ?? "possible");
  const setTab = (next: ReviewTab) => { rememberView("review-tab", next); setTabState(next); };
  const current = TABS.find((item) => item.key === tab)!;
  return (
    <section className="w-full">
      <CrmPageHeader meta={current.help} title="Review duplicates" />
      <div aria-label="Kinds of duplicates" className="scroll-x no-scrollbar mb-3 flex gap-1" role="tablist">
        {TABS.map((item) => (
          <button aria-selected={tab === item.key} className={cn("min-h-10 shrink-0 rounded-md px-3 text-[13px] font-semibold", tab === item.key ? "bg-task-text text-task-bg" : "text-task-text-muted hover:bg-task-muted hover:text-task-text")} key={item.key} onClick={() => setTab(item.key)} role="tab" type="button">
            {item.label}
          </button>
        ))}
      </div>
      <Workbench key={tab} onOpenClient={onOpenClient} tab={tab} />
    </section>
  );
}

function Workbench({ tab, onOpenClient }: { tab: ReviewTab; onOpenClient: (code: string) => void }) {
  const queue = useReviewQueue(tab);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [done, setDone] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [decided, setDecided] = useState(0);
  const [preview, setPreview] = useState<string | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const items = queue.state?.items ?? [];
  const index = items.findIndex((item) => item.id === queue.selectedId);
  const item = index >= 0 ? items[index]! : null;
  const decisions = useMemo(() => item ? decisionsOf(item) : null, [item]);

  const select = (id: string) => { setQueueOpen(false); setFailure(null); queue.setSelectedId(id); };
  const step = (by: number) => { const next = items[index + by]; if (next) select(next.id); };

  const decide = async (same: boolean) => {
    // One decision at a time: a second press while the first is saving does nothing.
    if (!item || busyRef.current) return;
    busyRef.current = true; setBusy(true); setFailure(null); setDone(null);
    try {
      const result = await decideCustomerReview(item.id, same);
      for (const code of [item.a.client_code, item.b?.client_code]) if (code) profiles.delete(code);
      invalidateSharedListFilters();
      queue.remove(item.id);
      setDecided((value) => value + 1);
      setDone(`${pairName(item)}: ${RESULT_TEXT[result.result] ?? "Saved."}`);
    } catch (reason) {
      // The answer did not arrive: read the queue again before anything else is decided.
      setFailure(`${errorMessage(reason)} The queue is being read again to check whether it was saved.`);
      await queue.load();
    } finally {
      busyRef.current = false; setBusy(false);
    }
  };

  const total = queue.state?.total ?? 0;
  const position = item ? `${(index + 1).toLocaleString("en-IN")} of ${items.length.toLocaleString("en-IN")}${total > items.length ? ` loaded (${total.toLocaleString("en-IN")} waiting)` : ""}` : "";
  const queuePanel = queue.state ? (
    <>
      <QueueList items={items} onSelect={select} selectedId={queue.selectedId} tab={tab} />
      {queue.moreError ? <div className="p-2"><ErrorPanel message={queue.moreError} onRetry={() => void queue.more()} /></div> : null}
      {tab !== "possible" && items.length < total ? (
        <Button className="m-2 min-h-9" disabled={queue.loadingMore} onClick={() => void queue.more()} variant="secondary">{queue.loadingMore ? "Loading…" : "Show more"}</Button>
      ) : null}
    </>
  ) : null;

  return (
    <>
      <div className="mb-2 flex min-h-9 flex-wrap items-center gap-2 text-[13px]">
        {queue.state ? <span className="font-medium text-task-text">{total.toLocaleString("en-IN")} to decide{decided ? `, ${decided} decided now` : ""}</span> : null}
        {queue.state ? <span className="text-xs text-task-text-muted">Read {new Date(queue.state.loadedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</span> : null}
        <Button className="min-h-8 px-2 text-xs" disabled={queue.loading || busy} onClick={() => void queue.load()} variant="ghost"><RefreshCw aria-hidden className={cn("h-3.5 w-3.5", queue.loading && "animate-spin motion-reduce:animate-none")} />Refresh</Button>
      </div>
      {queue.error ? <div className="mb-3"><ErrorPanel message={queue.error} onRetry={() => void queue.load()} retrying={queue.loading} /></div> : null}
      {done ? <div className="mb-3"><Notice tone="success">{done}</Notice></div> : null}
      {failure ? <div className="mb-3"><Notice tone="danger">{failure}</Notice></div> : null}
      {!queue.state && queue.loading ? <div className="overflow-hidden rounded-xl border border-task-border bg-task-bg"><SkeletonRows label="Loading the review" rows={6} /></div> : null}
      {queue.state && items.length === 0 ? <div className="rounded-xl border border-task-border bg-task-bg"><EmptyState title="Nothing to review.">{total > 0 ? "Press Show more or Refresh to read the next ones." : "New possible duplicates appear here as they are found."}</EmptyState>{tab !== "possible" && total > 0 ? <div className="pb-4 text-center"><Button onClick={() => void queue.more()} variant="secondary">Show more</Button></div> : null}</div> : null}

      {queue.state && items.length > 0 ? (
        <div className="grid items-start gap-3 xl:grid-cols-[17rem_minmax(0,1fr)]">
          <aside className="hidden max-h-[calc(100dvh-10rem)] overflow-y-auto rounded-xl border border-task-border bg-task-bg xl:sticky xl:top-20 xl:block">{queuePanel}</aside>
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Button aria-label="Previous pair" className="min-h-9 px-2" disabled={index <= 0 || busy} onClick={() => step(-1)} variant="secondary"><ChevronLeft aria-hidden className="h-4 w-4" /></Button>
              <span aria-live="polite" className="text-[13px] tabular-nums text-task-text">{position}</span>
              <Button aria-label="Next pair" className="min-h-9 px-2" disabled={index >= items.length - 1 || busy} onClick={() => step(1)} variant="secondary"><ChevronRight aria-hidden className="h-4 w-4" /></Button>
              <Button className="min-h-9 px-3 xl:hidden" onClick={() => setQueueOpen(true)} variant="ghost"><ListChecks aria-hidden className="h-4 w-4" />Queue</Button>
            </div>
            {item && decisions ? (
              <article aria-label={pairName(item)} className="rounded-xl border border-task-border bg-task-bg p-2 sm:p-3">
                {item.group === "joined" ? <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-task-text-muted">Joined automatically</p> : null}
                <Comparison item={item} key={item.id} onPreview={setPreview} />
                <Evidence item={item} />
                <div className="sticky bottom-[calc(4rem_+_env(safe-area-inset-bottom))] z-10 mt-3 rounded-xl border border-task-border bg-task-bg/95 p-2 shadow-card backdrop-blur md:bottom-2">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="min-w-0">
                      <Button className="w-full" disabled={busy} onClick={() => void decide(false)} variant="secondary">{decisions.different}</Button>
                      <p className="mt-1 text-xs text-task-text-muted">{decisions.differentMeans}</p>
                    </div>
                    <div className="min-w-0">
                      <Button className="w-full" disabled={busy} onClick={() => void decide(true)}>{decisions.same}</Button>
                      <p className="mt-1 text-xs text-task-text-muted">{decisions.sameMeans}</p>
                    </div>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    {busy ? <span className="text-xs text-task-text-muted" role="status">Saving…</span> : <span />}
                    <Button className="min-h-8 px-2 text-xs" disabled={busy || index >= items.length - 1} onClick={() => step(1)} variant="ghost">Skip for now</Button>
                  </div>
                </div>
              </article>
            ) : null}
          </div>
        </div>
      ) : null}

      {queueOpen ? <Drawer onClose={() => setQueueOpen(false)} title="Review queue">{queuePanel}</Drawer> : null}
      {preview ? <ProfilePreview code={preview} onClose={() => setPreview(null)} onOpenClient={(code) => { setPreview(null); onOpenClient(code); }} /> : null}
      <Disclosure className="mt-4" title="How these decisions work">
        <p className="pb-2 text-[13px] text-task-text-muted">
          Records are joined automatically only when their main names are the same and their numbers appear together on at least 2 sheet rows. A pair decided once is not asked again.
          Merging keeps every number and name; nothing written in the sheets is deleted. A decision takes effect at once; this page has no undo.
        </p>
      </Disclosure>
    </>
  );
}
