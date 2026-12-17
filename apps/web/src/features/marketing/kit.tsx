import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Download, Filter, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { FORMS, financialYear, financialYearLabel, label, percent, periodRange, safeCell, tone, type ColumnDef, type FieldDef, type Format, type RefKind } from "@jewelos/core/marketing";
import { listMarketing, marketingWrite, saveMarketing, type Filters, type Page, type Saved } from "@jewelos/data/marketing/api";
import { Button, Modal } from "@/components/ui";
import { useAsyncData } from "@/features/analytics/useAsyncData";
import { Drawer, EmptyState, ErrorPanel, Pill, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The parts every Marketing screen is made of. What a form asks and what a table shows is in @jewelos/core/marketing. */
export type Option = Readonly<{ id: string; name: string; active: boolean; kind?: string; code?: string; channel_id?: string | null; workstream_id?: string; status?: string; ref?: string; unit?: string; aggregation?: string }>;
export type Boot = Readonly<{
  me: string; today: string; sees_all: boolean; sees_money: boolean; can: Readonly<Record<"manage" | "approve" | "verify" | "finance" | "meetings" | "export" | "settings", boolean>>;
  settings: Readonly<Record<string, unknown>> | null; waiting: Readonly<{ approvals: number }>;
  lookups: readonly Option[]; workstreams: readonly Option[]; types: readonly Option[]; agencies: readonly Option[]; kpis: readonly Option[]; branches: readonly (Option & Readonly<{ city: string | null }>)[]; people: readonly Option[]; campaigns: readonly Option[];
}>;
export type Any = Readonly<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any -- rows of database functions, shown by column definitions
type Market = Readonly<{ boot: Boot; tenantId: string; search: URLSearchParams; path: string; go: (to: string) => void; name: (id: unknown) => string; stamp: number; refresh: () => void }>;

const MarketContext = createContext<Market | null>(null);
export const MarketProvider = MarketContext.Provider;
export function useMarket(): Market {
  const market = useContext(MarketContext);
  if (!market) throw new Error("Marketing is not loaded");
  return market;
}

/** Loads for these dependencies; after any save it refreshes in place, without emptying the screen. */
export function useLoad<T>(load: () => Promise<T>, dependencies: readonly unknown[]) {
  const { stamp } = useMarket();
  const state = useAsyncData(load, dependencies);
  const seen = useRef(stamp);
  const retry = state.retry;
  useEffect(() => { if (seen.current !== stamp) { seen.current = stamp; void retry(); } }, [retry, stamp]);
  return state;
}
export function Loaded<T>({ state, children }: { state: Readonly<{ data: T | null; error: string | null; retry: () => Promise<void> }>; children: (data: T) => ReactNode }) {
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.retry()} />;
  return state.data === null ? <SkeletonRows label="Loading" rows={5} /> : <>{children(state.data)}</>;
}

/** Runs a change, says what went wrong, and refreshes the section when it worked. */
/** Saves first, then does the next step. When the step is refused, the saved version is read again, so the next try starts from it. */
export async function saveThen(save: (() => Promise<Saved>) | null, version: number, refresh: () => void, next: (version: number) => Promise<unknown>): Promise<void> {
  const saved = save ? (await save()).version : version;
  try { await next(saved); } catch (cause) { if (save) refresh(); throw cause; }
}
export function useRun() {
  const { refresh } = useMarket();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setBusy(true);
    try { await work(); if (done) toast.success(done); refresh(); return true; } catch (cause) { toast.error(errorMessage(cause)); return false; } finally { setBusy(false); }
  };
  return { busy, run };
}

