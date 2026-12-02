import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronDown, ChevronRight, Search } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { useOptionalAuth } from "@/auth/AuthContext";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  decideCustomerStd, endCustomerStdRule, loadCustomerRefValues, loadCustomerStdOverview, loadCustomerStdQueue, loadCustomerStdRules,
  reprocessCustomerStd, reviewCustomerStdDraft, saveCustomerRefValue, setCustomerStdPolicy,
  type CustomerRefOption, type CustomerRefValue, type CustomerStdDecision, type CustomerStdField, type CustomerStdOverview,
  type CustomerStdQueue, type CustomerStdQueueItem, type CustomerStdRule,
} from "./api";
import { formatDate } from "./format";
import { CleanAllWithAi, CustomerStdAiPanel } from "./CustomerStdAiPanel";
import { CleanUpByRules } from "./CustomerStdRulesPanel";
import { CustomerStdInbox } from "./CustomerStdInbox";
import { CustomerNameReview } from "./CustomerNameReview";
import { hasPermission } from "@jewelos/core";

type Can = CustomerStdOverview["can"];

/** Answers of a field that are settled, waiting for a person, and not read yet. */
function fieldProgress(field: CustomerStdField) {
  const s = field.statuses;
  // "decided": a person said what the spelling means; its customers are being updated (migration 0459).
  const settled = (s.standardized ?? 0) + (s.missing ?? 0) + (s.invalid ?? 0) + (s.other ?? 0) + (s.decided ?? 0);
  const toCheck = (s.unmapped ?? 0) + (s.ambiguous ?? 0) + (s.wrong_field ?? 0);
  const counted = Object.values(s).reduce((total, n) => total + n, 0);
  const read = counted - (s.pending ?? 0);
  const notRead = (s.pending ?? 0) + Math.max(0, field.observations - counted);
  // Rounded down, and never 100% while anything is unread or unclear (owner brief 2026-11-30).
  const raw = read > 0 ? Math.floor((settled / read) * 100) : 0;
  return { settled, toCheck, notRead, percent: toCheck + notRead > 0 ? Math.min(raw, 99) : raw };
}

function tabClass(active: boolean): string {
  return cn("min-h-10 rounded-lg border px-4 text-sm font-semibold", active ? "border-gold bg-gold/15 text-task-text" : "border-task-border text-task-text-muted hover:border-gold/50");
}

/** What one value of this field is called, for buttons ("city", "community"). */
function noun(field: CustomerStdField): string {
  return field.policy === "place" ? "place" : field.label.toLowerCase().replace(/ \(.*\)$/, "");
}

/**
 * Clean up customer data (/crm/master/standards, migration 0455). For each
 * field, the different ways a value was written are listed, most customers
 * first; a person says once what each means and every customer with it (and
 * every future import) follows. What was written is never deleted.
 */
