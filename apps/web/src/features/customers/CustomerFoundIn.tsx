import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, X } from "@/components/icons";
import { customerDataTermLabel, customerListFilterPayload, type CustomerDataTerm, type CustomerListFilters } from "@jewelos/core";
import {
  customerPlaceOn, customerPlacePartlyOff, customerSearchOffCount, withAllCustomerPlaces, withCustomerPlace, withCustomerPlaceSource, withCustomerPlaceText, withOnlyCustomerPlace,
  type CustomerFoundLine, type CustomerFoundPlace, type CustomerFoundPlaces,
} from "@jewelos/core/customerSearchPlaces";
import { Button, Modal } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadCustomerFoundPlace, loadCustomerFoundPlaces } from "./api";
import { CustomerSearchProofLine } from "./CustomerSearchProof";
import { SkeletonRows } from "./crmUi";

const n = (value: number) => value.toLocaleString("en-IN");
const FIRST_LINES = 8;
const LINK = "min-h-9 rounded-md px-1 text-[13px] font-semibold text-gold-secondary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50";

/** What the panel's answer depends on: who is in the list, not its order. */
function requestKey(filters: CustomerListFilters): string {
  const { sort: _sort, ...payload } = customerListFilterPayload(filters);
  return JSON.stringify(payload);
}
/** The same search whatever is switched off, so that the lines keep their order while someone presses them. */
const searchKey = (terms: readonly CustomerDataTerm[]) => JSON.stringify(terms.map(({ off: _off, ...term }) => term));

function failure(reason: unknown): string {
  const text = errorMessage(reason);
  if (/could not find the function|schema cache/i.test(text)) return "The database is waiting for an update. Ask the person who runs JewelOS updates to apply it.";
  if (/took too long|statement timeout|canceling statement/i.test(text)) return "The database took too long to answer. Type more letters, or choose Close or Exact.";
  return text;
}

type Loaded = Readonly<{ key: string; search: string; places: CustomerFoundPlaces }>;