// Showing values -----------------------------------------------------------------------------------------------------------
const DAY = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const INSTANT = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
export const day = (value: unknown): string => typeof value === "string" && value ? DAY.format(new Date(`${value.slice(0, 10)}T00:00:00Z`)) : "—";
export const instant = (value: unknown): string => typeof value === "string" && value ? INSTANT.format(new Date(value)) : "—";
export const num = (value: unknown): string => value === null || value === undefined || value === "" ? "—" : Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 });
export const rupees = (value: unknown): string => value === null || value === undefined || value === "" ? "—" : `₹${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const pct = (value: unknown): string => value === null || value === undefined ? "N/A" : `${num(value)}%`;
export const inUnit = (value: unknown, unit?: string): string => value === null || value === undefined ? "N/A" : unit === "currency" ? rupees(value) : unit === "percent" ? pct(value) : num(value);

function cellText(value: unknown, format: Format | undefined, name: Market["name"]): string {
  switch (format) {
    case "name": return name(value);
    case "status": return label(value as string | null);
    case "date": return day(value);
    case "instant": return instant(value);
    case "money": return rupees(value);
    case "num": return num(value);
    case "pct": return pct(value);
    case "yes": return value ? "Yes" : "No";
    default: return value === null || value === undefined || value === "" ? "—" : String(value);
  }
}
export function Status({ value, late }: { value: string | null | undefined; late?: boolean }) {
  return <span className="inline-flex flex-wrap items-center gap-1">{value ? <Pill tone={tone(value)}>{label(value)}</Pill> : <span className="text-task-text-muted">—</span>}{late ? <Pill tone="danger">Overdue</Pill> : null}</span>;
}
export function Bar({ value }: { value: number | null | undefined }) {
  return (
    <span className="inline-flex min-w-24 items-center gap-2">
      <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-task-muted ring-1 ring-task-border"><span className={cn("block h-full rounded-full", value === 100 ? "bg-success" : "bg-gold")} style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%` }} /></span>
      <span className="text-xs tabular-nums">{pct(value)}</span>
    </span>
  );
}

/** A table on a computer, cards on a phone, from one list of columns. */
export function Table({ columns, rows, onOpen, actions, chosen, onChoose, empty = "Nothing here yet", emptyHint }: {
  columns: readonly ColumnDef[]; rows: readonly Any[]; onOpen?: ((row: Any) => void) | undefined; actions?: ((row: Any) => ReactNode) | undefined;
  chosen?: ReadonlySet<string>; onChoose?: ((ids: readonly string[], on: boolean) => void) | undefined; empty?: string; emptyHint?: ReactNode;
}) {
  const { name, boot } = useMarket();
  const shown = boot.sees_money ? columns : columns.filter(([, , format]) => format !== "money");
  if (!rows.length) return <EmptyState title={empty}>{emptyHint}</EmptyState>;
  const cell = (row: Any, [key, , format]: ColumnDef) => format === "status" ? <Status late={key === "execution_status" && row.is_overdue} value={row[key]} /> : format === "pct" ? <Bar value={row[key]} /> : format === "unit" ? inUnit(row[key], row.unit) : /^https?:/.test(String(row[key])) ? <span className="break-all">{row[key]}</span> : cellText(row[key], format, name);
  const [lead, ...rest] = shown as readonly [ColumnDef, ...ColumnDef[]];
  const open = (row: Any, text: ReactNode) => onOpen ? <button className="text-left font-semibold text-task-text underline-offset-2 hover:underline" onClick={() => onOpen(row)} type="button">{text}</button> : <span className="font-semibold">{text}</span>;
  const pick = (row: Any) => onChoose ? <input aria-label={`Choose ${cellText(row[lead[0]], lead[2], name)}`} checked={chosen?.has(row.id) ?? false} className="size-4 accent-gold" onChange={(event) => onChoose([row.id], event.target.checked)} type="checkbox" /> : null;
  const right = (format?: Format, key = "") => format === "num" || format === "money" || format === "unit" ? "text-right tabular-nums" : format === "date" || format === "instant" || key === "ref" ? "whitespace-nowrap" : "";
  return (
    <>
      <div className="scroll-x hidden rounded-xl border border-task-border md:block">
        <table className="w-full text-sm">
          <thead className="bg-task-muted text-left text-xs text-task-text-muted"><tr>
            {onChoose ? <th className="w-10 px-3 py-2"><input aria-label="Choose all on this page" checked={rows.every((row) => chosen?.has(row.id))} className="size-4 accent-gold" onChange={(event) => onChoose(rows.map((row) => row.id), event.target.checked)} type="checkbox" /></th> : null}
            {shown.map(([key, title, format]) => <th className={cn("whitespace-nowrap px-3 py-2 font-semibold", right(format))} key={key} scope="col">{title}</th>)}
            {actions ? <th className="px-3 py-2"><span className="sr-only">Actions</span></th> : null}
          </tr></thead>
          <tbody>{rows.map((row, index) => (
            <tr className="border-t border-task-border align-top hover:bg-task-muted/60" key={row.id ?? index}>
              {onChoose ? <td className="px-3 py-2.5">{pick(row)}</td> : null}
              <td className="min-w-40 px-3 py-2.5">{open(row, cell(row, lead))}</td>
              {rest.map((column) => <td className={cn("max-w-64 px-3 py-2.5", right(column[2], column[0]))} key={column[0]}>{cell(row, column)}</td>)}
              {actions ? <td className="whitespace-nowrap px-3 py-1.5 text-right">{actions(row)}</td> : null}
            </tr>
          ))}</tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden">{rows.map((row, index) => (
        <li className="rounded-xl border border-task-border bg-task-bg p-3 text-sm" key={row.id ?? index}>
          <div className="flex items-start gap-2">{pick(row)}<div className="min-w-0 flex-1">{open(row, cell(row, lead))}</div></div>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">{rest.filter(([key]) => row[key] !== null && row[key] !== undefined && row[key] !== "").map((column) => <div className="min-w-0" key={column[0]}><dt className="text-[11px] text-task-text-muted">{column[1]}</dt><dd className="break-words">{cell(row, column)}</dd></div>)}</dl>
          {actions ? <div className="mt-2 flex flex-wrap gap-1">{actions(row)}</div> : null}
        </li>
      ))}</ul>
    </>
  );
}