export function CustomerStandardsView({ onBack, onOpenClient }: { onBack: () => void; onOpenClient?: ((code: string) => void) | undefined }) {
  const [overview, setOverview] = useState<CustomerStdOverview | null>(null);
  const [field, setField] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"inbox" | "fields" | "names">("inbox");
  const auth = useOptionalAuth();
  const canNames = Boolean(auth?.access && hasPermission(auth.access, "customers.review_data"));
  const [round, setRound] = useState(0);
  const reload = useCallback(() => {
    loadCustomerStdOverview().then((value) => { setOverview(value); setField((current) => current ?? value.fields.find((item) => item.policy !== "none")?.key ?? null); })
      .catch((reason: unknown) => setError(errorMessage(reason)));
  }, []);
  useEffect(() => { reload(); }, [reload]);
  const selected = overview?.fields.find((item) => item.key === field) ?? null;
  const on = (overview?.fields ?? []).filter((item) => item.policy !== "none");
  const off = (overview?.fields ?? []).filter((item) => item.policy === "none");

  return (
    <section className="w-full">
      <Button className="-ml-2" onClick={onBack} variant="ghost"><ArrowLeft className="h-4 w-4" />Customer list</Button>
      <header className="mb-4 mt-1">
        <h1 className="font-display text-[1.9rem] font-semibold leading-tight text-task-text sm:text-[2.2rem]">Clean up customer data</h1>
        <p className="mt-1 text-sm text-task-text-muted">
          Rules clean every field first; the AI only gets what rules cannot do, when you start it. You decide what neither was sure of, under "Needs you". Nothing written is ever deleted.
        </p>
      </header>
      {error ? <div className="mb-3"><Notice tone="danger">{error}</Notice></div> : null}
      {!overview && !error ? <p className="mt-6 text-center text-task-text-muted">Loading…</p> : null}

      {overview ? <CleanUpByRules can={overview.can} onChanged={() => { reload(); setRound((value) => value + 1); }} onOpenField={(key) => { setField(key); setTab("fields"); }} /> : null}
      {overview ? <CleanAllWithAi can={overview.can} onChanged={() => { reload(); setRound((value) => value + 1); }} /> : null}
      {overview ? (
        <div className="mb-3 flex gap-2" role="tablist">
          <button aria-selected={tab === "inbox"} className={tabClass(tab === "inbox")} onClick={() => setTab("inbox")} role="tab" type="button">Needs you</button>
          <button aria-selected={tab === "fields"} className={tabClass(tab === "fields")} onClick={() => setTab("fields")} role="tab" type="button">By field</button>
          {canNames ? <button aria-selected={tab === "names"} className={tabClass(tab === "names")} onClick={() => setTab("names")} role="tab" type="button">Names</button> : null}
        </div>
      ) : null}
      {overview && tab === "inbox" ? (
        <CustomerStdInbox can={overview.can} key={round} onChanged={reload}
          editor={(item, onDecide) => item.field_policy === "place"
            ? <PlacePicker canCreate={overview.can.reference} kinds={["locality", "city", "district", "state", "country"]} onPick={(option) => onDecide({ map: option.code })} placeholder="Find the place" />
            : <ValueSearch domain={item.field_domain ?? item.field} onPick={(option) => onDecide({ map: option.code })} placeholder="Find the value"
                onAdd={overview.can.reference ? (name) => (
                  <Button className="px-3" onClick={() => onDecide({ create: { label: titleCase(name) } })} variant="secondary">Add "{titleCase(name)}" as a new value</Button>
                ) : undefined} />} />
      ) : null}
      {overview && tab === "names" && canNames ? <CustomerNameReview onOpenClient={onOpenClient} /> : null}
      {overview && tab === "fields" ? (
        <div className="grid gap-4 lg:grid-cols-[17rem_1fr]">
          <nav aria-label="Fields" className="space-y-2">
            {on.map((item) => <FieldCard active={item.key === field} field={item} key={item.key} onClick={() => setField(item.key)} />)}
            {off.length ? (
              <details className="rounded-xl border border-task-border bg-task-bg p-2">
                <summary className="cursor-pointer text-sm font-semibold text-task-text">Other fields ({off.length})</summary>
                <div className="mt-2 space-y-1">
                  {off.map((item) => (
                    <button className={cn("block w-full rounded-lg px-2 py-1 text-left text-sm", item.key === field ? "bg-gold/15 text-task-text" : "text-task-text-muted hover:text-task-text")} key={item.key} onClick={() => setField(item.key)} type="button">
                      {item.label}
                    </button>
                  ))}
                </div>
              </details>
            ) : null}
          </nav>
          <div className="min-w-0">
            {selected ? <FieldPanel can={overview.can} field={selected} key={selected.key} onChanged={reload} /> : <p className="text-task-text-muted">Choose a field.</p>}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function FieldCard({ field, active, onClick }: { field: CustomerStdField; active: boolean; onClick: () => void }) {
  const p = fieldProgress(field);
  return (
    <button aria-current={active ? "true" : undefined} className={cn("w-full rounded-xl border p-3 text-left", active ? "border-gold bg-gold/10" : "border-task-border bg-task-bg hover:border-gold/50")} onClick={onClick} type="button">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-[15px] font-semibold text-task-text">{field.label}</span>
        <span className="text-sm font-semibold text-task-text">{p.percent}% clean</span>
      </span>
      <span aria-hidden className="mt-2 block h-1.5 overflow-hidden rounded-full bg-task-border"><span className="block h-full bg-gold" style={{ width: `${p.percent}%` }} /></span>
      <span className="mt-1 block text-xs text-task-text-muted">
        {p.toCheck ? `${p.toCheck.toLocaleString("en-IN")} answers not clean yet` : "All answers clean"}
        {p.notRead ? ` · ${p.notRead.toLocaleString("en-IN")} still being read` : ""}
      </span>
    </button>
  );
}

function FieldPanel({ field, can, onChanged }: { field: CustomerStdField; can: Can; onChanged: () => void }) {
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);
  if (field.policy === "none") {
    const turnOn = async (multi: boolean) => {
      setBusy(true); setFailure(null);
      try { await setCustomerStdPolicy(field.key, "reference", multi); onChanged(); } catch (reason) { setFailure(errorMessage(reason)); } finally { setBusy(false); }
    };
    return (
      <div className="rounded-2xl border border-task-border bg-task-bg p-4 shadow-card">
        <h2 className="text-lg font-semibold text-task-text">{field.label}</h2>
        <p className="mt-1 text-sm text-task-text">
          {field.observations.toLocaleString("en-IN")} answers from {field.customers.toLocaleString("en-IN")} customers. They are shown exactly as written.
        </p>
        <p className="mt-2 text-sm text-task-text-muted">Turn clean-up on to group the different spellings of this field into one list of correct values. You will then say what each spelling means.</p>
        {failure ? <div className="mt-2"><Notice tone="danger">{failure}</Notice></div> : null}
        {can.policies ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void turnOn(false)}>Turn on clean-up</Button>
            <Button disabled={busy} onClick={() => void turnOn(true)} variant="secondary">Turn on (one answer can hold several values, like "Tamil, Kannada")</Button>
          </div>
        ) : <p className="mt-3 text-sm text-task-text-muted">Ask someone allowed to manage field standards to turn this on.</p>}
      </div>
    );
  }
  const p = fieldProgress(field);
  // Approving or rejecting AI suggestions changes which spellings are open.
  const afterAi = () => { setRound((value) => value + 1); onChanged(); };
  return (
    <div>
      <div className="mb-3 rounded-2xl border border-task-border bg-task-bg p-4 shadow-card">
        <h2 className="text-lg font-semibold text-task-text">{field.label}</h2>
        {field.meaning ? <p className="text-sm text-task-text-muted">{field.meaning}</p> : null}
        <p className="mt-2 text-sm text-task-text">
          {p.percent}% of answers are clean. {p.toCheck ? `${p.toCheck.toLocaleString("en-IN")} answers need you.` : ""}
          {p.notRead ? ` ${p.notRead.toLocaleString("en-IN")} answers are still being read for the first time (about 12,000 a minute); until a customer's answer is read, the filters show it as it was written.` : ""}
        </p>
      </div>
      <CustomerStdAiPanel can={can} field={field} onChanged={afterAi}
        editor={(onPick) => field.policy === "place"
          ? <PlacePicker canCreate={can.reference} kinds={["locality", "city", "district", "state", "country"]} onPick={onPick} placeholder="Find the place" />
          : <ValueSearch domain={field.domain ?? field.key} onPick={onPick} placeholder={`Find the ${noun(field)}`} />} />
      <Section title="Decide yourself (every spelling still open, including ones the AI has not read)"><Spellings can={can} field={field} key={round} onChanged={onChanged} /></Section>
      <Section title="Decisions made (and undo)"><Decisions can={can} field={field} onChanged={onChanged} /></Section>
      {field.domain ? <Section title={`The list of correct values${field.values ? ` (${field.values.toLocaleString("en-IN")})` : ""}`}><ApprovedList can={can} domain={field.domain} place={field.policy === "place"} /></Section> : null}
      {can.reprocess ? (
        <Section title="Read every answer again">
          <p className="mb-2 text-sm text-task-text-muted">Only needed after a big change. It runs in the background.</p>
          <Button onClick={() => { void reprocessCustomerStd(field.key).then(onChanged).catch(() => undefined); }} variant="secondary">Read every {field.label} answer again</Button>
        </Section>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3 rounded-2xl border border-task-border bg-task-bg">
      <button aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-3 text-left text-[15px] font-semibold text-task-text" onClick={() => setOpen(!open)} type="button">
        {open ? <ChevronDown aria-hidden className="h-4 w-4" /> : <ChevronRight aria-hidden className="h-4 w-4" />}{title}
      </button>
      {open ? <div className="px-4 pb-4">{children}</div> : null}
    </div>
  );
}

/** The spellings waiting for a person, most customers first. */
function Spellings({ field, can, onChanged }: { field: CustomerStdField; can: Can; onChanged: () => void }) {
  const [queue, setQueue] = useState<CustomerStdQueue | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(typed); setOffset(0); }, 300);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const load = useCallback(() => {
    let current = true;
    loadCustomerStdQueue(field.key, "open", offset, search)
      .then((value) => { if (current) setQueue(value); })
      .catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [field.key, offset, search]);
  useEffect(() => load(), [load]);
  const decide = async (item: CustomerStdQueueItem, decision: CustomerStdDecision, meaning: string) => {
    setError(null); setDone(null);
    try {
      const result = await decideCustomerStd(field.key, item.input_key, decision, null);
      const spelled = item.examples[0] ?? item.input_key;
      setDone(result.status === "draft"
        ? `Suggested: "${spelled}" means ${meaning}. Someone who can approve will confirm it.`
        : `Done: "${spelled}" means ${meaning}. ${result.customers.toLocaleString("en-IN")} customers update in a minute or two.`);
      setQueue((current) => current && { ...current, total: Math.max(0, current.total - 1), items: current.items.filter((other) => other.input_key !== item.input_key) });
      onChanged();
    } catch (reason) { setError(errorMessage(reason)); }
  };
  const allowed = can.approve || can.suggest;
  return (
    <div>
      <h3 className="mb-1 text-[15px] font-semibold text-task-text">Spellings to check</h3>
      <p className="mb-2 text-sm text-task-text-muted">{queue ? `${queue.total.toLocaleString("en-IN")} spellings, the ones with most customers first.` : "Loading…"}</p>
      <label className="mb-3 flex min-h-10 items-center gap-2 rounded-lg border border-task-border bg-task-bg px-3">
        <Search aria-hidden className="h-4 w-4 text-task-text-muted" />
        <input aria-label="Find a spelling" className="min-w-0 flex-1 bg-transparent text-sm text-task-text outline-none" onChange={(event) => setTyped(event.target.value)} placeholder="Find a spelling, e.g. Patil or Test" value={typed} />
      </label>
      {error ? <div className="mb-3"><Notice tone="danger">{error}</Notice></div> : null}
      {done ? <div className="mb-3"><Notice tone="success">{done}</Notice></div> : null}
      {queue && queue.total === 0 ? (
        <p className="rounded-xl border border-task-border bg-task-bg p-4 text-sm text-task-text">
          <Check aria-hidden className="mr-1 inline h-4 w-4 text-success" />Nothing to check{queue.still_reading ? ` yet: ${queue.still_reading.toLocaleString("en-IN")} spellings are still being read` : ""}.
        </p>
      ) : null}
      {(queue?.items ?? []).map((item) => <Spelling allowed={allowed} canCreate={can.reference} field={field} item={item} key={item.input_key} onDecide={decide} />)}
      {queue && queue.total > 25 ? (
        <div className="flex items-center justify-between gap-2">
          <Button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 25))} variant="secondary">Previous</Button>
          <span className="text-sm text-task-text-muted">{offset + 1}–{Math.min(queue.total, offset + 25)} of {queue.total.toLocaleString("en-IN")}</span>
          <Button disabled={offset + 25 >= queue.total} onClick={() => setOffset(offset + 25)} variant="secondary">Next</Button>
        </div>
      ) : null}
    </div>
  );
}

