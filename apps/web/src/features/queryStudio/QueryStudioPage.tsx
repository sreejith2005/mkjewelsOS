import { useSectionTabs } from "@/components/shell/sectionChrome";
import { allowedReportTabs, reportSectionTabs, type ReportSources } from "@/features/reports/reportTabs";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BookOpen, Columns3, Download, MessageSquareText, Play, Save, SlidersHorizontal, Star, TerminalSquare, Trash2, Wand2 } from "@/components/icons";
import {
  applyQueryValueCodes, crmCustomerPath, customerCellText, customerTableListFilters, describeQuerySpec, emptyQuerySpec, hasPermission, interpretQueryText, parseQuerySql,
  querySpecTableState, querySpecToSql, queryValueTerms, validateQuerySpec, QueryError, QUERY_MAX_LIMIT, QUERY_TEMPLATES,
  type CustomerTableField, type QueryInterpretation, type QuerySpec,
} from "@jewelos/core";
import {
  deleteSavedQuery, listSavedQueries, QUERY_STUDIO_PAGE_SIZE, runQueryStudio, saveQuery, type QueryStudioPage as ResultPage, type SavedQuery,
} from "@jewelos/data/queryStudio/api";
import { Button, Modal, Notice } from "@/components/ui";
import { PageHeader, SectionCard } from "@/components/ds";
import { useOptionalAuth } from "@/auth/AuthContext";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadCustomerTableFields, loadCustomerTableValues } from "@/features/customers/api";
import { GroupEditor } from "@/features/customers/CustomerFilterBuilder";
import { ColumnPicker } from "./QueryColumnPicker";
import { CustomerExportDialog } from "@/features/customers/CustomerExportDialog";
import { useFeatureOpen } from "@/lib/features";
import { Drawer, EmptyState, ErrorPanel, Pager, SkeletonRows } from "@/features/customers/crmUi";

type Mode = "ask" | "builder" | "sql";
const MODES: readonly Readonly<{ id: Mode; label: string; Icon: typeof Play; hint: string }>[] = [
  { id: "ask", label: "Ask", Icon: MessageSquareText, hint: "Type what you want in English, Hindi or Hinglish." },
  { id: "builder", label: "Builder", Icon: SlidersHorizontal, hint: "Pick fields and conditions." },
  { id: "sql", label: "SQL", Icon: TerminalSquare, hint: "Read only: SELECT … FROM customers." },
];
const ASK_EXAMPLES = ["Mumbai ke sabhi clients", "Leads not contacted in 60 days", "Buyers in Ahmedabad", "New clients last 30 days", "Top 50 most contacted"];

type Ran = Readonly<{ spec: QuerySpec; page: number; result: ResultPage; ms: number; unmatched: readonly string[] }>;

/**
 * Query Studio (Reports > Query Studio, migration 0586). Three ways to write one typed query; the server runs
 * it through public.query_studio_run as the signed-in person, so CRM access, masking and limits still apply.
 */