export function Facts({ items, className }: { items: readonly (readonly [string, ReactNode])[]; className?: string }) {
  const shown = items.filter(([, value]) => value !== null && value !== undefined && value !== "");
  if (!shown.length) return <p className="text-sm text-task-text-muted">Nothing recorded.</p>;
  return <dl className={cn("grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3 lg:grid-cols-4", className)}>{shown.map(([title, value]) => <div className="min-w-0" key={title}><dt className="text-xs text-task-text-muted">{title}</dt><dd className="whitespace-pre-line break-words font-medium">{value}</dd></div>)}</dl>;
}
/** A small text button for row actions. */
export function Mini({ children, onClick, danger, disabled }: { children: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return <button className={cn("inline-flex min-h-9 items-center rounded-lg px-2 text-xs font-semibold hover:bg-task-muted disabled:opacity-50", danger ? "text-danger" : "text-gold-secondary")} disabled={disabled} onClick={onClick} type="button">{children}</button>;
}

// Forms ---------------------------------------------------------------------------------------------------------------------
const REMOTE: Partial<Record<RefKind, string>> = { influencer: "influencer", template: "report_template" };
function useOptions(kind: RefKind | null): readonly Option[] {
  const { boot } = useMarket();
  const remote = kind ? REMOTE[kind] : undefined;
  const [loaded, setLoaded] = useState<readonly Option[]>([]);
  useEffect(() => {
    if (!remote) return;
    let live = true;
    listMarketing<Any>(remote, {}, 500).then((page) => { if (live) setLoaded(page.rows.map((row) => ({ id: row.id, name: row.name, active: true }))); }).catch((cause: unknown) => toast.error(errorMessage(cause)));
    return () => { live = false; };
  }, [remote]);
  if (!kind) return [];
  if (remote) return loaded;
  switch (kind) {
    case "workstream": return boot.workstreams;
    case "type": return boot.types;
    case "agency": return boot.agencies;
    case "person": return boot.people;
    case "branch": return boot.branches;
    case "kpi": return boot.kpis;
    case "campaign": return boot.campaigns;
    default: return boot.lookups.filter((item) => item.kind === kind);
  }
}

function Many({ options, value, onChange }: { options: readonly Option[]; value: readonly string[]; onChange: (next: readonly string[]) => void }) {
  const [query, setQuery] = useState("");
  const shown = options.filter((option) => (option.active || value.includes(option.id)) && option.name.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="rounded-xl border border-task-border p-2">
      {options.length > 8 ? <input aria-label="Find" className="field mb-2" onChange={(event) => setQuery(event.target.value)} placeholder="Find" value={query} /> : null}
      <div className="max-h-40 overflow-y-auto">{shown.map((option) => <label className="flex min-h-9 items-center gap-2 px-1 text-sm" key={option.id}><input checked={value.includes(option.id)} className="size-4 accent-gold" onChange={(event) => onChange(event.target.checked ? [...value, option.id] : value.filter((id) => id !== option.id))} type="checkbox" />{option.name}</label>)}</div>
    </div>
  );
}

const inIndia = (value: string) => new Date(new Date(value).getTime() + 19_800_000).toISOString().slice(0, 16);
export function Input({ def, value, onChange, context }: { def: FieldDef; value: unknown; onChange: (value: unknown) => void; context?: Any }) {
  const [key, title, type, flags = ""] = def;
  const id = useId();
  const [kind, argument = ""] = type.split(":") as [string, string?];
  const all = useOptions(kind === "ref" || kind === "refs" ? argument as RefKind : null);
  const options = argument === "type" && context?.workstream_id ? all.filter((option) => option.workstream_id === context.workstream_id) : all;
  const text = value === null || value === undefined ? "" : String(value);
  const list = Array.isArray(value) ? value as string[] : [];
  const common = { id, className: "field", required: flags.includes("r") };
  const control = kind === "pick" ? <select {...common} onChange={(event) => onChange(event.target.value || null)} value={text}><option value="">—</option>{argument.split(",").map((option) => <option key={option} value={option}>{key === "month" ? new Date(2000, Number(option) - 1, 1).toLocaleString("en-IN", { month: "long" }) : label(option)}</option>)}</select>
    : kind === "ref" ? <select {...common} onChange={(event) => onChange(event.target.value || null)} value={text}><option value="">—</option>{options.filter((option) => option.active || option.id === value).map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select>
    : kind === "refs" ? <Many onChange={onChange} options={options} value={list} />
    : type === "long" ? <textarea {...common} className="field min-h-20" onChange={(event) => onChange(event.target.value)} value={text} />
    : type === "bool" ? <select {...common} onChange={(event) => onChange(event.target.value === "" ? null : event.target.value === "yes")} value={value === true ? "yes" : value === false ? "no" : ""}><option value="">—</option><option value="yes">Yes</option><option value="no">No</option></select>
    : type === "list" || type === "links" || type === "dates" ? <Lines id={id} onChange={onChange} type={type} value={list} />
    : type === "datetime" ? <input {...common} onChange={(event) => onChange(event.target.value ? `${event.target.value}:00+05:30` : null)} type="datetime-local" value={text ? inIndia(text) : ""} />
    : type === "num" || type === "money" ? <input {...common} inputMode="decimal" min={0} onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))} step="any" type="number" value={text} />
    : <input {...common} onChange={(event) => onChange(event.target.value || null)} type={type === "date" ? "date" : "text"} value={text} />;
  return <div><label className="label" htmlFor={id}>{title}{flags.includes("r") ? <span aria-hidden className="text-danger"> *</span> : null}</label>{control}</div>;
}
/** Several short texts, links or dates, one on each line. */
function Lines({ id, type, value, onChange }: { id: string; type: string; value: readonly string[]; onChange: (value: unknown) => void }) {
  const [text, setText] = useState(value.join("\n"));
  return <textarea className="field min-h-16" id={id} onChange={(event) => { setText(event.target.value); onChange(event.target.value.split(type === "list" ? /[\n,]/ : "\n").map((item) => item.trim()).filter(Boolean)); }} placeholder={type === "dates" ? "2026-12-31, one on each line" : type === "links" ? "https://…, one on each line" : "One on each line"} value={text} />;
}