const PROBLEM = { wrong_field: "Looks like it belongs to another field.", ambiguous: "This name exists in more than one place.", unmapped: "" } as Record<string, string>;

function Spelling({ field, item, allowed, canCreate, onDecide }: {
  field: CustomerStdField; item: CustomerStdQueueItem; allowed: boolean; canCreate: boolean;
  onDecide: (item: CustomerStdQueueItem, decision: CustomerStdDecision, meaning: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<"none" | "find" | "new" | "level" | "not">("none");
  const place = field.policy === "place";
  const options: CustomerRefOption[] = [...item.candidates, ...item.suggestions.filter((one) => !item.candidates.some((other) => other.code === one.code))];
  const describe = (option: CustomerRefOption) => place
    ? `${option.label}${option.kind === "locality" && option.parent ? ` (area of ${option.parent})` : option.parent ? `, ${option.parent}` : ""}`
    : option.label;
  return (
    <article aria-label={item.examples[0] ?? item.input_key} className="mb-3 rounded-2xl border border-task-border bg-task-bg p-4 shadow-card">
      <p className="text-lg font-semibold text-task-text">{item.examples.map((example) => `"${example}"`).join("  ·  ") || item.input_key}</p>
      <p className="text-sm text-task-text-muted">
        {item.customers.toLocaleString("en-IN")} customers{item.sources.length ? ` · written in ${item.sources.join(", ")}` : ""}
      </p>
      {PROBLEM[item.status] ? <p className="mt-1 text-sm text-task-text">{PROBLEM[item.status]}</p> : null}
      {allowed ? (
        <>
          <p className="mt-3 text-sm font-semibold text-task-text">What does this mean?</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {options.map((option) => (
              <Button key={option.code} onClick={() => void onDecide(item, { map: option.code }, describe(option))}>It's {describe(option)}</Button>
            ))}
            <Button onClick={() => setMode(mode === "find" ? "none" : "find")} variant="secondary"><Search className="h-4 w-4" />Something else…</Button>
            {canCreate ? <Button onClick={() => setMode(mode === "new" ? "none" : "new")} variant="secondary">Add as new {place ? "place" : "value"}…</Button> : null}
            {place ? <Button onClick={() => setMode(mode === "level" ? "none" : "level")} variant="secondary">It's a state or country…</Button> : null}
            <Button onClick={() => setMode(mode === "not" ? "none" : "not")} variant="ghost">Not a real {noun(field)}…</Button>
          </div>
          {mode === "find" && field.domain ? <ValueSearch domain={field.domain} onPick={(option) => void onDecide(item, { map: option.code }, describe(option))} /> : null}
          {mode === "level" ? <StateOrCountry canCreate={canCreate} onPick={(level, option) => void onDecide(item, { move: { field: level, code: option.code } }, `the ${level} ${option.label}`)} /> : null}
          {mode === "new" && field.domain ? (
            <NewValue canCreate={canCreate} defaultLabel={item.examples[0] ?? ""} domain={field.domain} place={place}
              onCreate={(label, kind, parent, where) => void onDecide(item, { create: { label, ...(kind ? { kind } : {}), ...(parent ? { parent } : {}) } }, `${label}${where}`)} />
          ) : null}
          {mode === "not" ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button onClick={() => void onDecide(item, { status: "missing" }, "nothing was given")} variant="secondary">Blank: nothing was given</Button>
              <Button onClick={() => void onDecide(item, { status: "invalid" }, "a wrong or meaningless entry")} variant="secondary">Wrong or meaningless</Button>
              <Button onClick={() => void onDecide(item, { status: "other" }, "Other")} variant="secondary">Other</Button>
              <Button onClick={() => void onDecide(item, { status: "ambiguous" }, "unclear")} variant="secondary">Can't tell</Button>
            </div>
          ) : null}
        </>
      ) : null}
    </article>
  );
}

/** Find a correct value by any of its names. */
function ValueSearch({ domain, onPick, kinds, placeholder = "Type a name", onAdd }: {
  domain: string; onPick: (option: CustomerRefOption) => void; kinds?: readonly string[]; placeholder?: string;
  /** Buttons to add the typed name when it is not in the list. */
  onAdd?: ((name: string) => ReactNode) | undefined;
}) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<CustomerRefValue[]>([]);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      loadCustomerRefValues(domain, query).then((page) => { if (current) setItems(page.items); }).catch(() => { if (current) setItems([]); });
    }, 300);
    return () => { current = false; window.clearTimeout(timer); };
  }, [domain, query]);
  const shown = items.filter((item) => item.active && (!kinds || (item.kind && kinds.includes(item.kind)))).slice(0, 30);
  return (
    <div className="mt-2 rounded-xl border border-task-border p-2">
      <input aria-label="Find a value" autoFocus className="field mb-1" onChange={(event) => setQuery(event.target.value)} placeholder={placeholder} value={query} />
      <div className="max-h-56 overflow-y-auto">
        {shown.map((item) => (
          <button className="block w-full rounded-lg px-2 py-2 text-left text-sm text-task-text hover:bg-gold/10" key={item.code}
            onClick={() => onPick({ code: item.code, label: item.label, kind: item.kind, parent: item.parent?.label ?? null })} type="button">
            <span className="font-medium">{item.label}</span>
            <span className="text-task-text-muted">{item.kind === "locality" && item.parent ? ` · area of ${item.parent.label}` : item.parent ? ` · ${item.parent.label}` : ""}{item.kind && item.kind !== "locality" ? ` · ${item.kind}` : ""}</span>
          </button>
        ))}
        {shown.length === 0 ? <p className="px-2 py-1 text-sm text-task-text-muted">No match{onAdd ? "" : ". Try another spelling"}.</p> : null}
      </div>
      {onAdd && query.trim() && !shown.some((item) => item.label.toLowerCase() === query.trim().toLowerCase()) ? <div className="mt-2">{onAdd(query.trim())}</div> : null}
    </div>
  );
}

