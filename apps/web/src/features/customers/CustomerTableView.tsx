import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Columns3, Download, Plus, Search, SlidersHorizontal, X } from "@/components/icons";
import { Button } from "@/components/ui";
import { useOptionalAuth } from "@/auth/AuthContext";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_FILTER_OPERATOR_LABELS, CUSTOMER_TABLE_MAX_COLUMNS, CUSTOMER_TABLE_PAGE_SIZE, customerCellText, customerFilterCount,
  customerCodeFallbackLabel, customerFilterOperators, hasPermission, customerFilterValueKind, DEFAULT_CUSTOMER_TABLE_COLUMNS, EMPTY_CUSTOMER_TABLE_STATE, formatPhone,
  type CustomerDataProblem, type CustomerFilterCondition, type CustomerFilterGroup, type CustomerFilterOperator, type CustomerTableField, type CustomerTableState,
} from "@jewelos/core";
import { loadCustomerTable, loadCustomerTableFields, loadCustomerTableValues, type CustomerTablePage, type CustomerTableValue } from "./api";
import { CustomerDataSearchBox, CustomerDataSearchSummary, useCustomerDataWhy } from "./CustomerDataSearch";
import { CustomerSearchProofRow, rememberMatchedSearch } from "./CustomerSearchProof";
import { CustomerExportDialog, type CustomerTick } from "./CustomerExportDialog";
import { onCrmSessionReset } from "./crmSessionReset";
import { CrmPageHeader, Drawer, EmptyState, ErrorPanel, Pager, SkeletonRows } from "./crmUi";

const SEARCH_DEBOUNCE_MS = 350;

/** The table a person left is the one they come back to while the app is open (never stored). */
let remembered: { state: CustomerTableState; page: number } | null = null;
onCrmSessionReset(() => { remembered = null; });
/** Test hook: forget the remembered table. */
export function resetCustomerTableState(): void { remembered = null; }

let nextId = 0;
const newId = () => `f${++nextId}`;

type Item = CustomerFilterCondition | CustomerFilterGroup;
const isGroup = (item: Item): item is CustomerFilterGroup => "items" in item;

/** Replace one node of the filter tree, by id. */
function updateTree(group: CustomerFilterGroup, id: string, change: (item: Item) => Item | null): CustomerFilterGroup {
  const items: Item[] = [];
  for (const item of group.items) {
    if (item.id === id) {
      const next = change(item);
      if (next) items.push(next);
    } else {
      items.push(isGroup(item) ? updateTree(item, id, change) : item);
    }
  }
  return { ...group, items };
}

/**
 * The customer table (/crm/master/table, migration 0454): any fields as
 * columns, a filter tree of groups and conditions, sort by a column, 50 rows
 * a page. Everything is checked again by public.customer_table.
 */