function useFoundPlaces(filters: CustomerListFilters) {
  const key = requestKey(filters);
  const search = searchKey(filters.dataTerms ?? []);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<{ key: string; text: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);
  const order = useRef<{ search: string; keys: string[] }>({ search: "", keys: [] });
  useEffect(() => {
    const mine = ++request.current;
    setFailed(null);
    loadCustomerFoundPlaces(filters)
      .then((places) => { if (mine === request.current) setLoaded({ key, search, places }); })
      .catch((reason: unknown) => { if (mine === request.current) setFailed({ key, text: failure(reason) }); });
    // The filters' content is in the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  // Lines of the search before are never shown under this one.
  const places = loaded?.search === search ? loaded.places : null;
  const lines = useMemo(() => {
    if (!places) return [];
    const id = (line: CustomerFoundLine) => `${line.term}:${line.place}`;
    if (order.current.search !== search) order.current = { search, keys: [] };
    const known = order.current.keys;
    for (const line of places.lines) if (!known.includes(id(line))) known.push(id(line));
    return [...places.lines].sort((a, b) => a.term - b.term || known.indexOf(id(a)) - known.indexOf(id(b)));
  }, [places, search]);
  return { places, lines, updating: loaded?.key !== key, failed: failed?.key === key ? failed.text : null, retry: () => setAttempt((value) => value + 1) };
}

function Switch({ on, partly = false, label, onChange }: { on: boolean; partly?: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button aria-checked={on} aria-label={partly ? `${label} (partly on)` : label} className="grid h-11 w-12 shrink-0 place-items-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onChange(!on)} role="switch" type="button">
      <span aria-hidden className={cn("relative h-6 w-10 rounded-full border transition-colors motion-reduce:transition-none", on ? partly ? "border-gold bg-gold/40" : "border-gold bg-gold" : "border-task-text-muted bg-task-muted")}>
        <span className={cn("absolute top-0.5 size-[1.125rem] rounded-full transition-all motion-reduce:transition-none", on ? "left-[1.1875rem] bg-task-bg" : "left-0.5 bg-task-text-muted")} />
      </span>
    </button>
  );
}

type PanelProps = Readonly<{ filters: CustomerListFilters; onTerms: (terms: CustomerDataTerm[]) => void; onClose: () => void }>;

/** "Found in" beside the list on a wide screen, over it as a sheet on a phone. */
export function CustomerFoundIn({ beside, top, ...props }: PanelProps & Readonly<{ beside: boolean; /** Where it sticks, under the bar that stays in view. */ top: number }>) {
  const headingId = useId();
  if (!beside) return <Modal onClose={props.onClose} title="Found in"><Panel {...props} /></Modal>;
  return (
    <aside aria-labelledby={headingId} className="ds-card sticky w-[22.5rem] shrink-0 self-start overflow-y-auto overscroll-contain p-4" data-testid="found-in" style={{ top, maxHeight: `calc(100dvh - ${top + 16}px)` }}>
      <div className="mb-1 flex items-center gap-2">
        <h2 className="flex-1 text-base font-extrabold tracking-[-0.02em] text-task-text" id={headingId}>Found in</h2>
        <Button aria-label="Close Found in" className="size-10 shrink-0 rounded-full p-0" onClick={props.onClose} variant="ghost"><X aria-hidden className="h-4 w-4" /></Button>
      </div>
      <Panel {...props} />
    </aside>
  );
}

function Panel({ filters, onTerms }: PanelProps) {
  const terms = filters.dataTerms ?? [];
  const { places, lines, updating, failed, retry } = useFoundPlaces(filters);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (failed) {
    return <div className="py-3 text-sm text-task-text" role="alert"><p>Could not read where it was found. {failed}</p><button className={LINK} onClick={retry} type="button">Retry</button></div>;
  }
  if (!places) return <SkeletonRows label="Reading where it was found" rows={4} />;
  if (!lines.length) return <p className="py-3 text-sm text-task-text">Nobody in this list has it in a place that can be switched.</p>;
  const shown = all ? lines : lines.slice(0, FIRST_LINES);
  const off = customerSearchOffCount(terms);
  return (
    <div className="text-sm text-task-text">
      <p aria-live="polite" className="font-semibold tabular-nums">{n(places.total)} {places.total === 1 ? "client" : "clients"}{updating ? <span className="ml-2 font-normal text-task-text-muted">Updating…</span> : null}</p>
      <p className="mb-2 text-[13px] text-task-text-muted">A client can be in several places, so the lines do not add up.</p>
      <ul aria-busy={updating} className="divide-y divide-task-border border-y border-task-border">
        {shown.map((line, index) => {
          const id = `${line.term}:${line.place}`;
          const heading = terms.length > 1 && (index === 0 || shown[index - 1]!.term !== line.term) ? terms[line.term] : undefined;
          return (
            <li key={id}>
              {heading ? <p className="bg-task-muted px-2 py-1.5 text-[13px] font-semibold">{customerDataTermLabel(heading)}</p> : null}
              <Line filters={filters} line={line} lines={lines} onOpen={() => setOpen(open === id ? null : id)} onTerms={onTerms} open={open === id} updating={updating} />
            </li>
          );
        })}
      </ul>
      {lines.length > FIRST_LINES ? <button aria-expanded={all} className={LINK} onClick={() => setAll(!all)} type="button">{all ? "Show fewer" : `Show ${lines.length - FIRST_LINES} more`}</button> : null}
      <div className="mt-2 flex flex-wrap gap-x-4">
        <button className={LINK} disabled={lines.every((line) => !customerPlaceOn(terms[line.term], line))} onClick={() => onTerms(withAllCustomerPlaces(terms, lines, false))} type="button">Turn all off</button>
        <button className={LINK} disabled={off === 0} onClick={() => onTerms(withAllCustomerPlaces(terms, lines, true))} type="button">Turn all on</button>
      </div>
      {places.sorting ? (
        <p className="mt-2 rounded-lg bg-tint-amber px-3 py-2 text-[13px] text-tint-amber-ink">Sheet rows are still being sorted into places ({n(Math.max(0, (places.sorting.total ?? places.sorting.left) - places.sorting.left))} of {n(places.sorting.total ?? places.sorting.left)} clients). Until then some are under "Sheet rows, not sorted yet".</p>
      ) : null}
    </div>
  );
}

function Counts({ clients, only, on }: { clients: number; only: number; on: boolean }) {
  return <span className="block text-[13px] tabular-nums text-task-text-muted">{on ? <>{n(clients)}{only ? ` · ${n(only)} only here` : ""}</> : `${n(clients)} have it here`}</span>;
}

function Line({ line, lines, filters, open, updating, onOpen, onTerms }: Readonly<{ line: CustomerFoundLine; lines: readonly CustomerFoundLine[]; filters: CustomerListFilters; open: boolean; updating: boolean; onOpen: () => void; onTerms: (terms: CustomerDataTerm[]) => void }>) {
  const terms = filters.dataTerms ?? [];
  const term = terms[line.term];
  const on = customerPlaceOn(term, line);
  const bodyId = useId();
  const [sheet, setSheet] = useState<string | null>(null);
  const sources = line.sources ?? [];
  return (
    <div className="py-1">
      <div className="flex items-center gap-1">
        <Switch label={line.label} on={on} onChange={(next) => onTerms(withCustomerPlace(terms, line, next))} partly={customerPlacePartlyOff(term, line)} />
        <button aria-controls={bodyId} aria-expanded={open} className="flex min-h-11 min-w-0 flex-1 items-center gap-1 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onOpen} type="button">
          <span className={cn("min-w-0 flex-1", updating && "opacity-70")}>
            <span className={cn("block break-words font-semibold", !on && "text-task-text-muted")}>{line.label}</span>
            <Counts clients={line.clients} on={on} only={line.only} />
          </span>
          <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 text-task-text-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} />
        </button>
        <button aria-label={`Only ${line.label}`} className={cn(LINK, "shrink-0")} disabled={lines.length === 1 && on} onClick={() => onTerms(withOnlyCustomerPlace(terms, lines, line))} type="button">Only this</button>
      </div>
      {open ? (
        <div className="pb-2 pl-12" id={bodyId}>
          <Examples filters={filters} line={line} source={null} />
          <ul className="mt-1">
            {sources.map((item) => {
              const sourceOn = customerPlaceOn(term, { place: line.place, source: item.source });
              return (
                <li key={item.source}>
                  <div className="flex items-center gap-1">
                    <Switch label={`${line.label}, ${item.source}`} on={sourceOn} onChange={(next) => onTerms(withCustomerPlaceSource(terms, line, item.source, next))} partly={customerPlacePartlyOff(term, { place: line.place, source: item.source })} />
                    <button aria-expanded={sheet === item.source} aria-label={`What is written in ${item.source}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-1 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => setSheet(sheet === item.source ? null : item.source)} type="button">
                      <span className="min-w-0 flex-1"><span className={cn("block break-words font-medium", !sourceOn && "text-task-text-muted")}>{item.source}</span><Counts clients={item.clients} on={sourceOn} only={item.only} /></span>
                      <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 text-task-text-muted transition-transform motion-reduce:transition-none", sheet === item.source && "rotate-180")} />
                    </button>
                    {sources.length > 1 ? <button aria-label={`Only ${line.label}, ${item.source}`} className={cn(LINK, "shrink-0")} onClick={() => onTerms(withOnlyCustomerPlace(terms, lines, line, item.source))} type="button">Only this</button> : null}
                  </div>
                  {sheet === item.source ? <div className="pb-1 pl-12"><Texts filters={filters} line={line} onTerms={onTerms} source={item.source} /></div> : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function useFoundPlace(filters: CustomerListFilters, line: CustomerFoundLine, source: string | null) {
  const terms = filters.dataTerms ?? [];
  // What is written does not depend on what is switched off.
  const key = `${requestKey({ ...filters, dataTerms: terms.map(({ off: _off, ...term }) => term) })}|${line.term}|${line.place}|${source ?? ""}`;
  const [state, setState] = useState<{ key: string; place: CustomerFoundPlace | null; error: string | null }>({ key: "", place: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setState({ key: "", place: null, error: null });
    loadCustomerFoundPlace(filters, line.term, line.place, source)
      .then((place) => { if (current) setState({ key, place, error: null }); })
      .catch((reason: unknown) => { if (current) setState({ key, place: null, error: failure(reason) }); });
    return () => { current = false; };
    // The filters' content is in the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  return { ...(state.key === key ? state : { place: null, error: null }), retry: () => setAttempt((value) => value + 1) };
}

function Failed({ text, retry }: { text: string; retry: () => void }) {
  return <p className="text-[13px]" role="alert">Could not read the examples. {text} <button className={LINK} onClick={retry} type="button">Retry</button></p>;
}

function Examples({ filters, line, source }: { filters: CustomerListFilters; line: CustomerFoundLine; source: string | null }) {
  const { place, error, retry } = useFoundPlace(filters, line, source);
  if (error) return <Failed retry={retry} text={error} />;
  if (!place) return <p className="text-[13px] text-task-text-muted" role="status">Reading a few examples…</p>;
  if (!place.examples.length) return <p className="text-[13px] text-task-text-muted">No text to show.</p>;
  return <ul aria-label={`Examples from ${line.label}`} className="space-y-1">{place.examples.map((example, index) => <li key={index}><CustomerSearchProofLine line={example} /></li>)}</ul>;
}

/** The different texts of one sheet, each with its own switch; when there are many, a few examples. */
function Texts({ filters, line, source, onTerms }: { filters: CustomerListFilters; line: CustomerFoundLine; source: string; onTerms: (terms: CustomerDataTerm[]) => void }) {
  const terms = filters.dataTerms ?? [];
  const { place, error, retry } = useFoundPlace(filters, line, source);
  if (error) return <Failed retry={retry} text={error} />;
  if (!place) return <p className="text-[13px] text-task-text-muted" role="status">Reading what is written…</p>;
  const texts = place.texts;
  if (!texts) return place.examples.length ? <ul className="space-y-1">{place.examples.map((example, index) => <li key={index}><CustomerSearchProofLine line={example} /></li>)}</ul> : <p className="text-[13px] text-task-text-muted">No text to show.</p>;
  return (
    <ul aria-label={`What is written in ${source}`}>
      {texts.map((item) => {
        const on = customerPlaceOn(terms[line.term], { place: line.place, source, text: item.text });
        return (
          <li key={item.text}>
            <label className={cn("flex min-h-11 items-center gap-2 text-[13px]", !on && "text-task-text-muted")}>
              <input checked={on} className="h-5 w-5 shrink-0" onChange={(event) => onTerms(withCustomerPlaceText(terms, line, source, texts, item.text, event.target.checked))} type="checkbox" />
              <span className="min-w-0 flex-1 break-words">{item.written}</span><span className="tabular-nums text-task-text-muted">{n(item.clients)}</span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}
