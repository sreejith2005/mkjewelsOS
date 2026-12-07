import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ArrowRight, Check, ChevronLeft, ChevronRight, Pause, Search, Sparkles, Undo2, X } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  applyCustomerStdRuleFix, applyCustomerStdRuleFixes, decideCustomerStd, editCustomerStdAi, endCustomerStdRule, loadCustomerStdAiProgress, loadCustomerStdBoard, loadCustomerStdBoardKeys,
  reviewCustomerStdAi, reviewCustomerStdDraft, setCustomerStdAi, setCustomerStdRulesAuto,
  type CustomerStdAiProgress, type CustomerStdBoard as Board, type CustomerStdBoardFilter, type CustomerStdBoardItem,
  type CustomerStdBoardKey, type CustomerStdDecision, type CustomerStdOverview,
} from "./api";
import { providerAdvice, workerNotice } from "./CustomerStdAiPanel";

type Can = CustomerStdOverview["can"];
/** Draws the value picker for a row: (the row's field, what to do with the person's choice). */
export type StdPicker = (target: { field: string; field_policy: string; field_domain: string | null }, onDecide: (decision: CustomerStdDecision) => void) => ReactNode;

const n = (value: number | undefined | null) => (value ?? 0).toLocaleString("en-IN");
const PAGE = 50;
/** Suggestions are approved 25 at a time and rule fixes 100 at a time, within the request time limit. */
const AI_GROUP = 25;
const RULE_GROUP = 25;
type Approvable = Pick<CustomerStdBoardKey, "field" | "input_key" | "status" | "draft_id" | "by">;
const canApprove = (item: Approvable) => item.status === "rule_ready" || (item.status === "check" && Boolean(item.draft_id));
/** Once a minute, and not while the tab is hidden (0490: the database was getting too many requests). */
const POLL_MS = 60_000;

const STATUS_TEXT: Record<CustomerStdBoardItem["status"], string> = {
  done: "Done", rule_ready: "Rule fix ready", check: "Needs you", ai: "Left for the AI", waiting: "Rules looking",
};
const BY_TEXT: Record<string, string> = { rule: "Rule", ai: "AI", person: "You", list: "List" };
const FILTERS: readonly { key: CustomerStdBoardFilter; label: string }[] = [
  { key: "todo", label: "To do" }, { key: "check", label: "Needs you" }, { key: "rule_ready", label: "Rule fixes ready" },
  { key: "ai", label: "Left for the AI" }, { key: "done", label: "Done" }, { key: "all", label: "All" },
];

/**
 * Clean up data, one page (owner 2026-12-02, migration 0488): three steps
 * over one table. Step 1, rules fix what they can (free); step 2, the AI tries
 * what is left, only when someone starts it; step 3, a person decides the
 * rest. Every spelling of every field is a row with what it means, who fixed
 * it and what is left to do; decide or undo in the row.
 */