export function CustomerTableView({ onOpenClient }: { onOpenClient: (clientCode: string) => void }) {
  const [fields, setFields] = useState<CustomerTableField[] | null>(null);
  const [state, setState] = useState<CustomerTableState>(() => remembered?.state ?? EMPTY_CUSTOMER_TABLE_STATE);
  const [page, setPage] = useState(() => remembered?.page ?? 0);
  const [searchText, setSearchText] = useState(() => remembered?.state.query ?? "");
  const [result, setResult] = useState<CustomerTablePage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<"columns" | "filters" | null>(null);
  const [tick, setTick] = useState<CustomerTick>({ mode: "none" });
  const [exporting, setExporting] = useState(false);
  const request = useRef(0);
  const auth = useOptionalAuth();
  const canExport = Boolean(auth?.access && hasPermission(auth.access, "customers.export"));
  // Ticks belong to one set of matches: a new search, filter or franchise starts again.
  useEffect(() => { setTick({ mode: "none" }); }, [state.filter, state.query, state.franchise, state.includeDataProblems, state.searchScope, state.searchStrength, state.dataTerms]);

  useEffect(() => { remembered = { state, page }; }, [state, page]);
  useEffect(() => {
    let current = true;
    loadCustomerTableFields().then((value) => { if (current) setFields(value); }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchText !== state.query) { setState((value) => ({ ...value, query: searchText })); setPage(0); }
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchText, state.query]);
  useEffect(() => {
    const mine = ++request.current;
    setLoading(true);
    loadCustomerTable(state, page)
      .then((value) => { if (mine === request.current) { setResult(value); setError(null); } })
      .catch((reason: unknown) => { if (mine === request.current) setError(errorMessage(reason)); })
      .finally(() => { if (mine === request.current) setLoading(false); });
  }, [state, page]);

  const byKey = useMemo(() => new Map((fields ?? []).map((field) => [field.key, field])), [fields]);
  const change = (next: Partial<CustomerTableState>) => { setState((value) => ({ ...value, ...next })); setPage(0); };
  const sortBy = (key: string) => {
    const now = state.sort[0];
    change({ sort: [{ field: key, dir: now?.field === key && now.dir === "asc" ? "desc" : "asc" }] });
  };
  const total = result?.total ?? 0;
  const first = total === 0 ? 0 : page * CUSTOMER_TABLE_PAGE_SIZE + 1;
  const last = Math.min(total, (page + 1) * CUSTOMER_TABLE_PAGE_SIZE);
  const filterCount = customerFilterCount(state.filter);
  const pageCodes = (result?.rows ?? []).map((row) => row.client_code);
  const dataTerms = state.dataTerms ?? [];
  const why = useCustomerDataWhy(dataTerms, pageCodes, state.searchScope ?? "");
  const isTicked = (code: string) => tick.mode === "some" ? tick.codes.includes(code) : tick.mode === "all" ? !tick.except.includes(code) : false;
  const tickedCount = tick.mode === "some" ? tick.codes.length : tick.mode === "all" ? Math.max(0, total - tick.except.length) : 0;
  const pageTicked = pageCodes.length > 0 && pageCodes.every(isTicked);
  const toggleRow = (code: string) => setTick((value) => {
    if (value.mode === "all") return { mode: "all", except: value.except.includes(code) ? value.except.filter((item) => item !== code) : [...value.except, code] };
    const codes = value.mode === "some" ? value.codes : [];
    const next = codes.includes(code) ? codes.filter((item) => item !== code) : [...codes, code];
    return next.length ? { mode: "some", codes: next } : { mode: "none" };
  });
  const togglePage = () => setTick((value) => {
    if (value.mode === "all") {
      return { mode: "all", except: pageTicked ? [...new Set([...value.except, ...pageCodes])] : value.except.filter((code) => !pageCodes.includes(code)) };
    }
    const codes = value.mode === "some" ? value.codes : [];
    const next = pageTicked ? codes.filter((code) => !pageCodes.includes(code)) : [...new Set([...codes, ...pageCodes])];
    return next.length ? { mode: "some", codes: next } : { mode: "none" };
  });

  return (
    <section className="w-full">
      <CrmPageHeader meta="Any fields as columns, any filters. Customers with data problems stay out unless you include them or filter on Data problems." title="Customer table" />

      <div className="mb-3 grid grid-cols-2 gap-2 border-b border-task-border pb-3 sm:flex sm:flex-wrap sm:items-center">
        <label className="relative col-span-2 min-w-0 sm:min-w-[14rem] sm:max-w-sm sm:flex-1">
          <span className="sr-only">Search customers</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-task-text-muted" />
          <input className="field min-h-10 pl-9" onChange={(event) => setSearchText(event.target.value)} placeholder="Find a customer: name, phone or code" value={searchText} />
        </label>
        <div className="col-span-2 min-w-0 sm:basis-[34rem] sm:flex-[2]">
          <CustomerDataSearchBox onChange={(terms) => change({ dataTerms: terms, searchScope: terms.length ? state.searchScope ?? "" : "", searchStrength: "" })} terms={dataTerms} />
        </div>
        <Button aria-expanded={panel === "columns"} onClick={() => setPanel(panel === "columns" ? null : "columns")} variant="secondary">
          <Columns3 className="h-4 w-4" />Columns ({state.columns.length})
        </Button>
        <Button aria-expanded={panel === "filters"} onClick={() => setPanel(panel === "filters" ? null : "filters")} variant="secondary">
          <SlidersHorizontal className="h-4 w-4" />Filters{filterCount ? ` (${filterCount})` : ""}
        </Button>
        <label className="flex min-h-10 min-w-0 items-center gap-2 rounded-lg border border-task-border px-3 text-[13px] font-medium text-task-text">
          <input checked={state.includeDataProblems} className="h-5 w-5" onChange={(event) => change({ includeDataProblems: event.target.checked })} type="checkbox" />
          Include data problems
        </label>
        <Button onClick={() => { setSearchText(""); change({ ...EMPTY_CUSTOMER_TABLE_STATE }); }} variant="ghost">Reset</Button>
        {canExport ? (
          <Button disabled={!fields || total === 0} onClick={() => setExporting(true)}>
            <Download className="h-4 w-4" />Export{tickedCount ? ` (${tickedCount.toLocaleString("en-IN")} ticked)` : ""}
          </Button>
        ) : null}
      </div>

      {panel === "columns" && fields ? (
        <Drawer description={`Up to ${CUSTOMER_TABLE_MAX_COLUMNS} columns. Exports can still choose their own columns.`} onClose={() => setPanel(null)} title={`Columns (${state.columns.length})`} width="xl">
          <ColumnPicker columns={state.columns} fields={fields} onChange={(columns) => change({ columns })} onClose={() => setPanel(null)} />
        </Drawer>
      ) : null}
      {panel === "filters" && fields ? (
        <Drawer description="Results update as you build the conditions." footer={<>
          {filterCount ? <Button onClick={() => change({ filter: { id: "root", match: "all", items: [] } })} variant="ghost">Clear filters</Button> : null}
          <Button onClick={() => setPanel(null)}>Done</Button>
        </>} onClose={() => setPanel(null)} title={`Filters${filterCount ? ` (${filterCount})` : ""}`} width="xl">
          <GroupEditor depth={0} fields={fields} franchise={state.franchise} group={state.filter} onChange={(filter) => change({ filter })} />
        </Drawer>
      ) : null}

      <CustomerDataSearchSummary franchise={state.franchise} includeDataProblems={state.includeDataProblems} onScope={(searchScope) => change({ searchScope, searchStrength: "" })}
        onStrength={(searchStrength) => change({ searchStrength })} onTerms={(terms) => change({ dataTerms: terms, searchScope: terms.length ? state.searchScope ?? "" : "", searchStrength: "" })}
        scope={state.searchScope ?? ""} strength={state.searchStrength ?? ""} terms={dataTerms} />
      {error ? <div className="mb-3"><ErrorPanel message={error} onRetry={() => setState((value) => ({ ...value }))} retrying={loading} /></div> : null}
      <p aria-live="polite" className="mb-2 text-[13px] text-task-text-muted">
        {loading && !result ? "Loading…" : total === 0 ? "No customers match." : `${first.toLocaleString("en-IN")}–${last.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")}`}
      </p>

      {canExport && tick.mode !== "none" ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-gold/40 bg-gold/10 px-3 py-2 text-sm text-task-text" role="status">
          <span>{tick.mode === "all"
            ? `All ${tickedCount.toLocaleString("en-IN")} customers that match are ticked${tick.except.length ? ` (${tick.except.length.toLocaleString("en-IN")} unticked)` : ""}.`
            : `${tickedCount.toLocaleString("en-IN")} ticked.`}</span>
          {tick.mode === "some" && pageTicked && total > tickedCount ? (
            <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setTick({ mode: "all", except: [] })} type="button">
              Tick all {total.toLocaleString("en-IN")} that match
            </button>
          ) : null}
          <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setTick({ mode: "none" })} type="button">Clear ticks</button>
        </div>
      ) : null}

      <div aria-busy={loading} className={cn("max-h-[calc(100dvh-14rem)] min-h-48 overflow-auto border-y border-task-border bg-task-bg", loading && result && "opacity-70")} role="region" aria-label="Customer table" tabIndex={0}>
        <table className="w-full min-w-max border-collapse text-left text-[13px]">
          <thead className="sticky top-0 z-20 bg-task-muted">
            <tr>
              {canExport ? (
                <th className="w-10 border-b border-task-border bg-task-muted px-3 py-2" scope="col">
                  <input aria-label="Tick every customer on this page" checked={pageTicked} className="h-5 w-5" disabled={!pageCodes.length} onChange={togglePage} type="checkbox" />
                </th>
              ) : null}
              <th className={cn("sticky z-10 border-b border-r border-task-border bg-task-muted px-3 py-2 font-semibold text-task-text", canExport ? "left-10" : "left-0")} scope="col">Code</th>
              {state.columns.map((key) => {
                const field = byKey.get(key);
                const sorted = state.sort[0]?.field === key ? state.sort[0].dir : null;
                return (
                  <th aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined} className="whitespace-nowrap border-b border-task-border px-3 py-2 font-semibold text-task-text" key={key} scope="col">
                    {field?.sortable ? (
                      <button className="inline-flex items-center gap-1 hover:text-gold-secondary" onClick={() => sortBy(key)} type="button">
                        {field.label}{sorted === "asc" ? <ArrowUp aria-hidden className="h-3.5 w-3.5" /> : sorted === "desc" ? <ArrowDown aria-hidden className="h-3.5 w-3.5" /> : null}
                      </button>
                    ) : field?.label ?? key}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {(result?.rows ?? []).map((row) => (
              <tr className={cn("border-b border-task-border/60 last:border-0 hover:bg-gold/5", isTicked(row.client_code) && "bg-gold/5")} key={row.client_code}>
                {canExport ? (
                  <td className={cn("sticky left-0 z-10 w-10 px-3 py-2", isTicked(row.client_code) ? "bg-gold/10" : "bg-task-bg")}>
                    <input aria-label={`Tick ${row.client_code}`} checked={isTicked(row.client_code)} className="h-5 w-5" onChange={() => toggleRow(row.client_code)} type="checkbox" />
                  </td>
                ) : null}
                <td className={cn("sticky z-10 border-r border-task-border bg-task-bg px-3 py-2", canExport ? "left-10" : "left-0")}>
                  <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={() => { rememberMatchedSearch(row.client_code, dataTerms, state.searchScope ?? ""); onOpenClient(row.client_code); }} type="button">{row.client_code}</button>
                  {dataTerms.length ? <CustomerSearchProofRow className="w-[14rem] whitespace-normal sm:w-[20rem]" code={row.client_code} scope={state.searchScope ?? ""} terms={dataTerms} why={why} /> : null}
                </td>
                {state.columns.map((key) => {
                  const field = byKey.get(key);
                  const raw = row.values[key];
                  const text = key === "phone" && typeof raw === "string" ? formatPhone(raw)
                    : key === "data_problems" && Array.isArray(raw) ? raw.map((item) => CUSTOMER_DATA_PROBLEM_LABELS[String(item) as CustomerDataProblem] ?? String(item)).join(", ")
                    : customerCellText(field?.type, raw);
                  return <td className="max-w-[18rem] truncate px-3 py-1.5 text-task-text" key={key} title={text}>{text || <span className="text-task-text-muted">–</span>}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!result && loading ? <SkeletonRows label="Loading the table" rows={8} /> : null}
        {result && result.rows.length === 0 && !loading ? <EmptyState title="No customers match.">Change the search or filters, or include customers with data problems.</EmptyState> : null}
      </div>

      <Pager loading={loading} onPage={setPage} page={page} size={CUSTOMER_TABLE_PAGE_SIZE} total={total} />
      {exporting && fields ? <CustomerExportDialog fields={fields} onClose={() => setExporting(false)} state={state} tick={tick} total={total} /> : null}
    </section>
  );
}

/** Which fields are columns, and their order. */
export function ColumnPicker({ fields, columns, onChange, onClose }: {
  fields: readonly CustomerTableField[]; columns: readonly string[]; onChange: (columns: string[]) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const shown = fields.filter((field) => !query.trim() || field.label.toLowerCase().includes(query.trim().toLowerCase()));
  const cards = [...new Set(shown.map((field) => field.card))];
  const toggle = (key: string) => onChange(columns.includes(key) ? columns.filter((item) => item !== key) : [...columns, key].slice(0, CUSTOMER_TABLE_MAX_COLUMNS));
  const move = (index: number, by: number) => {
    const next = [...columns];
    const [item] = next.splice(index, 1);
    if (item !== undefined) next.splice(Math.max(0, Math.min(next.length, index + by)), 0, item);
    onChange(next);
  };
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="min-w-0">
        <input aria-label="Find a field" className="field mb-2" onChange={(event) => setQuery(event.target.value)} placeholder="Find a field" value={query} />
        <div className="max-h-[60dvh] overflow-y-auto pr-1">
          {cards.map((card) => (
            <fieldset className="mb-2" key={card}>
              <legend className="text-xs font-semibold text-task-text-muted">{card}</legend>
              {shown.filter((field) => field.card === card).map((field) => (
                <label className="flex min-h-9 items-center gap-2 text-sm text-task-text" key={field.key}>
                  <input checked={columns.includes(field.key)} className="h-4 w-4" onChange={() => toggle(field.key)} type="checkbox" />{field.label}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      </div>
      <div className="min-w-0">
        <p className="mb-2 text-sm font-semibold text-task-text">Shown, in order ({columns.length})</p>
        <ol className="max-h-[60dvh] overflow-y-auto">
          {columns.map((key, index) => (
            <li className="flex min-h-9 items-center gap-1 text-sm text-task-text" key={key}>
              <span className="flex-1 truncate">{byKey.get(key)?.label ?? key}</span>
              <Button aria-label={`Move ${byKey.get(key)?.label ?? key} up`} disabled={index === 0} onClick={() => move(index, -1)} variant="ghost"><ArrowUp className="h-4 w-4" /></Button>
              <Button aria-label={`Move ${byKey.get(key)?.label ?? key} down`} disabled={index === columns.length - 1} onClick={() => move(index, 1)} variant="ghost"><ArrowDown className="h-4 w-4" /></Button>
              <Button aria-label={`Remove ${byKey.get(key)?.label ?? key}`} onClick={() => toggle(key)} variant="ghost"><X className="h-4 w-4" /></Button>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex justify-end gap-2">
          <Button onClick={() => onChange([...DEFAULT_CUSTOMER_TABLE_COLUMNS])} variant="ghost">Default columns</Button>
          <Button onClick={onClose} variant="secondary">Done</Button>
        </div>
      </div>
    </div>
  );
}

/** A group of conditions joined by all/any; groups nest one level. */
export function GroupEditor({ group, fields, franchise, depth, onChange }: {
  group: CustomerFilterGroup; fields: readonly CustomerTableField[]; franchise: string; depth: number; onChange: (group: CustomerFilterGroup) => void;
}) {
  const filterable = fields.filter((field) => field.filterable);
  const addCondition = () => {
    const field = filterable[0];
    if (!field) return;
    onChange({ ...group, items: [...group.items, { id: newId(), field: field.key, op: customerFilterOperators(field.type)[0] ?? "is_empty", value: null }] });
  };
  const addGroup = () => onChange({ ...group, items: [...group.items, { id: newId(), match: "any", items: [] }] });
  const replace = (id: string, next: Item | null) => onChange(updateTree(group, id, () => next));
  return (
    <div className={cn(depth > 0 && "rounded-xl border border-task-border p-2")}>
      <label className="mb-2 flex flex-wrap items-center gap-2 text-sm text-task-text">
        Show customers matching
        <select aria-label="Match" className="field w-auto" onChange={(event) => onChange({ ...group, match: event.target.value === "any" ? "any" : "all" })} value={group.match}>
          <option value="all">all of these</option>
          <option value="any">any of these</option>
        </select>
      </label>
      {group.items.length === 0 ? <p className="mb-2 text-sm text-task-text-muted">No conditions yet.</p> : null}
      <ul className="space-y-2">
        {group.items.map((item) => (
          <li key={item.id}>
            {isGroup(item)
              ? (
                <div className="flex items-start gap-1">
                  <div className="min-w-0 flex-1"><GroupEditor depth={depth + 1} fields={fields} franchise={franchise} group={item} onChange={(next) => replace(item.id, next)} /></div>
                  <Button aria-label="Remove group" onClick={() => replace(item.id, null)} variant="ghost"><X className="h-4 w-4" /></Button>
                </div>
              )
              : <ConditionEditor condition={item} fields={filterable} franchise={franchise} onChange={(next) => replace(item.id, next)} onRemove={() => replace(item.id, null)} />}
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button onClick={addCondition} variant="secondary"><Plus className="h-4 w-4" />Add condition</Button>
        {depth === 0 ? <Button onClick={addGroup} variant="ghost"><Plus className="h-4 w-4" />Add group</Button> : null}
      </div>
    </div>
  );
}

function ConditionEditor({ condition, fields, franchise, onChange, onRemove }: {
  condition: CustomerFilterCondition; fields: readonly CustomerTableField[]; franchise: string;
  onChange: (condition: CustomerFilterCondition) => void; onRemove: () => void;
}) {
  const field = fields.find((item) => item.key === condition.field);
  const operators = field ? customerFilterOperators(field.type) : [];
  const kind = customerFilterValueKind(condition.op);
  const cards = [...new Set(fields.map((item) => item.card))];
  const setField = (key: string) => {
    const next = fields.find((item) => item.key === key);
    if (next) onChange({ ...condition, field: key, op: customerFilterOperators(next.type)[0] ?? "is_empty", value: null });
  };
  const range = Array.isArray(condition.value) ? condition.value : ["", ""];
  const dateLike = field?.type === "date" || field?.type === "datetime";
  return (
    <div className="grid gap-2 sm:grid-cols-[minmax(10rem,14rem)_minmax(9rem,12rem)_1fr_auto] sm:items-start">
      <select aria-label="Field" className="field" onChange={(event) => setField(event.target.value)} value={condition.field}>
        {cards.map((card) => (
          <optgroup key={card} label={card}>
            {fields.filter((item) => item.card === card).map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </optgroup>
        ))}
      </select>
      <select aria-label="Condition" className="field" onChange={(event) => onChange({ ...condition, op: event.target.value as CustomerFilterOperator, value: null })} value={condition.op}>
        {/* The options are exactly the operators listed for this field type. */}
        {operators.map((op) => <option key={op} value={op}>{CUSTOMER_FILTER_OPERATOR_LABELS[op]}</option>)}
      </select>
      <div className="min-w-0">
        {kind === "values" && field ? <ValuesPicker field={field} franchise={franchise} onChange={(value) => onChange({ ...condition, value })} value={Array.isArray(condition.value) ? condition.value : []} /> : null}
        {kind === "text" ? <input aria-label="Text" className="field" onChange={(event) => onChange({ ...condition, value: event.target.value })} value={typeof condition.value === "string" ? condition.value : ""} /> : null}
        {kind === "number" || kind === "days" ? (
          <input aria-label={kind === "days" ? "Days" : "Number"} className="field" inputMode="numeric" min={0} onChange={(event) => onChange({ ...condition, value: event.target.value })} type="number" value={condition.value === null || Array.isArray(condition.value) ? "" : String(condition.value)} />
        ) : null}
        {kind === "date" ? <input aria-label="Date" className="field" onChange={(event) => onChange({ ...condition, value: event.target.value })} type="date" value={typeof condition.value === "string" ? condition.value : ""} /> : null}
        {kind === "range" ? (
          <div className="flex items-center gap-2">
            <input aria-label="From" className="field" onChange={(event) => onChange({ ...condition, value: [event.target.value, String(range[1] ?? "")] })} type={dateLike ? "date" : "number"} value={String(range[0] ?? "")} />
            <span className="text-sm text-task-text-muted">and</span>
            <input aria-label="To" className="field" onChange={(event) => onChange({ ...condition, value: [String(range[0] ?? ""), event.target.value] })} type={dateLike ? "date" : "number"} value={String(range[1] ?? "")} />
          </div>
        ) : null}
      </div>
      <Button aria-label="Remove condition" onClick={onRemove} variant="ghost"><X className="h-4 w-4" /></Button>
    </div>
  );
}

/** Labels of reference codes seen in value pickers, so chips read well after a reload of the list. */
const codeLabels = new Map<string, string>();

/**
 * Pick values of a text or list field from every value the data holds, most
 * common first (migration 0466): a standardized field offers its standard
 * values (a value includes the ones under it, Coffee includes Cold Coffee) and
 * then every answer not standardized yet, as written; any other field offers
 * every answer ever written. The code is what the filter keeps.
 */
function ValuesPicker({ field, franchise, value, onChange }: {
  field: CustomerTableField; franchise: string; value: readonly string[]; onChange: (value: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<CustomerTableValue[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      loadCustomerTableValues(field.key, query, franchise)
        .then((rows) => {
          if (!current) return;
          for (const row of rows) if (row.code) codeLabels.set(row.code, row.written ? `${row.value} (as written)` : row.value);
          setOptions(rows); setFailure(null);
        })
        .catch((reason: unknown) => { if (current) setFailure(errorMessage(reason)); });
    }, SEARCH_DEBOUNCE_MS);
    return () => { current = false; window.clearTimeout(timer); };
  }, [field.key, query, franchise]);
  const chosen = new Set(value);
  const toggle = (item: string) => onChange(chosen.has(item) ? value.filter((other) => other !== item) : [...value, item]);
  const labelOf = (item: string) => codeLabels.get(item) ?? (item.includes(":") || item.startsWith("@") ? customerCodeFallbackLabel(item) : item);
  const standard = (options ?? []).filter((option) => !option.written);
  const written = (options ?? []).filter((option) => option.written);
  const row = (option: CustomerTableValue) => {
    const key = option.code ?? option.value;
    return (
      <label className="flex min-h-8 items-center gap-2 text-sm text-task-text" key={key}>
        <input checked={chosen.has(key)} className="h-4 w-4" onChange={() => toggle(key)} type="checkbox" />
        <span className="flex-1 truncate">{option.value}{option.parent ? <span className="text-task-text-muted"> · {option.parent}</span> : null}</span>
        <span className="text-xs text-task-text-muted">{option.count.toLocaleString("en-IN")}</span>
      </label>
    );
  };
  return (
    <div className="rounded-lg border border-task-border p-2">
      {value.length ? (
        <div className="mb-2 flex flex-wrap gap-1">
          {value.map((item) => (
            <button aria-label={`Remove ${labelOf(item)}`} className="inline-flex min-h-8 items-center gap-1 rounded-full border border-gold/50 bg-gold/10 pl-2 pr-1 text-xs font-medium text-task-text" key={item} onClick={() => toggle(item)} type="button">
              {labelOf(item)}<X aria-hidden className="h-3.5 w-3.5" />
            </button>
          ))}
        </div>
      ) : null}
      <input aria-label={`Find a value of ${field.label}`} className="field mb-1" onChange={(event) => setQuery(event.target.value)} placeholder="Find a value" value={query} />
      {failure ? <p className="text-xs text-danger">{failure}</p> : null}
      <div className="max-h-64 overflow-y-auto">
        {standard.map(row)}
        {written.length ? (
          <>
            {field.standardized || standard.length ? <p className="mt-2 text-xs font-semibold text-task-text-muted">As written (not standardized yet)</p> : null}
            {written.map(row)}
          </>
        ) : null}
        {options && options.length === 0 ? <p className="text-xs text-task-text-muted">No values.</p> : null}
        {options && options.length >= 2000 ? <p className="mt-1 text-xs text-task-text-muted">The first 2,000 values; type to find others.</p> : null}
      </div>
    </div>
  );
}