function StateOrCountry({ canCreate, onPick }: { canCreate: boolean; onPick: (level: "state" | "country", option: CustomerRefOption) => void }) {
  return (
    <div>
      <p className="mt-2 text-sm text-task-text-muted">It will be kept as the customer's state or country, not as a city. No city is made up.</p>
      <PlacePicker canCreate={canCreate} kinds={["state", "country"]} onPick={(option) => onPick(option.kind === "country" ? "country" : "state", option)} placeholder="Type the state or country" />
    </div>
  );
}

const PLACE_WORD: Record<string, string> = { locality: "area", city: "city", district: "district", state: "state", country: "country" };
/** What a new place of a kind sits in. */
const PLACE_PARENT: Record<string, readonly string[]> = { locality: ["city"], city: ["state", "country"], district: ["state"], state: ["country"], country: [] };

/**
 * Pick a place of the given kinds, or add it when it is not in the list yet:
 * a new city asks for its state, a new state for its country (India first).
 */
function PlacePicker({ kinds, canCreate, onPick, placeholder }: {
  kinds: readonly string[]; canCreate: boolean; onPick: (option: CustomerRefOption) => void; placeholder: string;
}) {
  const [adding, setAdding] = useState<{ label: string; kind: string } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const create = async (label: string, kind: string, parent: CustomerRefOption | null) => {
    setFailure(null);
    try {
      const saved = await saveCustomerRefValue({ action: "create", domain: "place", label, kind, parent: parent?.code ?? null });
      onPick({ code: saved.code, label, kind, parent: parent?.label ?? null });
    } catch (reason) { setFailure(errorMessage(reason)); }
  };
  if (adding) {
    const parents = PLACE_PARENT[adding.kind] ?? [];
    return (
      <div className="mt-2 rounded-xl border border-gold/50 p-2">
        <p className="text-sm text-task-text">New {PLACE_WORD[adding.kind]}: <span className="font-semibold">{adding.label}</span>{" "}
          <Button onClick={() => setAdding(null)} variant="ghost">Cancel</Button></p>
        {failure ? <p className="text-sm text-danger">{failure}</p> : null}
        {parents.length ? (
          <PlacePicker canCreate={canCreate} kinds={parents} onPick={(parent) => void create(adding.label, adding.kind, parent)}
            placeholder={`Which ${parents.map((kind) => PLACE_WORD[kind]).join(" or ")} is ${adding.label} in?`} />
        ) : <div className="mt-1"><Button onClick={() => void create(adding.label, adding.kind, null)}>Add {adding.label}</Button></div>}
      </div>
    );
  }
  return (
    <ValueSearch domain="place" kinds={kinds} onPick={onPick} placeholder={placeholder}
      onAdd={canCreate ? (name) => (
        <span className="flex flex-wrap gap-2">
          {kinds.map((kind) => (
            <Button key={kind} onClick={() => setAdding({ label: titleCase(name), kind })} variant="secondary">Add "{titleCase(name)}" as a new {PLACE_WORD[kind]}</Button>
          ))}
        </span>
      ) : undefined} />
  );
}

