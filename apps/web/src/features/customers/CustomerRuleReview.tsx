import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Columns2, ExternalLink, GitMerge, Link2, List, ListChecks, PanelLeftClose, PanelLeftOpen, RefreshCw, Sparkles, Undo2, X } from "@/components/icons";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CUSTOMER_REVIEW_DECISION_LABELS, CUSTOMER_REVIEW_RULE_INFO, customerTypeLabel, CUSTOMER_REVIEW_RULE_ORDER, DUP_AI_DAILY_LIMIT, dupAiCostEstimate, formatPhone,
  reviewBatchLabel, reviewRelationLabel, sameNameEvidenceFacts, type CustomerFamilyDetails, type CustomerRuleMergeItem,
  type CustomerReviewDecision, type CustomerReviewRule, type CustomerRuleReviewItem, type CustomerRuleReviewOverview, type CustomerRuleReviewSide,
} from "@jewelos/core";
import {
  askCustomerDupAi, decideCustomerRule, decideCustomerRuleItems, loadCustomerRuleItems, loadCustomerRuleMergeItems, loadCustomerRuleReview,
  mergeCustomerRulePairs, undoCustomerRuleBatch, unmergeCustomerRulePairs, type CustomerRuleAction,
} from "./api";
import { invalidateSharedListFilters, recallView, rememberView } from "./crmSession";
import { Drawer, EmptyState, ErrorPanel, Pill, SkeletonRows } from "./crmUi";
import { Comparison, ProfilePreview, profiles, type Item, type Preview } from "./reviewCompare";
import { FamilyPicker } from "./FamilyPicker";
import { formatDateTime } from "./format";
import { useBackLayer, useBackTab } from "@/lib/backStack";

const count = (value: number | undefined) => (value ?? 0).toLocaleString("en-IN");
const PAGE = 50;
const NOTHING_CHANGES = "Nothing is merged, separated or split: the decision is recorded and the case closes (a family decision also puts two records in one family). Every decision can be undone.";

/**
 * Review duplicates by rule (migration 0537): every case sorted into a rule
 * with a proposal; approve or reject one, several, or all of a rule at once.
 * Deciding never merges, separates or splits customers.
 */
