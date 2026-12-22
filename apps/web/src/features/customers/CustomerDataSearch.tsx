import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Database, ListFilter, X } from "@/components/icons";
import {
  CUSTOMER_SEARCH_SCOPES, CUSTOMER_SEARCH_SCOPE_LABELS, customerDataTermKey, customerDataTermLabel, customerSearchDomainLabel, customerSearchIndexBuilding,
  customerSearchLine, type CustomerDataCounts, type CustomerDataSuggest, type CustomerDataTerm, type CustomerDataWord, type CustomerSearchScope,
  type CustomerSearchWhy,
} from "@jewelos/core";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { loadCustomerDataCounts, loadCustomerDataSuggest, loadCustomerDataWhy, loadCustomerDataWords } from "./api";

const n = (value: number | null | undefined) => (value ?? 0).toLocaleString("en-IN");
const SUGGEST_DEBOUNCE_MS = 250;

type Option = { key: string; term: CustomerDataTerm; title: string; detail: string };

/**
 * "Search all data" (migration 0543): type two letters or more and choose what to look for:
 * everything like the text (words that start with it and similar spellings), one exact
 * word, or a cleaned value. Chosen terms show as chips; a customer matching any is shown.
 */
export function CustomerDataSearchBox({ terms, onChange }: { terms: readonly CustomerDataTerm[]; onChange: (terms: CustomerDataTerm[]) => void }) {
  const [text, setText] = useState("");
  const [suggest, setSuggest] = useState<CustomerDataSuggest | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const request = useRef(0);
  const listId = useId();
  const typed = text.trim();

  useEffect(() => {
    if (typed.length < 2) { setSuggest(null); return; }
    const mine = ++request.current;
    const timer = window.setTimeout(() => {
      loadCustomerDataSuggest(typed).then((value) => { if (mine === request.current) setSuggest(value); }).catch(() => { if (mine === request.current) setSuggest(null); });
    }, SUGGEST_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const options: Option[] = typed.length >= 2 ? [
    { key: "like", term: { mode: "like", q: typed }, title: `Everything like "${typed}"`, detail: "Words that start with it, similar spellings and matching values" },
    ...(suggest?.text === typed ? suggest.values.map((value) => ({
      key: `value:${value.code}`, term: { mode: "value" as const, q: value.label, value: value.code, label: value.label },
      title: value.label, detail: `${customerSearchDomainLabel(value.domain)}, with every spelling and what is under it`,
    })) : []),
    ...(suggest?.text === typed ? suggest.words.map((word) => ({
      key: `word:${word.word}`, term: { mode: "word" as const, q: word.word },
      title: word.word, detail: `${word.how === "similar" ? "similar spelling · " : ""}${word.customers ? `${n(word.customers)} customers` : "not counted yet"}`,
    })) : []),
  ] : [];

  const choose = (option: Option | undefined) => {
    if (!option) return;
    const key = customerDataTermKey(option.term);
    if (!terms.some((term) => customerDataTermKey(term) === key)) onChange([...terms, option.term]);
    setText(""); setOpen(false); setActive(0);
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((value) => Math.min(value + 1, options.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((value) => Math.max(value - 1, 0)); }
    else if (event.key === "Enter") { event.preventDefault(); choose(options[active] ?? options[0]); }
    else if (event.key === "Escape") setOpen(false);
  };

  return (
    <div className="relative min-w-0">
      <label className="relative block">
        <Database aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-task-text-muted" />
        <input aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined} aria-autocomplete="list" aria-controls={listId}
          aria-expanded={open && options.length > 0} aria-label="Search all data" className="field min-h-10 pl-9" onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onChange={(event) => { setText(event.target.value); setOpen(true); setActive(0); }} onFocus={() => setOpen(true)} onKeyDown={onKey}
          placeholder="Search all data: place, job, source, offer, remark…" role="combobox" value={text} />
      </label>
      {open && options.length ? (
        <ul className="absolute left-0 right-0 z-30 mt-1 max-h-80 overflow-auto rounded-lg border border-task-border bg-task-bg py-1 shadow-lg" id={listId} role="listbox">
          {options.map((option, index) => (
            <li aria-selected={index === active} className={cn("cursor-pointer px-3 py-2", index === active ? "bg-gold/10" : "hover:bg-gold/5")} id={`${listId}-${index}`}
              key={option.key} onMouseDown={(event) => { event.preventDefault(); choose(option); }} onMouseEnter={() => setActive(index)} role="option">
              <span className={cn("block text-sm text-task-text", index === 0 && "font-semibold")}>{option.title}</span>
              <span className="block text-xs text-task-text-muted">{option.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The chosen terms as chips, exact counts per kind of fact, and the spellings each "like" term reaches. */
export function CustomerDataSearchSummary({ terms, franchise, scope, includeDataProblems = false, onTerms, onScope }: {
  terms: readonly CustomerDataTerm[]; franchise: string; scope: CustomerSearchScope | ""; includeDataProblems?: boolean;
  onTerms: (terms: CustomerDataTerm[]) => void; onScope: (scope: CustomerSearchScope | "") => void;
}) {
  const [counts, setCounts] = useState<CustomerDataCounts | null>(null);
  const [index, setIndex] = useState<CustomerDataSuggest["index"]>(null);
  const [spellingsOf, setSpellingsOf] = useState<number | null>(null);
  const request = useRef(0);
  const key = terms.map(customerDataTermKey).join("|") + JSON.stringify(terms.map((term) => [term.exclude ?? [], term.similar ?? true]));

  useEffect(() => {
    if (!terms.length) { setCounts(null); return; }
    const mine = ++request.current;
    setCounts(null);
    loadCustomerDataCounts(terms, franchise, includeDataProblems).then((value) => { if (mine === request.current) setCounts(value); }).catch(() => undefined);
    loadCustomerDataSuggest(terms[0]?.q ?? "").then((value) => { if (mine === request.current) setIndex(value.index); }).catch(() => undefined);
    // The terms' content is in the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, franchise, includeDataProblems]);

  if (!terms.length) return null;
  const replace = (at: number, term: CustomerDataTerm | null) => onTerms(terms.flatMap((item, i) => i === at ? (term ? [term] : []) : [item]));
  const scopes: { value: CustomerSearchScope | ""; label: string; count: number | undefined }[] = [
    { value: "", label: "Everywhere", count: counts?.total },
    ...CUSTOMER_SEARCH_SCOPES.map((item) => ({ value: item, label: CUSTOMER_SEARCH_SCOPE_LABELS[item], count: counts?.by_scope[item] })),
  ];
  const editing = spellingsOf !== null ? terms[spellingsOf] : undefined;
  return (
    <div className="mb-2 rounded-lg border border-task-border bg-task-muted/40 p-2" data-testid="data-search">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-semibold text-task-text-muted">Data search{terms.length > 1 ? " (any of)" : ""}</span>
        {terms.map((term, at) => (
          <span className="inline-flex min-h-8 items-center gap-1 rounded-md border border-gold/50 bg-gold/10 pl-2 pr-1 text-xs font-medium text-task-text" key={customerDataTermKey(term)}>
            {customerDataTermLabel(term)}
            {term.mode === "like" ? (
              <button aria-label={`Spellings of ${term.q}`} className="rounded p-1 hover:bg-gold/20" onClick={() => setSpellingsOf(spellingsOf === at ? null : at)} type="button">
                <ListFilter aria-hidden className="h-3.5 w-3.5" />
              </button>
            ) : null}
            <button aria-label={`Remove ${customerDataTermLabel(term)}`} className="rounded p-1 hover:bg-gold/20" onClick={() => { setSpellingsOf(null); replace(at, null); }} type="button">
              <X aria-hidden className="h-3.5 w-3.5" />
            </button>
          </span>
        ))}
        <Button className="min-h-8 px-2 text-xs" onClick={() => { setSpellingsOf(null); onTerms([]); }} variant="ghost">Clear data search</Button>
      </div>
      <div aria-label="Where the terms were found" className="mt-2 flex flex-wrap items-center gap-1.5" role="group">
        <span className="mr-1 text-xs font-semibold text-task-text-muted">Found in</span>
        {scopes.map((option) => {
          const pressed = scope === option.value;
          const empty = option.value !== "" && counts !== null && !option.count;
          return (
            <button aria-pressed={pressed} className={cn("inline-flex min-h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium",
              pressed ? "border-gold bg-gold/15 text-task-text" : "border-task-border bg-task-bg text-task-text hover:border-gold/60", empty && !pressed && "opacity-50")}
              disabled={empty && !pressed} key={option.value || "any"} onClick={() => onScope(option.value)} type="button">
              {option.label}{option.count !== undefined ? <span className="tabular-nums text-task-text-muted">{n(option.count)}</span> : null}
            </button>
          );
        })}
      </div>
      {counts ? (
        <p className="mt-1 text-xs text-task-text-muted">
          {n(counts.by_level.related)} through an area or PIN code · {n(counts.by_level.similar)} only through a similar spelling
          {counts.data_problems ? ` · ${n(counts.data_problems)} with a data problem ${includeDataProblems ? "(included)" : "left out (tick Include data problems to show them)"}` : ""}
        </p>
      ) : <p className="mt-1 text-xs text-task-text-muted">Counting…</p>}
      {customerSearchIndexBuilding(index) ? (
        <p className="mt-1 text-xs font-medium text-task-text">
          The search index is still being built ({n((index?.total ?? 0) - (index?.left ?? 0))} of {n(index?.total ?? 0)} customers): results are incomplete until it finishes.
        </p>
      ) : null}
      {editing && spellingsOf !== null ? <SpellingsPanel onChange={(term) => replace(spellingsOf, term)} term={editing} /> : null}
    </div>
  );
}

/** Every spelling a "like" term reaches, each with its customers, to leave any out. */
function SpellingsPanel({ term, onChange }: { term: CustomerDataTerm; onChange: (term: CustomerDataTerm) => void }) {
  const [words, setWords] = useState<CustomerDataWord[] | null>(null);
  useEffect(() => {
    let current = true;
    setWords(null);
    loadCustomerDataWords(term.q).then((value) => { if (current) setWords(value); }).catch(() => { if (current) setWords([]); });
    return () => { current = false; };
  }, [term.q]);
  const excluded = new Set(term.exclude ?? []);
  const toggle = (word: string) => {
    const next = excluded.has(word) ? [...excluded].filter((item) => item !== word) : [...excluded, word];
    onChange({ ...term, exclude: next });
  };
  const similarOff = term.similar === false;
  return (
    <div className="mt-2 rounded-lg border border-task-border bg-task-bg p-2">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-task-text">Spellings of "{term.q}"</span>
        <label className="inline-flex items-center gap-1.5 text-xs text-task-text">
          <input checked={!similarOff} className="h-4 w-4" onChange={(event) => onChange({ ...term, similar: event.target.checked })} type="checkbox" />
          Include similar spellings
        </label>
      </div>
      {words === null ? <p className="text-xs text-task-text-muted">Loading the spellings…</p> : words.length === 0 ? (
        <p className="text-xs text-task-text-muted">No other spellings found yet.</p>
      ) : (
        <ul className="grid max-h-56 gap-x-4 overflow-auto sm:grid-cols-2 lg:grid-cols-3">
          {words.map((word) => {
            const off = excluded.has(word.word) || (similarOff && word.how === "similar");
            return (
              <li key={word.word}>
                <label className={cn("flex min-h-8 items-center gap-2 text-xs", off ? "text-task-text-muted" : "text-task-text")}>
                  <input checked={!off} className="h-4 w-4" disabled={similarOff && word.how === "similar"} onChange={() => toggle(word.word)} type="checkbox" />
                  <span className="min-w-0 flex-1 truncate">{word.word}{word.how === "similar" ? <span className="ml-1 text-task-text-muted">(similar)</span> : null}</span>
                  <span className="tabular-nums text-task-text-muted">{word.customers ? n(word.customers) : "–"}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Why each customer on the page matched the data search (read for the shown rows only). */
export function useCustomerDataWhy(terms: readonly CustomerDataTerm[], codes: readonly string[], scope: CustomerSearchScope | ""): CustomerSearchWhy {
  const [why, setWhy] = useState<CustomerSearchWhy>({});
  const request = useRef(0);
  const termKey = JSON.stringify(terms);
  const codeKey = codes.join(",");
  useEffect(() => {
    const mine = ++request.current;
    if (!terms.length || !codeKey) { setWhy({}); return; }
    loadCustomerDataWhy(terms, codeKey.split(","), scope)
      .then((value) => { if (mine === request.current) setWhy(value); })
      .catch(() => { if (mine === request.current) setWhy({}); });
    // The terms' content is in termKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termKey, codeKey, scope]);
  return why;
}

/** One short line under a customer: the first reason, with "+N more" (all of them on hover). */
export function CustomerSearchWhyLine({ why }: { why: CustomerSearchWhy[string] | undefined }) {
  if (!why?.lines.length) return null;
  const [first, ...rest] = why.lines;
  if (!first) return null;
  return (
    <span className="block truncate text-xs text-task-text-muted" title={why.lines.map(customerSearchLine).join("\n")}>
      {why.level === "similar" ? <span className="mr-1 rounded bg-task-muted px-1 font-semibold">Similar spelling</span>
        : why.level === "related" ? <span className="mr-1 rounded bg-task-muted px-1 font-semibold">Related</span> : null}
      Matched: {customerSearchLine(first)}{rest.length ? ` · +${rest.length} more` : ""}
    </span>
  );
}