function NewValue({ domain, place, defaultLabel, canCreate, onCreate }: {
  domain: string; place: boolean; defaultLabel: string; canCreate: boolean;
  onCreate: (label: string, kind: string | null, parent: string | null, where: string) => void;
}) {
  const [label, setLabel] = useState(titleCase(defaultLabel));
  const [kind, setKind] = useState<"locality" | "city">("locality");
  const [parent, setParent] = useState<CustomerRefOption | null>(null);
  const ready = label.trim() !== "" && (!place || parent !== null);
  return (
    <div className="mt-2 grid gap-3 rounded-xl border border-task-border p-3">
      <label className="grid gap-1 text-sm text-task-text">
        Correct name
        <input className="field" onChange={(event) => setLabel(event.target.value)} value={label} />
      </label>
      {place ? (
        <>
          <fieldset className="flex flex-wrap gap-4 text-sm text-task-text">
            <legend className="mb-1">It is</legend>
            <label className="flex items-center gap-2"><input checked={kind === "locality"} onChange={() => { setKind("locality"); setParent(null); }} type="radio" />an area of a city</label>
            <label className="flex items-center gap-2"><input checked={kind === "city"} onChange={() => { setKind("city"); setParent(null); }} type="radio" />a city or town</label>
          </fieldset>
          {parent ? (
            <p className="text-sm text-task-text">{kind === "locality" ? "Area of" : "In"} <span className="font-semibold">{parent.label}</span> <Button onClick={() => setParent(null)} variant="ghost">Change</Button></p>
          ) : (
            <PlacePicker canCreate={canCreate} kinds={kind === "locality" ? ["city"] : ["state", "country"]} onPick={setParent}
              placeholder={kind === "locality" ? "Which city is it in?" : "Which state is it in?"} />
          )}
        </>
      ) : null}
      <div className="flex justify-end">
        <Button disabled={!ready} onClick={() => onCreate(label.trim(), place ? kind : null, parent?.code ?? null,
          place && parent ? (kind === "locality" ? ` (area of ${parent.label})` : `, ${parent.label}`) : "")}>Add and use</Button>
      </div>
      {domain === "place" ? null : <p className="text-xs text-task-text-muted">It joins the list of correct values for this field.</p>}
    </div>
  );
}

