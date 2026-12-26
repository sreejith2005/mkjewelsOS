import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Database, ListFilter, X } from "@/components/icons";
import {
  CUSTOMER_SEARCH_MATCH_LABELS, CUSTOMER_SEARCH_MATCHES, CUSTOMER_SEARCH_SCOPES, CUSTOMER_SEARCH_SCOPE_LABELS, CUSTOMER_SEARCH_STRENGTH_LABELS, CUSTOMER_SEARCH_STRENGTHS,
  CUSTOMER_SEARCH_TOPIC_LABELS, CUSTOMER_SEARCH_TOPICS, customerDataTermKey, customerDataTermLabel, customerDataTermMatch, customerSearchDomainLabel, customerSearchIndexBuilding,
  customerSearchLeftOutText, withCustomerSearchTopic, type CustomerDataCounts, type CustomerDataSuggest, type CustomerDataTerm, type CustomerDataWord,
  type CustomerRejectedWords, type CustomerSearchMatch, type CustomerSearchScope, type CustomerSearchStrength, type CustomerSearchTopic, type CustomerSearchWhy,
} from "@jewelos/core";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  loadCustomerDataCounts, loadCustomerDataSuggest, loadCustomerDataWhy, loadCustomerDataWords, loadCustomerRejectedWords, rejectCustomerSearchWord,
} from "./api";
import { Segmented } from "./crmUi";

const n = (value: number | null | undefined) => (value ?? 0).toLocaleString("en-IN");
const SUGGEST_DEBOUNCE_MS = 250;

type Option = { key: string; term: CustomerDataTerm; title: string; detail: string };
type TermChoice = { topic?: CustomerSearchTopic; match?: CustomerSearchMatch };

/** "Looking for" and "Match" of one term (0638). */
function TermControls({ term, onChange, className }: { term: TermChoice; onChange: (next: TermChoice) => void; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-2", className)}>
      <label className="flex min-w-0 basis-full items-center gap-2 text-[13px] text-task-text-muted sm:basis-auto">
        <span className="shrink-0">Looking for</span>
        {/* The option values are exactly the topic keys rendered below. */}
        <select className="min-h-10 min-w-0 flex-1 rounded-full border border-task-border bg-task-bg px-3 text-sm font-semibold text-task-text sm:flex-none"
          onChange={(event) => onChange(withCustomerSearchTopic(term, event.target.value as CustomerSearchTopic | ""))} value={term.topic ?? ""}>
          {(["", ...CUSTOMER_SEARCH_TOPICS] as const).map((topic) => <option key={topic || "any"} value={topic}>{CUSTOMER_SEARCH_TOPIC_LABELS[topic]}</option>)}
        </select>
      </label>
      <Segmented<CustomerSearchMatch> label="Match" onChange={(match) => onChange({ ...term, match })}
        options={CUSTOMER_SEARCH_MATCHES.map((value) => ({ value, label: CUSTOMER_SEARCH_MATCH_LABELS[value] }))} value={term.match ?? "broad"} />
    </div>
  );
}

/** A term with another topic or strictness; "left out" clients are asked for again. */
function withChoice(term: CustomerDataTerm, choice: TermChoice): CustomerDataTerm {
  const { topic: _topic, match: _match, leftOut: _leftOut, ...rest } = term;
  return { ...rest, ...(choice.topic ? { topic: choice.topic } : {}), ...(choice.match ? { match: choice.match } : {}) };
}
const choiceOf = (term: CustomerDataTerm): TermChoice => ({ ...(term.topic ? { topic: term.topic } : {}), match: customerDataTermMatch(term) });

/**
 * "Search all data" (migrations 0543, 0638): type two letters or more, say what it is about and how
 * strict to be, and choose: the text, a cleaned value, or one exact word. Chosen terms show as chips;
 * a customer matching any is shown. The two controls belong to the last term (each chip has its own).
 */