export function QueryStudioPage({ onNavigate, sources }: Readonly<{ onNavigate: (path: string) => void; sources?: ReportSources }>) {
  const auth = useOptionalAuth();
  const featureOpen = useFeatureOpen();
  const tabs = sources && auth?.profile ? allowedReportTabs(auth.profile.user_role, auth.access, sources, false, featureOpen) : [];
  useSectionTabs(reportSectionTabs(tabs, "query_studio", true, (tab) => onNavigate(`/reports?tab=${tab}`), onNavigate));
  const canSave = Boolean(auth?.access && hasPermission(auth.access, "query_studio.save"));
  const canExport = Boolean(auth?.access && hasPermission(auth.access, "customers.export"));
  const [fields, setFields] = useState<CustomerTableField[] | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("ask");
  const [spec, setSpec] = useState<QuerySpec>(emptyQuerySpec);
  const [sql, setSql] = useState(() => querySpecToSql(emptyQuerySpec()));
  const [sqlError, setSqlError] = useState<QueryError | null>(null);
  const [prompt, setPrompt] = useState("");
  const [reading, setReading] = useState<QueryInterpretation | null>(null);
  const [ran, setRan] = useState<Ran | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedQuery[] | null>(null);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [library, setLibrary] = useState<"templates" | "saved">("templates");
  const [current, setCurrent] = useState<SavedQuery | null>(null);
  const [dialog, setDialog] = useState<"save" | "columns" | "fields" | "export" | null>(null);
  const request = useRef(0);

  useEffect(() => {
    let live = true;
    loadCustomerTableFields().then((value) => { if (live) setFields(value); }).catch((reason: unknown) => { if (live) setFieldError(errorMessage(reason)); });
    return () => { live = false; };
  }, []);
  const refreshSaved = useCallback(() => {
    if (!canSave) return;
    listSavedQueries().then((rows) => { setSaved(rows); setSavedError(null); }).catch((reason: unknown) => setSavedError(errorMessage(reason)));
  }, [canSave]);
  useEffect(refreshSaved, [refreshSaved]);

  /** Every mode ends here: one checked spec, also shown as SQL. */
  const adopt = useCallback((next: QuerySpec) => { setSpec(next); setSql(querySpecToSql(next)); setSqlError(null); }, []);
  const fromSql = useCallback((text: string): QuerySpec | null => {
    if (!fields) return null;
    try { const next = parseQuerySql(text, fields); setSqlError(null); return next; } catch (reason) {
      setSqlError(reason instanceof QueryError ? reason : new QueryError(errorMessage(reason)));
      return null;
    }
  }, [fields]);

  const execute = useCallback(async (input: QuerySpec, page: number, savedId: string | null) => {
    if (!fields) return;
    const mine = ++request.current;
    setRunning(true); setRunError(null);
    const started = performance.now();
    try {
      // Typed labels on standardized fields ("Mumbai") become their reference codes ("place:mumbai").
      const codes = new Map<string, string>();
      const unmatched: string[] = [];
      const label = (key: string) => fields.find((field) => field.key === key)?.label ?? key;
      const seen = new Set<string>();
      for (const term of queryValueTerms(input, fields)) {
        const key = `${term.field}\u0000${term.value.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const options = await loadCustomerTableValues(term.field, term.value);
        const exact = options.filter((option) => option.value.toLowerCase() === term.value.toLowerCase());
        const hit = exact.find((option) => !option.written) ?? exact[0];
        if (hit) codes.set(key, hit.code ?? hit.value);
        else unmatched.push(`${label(term.field)} "${term.value}"${options.length ? ` (did you mean ${options.slice(0, 3).map((option) => option.value).join(", ")}?)` : ""}`);
      }
      const resolved = codes.size ? applyQueryValueCodes(input, codes) : input;
      const result = await runQueryStudio(resolved, page, savedId);
      if (mine !== request.current) return;
      setRan({ spec: resolved, page, result, ms: Math.round(performance.now() - started), unmatched });
      if (savedId) refreshSaved();
    } catch (reason) {
      if (mine === request.current) setRunError(errorMessage(reason));
    } finally {
      if (mine === request.current) setRunning(false);
    }
  }, [fields, refreshSaved]);

  const run = () => {
    if (!fields) return;
    let next = spec;
    if (mode === "sql") { const parsed = fromSql(sql); if (!parsed) return; next = parsed; setSpec(parsed); }
    try { next = validateQuerySpec(next, fields); } catch (reason) { setRunError(errorMessage(reason)); return; }
    void execute(next, 0, current?.id ?? null);
  };

  const interpret = (text: string) => {
    const answer = interpretQueryText(text);
    setReading(answer);
    if (answer.sql) { const parsed = fromSql(answer.sql); if (parsed) adopt(parsed); }
  };
  const pickOption = (optionSql: string) => {
    const parsed = fromSql(optionSql);
    if (parsed) { adopt(parsed); setReading((value) => value ? { sql: optionSql, understood: value.understood, ignored: value.ignored } : value); }
  };
  const loadSql = (text: string, from: SavedQuery | null) => {
    const parsed = fromSql(text);
    if (!parsed) { setMode("sql"); setSql(text); return; }
    adopt(parsed); setCurrent(from); setReading(null); setPrompt(from?.prompt ?? "");
    void execute(parsed, 0, from?.id ?? null);
  };
  const openSaved = (item: SavedQuery) => {
    if (!fields) return;
    try {
      const checked = validateQuerySpec(item.spec, fields);
      adopt(checked); setCurrent(item); setPrompt(item.prompt ?? ""); setReading(null);
      void execute(checked, 0, item.id);
    } catch (reason) { setRunError(`${item.name}: ${errorMessage(reason)}`); }
  };
  const remove = async (item: SavedQuery) => {
    if (!window.confirm(`Delete the saved query "${item.name}"? The clients themselves are not touched.`)) return;
    try { await deleteSavedQuery(item.id); if (current?.id === item.id) setCurrent(null); refreshSaved(); } catch (reason) { setSavedError(errorMessage(reason)); }
  };
  const toggleFavorite = async (item: SavedQuery) => {
    try { await saveQuery({ id: item.id, name: item.name, description: item.description ?? "", prompt: item.prompt ?? "", spec: item.spec, favorite: !item.favorite }); refreshSaved(); } catch (reason) { setSavedError(errorMessage(reason)); }
  };

  const byKey = useMemo(() => new Map((fields ?? []).map((field) => [field.key, field])), [fields]);
  const switchMode = (next: Mode) => {
    if (mode === "sql" && next !== "sql") { const parsed = fromSql(sql); if (!parsed) return; adopt(parsed); }
    setMode(next);
  };

  if (fieldError) return <div className="p-4"><ErrorPanel message={fieldError} /></div>;

  return (
    <div className="w-full">
      <PageHeader
        actions={<Button onClick={() => setDialog("fields")} variant="secondary"><BookOpen className="h-4 w-4" />Field guide</Button>}
        title="Query Studio"
      />
      <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <SectionCard className="order-2 self-start lg:order-none" title="Library">
          <div aria-label="Library" className="mb-3 inline-flex w-full rounded-full bg-task-muted p-1" role="group">
            {(["templates", "saved"] as const).map((id) => (
              <button aria-pressed={library === id} className={cn("min-h-9 flex-1 rounded-full px-3 text-xs font-semibold", library === id ? "bg-task-bg text-task-text shadow-card" : "text-task-text-muted")} key={id} onClick={() => setLibrary(id)} type="button">
                {id === "templates" ? "Templates" : `My queries${saved ? ` (${saved.length})` : ""}`}
              </button>
            ))}
          </div>
          {library === "templates" ? (
            <ul className="space-y-1.5">
              {QUERY_TEMPLATES.map((template) => (
                <li key={template.id}>
                  <button className="w-full rounded-2xl bg-task-muted px-3.5 py-2.5 text-left hover:bg-tint-slate" disabled={!fields} onClick={() => loadSql(template.sql, null)} type="button">
                    <span className="block text-sm font-semibold text-task-text">{template.title}</span>
                    <span className="block text-xs text-task-text-muted">{template.description}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : !canSave ? <p className="text-sm text-task-text-muted">Saving queries is not turned on for your account.</p>
            : savedError ? <ErrorPanel message={savedError} onRetry={refreshSaved} />
            : !saved ? <SkeletonRows rows={3} />
            : !saved.length ? <EmptyState title="No saved queries yet">Run a query and press Save to keep it here.</EmptyState>
            : (
              <ul className="space-y-1.5">
                {saved.map((item) => (
                  <li className={cn("flex items-start gap-1 rounded-xl border px-2 py-1.5", current?.id === item.id ? "border-gold bg-gold/10" : "border-task-border bg-task-bg")} key={item.id}>
                    <button className="min-w-0 flex-1 px-1 text-left" onClick={() => openSaved(item)} type="button">
                      <span className="block truncate text-sm font-semibold text-task-text">{item.name}</span>
                      <span className="block truncate text-xs text-task-text-muted">{item.description ?? (item.last_run_rows !== null ? `${item.last_run_rows.toLocaleString("en-IN")} clients last time` : "Not run yet")}</span>
                    </button>
                    <Button aria-label={item.favorite ? `Unpin ${item.name}` : `Pin ${item.name}`} className="min-h-8 px-2" onClick={() => void toggleFavorite(item)} variant="ghost"><Star className={cn("h-4 w-4", item.favorite && "fill-current text-gold")} /></Button>
                    <Button aria-label={`Delete ${item.name}`} className="min-h-8 px-2" onClick={() => void remove(item)} variant="ghost"><Trash2 className="h-4 w-4" /></Button>
                  </li>
                ))}
              </ul>
            )}
        </SectionCard>

        <div className="min-w-0 space-y-4">
          <SectionCard
            action={current ? <span className="truncate rounded-full bg-gold/10 px-3 py-1 text-xs font-semibold text-gold-secondary">{current.name}</span> : null}
            description={MODES.find((item) => item.id === mode)?.hint}
            title="Your question"
          >
            <div aria-label="How to write the query" className="mb-4 inline-flex rounded-full bg-task-muted p-1" role="group">
              {MODES.map((item) => (
                <button aria-pressed={mode === item.id} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full px-4 text-sm font-semibold", mode === item.id ? "bg-task-bg text-task-text shadow-card" : "text-task-text-muted hover:text-task-text")} key={item.id} onClick={() => switchMode(item.id)} type="button">
                  <item.Icon aria-hidden className="h-4 w-4" />{item.label}
                </button>
              ))}
            </div>

            {mode === "ask" ? (
              <div className="space-y-3">
                <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); interpret(prompt); }}>
                  <input aria-label="Ask for a list" className="field flex-1" maxLength={300} onChange={(event) => setPrompt(event.target.value)} placeholder="e.g. Mumbai clients not contacted in 90 days" value={prompt} />
                  <Button disabled={!prompt.trim() || !fields} type="submit"><Wand2 className="h-4 w-4" />Understand</Button>
                </form>
                {!reading ? (
                  <div className="flex flex-wrap gap-1.5">
                    {ASK_EXAMPLES.map((example) => <button className="min-h-9 rounded-full bg-task-muted px-3.5 text-[13px] font-medium text-task-text hover:bg-tint-slate" key={example} onClick={() => { setPrompt(example); interpret(example); }} type="button">{example}</button>)}
                  </div>
                ) : (
                  <div className="space-y-2 rounded-2xl bg-task-muted p-4 text-sm">
                    {reading.understood.length ? (
                      <div><p className="font-semibold text-task-text">I understood</p><ul className="mt-1 list-inside list-disc text-task-text-muted">{reading.understood.map((line) => <li key={line}>{line}</li>)}</ul></div>
                    ) : null}
                    {reading.question ? (
                      <div>
                        <p className="font-semibold text-task-text">{reading.question.text}</p>
                        <div className="mt-2 flex flex-wrap gap-2">{reading.question.options.map((option) => <Button key={option.label} onClick={() => pickOption(option.sql)} variant="secondary">{option.label}</Button>)}</div>
                      </div>
                    ) : null}
                    {reading.ignored.length ? <p className="text-xs text-task-text-muted">Not used: {reading.ignored.join(", ")}. Use the Builder or SQL for anything I missed.</p> : null}
                    {!reading.sql && !reading.question ? <p className="text-task-text-muted">I could not turn that into a list. Try a template, or the Builder.</p> : null}
                  </div>
                )}
              </div>
            ) : null}

            {mode === "builder" && fields ? (
              <div className="space-y-3">
                <GroupEditor depth={0} fields={fields} franchise="" group={spec.filter} onChange={(filter) => adopt({ ...spec, filter })} />
                <div className="flex flex-wrap items-end gap-2 border-t border-task-border pt-3">
                  <Button onClick={() => setDialog("columns")} variant="secondary"><Columns3 className="h-4 w-4" />Columns ({spec.columns.length})</Button>
                  <label className="text-sm text-task-text"><span className="label">Sort by</span>
                    <select className="field w-auto" onChange={(event) => adopt({ ...spec, sort: event.target.value ? [{ field: event.target.value, dir: spec.sort[0]?.dir ?? "asc" }] : [] })} value={spec.sort[0]?.field ?? ""}>
                      <option value="">No order</option>
                      {fields.filter((field) => field.sortable).map((field) => <option key={field.key} value={field.key}>{field.label}</option>)}
                    </select>
                  </label>
                  {spec.sort[0] ? (
                    <select aria-label="Direction" className="field w-auto" onChange={(event) => adopt({ ...spec, sort: spec.sort[0] ? [{ field: spec.sort[0].field, dir: event.target.value === "desc" ? "desc" : "asc" }] : [] })} value={spec.sort[0].dir}>
                      <option value="asc">A to Z / oldest first</option>
                      <option value="desc">Z to A / newest first</option>
                    </select>
                  ) : null}
                  <label className="text-sm text-task-text"><span className="label">Show at most</span>
                    <input className="field w-28" inputMode="numeric" max={QUERY_MAX_LIMIT} min={1} onChange={(event) => { const n = Number(event.target.value); adopt({ ...spec, limit: event.target.value && Number.isFinite(n) && n > 0 ? Math.min(QUERY_MAX_LIMIT, Math.floor(n)) : null }); }} placeholder="All" type="number" value={spec.limit ?? ""} />
                  </label>
                </div>
              </div>
            ) : null}

            {mode === "sql" ? (
              <div className="space-y-2">
                <textarea aria-label="Query" className="field min-h-40 font-mono text-[13px] leading-relaxed" onChange={(event) => { setSql(event.target.value); setSqlError(null); }} onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); run(); } }} spellCheck={false} value={sql} />
                {sqlError ? <Notice tone="danger">{sqlError.message}{sqlError.position !== null ? ` (at character ${sqlError.position + 1})` : ""}</Notice> : null}
                <p className="text-xs text-task-text-muted">SELECT columns FROM customers WHERE … ORDER BY … LIMIT n. Also: IN, LIKE '%x%', IS NULL, BETWEEN, WITHIN LAST 30 DAYS, OLDER THAN 90 DAYS. Ctrl + Enter runs it.</p>
              </div>
            ) : null}

            {fields && mode !== "sql" && (spec.filter.items.length || reading?.sql) ? (
              <details className="mt-3 rounded-xl border border-task-border px-3 py-2 text-sm">
                <summary className="cursor-pointer font-semibold text-task-text">{describeQuerySpec(spec, fields)}</summary>
                <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-xs text-task-text-muted">{sql}</pre>
              </details>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button disabled={!fields || running} onClick={run}><Play className="h-4 w-4" />{running ? "Running…" : "Run"}</Button>
              {canSave ? <Button disabled={!fields} onClick={() => setDialog("save")} variant="secondary"><Save className="h-4 w-4" />{current ? "Save changes" : "Save"}</Button> : null}
              {current ? <Button onClick={() => { setCurrent(null); adopt(emptyQuerySpec()); setPrompt(""); setReading(null); setRan(null); }} variant="ghost">New query</Button> : null}
            </div>
          </SectionCard>

          <SectionCard
            action={ran && canExport && ran.result.total > 0 ? <Button onClick={() => setDialog("export")} variant="secondary"><Download className="h-4 w-4" />Export</Button> : null}
            description={ran ? `${ran.result.total.toLocaleString("en-IN")} client${ran.result.total === 1 ? "" : "s"} · ${ran.ms.toLocaleString("en-IN")} ms` : undefined}
            title="Results"
          >
            {runError ? <ErrorPanel message={runError} /> : null}
            {ran?.unmatched.length ? <div className="mb-3"><Notice>No exact value found for {ran.unmatched.join("; ")}. Pick the value in the Builder to be sure.</Notice></div> : null}
            {running && !ran ? <SkeletonRows rows={5} /> : null}
            {ran && fields ? (
              ran.result.rows.length === 0 ? <EmptyState title="No clients match">Loosen a condition or try another template.</EmptyState> : (
                <ResultsTable byKey={byKey} columns={ran.spec.columns} onOpen={(code) => onNavigate(crmCustomerPath(code))} rows={ran.result.rows} />
              )
            ) : null}
            {!ran && !running && !runError ? <EmptyState title="No results yet">Pick a template or ask a question, then press Run.</EmptyState> : null}
            {ran ? <div className="mt-3"><Pager loading={running} onPage={(page) => void execute(ran.spec, page, current?.id ?? null)} page={ran.page} size={QUERY_STUDIO_PAGE_SIZE} total={ran.result.total} /></div> : null}
          </SectionCard>
        </div>
      </div>

      {dialog === "columns" && fields ? (
        <Drawer onClose={() => setDialog(null)} title="Columns" width="lg">
          <ColumnPicker columns={spec.columns} fields={fields} onChange={(columns) => adopt({ ...spec, columns })} onClose={() => setDialog(null)} />
        </Drawer>
      ) : null}
      {dialog === "fields" && fields ? <FieldGuide fields={fields} onClose={() => setDialog(null)} /> : null}
      {dialog === "save" && fields ? (
        <SaveDialog
          current={current}
          onClose={() => setDialog(null)}
          onSave={async (name, description, favorite) => {
            let next = spec;
            if (mode === "sql") { const parsed = fromSql(sql); if (!parsed) throw new Error("Fix the query first."); next = parsed; }
            const row = await saveQuery({ id: current?.id ?? null, name, description, prompt, spec: validateQuerySpec(next, fields), favorite });
            setCurrent(row); setLibrary("saved"); refreshSaved(); setDialog(null);
          }}
        />
      ) : null}
      {dialog === "export" && ran && fields ? (
        <CustomerExportDialog columns={ran.spec.columns} fields={fields} filters={customerTableListFilters(querySpecTableState(ran.spec))} onClose={() => setDialog(null)} tick={{ mode: "none" }} total={ran.result.total} />
      ) : null}
    </div>
  );
}

function ResultsTable({ byKey, columns, rows, onOpen }: Readonly<{
  byKey: ReadonlyMap<string, CustomerTableField>; columns: readonly string[]; rows: ResultPage["rows"]; onOpen: (code: string) => void;
}>) {
  return (
    <div className="-mx-4 overflow-x-auto sm:-mx-5">
      <table className="w-full min-w-[36rem] border-collapse text-sm">
        <thead>
          <tr className="border-b border-task-border text-left text-xs text-task-text-muted">
            {columns.map((key) => <th className="whitespace-nowrap px-4 py-2 font-semibold sm:px-5" key={key} scope="col">{byKey.get(key)?.label ?? key}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr className="cursor-pointer border-b border-task-border/60 hover:bg-gold/5" key={row.client_code} onClick={() => onOpen(row.client_code)}>
              {columns.map((key, index) => {
                const text = customerCellText(byKey.get(key)?.type, row.values[key]);
                return <td className={cn("max-w-[18rem] truncate px-4 py-2 text-task-text sm:px-5", index === 0 && "font-medium")} key={key} title={text}>{text || <span className="text-task-text-muted">-</span>}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FieldGuide({ fields, onClose }: Readonly<{ fields: readonly CustomerTableField[]; onClose: () => void }>) {
  const [query, setQuery] = useState("");
  const shown = fields.filter((field) => !query.trim() || `${field.label} ${field.key}`.toLowerCase().includes(query.trim().toLowerCase()));
  const cards = [...new Set(shown.map((field) => field.card))];
  return (
    <Drawer description="Use the name on the right in SQL. Only fields you may read are listed." onClose={onClose} title="Field guide" width="lg">
      <input aria-label="Find a field" className="field mb-3" onChange={(event) => setQuery(event.target.value)} placeholder="Find a field" value={query} />
      {cards.map((card) => (
        <section className="mb-3" key={card}>
          <h3 className="mb-1 text-xs font-semibold text-task-text-muted">{card}</h3>
          <dl className="divide-y divide-task-border/60 rounded-xl border border-task-border">
            {shown.filter((field) => field.card === card).map((field) => (
              <div className="flex items-center gap-3 px-3 py-1.5 text-sm" key={field.key}>
                <dt className="flex-1 text-task-text">{field.label}{field.meaning ? <span className="block text-xs text-task-text-muted">{field.meaning}</span> : null}</dt>
                <dd className="font-mono text-xs text-gold-secondary">{field.key}</dd>
                <dd className="w-16 text-right text-xs text-task-text-muted">{field.type}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </Drawer>
  );
}

function SaveDialog({ current, onClose, onSave }: Readonly<{
  current: SavedQuery | null; onClose: () => void; onSave: (name: string, description: string, favorite: boolean) => Promise<void>;
}>) {
  const [name, setName] = useState(current?.name ?? "");
  const [description, setDescription] = useState(current?.description ?? "");
  const [favorite, setFavorite] = useState(current?.favorite ?? false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const field = (label: string, control: ReactNode) => <label className="block"><span className="label">{label}</span>{control}</label>;
  return (
    <Modal onClose={onClose} title={current ? "Save changes" : "Save this query"}>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        setBusy(true); setFailure(null);
        onSave(name, description, favorite).catch((reason: unknown) => setFailure(errorMessage(reason))).finally(() => setBusy(false));
      }}>
        {field("Name", <input autoFocus className="field" maxLength={120} onChange={(event) => setName(event.target.value)} required value={name} />)}
        {field("What it is for (optional)", <input className="field" maxLength={500} onChange={(event) => setDescription(event.target.value)} value={description} />)}
        <label className="flex items-center gap-2 text-sm text-task-text"><input checked={favorite} className="h-4 w-4" onChange={(event) => setFavorite(event.target.checked)} type="checkbox" />Pin to the top of My queries</label>
        <p className="text-xs text-task-text-muted">Only the question is saved, never the clients. Only you can see your saved queries.</p>
        {failure ? <Notice tone="danger">{failure}</Notice> : null}
        <div className="flex justify-end gap-2"><Button onClick={onClose} type="button" variant="ghost">Cancel</Button><Button disabled={busy || !name.trim()} type="submit">{busy ? "Saving…" : "Save"}</Button></div>
      </form>
    </Modal>
  );
}