function titleCase(text: string): string {
  return text.trim().toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

const OUTPUT_TEXT: Record<string, string> = { missing: "nothing was given", invalid: "wrong or meaningless", other: "Other", ambiguous: "can't tell" };

function Decisions({ field, can, onChanged }: { field: CustomerStdField; can: Can; onChanged: () => void }) {
  const [rules, setRules] = useState<CustomerStdRule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { loadCustomerStdRules(field.key).then(setRules).catch((reason: unknown) => setError(errorMessage(reason))); }, [field.key]);
  useEffect(() => { load(); }, [load]);
  const run = async (work: () => Promise<void>) => {
    setError(null);
    try { await work(); load(); onChanged(); } catch (reason) { setError(errorMessage(reason)); }
  };
  const shown = (rules ?? []).filter((rule) => rule.status === "approved" || rule.status === "draft");
  return (
    <div>
      {error ? <div className="mb-3"><Notice tone="danger">{error}</Notice></div> : null}
      {rules && shown.length === 0 ? <p className="text-sm text-task-text-muted">No decisions yet.</p> : null}
      <ul className="space-y-2">
        {shown.map((rule) => (
          <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-task-border p-3" key={rule.id}>
            <span className="min-w-0 text-sm text-task-text">
              "{rule.input_key}" means <span className="font-semibold">{rule.outputs.map((output) => output.label ?? (output.status ? OUTPUT_TEXT[output.status] ?? output.status : output.code)).join(" and ")}</span>
              <span className="block text-xs text-task-text-muted">
                {rule.status === "draft" ? "Suggested" : "Decided"} by {rule.approved_by ?? rule.created_by ?? "the starting setup"} on {formatDate(rule.approved_at ?? rule.created_at)}
              </span>
            </span>
            <span className="flex gap-2">
              {rule.status === "approved" && can.rollback ? (
                <Button onClick={() => { const reason = window.prompt("Why undo this decision?"); if (reason) void run(() => endCustomerStdRule(rule.id, reason)); }} variant="ghost">Undo</Button>
              ) : null}
              {rule.status === "draft" && can.approve ? (
                <>
                  <Button onClick={() => void run(() => reviewCustomerStdDraft(rule.id, true))} variant="secondary">Approve</Button>
                  <Button onClick={() => void run(() => reviewCustomerStdDraft(rule.id, false))} variant="ghost">Reject</Button>
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ApprovedList({ domain, can, place }: { domain: string; can: Can; place: boolean }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<{ total: number; items: CustomerRefValue[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { loadCustomerRefValues(domain, query).then(setPage).catch((reason: unknown) => setError(errorMessage(reason))); }, [domain, query]);
  useEffect(() => { const timer = window.setTimeout(load, 300); return () => window.clearTimeout(timer); }, [load]);
  const save = async (request: Readonly<Record<string, string | null | undefined>>) => {
    setError(null);
    try { await saveCustomerRefValue(request); load(); } catch (reason) { setError(errorMessage(reason)); }
  };
  return (
    <div>
      <input aria-label="Find a value" className="field mb-3" onChange={(event) => setQuery(event.target.value)} placeholder="Find a value by any spelling" value={query} />
      {error ? <div className="mb-3"><Notice tone="danger">{error}</Notice></div> : null}
      <ul className="space-y-2">
        {(page?.items ?? []).map((item) => (
          <li className={cn("rounded-xl border border-task-border p-3", !item.active && "opacity-60")} key={item.code}>
            <p className="text-sm font-semibold text-task-text">
              {item.label}
              <span className="font-normal text-task-text-muted">
                {place && item.kind ? ` · ${item.kind === "locality" ? `area${item.parent ? ` of ${item.parent.label}` : ""}` : `${item.kind}${item.parent ? `, ${item.parent.label}` : ""}`}` : ""}
                {` · ${item.customers.toLocaleString("en-IN")} customers`}
                {!item.active ? (item.superseded_by ? ` · now part of ${item.superseded_by}` : " · switched off") : ""}
              </span>
            </p>
            <p className="text-xs text-task-text-muted">Also written as: {item.aliases.length ? item.aliases.join(", ") : "—"}</p>
            {can.reference ? (
              <div className="mt-1 flex flex-wrap gap-2">
                <Button onClick={() => { const label = window.prompt("Correct name", item.label); if (label) void save({ action: "rename", code: item.code, label }); }} variant="ghost">Rename</Button>
                <Button onClick={() => { const aliases = window.prompt(`Other spellings of ${item.label}, separated by |`); if (aliases) void save({ action: "alias", code: item.code, aliases }); }} variant="ghost">Add spellings</Button>
                <Button onClick={() => void save({ action: item.active ? "deactivate" : "activate", code: item.code })} variant="ghost">{item.active ? "Switch off" : "Switch on"}</Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {page && page.total > page.items.length ? <p className="mt-2 text-xs text-task-text-muted">Showing {page.items.length} of {page.total.toLocaleString("en-IN")}; search to find others.</p> : null}
    </div>
  );
}
