import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, Pencil, Search, X } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  editCustomerStdAi, loadCustomerStdAiSuggestionIds, loadCustomerStdAiSuggestions, reviewCustomerStdAi,
  type CustomerStdAiSuggestion, type CustomerStdAiSuggestions, type CustomerStdDecision, type CustomerStdOverview,
} from "./api";
import { stdAiMeaning } from "./CustomerStdAiPanel";

type Can = CustomerStdOverview["can"];
type Band = "all" | "sure" | "check";
const PAGE = 100;
/** review_draft checks each suggestion's customers; small groups stay within the request time limit. */
const GROUP = 25;
const n = (value: number | undefined | null) => (value ?? 0).toLocaleString("en-IN");

/** Draws the picker for Edit: (the suggestion, what to do with the person's choice). */
export type StdEditor = (item: CustomerStdAiSuggestion, onDecide: (decision: CustomerStdDecision) => void) => ReactNode;

/**
 * "Needs you" (owner 2026-11-30): every doubt of every field on one page, as
 * a table. Filter by field, search, choose rows or all of them, then Approve,
 * Reject or Edit (pick the value yourself or type a new one). Everything the
 * AI was sure of is already applied on the server (migration 0464).
 */
export function CustomerStdInbox({ can, onChanged, editor }: { can: Can; onChanged: () => void; editor: StdEditor }) {
  const [field, setField] = useState<string | null>(null);
  const [band, setBand] = useState<Band>("all");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<CustomerStdAiSuggestions | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(typed); setOffset(0); }, 300);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const load = useCallback(async () => {
    try {
      setData(await loadCustomerStdAiSuggestions(field, band, offset, search, PAGE));
      setError(null);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }, [field, band, offset, search]);
  useEffect(() => { void load(); setChosen(new Set()); }, [load]);

  const items = data?.items ?? [];
  const allOnPage = items.length > 0 && items.every((item) => chosen.has(item.id));
  const fields = useMemo(() => Object.entries(data?.by_field ?? {}).sort((a, b) => b[1].count - a[1].count), [data]);

  /** Approve or reject many, in small groups, with progress. */
  const review = async (ids: readonly string[], approve: boolean) => {
    if (!ids.length) return;
    setError(null); setNotice(null);
    let done = 0; let skipped = 0; const why = new Set<string>();
    try {
      for (let start = 0; start < ids.length; start += GROUP) {
        setBusy(`${approve ? "Approving" : "Rejecting"} ${n(Math.min(start + GROUP, ids.length))} of ${n(ids.length)}…`);
        const result = await reviewCustomerStdAi(ids.slice(start, start + GROUP), approve);
        done += result.done; skipped += result.skipped;
        for (const reason of Object.keys(result.why_skipped ?? {})) why.add(reason);
      }
      setNotice(`${approve ? "Approved" : "Rejected"} ${n(done)}.${approve && done ? " Customers update in the next few minutes." : ""}${skipped ? ` ${n(skipped)} not done${why.size ? `: ${[...why].join("; ")}` : ""}.` : ""}`);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(null);
      setChosen(new Set());
      await load();
      onChanged();
    }
  };
  const reviewAll = async (approve: boolean) => {
    setBusy("Finding every suggestion shown…");
    try {
      const ids = await loadCustomerStdAiSuggestionIds(field, band, search);
      await review(ids, approve);
    } catch (reason) {
      setError(errorMessage(reason));
      setBusy(null);
    }
  };
  const edit = async (id: string, decision: CustomerStdDecision) => {
    setEditing(null); setBusy("Saving…"); setError(null); setNotice(null);
    try {
      const result = await editCustomerStdAi(id, decision);
      setNotice(result.status === "approved" ? "Saved. Customers update in the next few minutes." : "Saved as a suggestion for someone allowed to approve it.");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(null);
      await load();
      onChanged();
    }
  };
  const toggle = (id: string) => setChosen((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <section aria-label="Needs you" className="rounded-2xl border border-task-border bg-task-bg p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <button aria-pressed={field === null} className={chip(field === null)} onClick={() => { setField(null); setOffset(0); }} type="button">
          All fields ({n(data?.total)})
        </button>
        {fields.map(([key, value]) => (
          <button aria-pressed={field === key} className={chip(field === key)} key={key} onClick={() => { setField(key); setOffset(0); }} type="button">
            {value.label} ({n(value.count)})
          </button>
        ))}
      </div>
      {data?.reading?.length ? (
        <p aria-live="polite" className="mt-2 text-sm text-task-text-muted">
          Still being read by the AI, so more may appear here: {data.reading.map((item) =>
            `${item.label} (${item.spellings ? `${n(item.spellings)} spellings left` : "first reading"})`).join(", ")}.
          Approving can wait until it has read everything.
        </p>
      ) : data ? <p className="mt-2 text-sm text-task-text-muted">The AI has read every field.</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-task-border px-3 sm:max-w-xs">
          <Search aria-hidden className="h-4 w-4 text-task-text-muted" />
          <input aria-label="Find a spelling" className="min-w-0 flex-1 bg-transparent text-sm text-task-text outline-none" onChange={(event) => setTyped(event.target.value)} placeholder="Find a spelling" value={typed} />
        </label>
        <select aria-label="Show" className="field max-w-[12rem]" onChange={(event) => { setBand(event.target.value as Band); setOffset(0); }} value={band}>
          <option value="all">All suggestions</option>
          <option value="sure">AI 90%+ sure</option>
          <option value="check">AI less sure</option>
        </select>
      </div>

      {can.approve ? (
        <div className="sticky top-0 z-10 mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-task-border bg-task-bg p-2">
          <label className="flex min-h-9 items-center gap-2 px-1 text-sm text-task-text">
            <input aria-label="Choose every row on this page" checked={allOnPage} className="h-4 w-4" disabled={!items.length || Boolean(busy)}
              onChange={() => setChosen(allOnPage ? new Set() : new Set(items.map((item) => item.id)))} type="checkbox" />
            {chosen.size ? `${n(chosen.size)} chosen` : "Choose"}
          </label>
          <Button className="px-3" disabled={!chosen.size || Boolean(busy)} onClick={() => void review([...chosen], true)}><Check aria-hidden className="h-4 w-4" />Approve chosen</Button>
          <Button className="px-3" disabled={!chosen.size || Boolean(busy)} onClick={() => void review([...chosen], false)} variant="secondary"><X aria-hidden className="h-4 w-4" />Reject chosen</Button>
          <span className="flex-1" />
          <Button className="px-3" disabled={!data?.shown || Boolean(busy)} onClick={() => void reviewAll(true)} variant="secondary">
            <Check aria-hidden className="h-4 w-4" />Approve all {n(data?.shown)} shown
          </Button>
        </div>
      ) : null}
      {busy ? <p aria-live="polite" className="mt-2 text-sm text-task-text">{busy}</p> : null}
      {error ? <div className="mt-2"><Notice tone="danger">{error}</Notice></div> : null}
      {notice ? <div className="mt-2"><Notice tone="success">{notice}</Notice></div> : null}

      {!data && !error ? <p className="mt-4 text-center text-sm text-task-text-muted">Loading…</p> : null}
      {data && !items.length ? <p className="mt-4 text-center text-sm text-task-text-muted">Nothing needs you{field ? " in this field" : ""}. Everything else is done by the AI.</p> : null}
      {items.length ? (
        <div className="mt-3 overflow-hidden rounded-lg border border-task-border">
          <div className="hidden grid-cols-[2rem_8rem_minmax(0,1fr)_minmax(0,1.3fr)_5rem_auto] gap-3 border-b border-task-border bg-task-border/30 px-3 py-2 text-xs font-semibold text-task-text-muted lg:grid">
            <span /><span>Field</span><span>As written</span><span>AI thinks</span><span className="text-right">Customers</span><span>Decide</span>
          </div>
          <ul>
            {items.map((item) => (
              <li className="border-b border-task-border px-3 py-2 last:border-b-0" key={item.id}>
                <div className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 gap-y-1 lg:grid-cols-[2rem_8rem_minmax(0,1fr)_minmax(0,1.3fr)_5rem_auto] lg:items-center">
                  {can.approve ? (
                    <input aria-label={`Choose ${item.input_key}`} checked={chosen.has(item.id)} className="mt-1 h-4 w-4 lg:mt-0" disabled={Boolean(busy)} onChange={() => toggle(item.id)} type="checkbox" />
                  ) : <span />}
                  <span className="text-xs font-semibold uppercase tracking-wide text-task-text-muted lg:text-sm lg:normal-case lg:tracking-normal">{item.field_label ?? item.field}</span>
                  <span className="col-start-2 break-words text-sm font-semibold text-task-text lg:col-start-auto">
                    {item.examples.length ? item.examples.slice(0, 2).map((example) => `"${example}"`).join(" · ") : `"${item.input_key}"`}
                  </span>
                  <span className="col-start-2 min-w-0 text-sm text-task-text lg:col-start-auto">
                    {item.outputs.map((output) => stdAiMeaning(output, item.field)).join(" + ")}
                    <span className={cn("ml-2 rounded-full px-2 py-0.5 text-xs font-semibold", item.confidence >= 0.9 ? "bg-gold/20" : "bg-task-border text-task-text-muted")}>{Math.round(item.confidence * 100)}%</span>
                    <span className="block text-xs text-task-text-muted">
                      {[item.reason, item.why_review ? `Not applied: ${item.why_review}` : null].filter(Boolean).join(" · ")}
                      {item.replaces?.length ? ` · Today: ${item.replaces.map((output) => stdAiMeaning(output, item.field)).join(" + ")}` : ""}
                    </span>
                  </span>
                  <span className="col-start-2 text-xs text-task-text-muted lg:col-start-auto lg:text-right lg:text-sm lg:text-task-text">{n(item.customers)}<span className="lg:hidden"> customers</span></span>
                  {can.approve ? (
                    <span className="col-start-2 flex flex-wrap gap-1 lg:col-start-auto">
                      <Button aria-label={`Approve: ${item.input_key}`} className="px-3" disabled={Boolean(busy)} onClick={() => void review([item.id], true)}><Check aria-hidden className="h-4 w-4" /></Button>
                      <Button aria-label={`Reject: ${item.input_key}`} className="px-3" disabled={Boolean(busy)} onClick={() => void review([item.id], false)} variant="secondary"><X aria-hidden className="h-4 w-4" /></Button>
                      <Button aria-expanded={editing === item.id} aria-label={`Edit: ${item.input_key}`} className="px-3" disabled={Boolean(busy)}
                        onClick={() => setEditing((current) => current === item.id ? null : item.id)} variant="secondary"><Pencil aria-hidden className="h-4 w-4" /></Button>
                    </span>
                  ) : <span />}
                </div>
                {editing === item.id ? (
                  <div className="mt-2 rounded-lg border border-task-border p-2 lg:ml-[2.75rem]">
                    <p className="mb-1 text-xs text-task-text-muted">Say what "{item.examples[0] ?? item.input_key}" means: pick a value, or type a new one and add it.</p>
                    {editor(item, (decision) => void edit(item.id, decision))}
                    <div className="mt-2 flex flex-wrap gap-1">
                      <Button className="px-3" onClick={() => void edit(item.id, { status: "missing" })} variant="ghost">Not given</Button>
                      <Button className="px-3" onClick={() => void edit(item.id, { status: "invalid" })} variant="ghost">Not a real value</Button>
                      <Button className="px-3" onClick={() => void edit(item.id, { status: "ambiguous" })} variant="ghost">Can't tell</Button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {data && data.shown > PAGE ? (
        <div className="mt-3 flex items-center justify-between gap-2 text-sm text-task-text-muted">
          <span>{n(offset + 1)}–{n(Math.min(offset + PAGE, data.shown))} of {n(data.shown)}</span>
          <span className="flex gap-1">
            <Button disabled={offset === 0 || Boolean(busy)} onClick={() => setOffset(Math.max(0, offset - PAGE))} variant="secondary">Previous</Button>
            <Button disabled={offset + PAGE >= data.shown || Boolean(busy)} onClick={() => setOffset(offset + PAGE)} variant="secondary">Next</Button>
          </span>
        </div>
      ) : null}
    </section>
  );
}

function chip(active: boolean): string {
  return cn("min-h-9 rounded-full border px-3 text-sm font-medium", active ? "border-gold bg-gold/15 text-task-text" : "border-task-border text-task-text-muted hover:border-gold/50");
}