export function CustomerRuleReview({ onOpenClient }: { onOpenClient: (code: string) => void }) {
  const [overview, setOverview] = useState<CustomerRuleReviewOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rule, setRule] = useState<CustomerReviewRule | null>(null);
  const [merging, setMerging] = useState<"ready" | "merged" | null>(null);
  const [toast, setToast] = useState<{ text: string; batch: string | null } | null>(null);

  const reload = useCallback(async () => {
    try { setOverview(await loadCustomerRuleReview()); setError(null); }
    catch (reason) { setError(errorMessage(reason)); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  // While cases are still being sorted into rules, the counts are read again every 30 seconds.
  useEffect(() => {
    if (!overview?.unsorted || rule) return;
    const timer = window.setInterval(() => void reload(), 30_000);
    return () => window.clearInterval(timer);
  }, [overview?.unsorted, reload, rule]);

  const decided = (text: string, batch: string | null) => { setToast({ text, batch }); invalidateSharedListFilters(); void reload(); };
  const undo = async (batch: string) => {
    try { const n = await undoCustomerRuleBatch(batch); setToast({ text: `Undone: ${count(n)} cases are open again.`, batch: null }); invalidateSharedListFilters(); void reload(); }
    catch (reason) { setToast({ text: errorMessage(reason), batch: null }); }
  };

  if (error && !overview) return <div className="mt-4"><ErrorPanel message={error} onRetry={() => void reload()} /></div>;
  if (!overview) return <SkeletonRows label="Loading the rules" rows={6} />;

  const toastBar = toast ? (
    <div aria-live="polite" className="sticky bottom-3 z-30 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-task-border bg-task-bg p-3 shadow-lg">
      <span className="text-sm text-task-text">{toast.text}</span>
      <span className="flex gap-2">
        {toast.batch ? <Button aria-label="Undo the last decision" className="min-h-9" onClick={() => void undo(toast.batch!)} variant="secondary"><Undo2 aria-hidden className="h-4 w-4" />Undo</Button> : null}
        <Button aria-label="Close" className="min-h-9 px-2" onClick={() => setToast(null)} variant="ghost"><X aria-hidden className="h-4 w-4" /></Button>
      </span>
    </div>
  ) : null;

  if (merging) {
    return (
      <>
        <MergeList counts={{ ready: overview.ready_to_merge ?? 0, merged: overview.merged ?? 0 }} initial={merging} onBack={() => { setMerging(null); void reload(); }}
          onChanged={(text) => { setToast({ text, batch: null }); invalidateSharedListFilters(); void reload(); }} onOpenClient={onOpenClient} />
        {toastBar}
      </>
    );
  }
  if (rule) {
    return (
      <>
        <RuleList ai={overview.ai ?? null} counts={overview.rules[rule]} onBack={() => { setRule(null); void reload(); }} onDecided={decided} onOpenClient={onOpenClient} rule={rule} />
        {toastBar}
      </>
    );
  }

  const open = CUSTOMER_REVIEW_RULE_ORDER.reduce((sum, key) => sum + (overview.rules[key]?.open ?? 0) + (overview.rules[key]?.rejected ?? 0), 0);
  const done = CUSTOMER_REVIEW_RULE_ORDER.reduce((sum, key) => sum + (overview.rules[key]?.decided ?? 0), 0);
  return (
    <div className="pt-4">
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1">
        <p className="text-sm text-task-text"><span className="font-semibold">{count(open)} cases to decide</span><span className="text-task-text-muted"> · {count(done)} decided</span></p>
        {overview.unsorted ? <Pill tone="warning">Sorting {count(overview.unsorted)} new cases into rules…</Pill> : null}
        <span className="flex-1" />
        <Button className="min-h-9" onClick={() => void reload()} variant="ghost"><RefreshCw aria-hidden className="h-4 w-4" />Refresh</Button>
      </div>
      <p className="mb-4 text-sm text-task-text-muted">{NOTHING_CHANGES}</p>
      {(["shared_phone", "same_name"] as const).map((list) => (
        <section className="mb-6" key={list}>
          <h2 className="mb-2 text-sm font-semibold text-task-text-muted">{list === "shared_phone" ? "One number, different names" : "Same name, different numbers"}</h2>
          <ul className="divide-y divide-task-border rounded-lg border border-task-border">
            {CUSTOMER_REVIEW_RULE_ORDER.filter((key) => CUSTOMER_REVIEW_RULE_INFO[key].list === list).map((key) => (
              <RuleCard counts={overview.rules[key]} key={key} onDecided={decided} onOpen={() => setRule(key)} rule={key} />
            ))}
          </ul>
        </section>
      ))}
      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold text-task-text-muted">Merge</h2>
        <div className="flex flex-col gap-2 rounded-lg border border-task-border px-3 py-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-task-text"><GitMerge aria-hidden className="h-4 w-4" />Confirmed same person, ready to merge</p>
            <p className="text-xs text-task-text-muted">Same-name pairs you confirmed as one person are still two records until you merge them here. Every number and name is kept, and each merge can be undone.</p>
            <p className="mt-1 text-xs text-task-text"><span className="font-semibold">{count(overview.ready_to_merge)}</span> ready · {count(overview.merged)} merged here</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button className="min-h-10" disabled={!overview.ready_to_merge} onClick={() => setMerging("ready")} variant="secondary">Review and merge</Button>
            <Button className="min-h-10" disabled={!overview.merged} onClick={() => setMerging("merged")} variant="ghost">Merged</Button>
          </div>
        </div>
        {overview.ai ? <p className="mt-2 text-xs text-task-text-muted">AI suggestions today: {count(overview.ai.used_today)} of {count(overview.ai.daily_limit)} cases. The AI runs only when someone presses Ask AI.</p> : null}
      </section>
      {overview.batches.length ? (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold text-task-text-muted">Recent decisions</h2>
          <ul className="divide-y divide-task-border rounded-lg border border-task-border">
            {overview.batches.map((batch) => (
              <li className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm" key={batch.id}>
                <span className={cn("min-w-0 flex-1", batch.undone_at && "text-task-text-muted line-through")}>{reviewBatchLabel(batch)}</span>
                <span className="text-xs text-task-text-muted">{batch.by ?? "—"}, {formatDateTime(batch.at)}</span>
                {batch.undone_at ? <Pill tone="muted">Undone</Pill> : <Button className="min-h-8 px-2 text-xs" onClick={() => void undo(batch.id)} variant="ghost"><Undo2 aria-hidden className="h-3.5 w-3.5" />Undo</Button>}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {toastBar}
    </div>
  );
}

function ProposalPill({ proposal }: { proposal: CustomerReviewDecision | null }) {
  return proposal
    ? <Pill tone={proposal === "different" ? "neutral" : "success"}>{CUSTOMER_REVIEW_DECISION_LABELS[proposal]}</Pill>
    : <Pill tone="muted">You decide</Pill>;
}

function RuleCard({ rule, counts, onOpen, onDecided }: {
  rule: CustomerReviewRule; counts: { open: number; rejected: number; decided: number } | undefined;
  onOpen: () => void; onDecided: (text: string, batch: string | null) => void;
}) {
  const info = CUSTOMER_REVIEW_RULE_INFO[rule];
  const [confirm, setConfirm] = useState<"approve" | "reject" | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const open = counts?.open ?? 0;
  const all = async (action: "approve" | "reject") => {
    setFailure(null); setProgress("Starting…");
    try {
      const result = await decideCustomerRule(rule, action, (done, remaining) => setProgress(`${count(done)} done, ${count(remaining)} left…`));
      setConfirm(null); setProgress(null);
      onDecided(`${action === "approve" ? "Approved" : "Rejected"} all ${count(result.done)} cases of ${rule}.`, result.batch);
    } catch (reason) { setFailure(errorMessage(reason)); setProgress(null); }
  };
  return (
    <li className="px-3 py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <button className="min-w-0 flex-1 text-left" onClick={onOpen} type="button">
          <span className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-task-muted px-1.5 text-xs font-bold text-task-text">{rule}</span>
            <span className="text-sm font-semibold text-task-text">{info.title}</span>
            <ProposalPill proposal={info.proposal} />
          </span>
          <span className="mt-0.5 block text-xs text-task-text-muted">{info.catches}</span>
          <span className="mt-1 block text-xs text-task-text">
            <span className="font-semibold">{count(open)}</span> to decide{counts?.rejected ? ` · ${count(counts.rejected)} rejected (decide yourself)` : ""} · {count(counts?.decided)} decided
          </span>
        </button>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button className="min-h-10" disabled={!open && !counts?.rejected} onClick={onOpen} variant="secondary">Review</Button>
          {info.proposal && open && !confirm ? <Button className="min-h-10" onClick={() => setConfirm("approve")}><Check aria-hidden className="h-4 w-4" />Approve all {count(open)}</Button> : null}
          {info.proposal && open && !confirm ? <Button className="min-h-10" onClick={() => setConfirm("reject")} variant="ghost">Reject all</Button> : null}
        </div>
      </div>
      {confirm ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-gold/50 bg-gold/5 p-2 text-sm">
          <span className="min-w-0 flex-1 text-task-text">
            {confirm === "approve" ? `Approve all ${count(open)}: each is recorded as "${CUSTOMER_REVIEW_DECISION_LABELS[info.proposal!]}".` : `Reject all ${count(open)}: they move to "Rejected" for you to decide.`} {NOTHING_CHANGES}
          </span>
          {progress ? <span className="text-xs font-semibold text-task-text">{progress}</span> : (
            <>
              <Button className="min-h-9" onClick={() => void all(confirm)} variant={confirm === "approve" ? "primary" : "danger"}>{confirm === "approve" ? "Approve all" : "Reject all"}</Button>
              <Button className="min-h-9" onClick={() => setConfirm(null)} variant="ghost">Cancel</Button>
            </>
          )}
        </div>
      ) : null}
      {failure ? <p className="mt-1 text-sm text-danger">{failure}</p> : null}
    </li>
  );
}

function RuleList({ rule, counts, ai, onBack, onDecided, onOpenClient }: {
  rule: CustomerReviewRule; counts: { open: number; rejected: number; decided: number } | undefined;
  ai: { used_today: number; daily_limit: number } | null;
  onBack: () => void; onDecided: (text: string, batch: string | null) => void; onOpenClient: (code: string) => void;
}) {
  // Back (browser, phone) returns to the list (lib/backStack).
  useBackLayer(onBack);
  const info = CUSTOMER_REVIEW_RULE_INFO[rule];
  // A rule without a proposal (N1) only has cases for a person to decide.
  const [view, setView] = useState<"open" | "rejected">(info.proposal || !counts?.rejected ? "open" : "rejected");
  // Each tab switch is one step: Back shows the previous tab (lib/backStack).
  const selectView = useBackTab<"open" | "rejected">("rule-proposals", view, setView, ["open", "rejected"]);
  const manual = view === "rejected" || !info.proposal;
  const [items, setItems] = useState<CustomerRuleReviewItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState(0);
  const request = useRef(0);
  const listRef = useRef<HTMLUListElement>(null);
  const [askAi, setAskAi] = useState(false);
  const [aiProgress, setAiProgress] = useState<string | null>(null);
  // Compare one by one (as the other tabs) or a list to decide many at once; remembered for the visit.
  const [layout, setLayoutState] = useState<"compare" | "list">(() => recallView<"compare" | "list">("rule-layout") ?? "compare");
  const setLayout = (next: "compare" | "list") => { rememberView("rule-layout", next); setLayoutState(next); };
  const [preview, setPreview] = useState<Preview | null>(null);

  const load = useCallback(async (offset: number, append: boolean) => {
    const mine = ++request.current;
    setLoading(true); setError(null);
    try {
      const page = await loadCustomerRuleItems(rule, view, offset, PAGE);
      if (mine !== request.current) return;
      setTotal(page.total);
      setItems((current) => append ? [...current, ...page.items.filter((item) => !current.some((existing) => existing.id === item.id))] : [...page.items]);
    } catch (reason) { if (mine === request.current) setError(errorMessage(reason)); }
    finally { if (mine === request.current) setLoading(false); }
  }, [rule, view]);
  useEffect(() => { setSelected(new Set()); setFocus(0); void load(0, false); }, [load]);

  // Migration 0571: "Family member" first asks how they are related; the cases waiting for that answer.
  const [familyFor, setFamilyFor] = useState<readonly string[] | null>(null);
  const act = async (ids: readonly string[], action: CustomerRuleAction, family: CustomerFamilyDetails | null = null) => {
    if (!ids.length || busy) return;
    if (action === "family" && !family) { setFamilyFor([...ids]); return; }
    setBusy(true); setError(null);
    try {
      let batch: string | null = null;
      let done = 0;
      for (let i = 0; i < ids.length; i += 1000) {
        const result = await decideCustomerRuleItems(ids.slice(i, i + 1000), action, batch, family);
        batch = result.batch; done += result.done;
      }
      for (const item of items) if (ids.includes(item.id)) for (const side of [item.a, item.b]) if (side) profiles.delete(side.client_code);
      const left = items.filter((item) => !ids.includes(item.id));
      setItems(left); setTotal((value) => Math.max(0, value - done)); setSelected(new Set()); setFamilyFor(null);
      setFocus((value) => Math.min(value, Math.max(0, left.length - 1)));
      const verb = action === "approve" ? "Approved" : action === "reject" ? "Rejected" : action === "accept_ai" ? "Accepted the AI's suggestion for" : `Decided "${CUSTOMER_REVIEW_DECISION_LABELS[action]}" for`;
      if (done === 0) { setError("Nothing was saved: these cases were already decided. Reading them again."); void load(0, false); return; }
      onDecided(`${verb} ${count(done)} ${done === 1 ? "case" : "cases"}.`, batch);
      // Keep the page full.
      if (left.length < PAGE / 2) void load(0, false);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  const ask = async (ids: readonly string[]) => {
    setError(null); setAiProgress("Asking…");
    try {
      const result = await askCustomerDupAi(ids, (done) => setAiProgress(`${count(done)} of ${count(ids.length)} asked…`));
      setAskAi(false); setAiProgress(null);
      onDecided(`The AI suggested an answer for ${count(result.suggested)} of ${count(result.asked)} cases. Nothing is decided until you accept.${result.stopped ? ` Stopped: ${result.stopped}` : ""}`, null);
      void load(0, false);
    } catch (reason) { setError(errorMessage(reason)); setAiProgress(null); }
  };
  const withAi = items.filter((item) => selected.has(item.id) && item.ai && item.ai.suggestion !== "unsure").map((item) => item.id);
  const leftToday = ai ? Math.max(0, ai.daily_limit - ai.used_today) : DUP_AI_DAILY_LIMIT;
  const allOnPage = items.length > 0 && items.every((item) => selected.has(item.id));
  const toggle = (id: string) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const chosen = [...selected];
  // Since 0571 "Family member" is a decision in both lists; "Not a person" only for a name on someone's number.
  const decisions: CustomerReviewDecision[] = info.list === "shared_phone" ? ["same", "different", "not_a_person", "family"] : ["same", "different", "family"];
  const familyItems = familyFor ? items.filter((item) => familyFor.includes(item.id)) : [];
  const familyPanel = familyFor && familyItems.length ? (
    <FamilyPicker busy={busy} className="mb-3" count={familyItems.length} key={familyFor.join(",")}
      of={familyItems[0]!.a.name ?? familyItems[0]!.a.client_code} onCancel={() => setFamilyFor(null)}
      onSave={(details) => void act(familyFor, "family", details)}
      other={familyItems[0]!.b ? familyItems[0]!.b.name ?? familyItems[0]!.b.client_code : familyItems[0]!.other_name ?? "The other person"} />
  ) : null;

  // Keyboard: J/K or arrows move, X or space ticks, A approves, R rejects, 1-4 decide by hand.
  const onKey = (event: KeyboardEvent<HTMLUListElement>) => {
    const item = items[focus];
    if (event.target instanceof HTMLInputElement && event.key !== " ") return;
    const key = event.key.toLowerCase();
    if (key === "j" || key === "arrowdown") { event.preventDefault(); setFocus((value) => Math.min(items.length - 1, value + 1)); }
    else if (key === "k" || key === "arrowup") { event.preventDefault(); setFocus((value) => Math.max(0, value - 1)); }
    else if (!item) return;
    else if (key === "x" || key === " ") { event.preventDefault(); toggle(item.id); }
    else if (key === "a" && !manual) { event.preventDefault(); void act([item.id], "approve"); }
    else if (key === "r" && !manual) { event.preventDefault(); void act([item.id], "reject"); }
    else if (manual && /^[1-4]$/.test(key) && decisions[Number(key) - 1]) { event.preventDefault(); void act([item.id], decisions[Number(key) - 1]!); }
  };
  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${focus}"]`);
    if (row && typeof row.scrollIntoView === "function") row.scrollIntoView({ block: "nearest" });
  }, [focus]);

  return (
    <div className="pt-3">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button className="min-h-9" onClick={onBack} variant="ghost"><ArrowLeft aria-hidden className="h-4 w-4" />All rules</Button>
        <span className="rounded bg-task-muted px-1.5 text-xs font-bold text-task-text">{rule}</span>
        <h2 className="text-base font-extrabold tracking-[-0.02em] text-task-text">{info.title}</h2>
        <ProposalPill proposal={info.proposal} />
      </div>
      <p className="mb-3 text-sm text-task-text-muted">{info.catches} {NOTHING_CHANGES}</p>
      {info.proposal ? (
        <div className="mb-3 inline-flex rounded-lg border border-task-border p-0.5" role="tablist">
          {(["open", "rejected"] as const).map((key) => (
            <button aria-selected={view === key} className={cn("min-h-9 rounded-md px-3 text-sm font-semibold", view === key ? "bg-task-muted text-task-text" : "text-task-text-muted hover:text-task-text")} key={key} onClick={() => selectView(key)} role="tab" type="button">
              {key === "open" ? `Suggestions (${count(counts?.open)})` : `Rejected, decide yourself (${count(counts?.rejected)})`}
            </button>
          ))}
        </div>
      ) : null}

      <div aria-label="How to review" className="mb-3 ml-0 inline-flex rounded-lg border border-task-border p-0.5 sm:ml-2" role="tablist">
        {([["compare", "Compare one by one", Columns2], ["list", "List, decide many", List]] as const).map(([key, label, Icon]) => (
          <button aria-selected={layout === key} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-sm font-semibold", layout === key ? "bg-task-muted text-task-text" : "text-task-text-muted hover:text-task-text")} key={key} onClick={() => setLayout(key)} role="tab" type="button">
            <Icon aria-hidden className="h-4 w-4" />{label}
          </button>
        ))}
      </div>

      {layout === "compare" ? (
        <>
          {error ? <div className="mb-2"><ErrorPanel message={error} onRetry={() => void load(0, false)} /></div> : null}
          {loading && !items.length ? <SkeletonRows label="Loading the cases" rows={6} /> : null}
          {!loading && !items.length && !error ? <EmptyState title="Nothing left here.">{view === "open" && counts?.rejected ? "Rejected suggestions are waiting under the other tab." : "Every case of this rule is decided."}</EmptyState> : null}
          {items.length ? (
            <RuleCompare busy={busy} decisions={decisions} familyPanel={familyPanel} focus={Math.min(focus, items.length - 1)} info={info} items={items} loading={loading}
              manual={manual} onAct={(id, action) => void act([id], action)} onFocus={(index) => { setFamilyFor(null); setFocus(index); }} onMore={() => void load(items.length, true)} onPreview={setPreview} rule={rule} total={total} />
          ) : null}
          {preview ? <ProfilePreview code={preview.code} note={preview.note} onClose={() => setPreview(null)} onOpenClient={(code) => { setPreview(null); onOpenClient(code); }} /> : null}
        </>
      ) : (
      <>
      <div className="sticky top-16 z-20 -mx-1 mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-task-border bg-task-bg px-2 py-2">
        <label className="flex min-h-9 items-center gap-2 px-1 text-sm text-task-text">
          <input aria-label="Tick every case on this page" checked={allOnPage} className="h-5 w-5" disabled={!items.length} onChange={(event) => setSelected(event.target.checked ? new Set(items.map((item) => item.id)) : new Set())} type="checkbox" />
          {selected.size ? `${count(selected.size)} ticked` : `Tick all ${items.length} shown`}
        </label>
        <span className="flex-1" />
        {selected.size ? (manual ? (
          <>
            {decisions.map((decision, index) => (
              <Button className="min-h-9" disabled={busy} key={decision} onClick={() => void act(chosen, decision)} variant={index === 0 ? "primary" : "secondary"}>{CUSTOMER_REVIEW_DECISION_LABELS[decision]} ({count(selected.size)})</Button>
            ))}
            {withAi.length ? <Button className="min-h-9" disabled={busy} onClick={() => void act(withAi, "accept_ai")} variant="secondary"><Check aria-hidden className="h-4 w-4" />Accept AI ({count(withAi.length)})</Button> : null}
            <Button className="min-h-9" disabled={busy || !!aiProgress} onClick={() => setAskAi(true)} variant="ghost"><Sparkles aria-hidden className="h-4 w-4" />Ask AI ({count(selected.size)})</Button>
          </>
        ) : (
          <>
            <Button className="min-h-9" disabled={busy} onClick={() => void act(chosen, "approve")}><Check aria-hidden className="h-4 w-4" />Approve {count(selected.size)}</Button>
            <Button className="min-h-9" disabled={busy} onClick={() => void act(chosen, "reject")} variant="danger"><X aria-hidden className="h-4 w-4" />Reject {count(selected.size)}</Button>
            <span className="text-xs text-task-text-muted">or decide:</span>
            {decisions.map((decision) => (
              <Button className="min-h-9 px-2 text-xs" disabled={busy} key={decision} onClick={() => void act(chosen, decision)} variant="ghost">{CUSTOMER_REVIEW_DECISION_LABELS[decision]}</Button>
            ))}
          </>
        )) : <span className="hidden text-xs text-task-text-muted sm:inline">Keys: J/K move · X tick · {manual ? "1–4 decide" : "A approve · R reject"}</span>}
      </div>

      {askAi && selected.size ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-gold/50 bg-gold/5 p-2 text-sm">
          <span className="min-w-0 flex-1 text-task-text">
            Ask the AI about {count(Math.min(selected.size, leftToday))} {selected.size === 1 ? "case" : "cases"}: about US${dupAiCostEstimate(Math.min(selected.size, leftToday)).toFixed(2)}. {count(leftToday)} of {count(ai?.daily_limit ?? DUP_AI_DAILY_LIMIT)} left today.
            {" "}Only names, how they relate, the sheet and city are sent: never numbers, codes or addresses. It only suggests; you accept or decide.
          </span>
          {aiProgress ? <span className="text-xs font-semibold text-task-text">{aiProgress}</span> : (
            <>
              <Button className="min-h-9" disabled={!leftToday} onClick={() => void ask(chosen.slice(0, leftToday))}><Sparkles aria-hidden className="h-4 w-4" />Ask AI</Button>
              <Button className="min-h-9" onClick={() => setAskAi(false)} variant="ghost">Cancel</Button>
            </>
          )}
        </div>
      ) : null}
      {familyPanel}
      {error ? <div className="mb-2"><ErrorPanel message={error} onRetry={() => void load(0, false)} /></div> : null}
      {loading && !items.length ? <SkeletonRows label="Loading the cases" rows={6} /> : null}
      {!loading && !items.length && !error ? <EmptyState title="Nothing left here.">{view === "open" && counts?.rejected ? "Rejected suggestions are waiting under the other tab." : "Every case of this rule is decided."}</EmptyState> : null}

      <ul aria-label={`Cases of ${rule}`} className="divide-y divide-task-border rounded-lg border border-task-border focus:outline-none focus-visible:ring-2 focus-visible:ring-gold" onKeyDown={onKey} ref={listRef} tabIndex={0}>
        {items.map((item, index) => (
          <li className={cn("flex gap-3 px-3 py-2.5", index === focus && "bg-gold/5", selected.has(item.id) && "bg-task-muted/50")} data-index={index} key={item.id} onClick={() => setFocus(index)}>
            <input aria-label="Tick this case" checked={selected.has(item.id)} className="mt-1 h-5 w-5 shrink-0" onChange={() => toggle(item.id)} type="checkbox" />
            <div className="min-w-0 flex-1">
              {item.kind === "shared_phone" ? <SharedPhoneCase item={item} onOpenClient={onOpenClient} /> : <SameNameCase item={item} onOpenClient={onOpenClient} />}
              {item.ai ? (
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="inline-flex items-center gap-1 rounded bg-gold/10 px-1.5 font-semibold text-task-text"><Sparkles aria-hidden className="h-3 w-3" />
                    AI: {item.ai.suggestion === "unsure" ? "Not sure" : CUSTOMER_REVIEW_DECISION_LABELS[item.ai.suggestion]}{item.ai.confidence === "low" ? " (low confidence)" : ""}</span>
                  {item.ai.reason ? <span className="text-task-text-muted">{item.ai.reason}</span> : null}
                  {manual && item.ai.suggestion !== "unsure" ? <button className="font-semibold text-gold-secondary hover:underline" disabled={busy} onClick={(event) => { event.stopPropagation(); void act([item.id], "accept_ai"); }} type="button">Accept</button> : null}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-col gap-1 sm:flex-row sm:items-start">
              {manual ? decisions.map((decision) => (
                <Button className="min-h-8 px-2 text-xs" disabled={busy} key={decision} onClick={(event) => { event.stopPropagation(); void act([item.id], decision); }} variant="secondary">{CUSTOMER_REVIEW_DECISION_LABELS[decision]}</Button>
              )) : (
                <>
                  <Button aria-label="Approve" className="min-h-9 px-2" disabled={busy} onClick={(event) => { event.stopPropagation(); void act([item.id], "approve"); }} title="Approve (A)" variant="secondary"><Check aria-hidden className="h-4 w-4 text-success" /></Button>
                  <Button aria-label="Reject" className="min-h-9 px-2" disabled={busy} onClick={(event) => { event.stopPropagation(); void act([item.id], "reject"); }} title="Reject (R)" variant="ghost"><X aria-hidden className="h-4 w-4 text-danger" /></Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {items.length < total ? (
        <div className="mt-3 flex items-center gap-3">
          <Button className="min-h-10" disabled={loading} onClick={() => void load(items.length, true)} variant="secondary">{loading ? "Loading…" : `Show ${Math.min(PAGE, total - items.length)} more`}</Button>
          <span className="text-xs text-task-text-muted">{count(items.length)} of {count(total)} shown</span>
        </div>
      ) : null}
      </>
      )}
      {busy ? <Notice tone="neutral">Saving…</Notice> : null}
    </div>
  );
}

/** A case of a rule as an item of the shared comparison (same layout as the other tabs). */
function ruleItem(item: CustomerRuleReviewItem): Item {
  const side = (s: CustomerRuleReviewSide) => ({
    client_code: s.client_code, name: s.name, other_names: s.other_names, phones: s.phones, franchise: s.franchise ?? null, segment: s.segment,
    city: s.city, first_source: s.first_source, first_origin: s.first_origin ?? null, first_seen_at: s.first_seen_at,
    last_contacted_at: s.last_contacted_at ?? null, interaction_count: s.interaction_count, sheet_rows: s.sheet_rows ?? 0, probable_buyer: s.probable_buyer ?? false,
  });
  return { id: item.id, tab: item.kind, group: "queue", note: null, a: side(item.a), b: item.b ? side(item.b) : null,
    otherName: item.other_name, otherNameRows: null, linking: null };
}

/** Whether the case list is shown beside the comparison on a wide screen; kept for the visit only. */
let ruleQueueShown = true;

/**
 * One case at a time, laid out like "Same name, different numbers" and "One number, different names": the cases
 * on the left, the decision on top, why the case is here, then both records side by side field by field.
 */
function RuleCompare({ rule, info, items, total, focus, onFocus, manual, decisions, busy, loading, onAct, onMore, onPreview, familyPanel }: {
  rule: CustomerReviewRule; info: (typeof CUSTOMER_REVIEW_RULE_INFO)[CustomerReviewRule]; items: readonly CustomerRuleReviewItem[]; total: number; familyPanel: ReactNode;
  focus: number; onFocus: (index: number) => void; manual: boolean; decisions: readonly CustomerReviewDecision[]; busy: boolean; loading: boolean;
  onAct: (id: string, action: CustomerRuleAction) => void; onMore: () => void; onPreview: (preview: Preview) => void;
}) {
  const [queueOpen, setQueueOpen] = useState(false);
  const [showQueue, setShowQueueState] = useState(ruleQueueShown);
  const setShowQueue = (next: boolean) => { ruleQueueShown = next; setShowQueueState(next); };
  const item = items[focus];
  if (!item) return null;
  const step = (by: number) => { const next = focus + by; if (next >= 0 && next < items.length) onFocus(next); else if (next >= items.length && items.length < total) onMore(); };
  const relation = reviewRelationLabel(item.evidence?.relation);
  const facts = item.kind === "same_name" ? sameNameEvidenceFacts(item.evidence) : [];
  const list = (
    <nav aria-label={`Cases of ${rule}`}>
      <ul>
        {items.map((entry, index) => (
          <li key={entry.id}>
            <button aria-current={index === focus ? "true" : undefined} className={cn("block w-full border-b border-l-[3px] border-b-task-border/60 px-4 py-2.5 text-left", index === focus ? "border-l-gold bg-gold/10" : "border-l-transparent hover:bg-task-muted")}
              onClick={() => { setQueueOpen(false); onFocus(index); }} type="button">
              <span className="block truncate text-[13px] font-semibold text-task-text">{entry.a.name ?? "Unnamed"} · {entry.b ? entry.b.name ?? "Unnamed" : entry.other_name ?? "Unnamed"}</span>
              <span className="block truncate text-xs tabular-nums text-task-text-muted">{entry.a.client_code}{entry.b ? ` · ${entry.b.client_code}` : " · other name"}{entry.ai ? " · AI suggested" : ""}</span>
            </button>
          </li>
        ))}
      </ul>
      {items.length < total ? <Button className="m-2 min-h-9" disabled={loading} onClick={onMore} variant="secondary">{loading ? "Loading…" : "Show more"}</Button> : null}
    </nav>
  );
  const decisionMeans = (decision: CustomerReviewDecision) => decision === "family" ? "Asks how they are related, then records it on the customer." : "Recorded as your decision; the case closes.";
  // A family suggestion is approved with its relation: it asks how they are related first.
  const choices: { action: CustomerRuleAction; label: string; means: string; primary: boolean }[] = manual
    ? decisions.map((decision, index) => ({ action: decision, label: CUSTOMER_REVIEW_DECISION_LABELS[decision], means: decisionMeans(decision), primary: index === 0 }))
    : [
        { action: info.proposal === "family" ? "family" : "approve", label: `Approve: ${CUSTOMER_REVIEW_DECISION_LABELS[info.proposal!]}`, means: info.proposal === "family" ? decisionMeans("family") : `Recorded as "${CUSTOMER_REVIEW_DECISION_LABELS[info.proposal!]}"; the case closes.`, primary: true },
        { action: "reject", label: "Reject", means: "Moves to \"Rejected, decide yourself\".", primary: false },
      ];
  // With a suggestion, the other answers sit in the same bar, one press away.
  if (!manual) for (const decision of decisions.filter((value) => value !== info.proposal)) {
    choices.push({ action: decision, label: CUSTOMER_REVIEW_DECISION_LABELS[decision], means: decisionMeans(decision), primary: false });
  }
  if (manual && item.ai && item.ai.suggestion !== "unsure") choices.push({ action: "accept_ai", label: `Accept AI: ${CUSTOMER_REVIEW_DECISION_LABELS[item.ai.suggestion]}`, means: "Records the AI's suggestion as the decision.", primary: false });
  const columnShown = showQueue;

  return (
    <div onKeyDown={(event) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      const key = event.key.toLowerCase();
      if (key === "j") { event.preventDefault(); step(1); }
      else if (key === "k") { event.preventDefault(); step(-1); }
      else if (!busy && !manual && key === "a") { event.preventDefault(); onAct(item.id, info.proposal === "family" ? "family" : "approve"); }
      else if (!busy && !manual && key === "r") { event.preventDefault(); onAct(item.id, "reject"); }
      else if (!busy && manual && /^[1-4]$/.test(key) && decisions[Number(key) - 1]) { event.preventDefault(); onAct(item.id, decisions[Number(key) - 1]!); }
    }} tabIndex={-1}>
      <div className="-mx-4 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-y border-task-border px-4 py-1.5 sm:-mx-6 sm:px-6">
        <Button className="min-h-9 px-3 text-[13px] lg:hidden" onClick={() => setQueueOpen(true)} variant="secondary"><ListChecks aria-hidden className="h-4 w-4" />Cases</Button>
        <Button aria-pressed={showQueue} className="hidden min-h-9 px-3 text-[13px] lg:inline-flex" onClick={() => setShowQueue(!showQueue)} variant="ghost">
          {showQueue ? <PanelLeftClose aria-hidden className="h-4 w-4" /> : <PanelLeftOpen aria-hidden className="h-4 w-4" />}{showQueue ? "Hide cases" : "Show cases"}
        </Button>
        <div className="flex items-center gap-0.5">
          <Button aria-label="Previous case" className="min-h-9 px-2" disabled={focus <= 0 || busy} onClick={() => step(-1)} variant="ghost"><ChevronLeft aria-hidden className="h-4 w-4" /></Button>
          <span aria-live="polite" className="min-w-16 text-center text-sm font-semibold tabular-nums text-task-text">{(focus + 1).toLocaleString("en-IN")} of {total.toLocaleString("en-IN")}</span>
          <Button aria-label="Next case" className="min-h-9 px-2" disabled={(focus >= items.length - 1 && items.length >= total) || busy} onClick={() => step(1)} variant="ghost"><ChevronRight aria-hidden className="h-4 w-4" /></Button>
        </div>
        <span className="flex-1" />
        <span className="hidden text-xs text-task-text-muted sm:inline">Keys: J/K move · {manual ? "1–4 decide" : "A approve · R reject"}</span>
      </div>

      <div className={cn("grid items-start", columnShown && "lg:grid-cols-[19rem_minmax(0,1fr)]")}>
        <aside aria-label="Cases" className={cn("-ml-4 hidden h-[calc(100dvh-4rem)] overflow-y-auto border-r border-task-border sm:-ml-6 lg:sticky lg:top-16", columnShown && "lg:block")}>{list}</aside>
        <article aria-label={`${item.a.client_code} and ${item.b?.client_code ?? item.other_name ?? ""}`} className={cn("min-w-0", columnShown && "lg:pl-6")}>
          <section aria-label="Decision" className={cn(
            "fixed bottom-[calc(4.5rem_+_env(safe-area-inset-bottom))] left-0 right-[5.25rem] z-30 rounded-tr-xl border-r border-t border-task-border bg-task-bg py-2 pl-4 pr-2 shadow-card",
            "md:sticky md:inset-x-auto md:bottom-auto md:right-auto md:top-16 md:z-20 md:flex md:min-h-[4.5rem] md:items-center md:gap-4 md:rounded-none md:border-b md:border-r-0 md:border-t-0 md:px-0 md:py-2 md:shadow-none",
          )}>
            <div className="hidden min-w-0 md:block">
              <h3 className="text-base font-extrabold tracking-[-0.02em] text-task-text">Your decision</h3>
              <p className="text-xs text-task-text-muted" role={busy ? "status" : undefined}>{busy ? "Saving…" : "Nothing is merged or separated; undo under Recent decisions."}</p>
            </div>
            <span className="hidden flex-1 md:block" />
            <div className="flex flex-wrap items-start gap-2 md:gap-3">
              {choices.map((choice) => (
                <div className={cn("min-w-0 flex-1 md:flex-none", choices.length > 3 ? "md:w-40" : "md:w-48")} key={choice.action}>
                  <Button className="min-h-11 w-full px-2 md:min-h-10" disabled={busy} onClick={() => onAct(item.id, choice.action)} variant={choice.primary ? "primary" : "secondary"}>{choice.label}</Button>
                  <p className="mt-0.5 hidden truncate text-xs text-task-text-muted md:block" title={choice.means}>{choice.means}</p>
                </div>
              ))}
              <Button aria-label="Skip for now" className="min-h-11 px-2 text-[13px] md:min-h-10 md:px-3" disabled={busy || (focus >= items.length - 1 && items.length >= total)} onClick={() => step(1)} variant="ghost">
                <span className="hidden md:inline">Skip for now</span><span className="md:hidden">Skip</span><ChevronRight aria-hidden className="h-4 w-4" />
              </Button>
            </div>
          </section>
          {familyPanel ? <div className="mt-3">{familyPanel}</div> : null}

          <section aria-label="Evidence" className="flex items-start gap-3 border-b border-task-border py-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-tint-gold text-tint-gold-ink"><Link2 aria-hidden className="h-4 w-4" /></span>
            <div className="min-w-0">
              <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-task-text">
                Why these two are here <span className="rounded bg-task-muted px-1.5 text-xs font-bold">{rule}</span> {info.title} <ProposalPill proposal={info.proposal} />
              </h3>
              <ul className="mt-0.5 space-y-0.5 text-sm text-task-text">
                <li>{info.catches}</li>
                {item.kind === "shared_phone" ? <li>"{item.other_name ?? "Unnamed"}" is written with {item.a.client_code}'s number{relation ? `; how the names differ: ${relation}` : ""}{item.other_name_source ? `; second name from ${item.other_name_source}` : ""}.</li> : null}
                {facts.length ? (
                  <li className="flex flex-wrap gap-1">{facts.map((fact) => (
                    <span className={cn("rounded px-1.5 text-xs font-semibold", fact.tone === "same" ? "bg-tint-green text-tint-green-ink" : "bg-tint-rose text-tint-rose-ink")} key={fact.label}>{fact.label}</span>
                  ))}</li>
                ) : null}
                {item.ai ? (
                  <li className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="inline-flex items-center gap-1 rounded bg-gold/10 px-1.5 font-semibold"><Sparkles aria-hidden className="h-3 w-3" />AI: {item.ai.suggestion === "unsure" ? "Not sure" : CUSTOMER_REVIEW_DECISION_LABELS[item.ai.suggestion]}{item.ai.confidence === "low" ? " (low confidence)" : ""}</span>
                    {item.ai.reason ? <span className="text-task-text-muted">{item.ai.reason}</span> : null}
                  </li>
                ) : null}
              </ul>
            </div>
          </section>
          <Comparison item={ruleItem(item)} key={item.id} onPreview={onPreview} />
        </article>
      </div>
      {queueOpen ? <Drawer onClose={() => setQueueOpen(false)} title={`Cases of ${rule}`}>{list}</Drawer> : null}
    </div>
  );
}

function Code({ side, onOpenClient }: { side: CustomerRuleReviewSide; onOpenClient: (code: string) => void }) {
  return (
    <button className="inline-flex items-center gap-1 text-xs font-semibold text-gold-secondary hover:underline" onClick={(event) => { event.stopPropagation(); onOpenClient(side.client_code); }} type="button">
      {side.client_code}<ExternalLink aria-hidden className="h-3 w-3" />
    </button>
  );
}

function SideFacts({ side }: { side: CustomerRuleReviewSide }) {
  const facts = [side.phones[0] ? formatPhone(side.phones[0]) : null, side.phones.length > 1 ? `+${side.phones.length - 1} numbers` : null,
    [side.city, side.pincode].filter(Boolean).join(" ") || null, side.segment ? customerTypeLabel(side.segment, side.probable_buyer) : null, side.first_source].filter(Boolean);
  return <span className="block truncate text-xs text-task-text-muted">{facts.join(" · ")}</span>;
}

function SharedPhoneCase({ item, onOpenClient }: { item: CustomerRuleReviewItem; onOpenClient: (code: string) => void }) {
  const relation = reviewRelationLabel(item.evidence?.relation);
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-semibold text-task-text">{item.a.name ?? "No name"}</span>
        <span className="text-task-text-muted">and</span>
        <span className="font-semibold text-task-text underline decoration-gold decoration-2 underline-offset-2">{item.other_name ?? "—"}</span>
        <Code onOpenClient={onOpenClient} side={item.a} />
      </p>
      <p className="text-xs text-task-text">{relation ? `How they differ: ${relation}` : null}{item.other_name_source ? ` · second name from ${item.other_name_source}` : ""}</p>
      <SideFacts side={item.a} />
    </div>
  );
}

function SameNameCase({ item, onOpenClient }: { item: CustomerRuleReviewItem; onOpenClient: (code: string) => void }) {
  const facts = sameNameEvidenceFacts(item.evidence);
  return (
    <div className="min-w-0">
      <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {[item.a, item.b].map((side, index) => side ? (
          <div className="min-w-0" key={`${side.client_code}-${index}`}>
            <p className="flex flex-wrap items-baseline gap-x-2 text-sm"><span className="truncate font-semibold text-task-text">{side.name ?? "No name"}</span><Code onOpenClient={onOpenClient} side={side} /></p>
            <SideFacts side={side} />
          </div>
        ) : null)}
      </div>
      <p className="mt-1 flex flex-wrap gap-1">
        {facts.length ? facts.map((fact) => (
          <span className={cn("rounded px-1.5 text-xs font-semibold", fact.tone === "same" ? "bg-tint-green text-tint-green-ink" : "bg-tint-rose text-tint-rose-ink")} key={fact.label}>{fact.label}</span>
        )) : <span className="text-xs text-task-text-muted">Nothing else in common</span>}
      </p>
    </div>
  );
}

function MergeList({ initial, counts, onBack, onChanged, onOpenClient }: {
  initial: "ready" | "merged"; counts: { ready: number; merged: number };
  onBack: () => void; onChanged: (text: string) => void; onOpenClient: (code: string) => void;
}) {
  // Back (browser, phone) returns to the list (lib/backStack).
  useBackLayer(onBack);
  const [view, setView] = useState<"ready" | "merged">(initial);
  // Each tab switch is one step: Back shows the previous tab (lib/backStack).
  const selectView = useBackTab<"ready" | "merged">("rule-merges", view, setView, ["ready", "merged"]);
  const [items, setItems] = useState<CustomerRuleMergeItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async (offset: number, append: boolean) => {
    const mine = ++request.current;
    setLoading(true); setError(null);
    try {
      const page = await loadCustomerRuleMergeItems(view, offset, PAGE);
      if (mine !== request.current) return;
      setTotal(page.total);
      setItems((current) => append ? [...current, ...page.items.filter((item) => !current.some((existing) => existing.id === item.id))] : [...page.items]);
    } catch (reason) { if (mine === request.current) setError(errorMessage(reason)); }
    finally { if (mine === request.current) setLoading(false); }
  }, [view]);
  // A new view starts empty, so a row of the old view is never acted on as the new one.
  useEffect(() => { setItems([]); setTotal(0); setSelected(new Set()); setConfirm(false); void load(0, false); }, [load]);

  const chosen = [...selected];
  const merge = async (ids: readonly string[]) => {
    setError(null); setProgress("Merging…");
    try {
      const n = await mergeCustomerRulePairs(ids, (done) => setProgress(`${count(done)} of ${count(ids.length)} merged…`));
      setProgress(null); setConfirm(false); setSelected(new Set());
      onChanged(`Merged ${count(n)} ${n === 1 ? "pair" : "pairs"}. Each can be undone under Merged.`);
      void load(0, false);
    } catch (reason) { setError(errorMessage(reason)); setProgress(null); }
  };
  const unmerge = async (ids: readonly string[]) => {
    setError(null); setProgress("Undoing…");
    try {
      const n = await unmergeCustomerRulePairs(ids);
      setProgress(null); setSelected(new Set());
      onChanged(`Undid ${count(n)} ${n === 1 ? "merge" : "merges"}: both records are back.`);
      void load(0, false);
    } catch (reason) { setError(errorMessage(reason)); setProgress(null); }
  };
  const toggle = (id: string) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const allOnPage = items.length > 0 && items.every((item) => selected.has(item.id));

  return (
    <div className="pt-3">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button className="min-h-9" onClick={onBack} variant="ghost"><ArrowLeft aria-hidden className="h-4 w-4" />All rules</Button>
        <h2 className="text-base font-extrabold tracking-[-0.02em] text-task-text">Merge confirmed same person</h2>
      </div>
      <p className="mb-3 text-sm text-task-text-muted">Merging joins the two records into one customer: the older record stays, every number, name, visit and answer is kept, and nothing written in the sheets is deleted. Each merge is recorded and can be undone exactly.</p>
      <div className="mb-3 inline-flex rounded-lg border border-task-border p-0.5" role="tablist">
        {(["ready", "merged"] as const).map((key) => (
          <button aria-selected={view === key} className={cn("min-h-9 rounded-md px-3 text-sm font-semibold", view === key ? "bg-task-muted text-task-text" : "text-task-text-muted hover:text-task-text")} key={key} onClick={() => selectView(key)} role="tab" type="button">
            {key === "ready" ? `Ready to merge (${count(counts.ready)})` : `Merged (${count(counts.merged)})`}
          </button>
        ))}
      </div>
      <div className="sticky top-16 z-20 -mx-1 mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-task-border bg-task-bg px-2 py-2">
        <label className="flex min-h-9 items-center gap-2 px-1 text-sm text-task-text">
          <input aria-label="Tick every pair on this page" checked={allOnPage} className="h-5 w-5" disabled={!items.length} onChange={(event) => setSelected(event.target.checked ? new Set(items.map((item) => item.id)) : new Set())} type="checkbox" />
          {selected.size ? `${count(selected.size)} ticked` : `Tick all ${items.length} shown`}
        </label>
        <span className="flex-1" />
        {selected.size && view === "ready" ? <Button className="min-h-9" disabled={!!progress} onClick={() => setConfirm(true)}><GitMerge aria-hidden className="h-4 w-4" />Merge {count(selected.size)}</Button> : null}
        {selected.size && view === "merged" ? <Button className="min-h-9" disabled={!!progress} onClick={() => void unmerge(chosen)} variant="secondary"><Undo2 aria-hidden className="h-4 w-4" />Undo {count(selected.size)} {selected.size === 1 ? "merge" : "merges"}</Button> : null}
        {progress ? <span className="text-xs font-semibold text-task-text">{progress}</span> : null}
      </div>
      {confirm && selected.size ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-gold/50 bg-gold/5 p-2 text-sm">
          <span className="min-w-0 flex-1 text-task-text">Merge {count(selected.size)} {selected.size === 1 ? "pair" : "pairs"} into one customer each? You can undo each merge under Merged.</span>
          <Button className="min-h-9" disabled={!!progress} onClick={() => void merge(chosen)}>Merge</Button>
          <Button className="min-h-9" disabled={!!progress} onClick={() => setConfirm(false)} variant="ghost">Cancel</Button>
        </div>
      ) : null}
      {error ? <div className="mb-2"><ErrorPanel message={error} onRetry={() => void load(0, false)} /></div> : null}
      {loading && !items.length ? <SkeletonRows label="Loading the pairs" rows={5} /> : null}
      {!loading && !items.length && !error ? <EmptyState title={view === "ready" ? "Nothing to merge." : "Nothing merged here yet."}>{view === "ready" ? "Confirm same-name pairs as the same person under the rules first." : "Pairs you merge appear here, each with Undo."}</EmptyState> : null}
      <ul aria-label={view === "ready" ? "Pairs ready to merge" : "Merged pairs"} className="divide-y divide-task-border rounded-lg border border-task-border">
        {items.map((item) => (
          <li className="flex gap-3 px-3 py-2.5" key={item.id}>
            <input aria-label="Tick this pair" checked={selected.has(item.id)} className="mt-1 h-5 w-5 shrink-0" onChange={() => toggle(item.id)} type="checkbox" />
            <div className="min-w-0 flex-1">
              {view === "ready" && item.b ? (
                <>
                  <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                    {[item.a, item.b].map((side) => (
                      <div className="min-w-0" key={side.client_code}>
                        <p className="flex flex-wrap items-baseline gap-x-2 text-sm"><span className="truncate font-semibold text-task-text">{side.name ?? "No name"}</span><Code onOpenClient={onOpenClient} side={side} /></p>
                        <SideFacts side={side} />
                      </div>
                    ))}
                  </div>
                  <p className="mt-1 flex flex-wrap gap-1 text-xs text-task-text-muted">
                    {item.rule ? <span className="rounded bg-task-muted px-1.5 font-bold text-task-text">{item.rule}</span> : null}
                    <span>Confirmed {item.decided_via === "ai" ? "from the AI's suggestion" : item.decided_via === "manual" ? "by hand" : "by rule"}</span>
                    {sameNameEvidenceFacts(item.evidence ?? null).map((fact) => <span className={cn("rounded px-1.5 font-semibold", fact.tone === "same" ? "bg-tint-green text-tint-green-ink" : "bg-tint-rose text-tint-rose-ink")} key={fact.label}>{fact.label}</span>)}
                  </p>
                </>
              ) : (
                <>
                  <p className="flex flex-wrap items-baseline gap-x-2 text-sm"><span className="font-semibold text-task-text">{item.a.name ?? "No name"}</span><Code onOpenClient={onOpenClient} side={item.a} />
                    {item.merged_code ? <span className="text-xs text-task-text-muted">{item.merged_code} joined into it</span> : null}</p>
                  <p className="text-xs text-task-text-muted">Merged {item.merged_at ? formatDateTime(item.merged_at) : ""}{item.can_undo === false ? " · already undone elsewhere" : ""}</p>
                </>
              )}
            </div>
            {view === "ready"
              ? <Button className="min-h-9 shrink-0 px-2 text-xs" disabled={!!progress} onClick={() => { setSelected(new Set([item.id])); setConfirm(true); }} variant="secondary"><GitMerge aria-hidden className="h-4 w-4" />Merge</Button>
              : <Button className="min-h-9 shrink-0 px-2 text-xs" disabled={!!progress} onClick={() => void unmerge([item.id])} variant="ghost"><Undo2 aria-hidden className="h-4 w-4" />Undo</Button>}
          </li>
        ))}
      </ul>
      {items.length < total ? (
        <div className="mt-3"><Button className="min-h-10" disabled={loading} onClick={() => void load(items.length, true)} variant="secondary">{loading ? "Loading…" : `Show ${Math.min(PAGE, total - items.length)} more`}</Button></div>
      ) : null}
    </div>
  );
}
