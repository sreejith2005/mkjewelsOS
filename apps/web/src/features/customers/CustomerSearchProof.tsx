import { useEffect, useRef, useState } from "react";
import {
  CUSTOMER_SEARCH_STRENGTH_LABELS, customerDataTermLabel, customerSearchField, customerSearchNote, customerSearchParts,
  type CustomerDataTerm, type CustomerSearchScope, type CustomerSearchStrength, type CustomerSearchWhyLine,
} from "@jewelos/core";
import { cn } from "@/lib/utils";
import { loadCustomerDataWhy } from "./api";
import type { CustomerWhyState } from "./CustomerDataSearch";
import { recallView, rememberView } from "./crmSession";
import { formatDate } from "./format";

const SHOWN_LINES = 2;
const LINK = "min-h-9 rounded-md px-1 text-xs font-semibold text-gold-secondary underline underline-offset-2";
const TONE: Record<CustomerSearchStrength, string> = {
  exact: "bg-tint-green text-tint-green-ink", starts: "bg-tint-slate text-tint-slate-ink", spelling: "bg-tint-gold text-tint-gold-ink", other_name: "bg-tint-gold text-tint-gold-ink",
  within: "bg-tint-slate text-tint-slate-ink", worked_out: "bg-tint-amber text-tint-amber-ink", possible: "bg-tint-amber text-tint-amber-ink",
};

function StrengthTag({ strength }: { strength: CustomerSearchStrength }) {
  return <span className={cn("mr-1.5 inline-flex rounded px-1.5 align-baseline text-xs font-semibold", TONE[strength])}>{CUSTOMER_SEARCH_STRENGTH_LABELS[strength]}</span>;
}

/** One proof line: the field, what is written there with the match marked, how it matched, and where it comes from. Wrapped, never cut. */
export function CustomerSearchProofLine({ line }: { line: CustomerSearchWhyLine }) {
  const note = customerSearchNote(line);
  const from = [line.source, line.at ? formatDate(line.at) : null].filter(Boolean).join(", ");
  return (
    <span className="block break-words text-[13px] leading-5 text-task-text [overflow-wrap:anywhere]">
      {line.strength ? <StrengthTag strength={line.strength} /> : null}
      <span className="font-semibold">{customerSearchField(line)}{line.value ? ": " : ""}</span>
      {customerSearchParts(line).map((part, index) => part.hit
        ? <mark className="rounded-sm bg-gold/30 px-0.5 font-semibold text-task-text" key={index}>{part.text}</mark>
        : <span key={index}>{part.text}</span>)}
      {note ? <span> · {note}</span> : null}
      {from ? <span className="text-task-text-muted"> ({from})</span> : null}
    </span>
  );
}

/** The proof under a customer in a list: two lines always in view, the rest one press away. Never blank while a data search is on. */
export function CustomerSearchProofRow({ code, why, terms, scope, className }: {
  code: string; why: CustomerWhyState; terms: readonly CustomerDataTerm[]; scope: CustomerSearchScope | ""; className?: string;
}) {
  const [all, setAll] = useState<readonly CustomerSearchWhyLine[] | null>(null);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const request = useRef(0);
  const key = `${JSON.stringify(terms)}|${scope}`;
  useEffect(() => { request.current += 1; setAll(null); setOpen(false); setState("idle"); }, [key]);
  if (why.state === "idle") return null;
  if (why.state === "loading") return <span aria-label="Loading the proof" className={cn("block", className)} role="status"><span aria-hidden className="block h-4 w-2/3 max-w-sm animate-pulse rounded bg-task-muted motion-reduce:animate-none" /></span>;
  const entry = why.why[code];
  if (why.state === "failed" || !entry?.lines.length) {
    return <span className={cn("block text-[13px] text-task-text", className)}>Could not load the proof. <button className={cn(LINK, "relative z-10")} onClick={why.retry} type="button">Retry</button></span>;
  }
  const more = entry.lines.length - SHOWN_LINES + (entry.more ?? 0);
  const lines = open ? all ?? entry.lines : entry.lines.slice(0, SHOWN_LINES);
  const expand = () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (all || !entry.more) return;
    const mine = ++request.current;
    setState("loading");
    loadCustomerDataWhy(terms, [code], scope)
      .then((value) => { if (mine === request.current) { setAll(value[code]?.lines ?? null); setState("idle"); } })
      .catch(() => { if (mine === request.current) { setState("failed"); setOpen(false); } });
  };
  return (
    <span className={cn("block min-w-0", className)} data-testid="search-proof">
      {lines.map((line, index) => <CustomerSearchProofLine key={index} line={line} />)}
      {more > 0 ? (
        <button aria-expanded={open} className={cn(LINK, "relative z-10 -ml-1")} onClick={expand} type="button">
          {open ? "Show less" : `${more} more ${more === 1 ? "place" : "places"}`}
        </button>
      ) : null}
      {state === "loading" ? <span className="ml-2 text-xs text-task-text-muted" role="status">Loading…</span> : null}
      {state === "failed" ? <span className="ml-2 text-xs text-danger" role="alert">Could not load the others. Press again.</span> : null}
    </span>
  );
}

type MatchedSearch = Readonly<{ terms: readonly CustomerDataTerm[]; scope: CustomerSearchScope | "" }>;

/** Carry the search into a client's page: in memory only, never in the address or storage, and forgotten on sign-out. */
export function rememberMatchedSearch(code: string, terms: readonly CustomerDataTerm[], scope: CustomerSearchScope | ""): void {
  rememberView<MatchedSearch | null>(`matched-search:${code}`, terms.length ? { terms, scope } : null);
}

/** "Why this client matched": every proof line, at the top of a client opened from a data search. */
export function CustomerMatchedStrip({ clientCode }: { clientCode: string }) {
  const [search] = useState(() => recallView<MatchedSearch | null>(`matched-search:${clientCode}`) ?? null);
  const [lines, setLines] = useState<readonly CustomerSearchWhyLine[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!search) return;
    let current = true;
    setFailed(false);
    loadCustomerDataWhy(search.terms, [clientCode], search.scope)
      .then((value) => { if (current) setLines(value[clientCode]?.lines ?? []); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [search, clientCode, attempt]);
  if (!search || hidden) return null;
  return (
    <section aria-label="Why this client matched" className="mb-3 rounded-xl border border-gold/50 bg-gold/10 px-4 py-3">
      <header className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-sm font-bold text-task-text">Why this client matched</h2>
        <span className="min-w-0 flex-1 break-words text-xs text-task-text-muted">{search.terms.map(customerDataTermLabel).join(", ")}</span>
        <button className={LINK} onClick={() => { rememberMatchedSearch(clientCode, [], ""); setHidden(true); }} type="button">Hide</button>
      </header>
      {failed ? <p className="text-[13px] text-task-text" role="alert">Could not load the proof. <button className={LINK} onClick={() => setAttempt((value) => value + 1)} type="button">Retry</button></p>
        : lines === null ? <p className="text-[13px] text-task-text-muted" role="status">Loading the proof…</p>
        : lines.length === 0 ? <p className="text-[13px] text-task-text">This client no longer matches the search: the details changed since.</p>
        : <ul className="space-y-1">{lines.map((line, index) => <li key={index}><CustomerSearchProofLine line={line} /></li>)}</ul>}
    </section>
  );
}