/** Adds or changes one record: only what was changed is sent, with the version it was opened at. */
export function RecordForm({ entity, title, row, preset = {}, defaults = {}, only, request, onClose, onSaved, children }: {
  entity: string; title: string; row?: Any | undefined; /** Sent with a new record, not shown. */ preset?: Any; /** A new record starts with these. */ defaults?: Any; only?: readonly string[];
  /** The record is approved: send the changed fields and the reason to the approver instead of saving them. */
  request?: (changed: Any, reason: string) => Promise<unknown>;
  onClose: () => void; onSaved?: ((saved: Saved) => void) | undefined; children?: ReactNode;
}) {
  const { boot } = useMarket();
  const { busy, run } = useRun();
  const [draft, setDraft] = useState<Record<string, unknown>>(row ? {} : { ...defaults });
  const [more, setMore] = useState(false);
  const [reason, setReason] = useState("");
  const fields = (FORMS[entity] ?? []).filter(([key, , , flags = ""]) => (boot.sees_money || !flags.includes("$")) && (!only || only.includes(key)));
  const current = { ...row, ...draft };
  const render = (items: readonly FieldDef[]) => items.map((def) => <div className={/^(long|refs|links|dates)/.test(def[2]) || def[0] === "name" ? "sm:col-span-2" : ""} key={def[0]}><Input context={current} def={def} onChange={(value) => setDraft((old) => ({ ...old, [def[0]]: value }))} value={current[def[0]]} /></div>);
  const extra = fields.filter((def) => def[3]?.includes("m"));
  const save = () => void run(async () => {
    if (request) { await request(draft, reason); return; }
    const result = await saveMarketing(entity, row?.id ?? null, row?.version ?? null, row ? draft : { ...preset, ...draft });
    if (result.waiting) toast.info(`${result.waiting}. Sent for approval.`);
    onSaved?.(result);
  }, request ? "Sent for approval" : "Saved").then((ok) => { if (ok) onClose(); });
  return (
    <Drawer footer={<><Button onClick={onClose} variant="ghost">Cancel</Button><Button disabled={busy || (!!row && !Object.keys(draft).length)} form="marketing-record" type="submit">{busy ? "Saving…" : request ? "Send for approval" : "Save"}</Button></>} onClose={onClose} title={title} width="lg">
      <form id="marketing-record" onSubmit={(event) => { event.preventDefault(); save(); }}>
        {children}
        <div className="grid gap-3 sm:grid-cols-2">{render(fields.filter((def) => !def[3]?.includes("m")))}</div>
        {extra.length ? <div className="mt-4 border-t border-task-border pt-2"><button aria-expanded={more} className="min-h-11 text-sm font-semibold text-gold-secondary" onClick={() => setMore(!more)} type="button">{more ? "Fewer details" : "More details"}</button>{more ? <div className="grid gap-3 sm:grid-cols-2">{render(extra)}</div> : null}</div> : null}
        {request ? <div className="mt-4"><Input def={["reason", "Reason for the change", "long", "r"]} onChange={(value) => setReason(String(value ?? ""))} value={reason} /></div> : null}
      </form>
    </Drawer>
  );
}