export function CustomerDataSearchBox({ terms, onChange }: { terms: readonly CustomerDataTerm[]; onChange: (terms: CustomerDataTerm[]) => void }) {
  const [text, setText] = useState("");
  const [suggest, setSuggest] = useState<CustomerDataSuggest | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const request = useRef(0);
  /** Back in the box before the list closed: it stays open. */
  const closing = useRef<number | undefined>(undefined);
  const listId = useId();
  const typed = text.trim();
  const [draft, setDraft] = useState<TermChoice>({});
  const last = terms[terms.length - 1];
  const choice = last && !typed ? choiceOf(last) : draft;
  const setChoice = (next: TermChoice) => {
    setDraft(next);
    // Nothing being typed: the controls change the search on screen.
    if (last && !typed) onChange([...terms.slice(0, -1), withChoice(last, next)]);
  };

  useEffect(() => {
    if (typed.length < 2) { setSuggest(null); return; }
    const mine = ++request.current;
    const timer = window.setTimeout(() => {
      loadCustomerDataSuggest(typed).then((value) => { if (mine === request.current) setSuggest(value); }).catch(() => { if (mine === request.current) setSuggest(null); });
    }, SUGGEST_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const like: CustomerDataTerm = withChoice({ mode: "like", q: typed }, draft);
  const strict = draft.match ?? "broad";
  const options: Option[] = typed.length >= 2 ? [
    { key: "like", term: like, title: strict === "exact" ? `Exactly "${typed}"` : strict === "close" ? `"${typed}" and its spellings` : `Everything like "${typed}"`,
      detail: strict === "exact" ? "This word and nothing else" : strict === "close" ? "The word, its spellings and its other names" : "Words that start with it, similar spellings and matching values" },
    ...(suggest?.text === typed ? suggest.values.map((value) => ({
      key: `value:${value.code}`, term: withChoice({ mode: "value" as const, q: value.exact ? typed : value.label, value: value.code, label: value.label }, draft),
      title: value.exact && value.label.toLowerCase() !== typed.toLowerCase() ? `${value.label} · ${customerSearchDomainLabel(value.domain)}` : value.label,
      detail: `${value.kind ?? customerSearchDomainLabel(value.domain)}${value.within ? ` in ${value.within}` : ""}, with every other name`,
    })) : []),
    ...(suggest?.text === typed ? suggest.words.map((word) => ({
      key: `word:${word.word}`, term: withChoice({ mode: "like" as const, q: word.word }, { ...draft, match: "exact" as const }),
      title: word.word, detail: `Only this word${word.how === "similar" ? " · similar spelling" : ""} · ${word.customers ? `${n(word.customers)} customers` : "not counted yet"}`,
    })) : []),
  ] : [];
  // The text is another name of a cleaned value ("CA"): that value comes first. Its own name, or Exact, stays an ordinary search.
  const firstValue = suggest?.text === typed && strict !== "exact" ? suggest.values.findIndex((value) => value.exact && value.label.toLowerCase() !== typed.toLowerCase()) : -1;
  if (firstValue >= 0 && options.length > 1) options.unshift(...options.splice(1 + firstValue, 1));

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
    // On a phone the list opens under the two controls, so they stay in reach while typing.
    <div className="relative flex min-w-0 flex-wrap items-center gap-2">
    <div className="min-w-0 basis-full sm:relative sm:min-w-[15rem] sm:flex-1 sm:basis-auto">
      <label className="relative block">
        <Database aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-task-text-muted" />
        <input aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined} aria-autocomplete="list" aria-controls={listId}
          aria-expanded={open && options.length > 0} aria-label="Search all data" className="field min-h-10 pl-9" onBlur={() => { closing.current = window.setTimeout(() => setOpen(false), 150); }}
          onChange={(event) => { setText(event.target.value); setOpen(true); setActive(0); }} onFocus={() => { window.clearTimeout(closing.current); setOpen(true); }} onKeyDown={onKey}
          placeholder="Search all data: place, job, source, offer, remark…" role="combobox" value={text} />
      </label>
      {open && options.length ? (
        <ul className="absolute left-0 right-0 top-full z-30 mt-1 max-h-80 overflow-auto rounded-lg border border-task-border bg-task-bg py-1 shadow-lg" id={listId} role="listbox">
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
    <TermControls className="w-full sm:w-auto" onChange={setChoice} term={choice} />
    </div>
  );
}

const pill = (pressed: boolean, empty: boolean) => cn("inline-flex min-h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium",
  pressed ? "border-gold bg-gold/15 text-task-text" : "border-task-border bg-task-bg text-task-text hover:border-gold/60", empty && !pressed && "opacity-50");

/** The chosen terms as chips, exact counts per kind of fact and per strength, and what each term reaches. */
export function CustomerDataSearchSummary({ terms, franchise, scope, strength = "", includeDataProblems = false, onTerms, onScope, onStrength }: {
  terms: readonly CustomerDataTerm[]; franchise: string; scope: CustomerSearchScope | ""; strength?: CustomerSearchStrength | ""; includeDataProblems?: boolean;
  onTerms: (terms: CustomerDataTerm[]) => void; onScope: (scope: CustomerSearchScope | "") => void; onStrength?: (strength: CustomerSearchStrength | "") => void;
}) {
  const [counts, setCounts] = useState<CustomerDataCounts | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [index, setIndex] = useState<CustomerDataSuggest["index"]>(null);
  const [openTerm, setOpenTerm] = useState<number | null>(null);
  const request = useRef(0);
  const key = JSON.stringify(terms);

  useEffect(() => {
    if (!terms.length) { setCounts(null); return; }
    const mine = ++request.current;
    setCounts(null); setFailed(false);
    loadCustomerDataCounts(terms, franchise, includeDataProblems).then((value) => { if (mine === request.current) setCounts(value); }).catch(() => { if (mine === request.current) setFailed(true); });
    loadCustomerDataSuggest(terms[0]?.q ?? "").then((value) => { if (mine === request.current) setIndex(value.index); }).catch(() => undefined);
    // The terms' content is in the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, franchise, includeDataProblems, attempt]);

  if (!terms.length) return null;
  const replace = (at: number, term: CustomerDataTerm | null) => onTerms(terms.flatMap((item, i) => i === at ? (term ? [term] : []) : [item]));
  const scopes: { value: CustomerSearchScope | ""; label: string; count: number | undefined }[] = [
    { value: "", label: "Everywhere", count: counts?.total },
    ...CUSTOMER_SEARCH_SCOPES.map((item) => ({ value: item, label: CUSTOMER_SEARCH_SCOPE_LABELS[item], count: counts?.by_scope[item] })),
  ];
  const strengths = counts ? (scope ? counts.strength_by_scope?.[scope] : counts.by_strength) ?? null : null;
  const leftOut = customerSearchLeftOutText(counts?.left_out);
  const showingLeftOut = terms.some((term) => term.topic && term.leftOut);
  const setLeftOut = (on: boolean) => onTerms(terms.map((term) => {
    const { leftOut: _leftOut, ...rest } = term;
    return on && term.topic ? { ...rest, leftOut: true } : rest;
  }));
  const editing = openTerm !== null ? terms[openTerm] : undefined;
  return (
    <div className="mb-2 rounded-lg border border-task-border bg-task-muted/40 p-2" data-testid="data-search">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-semibold text-task-text-muted">Data search{terms.length > 1 ? " (any of)" : ""}</span>
        {terms.map((term, at) => (
          <span className="inline-flex min-h-8 max-w-full items-center gap-1 rounded-md border border-gold/50 bg-gold/10 pl-2 pr-1 text-xs font-medium text-task-text" key={customerDataTermKey(term)}>
            <span className="min-w-0 break-words">{customerDataTermLabel(term)}</span>
            <button aria-expanded={openTerm === at} aria-label={`Change ${customerDataTermLabel(term)}`} className="rounded p-1 hover:bg-gold/20" onClick={() => setOpenTerm(openTerm === at ? null : at)} type="button">
              <ListFilter aria-hidden className="h-3.5 w-3.5" />
            </button>
            <button aria-label={`Remove ${customerDataTermLabel(term)}`} className="rounded p-1 hover:bg-gold/20" onClick={() => { setOpenTerm(null); replace(at, null); }} type="button">
              <X aria-hidden className="h-3.5 w-3.5" />
            </button>
          </span>
        ))}
        <Button className="min-h-8 px-2 text-xs" onClick={() => { setOpenTerm(null); onTerms([]); }} variant="ghost">Clear data search</Button>
      </div>
      {editing && openTerm !== null ? <TermPanel onChange={(term) => replace(openTerm, term)} onCompanyWords={() => setAttempt((value) => value + 1)} term={editing} /> : null}
      <div aria-label="Where the terms were found" className="mt-2 flex flex-wrap items-center gap-1.5" role="group">
        <span className="mr-1 text-xs font-semibold text-task-text-muted">Found in</span>
        {scopes.map((option) => {
          const pressed = scope === option.value;
          const empty = option.value !== "" && counts !== null && !option.count;
          return (
            <button aria-pressed={pressed} className={pill(pressed, empty)} disabled={empty && !pressed} key={option.value || "any"} onClick={() => onScope(option.value)} type="button">
              {option.label}{option.count !== undefined ? <span className="tabular-nums text-task-text-muted">{n(option.count)}</span> : null}
            </button>
          );
        })}
      </div>
      {strengths && onStrength && (counts?.total ?? 0) > 0 ? (
        <div aria-label="How they matched" className="mt-2 flex flex-wrap items-center gap-1.5" role="group">
          <span className="mr-1 text-xs font-semibold text-task-text-muted">Matched by</span>
          {CUSTOMER_SEARCH_STRENGTHS.filter((item) => strengths[item] || strength === item).map((item) => (
            <button aria-pressed={strength === item} className={pill(strength === item, false)} key={item} onClick={() => onStrength(strength === item ? "" : item)} type="button">
              {CUSTOMER_SEARCH_STRENGTH_LABELS[item]}<span className="tabular-nums text-task-text-muted">{n(strengths[item])}</span>
            </button>
          ))}
        </div>
      ) : null}
      {failed ? (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-task-text" role="alert">Could not count the matches.
          <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setAttempt((value) => value + 1)} type="button">Retry</button>
        </p>
      ) : !counts ? <p className="mt-1 text-xs text-task-text-muted">Counting…</p> : counts.data_problems ? (
        <p className="mt-1 text-xs text-task-text-muted">{n(counts.data_problems)} with a data problem {includeDataProblems ? "(included)" : "left out (tick Include data problems to show them)"}</p>
      ) : null}
      {counts?.instead?.map((item) => {
        const term = terms[item.term];
        return term ? (
          <p className="mt-1 text-sm text-task-text" key={item.term}>
            No client has exactly "{item.q}". In your data:{" "}
            {item.words.map((word, at) => (
              <span key={word.word}>{at ? ", " : ""}{word.word} ({n(word.customers)}){" "}
                <button className="min-h-8 font-semibold text-gold-secondary underline underline-offset-2" onClick={() => replace(item.term, withChoice({ mode: "like", q: word.word }, choiceOf(term)))} type="button">Search {at ? word.word : "that"} instead</button>
              </span>
            ))}
          </p>
        ) : null;
      })}
      {showingLeftOut || leftOut ? (
        <p className="mt-1 text-xs text-task-text">
          {showingLeftOut ? "Clients with the word only elsewhere are shown as Possible." : leftOut}{" "}
          <button className="min-h-8 px-1 font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setLeftOut(!showingLeftOut)} type="button">{showingLeftOut ? "Leave them out" : "Show"}</button>
        </p>
      ) : null}
      {customerSearchIndexBuilding(index) ? (
        <p className="mt-1 text-xs font-medium text-task-text">
          The search index is being refreshed ({n(Math.max(0, (index?.total ?? 0) - (index?.left ?? 0)))} of {n(index?.total ?? 0)} customers): "Looking for" can miss some until it finishes.
        </p>
      ) : null}
    </div>
  );
}

/** One term: what it is about, how strict, and every spelling it reaches. */
function TermPanel({ term, onChange, onCompanyWords }: { term: CustomerDataTerm; onChange: (term: CustomerDataTerm) => void; onCompanyWords: () => void }) {
  return (
    <div className="mt-2 rounded-lg border border-task-border bg-task-bg p-2">
      <TermControls onChange={(choice) => onChange(withChoice(term, choice))} term={choiceOf(term)} />
      {term.mode === "like" && customerDataTermMatch(term) !== "exact" ? <SpellingsPanel onChange={onChange} onCompanyWords={onCompanyWords} term={term} /> : null}
    </div>
  );
}

/** Every spelling a term reaches, each with its customers: leave any out for this search, or say for the company that it is not the same. */
function SpellingsPanel({ term, onChange, onCompanyWords }: { term: CustomerDataTerm; onChange: (term: CustomerDataTerm) => void; onCompanyWords: () => void }) {
  const [words, setWords] = useState<CustomerDataWord[] | null>(null);
  const [rejected, setRejected] = useState<CustomerRejectedWords | null>(null);
  const [version, setVersion] = useState(0);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    loadCustomerDataWords(term.q).then((value) => { if (current) setWords(value); }).catch((reason: unknown) => { if (current) { setWords([]); setError(errorMessage(reason)); } });
    loadCustomerRejectedWords(term.q).then((value) => { if (current) setRejected(value); }).catch(() => { if (current) setRejected(null); });
    return () => { current = false; };
  }, [term.q, version]);
  const close = customerDataTermMatch(term) === "close";
  const excluded = new Set(term.exclude ?? []);
  const included = new Set(term.include ?? []);
  const similarOff = term.similar === false;
  const isOn = (word: CustomerDataWord) => word.how === "similar" ? (word.auto === false ? included.has(word.word) : !similarOff && !excluded.has(word.word)) : !excluded.has(word.word);
  const set = (word: CustomerDataWord) => {
    const { exclude: _exclude, include: _include, ...rest } = term;
    const flip = (from: Set<string>) => from.has(word.word) ? [...from].filter((item) => item !== word.word) : [...from, word.word];
    const include = word.auto === false ? flip(included) : [...included];
    const exclude = word.auto === false ? [...excluded] : flip(excluded);
    onChange({ ...rest, ...(exclude.length ? { exclude } : {}), ...(include.length ? { include } : {}) });
  };
  const reject = (word: string, undo: boolean) => {
    setSaving(word); setError(null);
    rejectCustomerSearchWord(term.q, word, undo)
      .then(() => {
        setVersion((value) => value + 1);
        // The list and the counts are asked again: the company's words changed.
        onChange({ ...term });
        onCompanyWords();
      })
      .catch((reason: unknown) => setError(errorMessage(reason)))
      .finally(() => setSaving(null));
  };
  // Close never takes words that only start the same, so they are not listed.
  const shown = words?.filter((word) => !(close && word.how === "starts"));
  return (
    <div className="mt-2 border-t border-task-border pt-2">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-task-text">Spellings of "{term.q}"</span>
        <label className="inline-flex items-center gap-1.5 text-xs text-task-text">
          <input checked={!similarOff} className="h-4 w-4" onChange={(event) => onChange({ ...term, similar: event.target.checked })} type="checkbox" />
          Include similar spellings
        </label>
      </div>
      {error ? <p className="mb-1 text-xs text-danger" role="alert">{error}</p> : null}
      {!shown ? <p className="text-xs text-task-text-muted">Loading the spellings…</p> : shown.length === 0 ? (
        <p className="text-xs text-task-text-muted">No other spellings found yet.</p>
      ) : (
        <ul className="grid max-h-56 gap-x-4 overflow-auto sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((word) => {
            const on = isOn(word);
            return (
              <li className="flex min-h-8 items-center gap-2 text-xs" key={word.word}>
                <label className={cn("flex min-h-8 min-w-0 flex-1 items-center gap-2", on ? "text-task-text" : "text-task-text-muted")}>
                  <input checked={on} className="h-4 w-4 shrink-0" disabled={similarOff && word.how === "similar" && word.auto !== false} onChange={() => set(word)} type="checkbox" />
                  <span className="min-w-0 flex-1 break-words">{word.word}{word.how === "similar" ? <span className="ml-1 text-task-text-muted">({word.auto === false ? "one letter away" : "similar"})</span> : null}</span>
                  <span className="tabular-nums text-task-text-muted">{word.customers ? n(word.customers) : "–"}</span>
                </label>
                {word.how === "similar" && rejected?.can_save ? (
                  <button aria-label={`${word.word} is not the same as ${term.q}`} className="min-h-8 shrink-0 px-1 font-semibold text-gold-secondary underline underline-offset-2 disabled:opacity-50" disabled={saving !== null} onClick={() => reject(word.word, false)} type="button">Not the same</button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {rejected?.words.length ? (
        <p className="mt-1 text-xs text-task-text-muted">Not the same, for everyone:{" "}
          {rejected.words.map((item) => (
            <span className="mr-2 inline-flex items-center gap-1" key={item.word}>{item.word}
              {rejected.can_save ? <button aria-label={`Undo not the same: ${item.word}`} className="min-h-8 font-semibold text-gold-secondary underline underline-offset-2 disabled:opacity-50" disabled={saving !== null} onClick={() => reject(item.word, true)} type="button">Undo</button> : null}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

export type CustomerWhyState = Readonly<{ why: CustomerSearchWhy; state: "idle" | "loading" | "ready" | "failed"; retry: () => void }>;

/** Why each customer on the page matched the data search (read for the shown rows only). It never fails silently. */
export function useCustomerDataWhy(terms: readonly CustomerDataTerm[], codes: readonly string[], scope: CustomerSearchScope | ""): CustomerWhyState {
  const termKey = JSON.stringify(terms);
  const codeKey = codes.join(",");
  const key = terms.length && codeKey ? `${termKey}|${codeKey}|${scope}` : "";
  // The answer keeps what it answers, so a new page never shows the old page's proof or a blank.
  const [answer, setAnswer] = useState<{ key: string; why: CustomerSearchWhy; failed: boolean }>({ key: "", why: {}, failed: false });
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);
  useEffect(() => {
    const mine = ++request.current;
    if (!key) return;
    setAnswer((value) => value.failed ? { key: "", why: {}, failed: false } : value);
    loadCustomerDataWhy(terms, codeKey.split(","), scope)
      .then((why) => { if (mine === request.current) setAnswer({ key, why, failed: false }); })
      .catch(() => { if (mine === request.current) setAnswer({ key, why: {}, failed: true }); });
    // The terms, codes and scope are in the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  if (!key) return { why: {}, state: "idle", retry };
  if (answer.key !== key) return { why: {}, state: "loading", retry };
  return { why: answer.why, state: answer.failed ? "failed" : "ready", retry };
}