export function CustomerStdBoard({ can, picker, onChanged }: { can: Can; picker: StdPicker; onChanged: () => void }) {
  const [filter, setFilter] = useState<CustomerStdBoardFilter>("todo");
  const [field, setField] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [board, setBoard] = useState<Board | null>(null);
  const [rulesOn, setRulesOn] = useState<boolean | null>(null);
  const [ai, setAi] = useState<CustomerStdAiProgress | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Map<string, Approvable>>(new Map());

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(typed); setOffset(0); }, 300);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const load = useCallback(async () => {
    try {
      const [nextBoard, progress] = await Promise.all([loadCustomerStdBoard(filter, field, search, offset), loadCustomerStdAiProgress(null)]);
      setBoard(nextBoard); setRulesOn(nextBoard.rules_auto ?? false); setAi(progress); setError(null);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }, [filter, field, search, offset]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => { setChosen(new Map()); }, [filter, field, search, offset]);

  /** Runs one action, then reloads the table. */
  const act = async (label: string, run: () => Promise<unknown>, done: string) => {
    setBusy(label); setError(null); setNotice(null);
    try { await run(); setNotice(done); setOpen(null); } catch (reason) { setError(errorMessage(reason)); } finally { setBusy(null); await load(); onChanged(); }
  };
  const key = (item: Approvable) => `${item.field}:${item.input_key}`;
  /** Approve or reject many rows: rule fixes 100 at a time, suggestions 25 at a time, with progress. */
  const many = async (items: readonly Approvable[], approve: boolean) => {
    const rules = approve ? items.filter((item) => item.status === "rule_ready") : [];
    const ai = items.filter((item) => item.status === "check" && item.draft_id && item.by !== "person");
    const people = items.filter((item) => item.status === "check" && item.draft_id && item.by === "person");
    const total = rules.length + ai.length + people.length;
    if (!total) return;
    let done = 0; let skipped = 0; let finished = false;
    await act(`${approve ? "Approving" : "Rejecting"} ${n(total)}…`, async () => {
      for (let start = 0; start < rules.length; start += RULE_GROUP) {
        setBusy(`Applying rule fixes ${n(Math.min(start + RULE_GROUP, rules.length))} of ${n(rules.length)}…`);
        const result = await applyCustomerStdRuleFixes(rules.slice(start, start + RULE_GROUP));
        done += result.done; skipped += result.skipped;
      }
      for (let start = 0; start < ai.length; start += AI_GROUP) {
        setBusy(`${approve ? "Approving" : "Rejecting"} suggestions ${n(Math.min(start + AI_GROUP, ai.length))} of ${n(ai.length)}…`);
        const result = await reviewCustomerStdAi(ai.slice(start, start + AI_GROUP).map((item) => item.draft_id!), approve);
        done += result.done; skipped += result.skipped;
      }
      for (const item of people) { await reviewCustomerStdDraft(item.draft_id!, approve); done += 1; }
      finished = true;
    }, "");
    if (finished) setNotice(`${approve ? "Approved" : "Rejected"} ${n(done)}.${approve && done ? " Customers update in the next few minutes." : ""}${skipped ? ` ${n(skipped)} could not be done.` : ""}`);
    setChosen(new Map());
  };
  const approveAllShown = async () => {
    setBusy("Finding every row shown…");
    try { await many(await loadCustomerStdBoardKeys(filter, field, search), true); } catch (reason) { setError(errorMessage(reason)); setBusy(null); }
  };
  const toggle = (item: Approvable) => setChosen((current) => {
    const next = new Map(current);
    if (next.has(key(item))) next.delete(key(item)); else next.set(key(item), item);
    return next;
  });
  const pageApprovable = (board?.items ?? []).filter(canApprove);
  const allOnPage = pageApprovable.length > 0 && pageApprovable.every((item) => chosen.has(key(item)));
  const c = board?.counts ?? {};
  const needsYou = Object.entries(ai?.providers ?? {}).map(([provider, state]) => ({ provider, ...providerAdvice(provider, state) })).filter((item) => item.needsYou);
  const aiStatus = !ai ? "" : ai.enabled ? (ai.waiting ? "Running. It stops by itself when done." : "Finishing…")
    : ai.finished_at ? "Finished. Off until you start it again." : ai.paused_at ? "Paused." : "Off.";
  // Rules first (owner 2026-12-02): the AI can be asked only once the rules have looked at everything and their fixes are applied.
  const rulesFirst = (c.waiting ?? 0) > 0 ? `First the rules: ${n(c.waiting)} spellings are still being looked at.`
    : (c.rule_ready ?? 0) > 0 && !rulesOn ? `First apply the ${n(c.rule_ready)} rule fixes (step 1).` : null;

  return (
    <section aria-label="Clean up" className="space-y-3">
      <ol className="grid gap-2 md:grid-cols-3">
        <Step number={1} title="Rules fix what they can (free)" line={`${n(c.rule_ready)} rule fixes ready · ${n(board?.done_by.rule)} applied${c.waiting ? ` · ${n(c.waiting)} still being looked at` : " · rules have looked at everything"}`}>
          {can.approve && rulesOn !== null ? (
            rulesOn
              ? <p className="text-sm text-task-text-muted">On: rule fixes apply by themselves. <button className="underline" disabled={Boolean(busy)} onClick={() => void act("Stopping…", () => setCustomerStdRulesAuto(false), "Rule fixes now wait for you.")} type="button">Stop</button></p>
              : <Button disabled={Boolean(busy) || !c.rule_ready} onClick={() => void act("Applying…", () => setCustomerStdRulesAuto(true), "Rule fixes are being applied. Customers update in a few minutes.")}><Check aria-hidden className="h-4 w-4" />Apply all {n(c.rule_ready)} rule fixes</Button>
          ) : null}
        </Step>
        <Step number={2} title="Then the AI tries what rules could not" line={`${n(c.ai)} left for the AI${aiStatus ? ` · ${aiStatus}` : ""}`}>
          {can.approve && ai ? (
            ai.enabled
              ? <Button disabled={Boolean(busy)} onClick={() => void act("Pausing…", () => setCustomerStdAi(false), "Paused.")} variant="secondary"><Pause aria-hidden className="h-4 w-4" />Pause the AI</Button>
              : <Button disabled={Boolean(busy) || !c.ai || Boolean(rulesFirst)} onClick={() => void act("Starting…", () => setCustomerStdAi(true), "Started. Only what the rules could not do goes to the AI.")} variant="secondary"><Sparkles aria-hidden className="h-4 w-4" />Ask the AI for these {n(c.ai)}</Button>
          ) : null}
          {rulesFirst && !ai?.enabled ? <p className="mt-1 text-xs text-task-text-muted">{rulesFirst}</p> : null}
          {board?.done_by.ai ? <p className="mt-1 text-xs text-task-text-muted">{n(board.done_by.ai)} earlier AI decisions are in force (most made before the rules existed); undo any in the table.</p> : null}
          {ai?.usage ? <p className="mt-1 text-xs text-task-text-muted">Used today: {n(ai.usage.today_batches)} batches · {n(ai.usage.today_tokens)} tokens; this month: {n(ai.usage.month_tokens)} tokens</p> : null}
          {/* A provider problem is from the last run; while the AI is off it is only a note (it is checked again when the AI is asked). */}
          {needsYou.map((item) => ai?.enabled
            ? <div className="mt-1" key={item.provider}><Notice tone="danger">{item.text}</Notice></div>
            : <p className="mt-1 text-xs text-task-text-muted" key={item.provider}>Last run: {item.text.replace(/, then press Resume\.$/, ".")} If you have added it since, it is checked again when you ask the AI.</p>)}
          {ai && !needsYou.length && workerNotice(ai) ? <div className="mt-1"><Notice tone="danger">{workerNotice(ai)}</Notice></div> : null}
        </Step>
        <Step number={3} title="You decide the rest" line={`${n(c.check)} need you · ${n(board?.done_by.person)} decided by you`}>
          <Button disabled={!c.check} onClick={() => { setFilter("check"); setOffset(0); }} variant="secondary">Show the {n(c.check)} that need you</Button>
        </Step>
      </ol>

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((item) => {
          const count = item.key === "todo" ? (c.rule_ready ?? 0) + (c.check ?? 0) + (c.ai ?? 0) + (c.waiting ?? 0)
            : item.key === "all" ? Object.values(c).reduce((sum, value) => sum + (value ?? 0), 0) : c[item.key] ?? 0;
          return (
            <button aria-pressed={filter === item.key} className={chip(filter === item.key)} key={item.key} onClick={() => { setFilter(item.key); setOffset(0); }} type="button">
              {item.label} ({n(count)})
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <select aria-label="Field" className="field sm:max-w-[14rem]" onChange={(event) => { setField(event.target.value || null); setOffset(0); }} value={field ?? ""}>
          <option value="">All fields</option>
          {(board?.fields ?? []).map((item) => <option key={item.field} value={item.field}>{item.label}{item.todo ? ` (${n(item.todo)} to do)` : ""}</option>)}
        </select>
        <label className="flex min-h-10 min-w-0 items-center gap-2 rounded-lg border border-task-border px-3 sm:max-w-xs sm:flex-1">
          <Search aria-hidden className="h-4 w-4 text-task-text-muted" />
          <input aria-label="Find a spelling" className="min-w-0 flex-1 bg-transparent text-sm text-task-text outline-none" onChange={(event) => setTyped(event.target.value)} placeholder="Find a spelling" value={typed} />
        </label>
      </div>
      {can.approve && board?.approvable ? (
        <div className="sticky top-[calc(3.5rem_+_env(safe-area-inset-top))] z-10 grid grid-cols-2 items-center gap-2 rounded-lg border border-task-border bg-task-bg p-2 sm:flex sm:flex-wrap md:top-16">
          <label className="col-span-2 flex min-h-9 items-center gap-2 px-1 text-sm text-task-text">
            <input aria-label="Choose every row on this page" checked={allOnPage} className="h-4 w-4" disabled={!pageApprovable.length || Boolean(busy)}
              onChange={() => setChosen(allOnPage ? new Map() : new Map(pageApprovable.map((item) => [key(item), item])))} type="checkbox" />
            {chosen.size ? `${n(chosen.size)} chosen` : "Choose"}
          </label>
          <Button className="px-3" disabled={!chosen.size || Boolean(busy)} onClick={() => void many([...chosen.values()], true)}><Check aria-hidden className="h-4 w-4" />Approve chosen</Button>
          <Button className="px-3" disabled={!chosen.size || Boolean(busy)} onClick={() => void many([...chosen.values()], false)} variant="secondary"><X aria-hidden className="h-4 w-4" />Reject chosen</Button>
          <span className="hidden flex-1 sm:block" />
          <Button className="col-span-2 px-3" disabled={Boolean(busy)} onClick={() => void approveAllShown()} variant="secondary"><Check aria-hidden className="h-4 w-4" />Approve all {n(board.approvable)} shown</Button>
        </div>
      ) : null}
      {busy ? <p aria-live="polite" className="text-sm text-task-text">{busy}</p> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {notice ? <Notice tone="success">{notice}</Notice> : null}

      {!board && !error ? <p className="text-center text-sm text-task-text-muted">Loading…</p> : null}
      {board && !board.items.length ? <p className="text-center text-sm text-task-text-muted">Nothing here.</p> : null}
      {board?.items.length ? (
        <div className="overflow-hidden rounded-lg border border-task-border">
          <div className="hidden grid-cols-[1.5rem_8rem_minmax(0,1fr)_1rem_minmax(0,1.2fr)_5rem_4rem_8rem_auto] gap-3 border-b border-task-border bg-task-border/30 px-3 py-2 text-xs font-semibold text-task-text-muted lg:grid">
            <span /><span>Field</span><span>Before (as written)</span><span /><span>After (corrected to)</span><span className="text-right">Customers</span><span>By</span><span>Status</span><span>Action</span>
          </div>
          <ul>
            {board.items.map((item) => (
              <li className="border-b border-task-border px-3 py-2 last:border-b-0" key={key(item)}>
                <div className="grid grid-cols-1 gap-1 lg:grid-cols-[1.5rem_8rem_minmax(0,1fr)_1rem_minmax(0,1.2fr)_5rem_4rem_8rem_auto] lg:items-center lg:gap-3">
                  {can.approve && canApprove(item)
                    ? <input aria-label={`Choose ${item.input_key}`} checked={chosen.has(key(item))} className="h-4 w-4" disabled={Boolean(busy)} onChange={() => toggle(item)} type="checkbox" />
                    : <span className="hidden lg:block" />}
                  <span className="text-xs font-semibold uppercase tracking-wide text-task-text-muted lg:text-sm lg:normal-case lg:tracking-normal">{item.field_label}</span>
                  <span className="break-words text-sm font-semibold text-task-text"><span className="text-xs font-normal text-task-text-muted lg:hidden">Before: </span>"{item.written ?? item.input_key}"</span>
                  <ArrowRight aria-hidden className="hidden h-4 w-4 text-task-text-muted lg:block" />
                  <span className="min-w-0 text-sm text-task-text"><span className="text-xs text-task-text-muted lg:hidden">After: </span>{item.means ?? (item.status === "done" ? "As written" : "Not decided yet")}{item.note ? <span className="block text-xs text-task-text-muted">{item.note}</span> : null}</span>
                  <span className="text-xs text-task-text-muted lg:text-right lg:text-sm lg:text-task-text">{n(item.customers)}<span className="lg:hidden"> customers</span></span>
                  <span className="text-sm text-task-text-muted">{item.by ? BY_TEXT[item.by] ?? item.by : "—"}</span>
                  <span className={cn("w-fit rounded-full px-2 py-0.5 text-xs font-semibold", item.status === "check" ? "bg-danger/15 text-danger" : item.status === "done" ? "bg-gold/20 text-task-text" : "bg-task-border text-task-text-muted")}>{STATUS_TEXT[item.status]}</span>
                  <Actions busy={Boolean(busy)} can={can} item={item} onOpen={() => setOpen((current) => current === key(item) ? null : key(item))} open={open === key(item)}
                    run={(label, fn, done) => void act(label, fn, done)} />
                </div>
                {open === key(item) ? (
                  <div className="mt-2 rounded-lg border border-task-border p-2">
                    <p className="mb-1 text-xs text-task-text-muted">Say what "{item.written ?? item.input_key}" means: pick a value, or type a new one and add it.</p>
                    {picker(item, (decision) => void act("Saving…", () => item.draft_id && item.by === "ai" ? editCustomerStdAi(item.draft_id, decision) : decideCustomerStd(item.field, item.input_key, decision, null),
                      "Saved. Customers update in the next few minutes."))}
                    <div className="mt-2 flex flex-wrap gap-1">
                      {item.options?.map((option) => (
                        <Button className="px-3" disabled={Boolean(busy)} key={option.code} onClick={() => void act("Saving…", () => decideCustomerStd(item.field, item.input_key, { map: option.code }, null), "Saved.")} variant="secondary">
                          It's {option.path ?? option.label}
                        </Button>
                      ))}
                      {(["missing", "invalid", "ambiguous"] as const).map((status) => (
                        <Button className="px-3" disabled={Boolean(busy)} key={status} onClick={() => void act("Saving…", () => decideCustomerStd(item.field, item.input_key, { status }, null), "Saved.")} variant="ghost">
                          {status === "missing" ? "Not given" : status === "invalid" ? "Not a real value" : "Can't tell"}
                        </Button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {board && board.total > PAGE ? (
        <div className="flex items-center justify-between text-sm text-task-text-muted">
          <span>{n(offset + 1)}–{n(Math.min(offset + PAGE, board.total))} of {n(board.total)}</span>
          <span className="flex gap-2">
            <Button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))} variant="secondary"><ChevronLeft aria-hidden className="h-4 w-4" />Previous</Button>
            <Button disabled={offset + PAGE >= board.total} onClick={() => setOffset(offset + PAGE)} variant="secondary">Next<ChevronRight aria-hidden className="h-4 w-4" /></Button>
          </span>
        </div>
      ) : null}
    </section>
  );
}

function chip(active: boolean): string {
  return cn("min-h-9 rounded-full border px-3 text-sm", active ? "border-gold bg-gold/15 text-task-text" : "border-task-border text-task-text-muted hover:border-gold/50");
}

function Step({ number, title, line, children }: { number: number; title: string; line: string; children?: ReactNode }) {
  return (
    <li className="rounded-xl border border-task-border bg-task-bg p-3">
      <p className="text-sm font-semibold text-task-text"><span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-gold/20 text-xs">{number}</span>{title}</p>
      <p aria-live="polite" className="mt-1 text-sm text-task-text-muted">{line}</p>
      {children ? <div className="mt-2">{children}</div> : null}
    </li>
  );
}

/** What can be done with one row. */
function Actions({ item, can, busy, open, onOpen, run }: {
  item: CustomerStdBoardItem; can: Can; busy: boolean; open: boolean; onOpen: () => void;
  run: (label: string, fn: () => Promise<unknown>, done: string) => void;
}) {
  if (!can.approve && !can.suggest) return <span />;
  if (item.status === "done") {
    return item.rule_id && can.rollback
      ? <span><Button aria-label={`Undo: ${item.input_key}`} className="px-3" disabled={busy} onClick={() => run("Undoing…", () => endCustomerStdRule(item.rule_id!, "Undone from Clean up data"), "Undone. Customers update in the next few minutes.")} variant="ghost"><Undo2 aria-hidden className="h-4 w-4" />Undo</Button></span>
      : <span />;
  }
  if (item.status === "rule_ready") {
    return can.approve
      ? <span><Button aria-label={`Apply: ${item.input_key}`} className="px-3" disabled={busy} onClick={() => run("Applying…", () => applyCustomerStdRuleFix(item.field, item.input_key), "Applied. Customers update in the next few minutes.")}><Check aria-hidden className="h-4 w-4" />Apply</Button></span>
      : <span />;
  }
  const draft = item.status === "check" && item.draft_id;
  return (
    <span className="flex flex-wrap gap-1">
      {draft && can.approve ? (
        <>
          <Button aria-label={`Approve: ${item.input_key}`} className="px-3" disabled={busy}
            onClick={() => run("Approving…", () => item.by === "person" ? reviewCustomerStdDraft(item.draft_id!, true) : reviewCustomerStdAi([item.draft_id!], true), "Approved. Customers update in the next few minutes.")}><Check aria-hidden className="h-4 w-4" /></Button>
          <Button aria-label={`Reject: ${item.input_key}`} className="px-3" disabled={busy}
            onClick={() => run("Rejecting…", () => item.by === "person" ? reviewCustomerStdDraft(item.draft_id!, false) : reviewCustomerStdAi([item.draft_id!], false), "Rejected.")} variant="secondary"><X aria-hidden className="h-4 w-4" /></Button>
        </>
      ) : null}
      <Button aria-expanded={open} aria-label={`Decide: ${item.input_key}`} className="px-3" disabled={busy} onClick={onOpen} variant="secondary">{draft ? "Edit" : "Decide"}</Button>
    </span>
  );
}