export type Question = Readonly<{ title: string; label?: string; required?: boolean; confirm?: string; danger?: boolean; text?: ReactNode; fields?: readonly FieldDef[]; start?: Any; run: (note: string, values: Any) => Promise<unknown>; done?: string }>;
/** Asks for a reason or a few details before an action. */
export function Ask({ question, onClose }: { question: Question; onClose: () => void }) {
  const { busy, run } = useRun();
  const [note, setNote] = useState("");
  const [values, setValues] = useState<Record<string, unknown>>({ ...question.start });
  return (
    <Modal onClose={onClose} title={question.title} tone="light">
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void run(() => question.run(note, values), question.done ?? "Done").then((ok) => { if (ok) onClose(); }); }}>
        {question.text ? <div className="text-sm text-task-text-muted">{question.text}</div> : null}
        {question.fields?.map((def) => <Input def={def} key={def[0]} onChange={(value) => setValues((old) => ({ ...old, [def[0]]: value }))} value={values[def[0]]} />)}
        {question.label ? <Input def={["note", question.label, "long", question.required ? "r" : ""]} onChange={(value) => setNote(String(value ?? ""))} value={note} /> : null}
        <div className="flex justify-end gap-2"><Button onClick={onClose} type="button" variant="ghost">Cancel</Button><Button disabled={busy} type="submit" variant={question.danger ? "danger" : "primary"}>{question.confirm ?? "Confirm"}</Button></div>
      </form>
    </Modal>
  );
}

// Filters ----------------------------------------------------------------------------------------------------------------------
const FILTERS: Readonly<Record<string, readonly [string, RefKind | null]>> = { brand_id: ["Brand", "brand"], campaign_id: ["Campaign", "campaign"], branch_id: ["Store", "branch"], city: ["City", null], channel_id: ["Channel", "channel"], workstream_id: ["Workstream", "workstream"], agency_id: ["Agency", "agency"], owner_id: ["Person", "person"] };
const STATUS_FILTERS: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  state: ["Show", ["planned", "approved", "completed", "in_progress", "pending", "waiting", "blocked", "overdue", "due_today", "on_time", "scope_pending", "completion_pending", "performance_pending", "performance_done", "main", "leaf"]],
  approval_status: ["Approval", ["not_requested", "approved"]], report_status: ["Report", ["none", "draft", "submitted", "under_verification", "corrections_required", "resubmitted", "approved", "finalised"]],
  basis: ["Dates are", ["due", "start", "completed", "created"]], campaign_status: ["Status", ["draft", "planning", "awaiting_approval", "approved", "scheduled", "live", "on_hold", "execution_completed", "awaiting_performance", "awaiting_final_review", "closed", "cancelled"]],
};
const STATE_WORDS: Readonly<Record<string, string>> = { planned: "All planned", pending: "Not started", scope_pending: "Still to approve", completion_pending: "Completion report pending", performance_pending: "Performance report pending", performance_done: "Final report done", main: "Main activities", leaf: "All executable", due: "Due dates", start: "Start dates", completed: "Completed", created: "Creation dates", none: "No report yet" };
const stateWord = (value: string) => STATE_WORDS[value] ?? label(value);

/** The filters in the address, as the database reads them. Links and the back button keep them. */
export function useFilters(): Readonly<{ filters: Filters; raw: URLSearchParams; set: (next: Readonly<Record<string, string | null>>) => void }> {
  const { search, go, path } = useMarket();
  const text = search.toString();
  const filters = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [key, value] of new URLSearchParams(text)) if (value && (key in FILTERS || key in STATUS_FILTERS || ["q", "execution_status", "kind"].includes(key))) out[key] = value;
    const range = periodRange(new URLSearchParams(text).get("period"));
    return range ? { ...out, ...range } : out;
  }, [text]);
  const set = (next: Readonly<Record<string, string | null>>) => {
    const params = new URLSearchParams(text);
    params.delete("page");
    for (const [key, value] of Object.entries(next)) if (value) params.set(key, value); else params.delete(key);
    go(`${path}${params.size ? `?${params}` : ""}`);
  };
  return { filters, raw: search, set };
}

export function FilterBar({ keys = Object.keys(FILTERS), status = [], searchLabel }: { keys?: readonly string[]; status?: readonly string[]; searchLabel?: string }) {
  const { boot } = useMarket();
  const { raw, set } = useFilters();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(raw.get("q") ?? "");
  const setRef = useRef(set); setRef.current = set;
  useEffect(() => {
    if (query === (raw.get("q") ?? "")) return;
    const timer = window.setTimeout(() => setRef.current({ q: query.trim() || null }), 350);
    return () => window.clearTimeout(timer);
  }, [query, raw]);
  const year = financialYear(boot.today);
  const period = raw.get("period") ?? "";
  const custom = period.includes("..") || period === "custom";
  const [from = "", to = ""] = custom && period !== "custom" ? period.split("..") : [];
  const months = Array.from({ length: 12 }, (_, index) => { const month = ((index + 3) % 12) + 1; return [`m-${year + (month < 4 ? 1 : 0)}-${String(month).padStart(2, "0")}`, new Date(2000, month - 1, 1).toLocaleString("en-IN", { month: "long" })] as const; });
  const chosen = [...keys, ...status].filter((key) => raw.get(key));
  const optionsOf = (kind: RefKind): readonly Option[] => kind === "campaign" ? boot.campaigns : kind === "branch" ? boot.branches : kind === "agency" ? boot.agencies : kind === "person" ? boot.people : kind === "workstream" ? boot.workstreams : boot.lookups.filter((item) => item.kind === kind);
  const cities = [...new Set(boot.branches.map((branch) => branch.city).filter((city): city is string => !!city))].sort();
  return (
    <div className="mb-4 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {searchLabel ? <input aria-label={searchLabel} className="field min-w-0 flex-1 basis-48" onChange={(event) => setQuery(event.target.value)} placeholder={searchLabel} type="search" value={query} /> : null}
        <select aria-label="Period" className="field w-auto" onChange={(event) => set({ period: event.target.value === "custom" ? `${boot.today.slice(0, 8)}01..${boot.today}` : event.target.value || null })} value={custom ? "custom" : period}>
          <option value="">All dates</option>
          <optgroup label="Financial year">{[year + 1, year, year - 1].map((item) => <option key={item} value={`fy-${item}`}>{financialYearLabel(item)}</option>)}</optgroup>
          <optgroup label="Quarter">{["April to June", "July to September", "October to December", "January to March"].map((item, index) => <option key={item} value={`q-${year}-${index + 1}`}>{item}</option>)}</optgroup>
          <optgroup label="Month">{months.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</optgroup>
          <option value="custom">Choose dates</option>
        </select>
        {custom ? <><input aria-label="From" className="field w-auto" onChange={(event) => { if (event.target.value) set({ period: `${event.target.value}..${to < event.target.value ? event.target.value : to}` }); }} type="date" value={from} /><input aria-label="To" className="field w-auto" onChange={(event) => { if (event.target.value) set({ period: `${from > event.target.value ? event.target.value : from}..${event.target.value}` }); }} type="date" value={to} /></> : null}
        <Button aria-expanded={open} onClick={() => setOpen(!open)} variant="secondary"><Filter className="size-4" />Filters{chosen.length ? ` (${chosen.length})` : ""}</Button>
        {chosen.length || period || raw.get("q") ? <Button onClick={() => { setQuery(""); set(Object.fromEntries([...chosen, "period", "q"].map((key) => [key, null]))); }} variant="ghost"><X className="size-4" />Clear</Button> : null}
      </div>
      {open || chosen.length ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {keys.filter((key) => open || raw.get(key)).map((key) => { const [title, kind] = FILTERS[key]!; return <label className="block" key={key}><span className="label">{title}</span><select className="field" onChange={(event) => set({ [key]: event.target.value || null })} value={raw.get(key) ?? ""}><option value="">All</option>{kind ? optionsOf(kind).filter((option) => option.active || option.id === raw.get(key)).map((option) => <option key={option.id} value={option.id}>{option.name}</option>) : cities.map((city) => <option key={city}>{city}</option>)}</select></label>; })}
        {status.filter((key) => open || raw.get(key)).map((key) => { const [title, values] = STATUS_FILTERS[key]!; return <label className="block" key={key}><span className="label">{title}</span><select className="field" onChange={(event) => set({ [key]: event.target.value || null })} value={raw.get(key) ?? ""}><option value="">{key === "basis" ? "Due dates" : "All"}</option>{raw.get(key)?.includes(",") ? <option value={raw.get(key)!}>{raw.get(key)!.split(",").map(stateWord).join(", ")}</option> : null}{values.filter((value) => value !== "due").map((value) => <option key={value} value={value}>{key === "basis" && value === "completed" ? "Completion dates" : stateWord(value)}</option>)}</select></label>; })}
      </div> : null}
    </div>
  );
}

// Files ---------------------------------------------------------------------------------------------------------------------------
/** The rows behind a report as an Excel file. The database checks the permission and records the export. */
/** How much of an activity is delivered: its approved quantities, or the sub-activities completed. */
export const withProgress = (row: Any): Any => !("is_leaf" in row) ? row : ({ ...row, progress: row.is_leaf ? row.approved_qty ? percent(Math.min(row.delivered_qty ?? 0, row.approved_qty), row.approved_qty) : row.execution_status === "completed" ? 100 : null : percent(row.children_completed, row.children_approved), ...(row.is_leaf ? {} : { execution_status: row.children_approved && row.children_completed === row.children_approved ? "completed" : row.children_completed || row.actual_start ? "in_progress" : row.scope_status, is_overdue: row.children_overdue > 0 }) });

export function ExportButton({ report, title, columns, filters }: { report: string; title: string; columns: readonly ColumnDef[]; filters: Filters }) {
  const { boot, name } = useMarket();
  const { busy, run } = useRun();
  if (!boot.can.export) return null;
  const download = async () => {
    const page = await marketingWrite<Page<Any>, "marketing_export">("marketing_export", { p_key: report, p_filters: filters });
    const { default: ExcelJS } = await import("exceljs");
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Report", { views: [{ state: "frozen", ySplit: 1 }] });
    const shown = boot.sees_money ? columns : columns.filter(([, , format]) => format !== "money");
    sheet.columns = shown.map(([key, text]) => ({ header: text || "Group", key, width: Math.max(12, text.length + 4) }));
    for (const row of page.rows.map(withProgress)) sheet.addRow(Object.fromEntries(shown.map(([key, , format]) => [key, typeof row[key] === "number" ? row[key] : row[key] === null || row[key] === undefined ? "" : format === "date" ? new Date(`${String(row[key]).slice(0, 10)}T00:00:00Z`) : safeCell(cellText(row[key], format, name))])));
    for (const [key, , format] of shown) if (format === "date") sheet.getColumn(key).numFmt = "dd mmm yyyy"; else if (format === "money") sheet.getColumn(key).numFmt = "#,##0.00";
    sheet.getRow(1).font = { bold: true };
    const about = book.addWorksheet("About");
    about.addRows([["Report", title], ["Made on", instant(new Date().toISOString())], ["Rows", page.rows.length], ...Object.entries(filters).map(([key, value]) => [FILTERS[key]?.[0] ?? label(key), safeCell(/_id$/.test(key) ? name(value) : stateWord(String(value)))])]);
    saveFile(new Blob([await book.xlsx.writeBuffer() as BlobPart]), `${title.replace(/[^\w -]/g, "")} ${boot.today}.xlsx`);
  };
  return <Button disabled={busy} onClick={() => void run(download)} variant="secondary"><Download className="size-4" />{busy ? "Preparing…" : "Excel"}</Button>;
}
export function saveFile(blob: Blob, fileName: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob); link.download = fileName; link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** Prints one document (or saves it as a PDF from the print window), in the light theme, without the app around it. */
export function printDocument(node: HTMLElement | null, title: string) {
  if (!node) return;
  const frame = document.createElement("iframe");
  frame.className = "fixed size-0 border-0";
  document.body.append(frame);
  const page = frame.contentDocument!;
  page.title = title;
  for (const style of document.querySelectorAll('style,link[rel="stylesheet"]')) page.head.append(style.cloneNode(true));
  const rules = page.createElement("style");
  rules.textContent = "@page{size:A4;margin:14mm}html,body{background:#fff!important;min-height:0!important;height:auto!important;font-size:10.5pt}[data-screen]{display:none!important}.scroll-x{overflow:visible!important;border:0!important}table{width:100%;table-layout:auto;font-size:8pt}th,td{max-width:none!important;min-width:0!important;padding:3px 4px!important;letter-spacing:normal!important}th{white-space:normal!important}td *{font-size:inherit!important}thead{display:table-header-group}tr,figure,li,dl>div{break-inside:avoid}h2,h3{break-after:avoid}section{box-shadow:none!important}.md\\:block{display:block!important}.md\\:hidden{display:none!important}";
  page.head.append(rules);
  page.body.append(page.importNode(node, true));
  const run = () => { frame.contentWindow!.focus(); frame.contentWindow!.print(); window.setTimeout(() => frame.remove(), 1000); };
  window.setTimeout(run, 400);
}

export function AddButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <Button onClick={onClick}><Plus className="size-4" />{children}</Button>;
}
