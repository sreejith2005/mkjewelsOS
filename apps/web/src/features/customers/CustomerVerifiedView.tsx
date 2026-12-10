import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BadgeCheck, ChevronRight, CircleHelp, FileCheck2, PhoneOff, ShieldBan, Users } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CUSTOMER_NOT_VERIFIED_LABEL, CUSTOMER_VERIFY_FIELD_LABELS, filterTrustedSources, trustedSourceTitle, EMPTY_VERIFICATION_OVERVIEW_FILTERS, TRUSTED_SOURCE_EXTRA_FIELDS, TRUSTED_SOURCE_SCOPE_LABELS,
  type CustomerListFilterOptions, type CustomerListFilters, type CustomerVerifyField, type TrustedSource, type TrustedSourcePreview,
  type TrustedSourceScope, type TrustedSourcesPage, type VerificationOverview, type VerificationOverviewFilters,
} from "@jewelos/core";
import { loadTrustedSources, loadVerificationOverview, previewTrustedSource, removeTrustedSource, setTrustedSource } from "./api";
import { invalidateSharedListFilters, loadSharedListFilters } from "./crmSession";
import { compactCount, CrmPageHeader, Disclosure, Drawer, ErrorPanel, Panel, Pill, Segmented, SkeletonRows } from "./crmUi";
import { formatDate, formatDateTime } from "./format";

const count = (value: number | null | undefined) => (value ?? 0).toLocaleString("en-IN");
const share = (part: number, whole: number) => whole > 0 ? `${(Math.round((part / whole) * 1000) / 10).toLocaleString("en-IN")}%` : "0%";
const fieldLabel = (field: string) => CUSTOMER_VERIFY_FIELD_LABELS[field as CustomerVerifyField] ?? field;

/**
 * Verified data (/crm/master/verified, migration 0527): how much of the
 * customer database has been confirmed, by whom and how, with filters; and
 * the sheets a Super Admin trusts. Not verified yet is not wrong.
 */
export function CustomerVerifiedView({ onOpenList }: { onOpenList: (filters: Partial<CustomerListFilters>) => void }) {
  const [filters, setFilters] = useState<VerificationOverviewFilters>(EMPTY_VERIFICATION_OVERVIEW_FILTERS);
  const [data, setData] = useState<VerificationOverview | null>(null);
  const [options, setOptions] = useState<CustomerListFilterOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true); setError(null);
    try {
      const next = await loadVerificationOverview(filters);
      if (mine === request.current) setData(next);
    } catch (reason) {
      if (mine === request.current) setError(errorMessage(reason));
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [filters]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let current = true;
    loadSharedListFilters(filters.franchise).then((value) => { if (current) setOptions(value); }).catch(() => undefined);
    return () => { current = false; };
  }, [filters.franchise]);

  const change = (patch: Partial<VerificationOverviewFilters>) => setFilters((existing) => ({ ...existing, ...patch }));
  const franchises = options?.franchises ?? [];
  const pending = <span className="inline-block h-7 w-16 animate-pulse rounded bg-task-muted align-middle motion-reduce:animate-none" />;
  const evidenceNote = data?.filtered_by_evidence ? "Counting only checks of the chosen kind, person or period." : null;

  return (
    <section className="w-full">
      <CrmPageHeader meta={data ? <>
        {count(data.customers)} customers, {count(data.numbers)} numbers. Not verified yet means nobody has checked; it does not mean wrong.
      </> : "How much of the customer database has been confirmed."} title="Verified data" />

      <div className="mb-4 grid gap-2 sm:flex sm:flex-wrap sm:items-end">
        {franchises.length > 1 ? (
          <Field label="Franchise">
            <select className="field min-h-10" onChange={(event) => change({ franchise: event.target.value, firstSource: "" })} value={filters.franchise}>
              <option value="all">All franchises</option>
              {franchises.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </Field>
        ) : null}
        <Field label="Client or lead">
          <Segmented<VerificationOverviewFilters["segment"]> label="Client or lead" onChange={(segment) => change({ segment })} options={[
            { value: "", label: "All" }, { value: "buyer", label: "Clients" }, { value: "lead", label: "Leads" },
          ]} value={filters.segment} />
        </Field>
        <Field label="Verified by">
          <select className="field min-h-10" onChange={(event) => change({ method: event.target.value as VerificationOverviewFilters["method"], employee: event.target.value === "trusted_source" ? "" : filters.employee })} value={filters.method}>
            <option value="">Any way</option>
            <option value="staff">Staff checks</option>
            <option value="trusted_source">Trusted sheets</option>
          </select>
        </Field>
        <Field label="Person">
          <select className="field min-h-10" disabled={filters.method === "trusted_source"} onChange={(event) => change({ employee: event.target.value })} value={filters.employee}>
            <option value="">Everyone</option>
            {data?.employees.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>
        <Field label="First source">
          <select className="field min-h-10 sm:max-w-56" onChange={(event) => change({ firstSource: event.target.value })} value={filters.firstSource}>
            <option value="">All sources</option>
            {options?.first_sources.map((item) => <option key={item.value} value={item.value}>{item.label ?? item.value}</option>)}
          </select>
        </Field>
        <Field label="From"><input className="field min-h-10" max={filters.to || undefined} onChange={(event) => change({ from: event.target.value })} type="date" value={filters.from} /></Field>
        <Field label="To"><input className="field min-h-10" min={filters.from || undefined} onChange={(event) => change({ to: event.target.value })} type="date" value={filters.to} /></Field>
        {JSON.stringify(filters) !== JSON.stringify(EMPTY_VERIFICATION_OVERVIEW_FILTERS)
          ? <Button className="min-h-10" onClick={() => setFilters(EMPTY_VERIFICATION_OVERVIEW_FILTERS)} variant="ghost">Clear</Button> : null}
      </div>

      {error ? <div className="mb-4"><ErrorPanel message={error} onRetry={() => void load()} retrying={loading} /></div> : null}
      {evidenceNote ? <p className="mb-2 text-xs text-task-text-muted">{evidenceNote}</p> : null}

      <div className={cn("mb-6 grid grid-cols-2 divide-task-border border-y border-task-border sm:grid-cols-3 lg:grid-cols-6 lg:divide-x", loading && data && "opacity-70")}>
        <Tile Icon={BadgeCheck} caption={data ? `${share(data.verified, data.customers)} of customers` : undefined} label="Verified" onOpen={() => onOpenList({ verification: "verified" })} tone="success" value={data ? count(data.verified) : pending} />
        <Tile Icon={BadgeCheck} caption="Name not confirmed" label="Number verified" onOpen={() => onOpenList({ verification: "partial" })} tone="success" value={data ? count(data.number_verified) : pending} />
        <Tile Icon={Users} caption="Nobody has checked" label={CUSTOMER_NOT_VERIFIED_LABEL} onOpen={() => onOpenList({ verification: "not_checked" })} value={data ? count(data.not_verified) : pending} />
        <Tile Icon={CircleHelp} caption="Check again" label="Needs checking" onOpen={() => onOpenList({ verification: "needs_check" })} value={data ? count(data.needs_check) : pending} />
        <Tile Icon={PhoneOff} caption={data ? `${count(data.wrong_numbers)} numbers` : undefined} label="Wrong number found" onOpen={() => onOpenList({ verification: "wrong_number" })} tone="danger" value={data ? count(data.wrong_number_customers) : pending} />
        <Tile Icon={ShieldBan} caption="Asked not to be contacted" label="Do not contact" value={data ? count(data.do_not_contact) : pending} />
      </div>

      {data ? (
        <div className="grid gap-x-10 gap-y-8 lg:grid-cols-3">
          <Panel title="Numbers">
            <div className="py-2">
              <p className="text-2xl font-semibold tabular-nums text-task-text">{count(data.verified_numbers)}<span className="text-base font-normal text-task-text-muted"> of {count(data.numbers)}</span></p>
              <p className="text-sm text-task-text-muted">numbers verified ({share(data.verified_numbers, data.numbers)}). Each number is counted once, however often it was checked.</p>
              <div aria-hidden className="mt-3 h-3 overflow-hidden rounded-full bg-task-muted"><span className="block h-full rounded-full bg-success" style={{ width: share(data.verified_numbers, data.numbers) }} /></div>
            </div>
          </Panel>
          <Panel title="How they were verified">
            <ul className="-mx-2">
              <Bar label="Staff checks" max={Math.max(data.by_method.staff, data.by_method.trusted_source)} value={data.by_method.staff} />
              <Bar label="Trusted sheets" max={Math.max(data.by_method.staff, data.by_method.trusted_source)} value={data.by_method.trusted_source} />
            </ul>
            <p className="px-0 pt-1 text-xs text-task-text-muted">A customer verified both ways is in both.</p>
          </Panel>
          <Panel count={data.weeks.length || undefined} title="Customers first verified, by week">
            {data.weeks.length ? (
              <ul className="-mx-2">
                {[...data.weeks].reverse().slice(0, 12).map((week) => (
                  <Bar key={week.week} label={`Week of ${formatDate(week.week)}`} max={Math.max(...data.weeks.map((item) => item.staff + item.trusted_source))}
                    secondary={week.trusted_source} value={week.staff + week.trusted_source} />
                ))}
              </ul>
            ) : <p className="py-3 text-sm text-task-text-muted">No customer verified in this period.</p>}
            {data.weeks.length ? <p className="text-xs text-task-text-muted"><span aria-hidden className="mr-1 inline-block size-2 rounded-full bg-gold" />staff <span aria-hidden className="ml-3 mr-1 inline-block size-2 rounded-full bg-success" />trusted sheets</p> : null}
          </Panel>

          <Panel className="lg:col-span-2" count={data.by_employee.length || undefined} title="Staff who verified">
            {data.by_employee.length ? (
              <div className="scroll-x">
                <table className="w-full min-w-[32rem] text-sm">
                  <thead><tr className="border-b border-task-border text-left text-xs text-task-text-muted">
                    <th className="py-2 pr-3 font-semibold">Person</th><th className="py-2 pr-3 text-right font-semibold">Customers verified</th>
                    <th className="py-2 pr-3 text-right font-semibold">Numbers verified</th><th className="py-2 pr-3 text-right font-semibold">Wrong numbers found</th>
                    <th className="py-2 text-right font-semibold">Checks</th>
                  </tr></thead>
                  <tbody>
                    {data.by_employee.map((item) => (
                      <tr className="border-b border-task-border last:border-b-0" key={item.id}>
                        <td className="py-2 pr-3"><button className="text-left font-medium text-task-text hover:text-gold-secondary hover:underline" onClick={() => change({ employee: item.id, method: "" })} type="button">{item.name}</button></td>
                        <td className="py-2 pr-3 text-right tabular-nums">{count(item.customers)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{count(item.numbers)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{count(item.wrong_numbers)}</td>
                        <td className="py-2 text-right tabular-nums text-task-text-muted">{count(item.checks)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="py-3 text-sm text-task-text-muted">No staff checks yet. Anyone allowed can record one from a customer's page: Verified, Record a check.</p>}
          </Panel>
          <Panel count={data.by_sheet.length || undefined} title="Verified by trusted sheets">
            {data.by_sheet.length ? (
              <ul className="-mx-2">{data.by_sheet.map((item) => <Bar key={item.source} label={item.label} max={data.by_sheet[0]!.customers} value={item.customers} />)}</ul>
            ) : <p className="py-3 text-sm text-task-text-muted">No sheet is trusted{data.trusted_sheets ? " that verifies customers in this view" : " yet"}.</p>}
          </Panel>
        </div>
      ) : loading ? <SkeletonRows label="Loading the counts" rows={4} /> : null}

      <TrustedSheets onChanged={() => { invalidateSharedListFilters(); void load(); }} />
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1 block text-[13px] font-medium text-task-text">{label}</span>{children}</label>;
}

/** A headline number; with onOpen it opens the Client database with that filter. */
function Tile({ label, value, caption, Icon, tone, onOpen }: {
  label: string; value: ReactNode; caption?: string | undefined; Icon: typeof Users; tone?: "success" | "danger"; onOpen?: () => void;
}) {
  const body = <>
    <span className="flex items-center justify-between gap-2">
      <span className={cn("grid size-9 place-items-center rounded-xl", tone === "success" ? "bg-success/10 text-success" : tone === "danger" ? "bg-danger/10 text-danger" : "bg-task-muted text-task-text")}><Icon aria-hidden className="h-[18px] w-[18px]" /></span>
      {onOpen ? <ChevronRight aria-hidden className="h-4 w-4 text-task-text-muted" /> : null}
    </span>
    <span className="min-w-0">
      <span className="block truncate text-2xl font-semibold tabular-nums leading-tight text-task-text">{value}</span>
      <span className="mt-0.5 block truncate text-sm font-medium text-task-text">{label}</span>
      {caption ? <span className="block truncate text-xs text-task-text-muted">{caption}</span> : null}
    </span>
  </>;
  const className = "group flex min-w-0 flex-col gap-2 p-4 text-left";
  return onOpen
    ? <button className={cn(className, "transition-colors hover:bg-task-muted/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none")} onClick={onOpen} type="button">{body}</button>
    : <div className={className}>{body}</div>;
}

/** A value with a bar; `secondary` is the part of it shown in the second colour (trusted sheets). */
function Bar({ label, value, max, secondary }: { label: string; value: number; max: number; secondary?: number }) {
  const width = max > 0 ? Math.max(2, (value / max) * 100) : 0;
  const second = secondary !== undefined && value > 0 ? (secondary / value) * 100 : 0;
  return (
    <li className="px-2 py-2" title={`${label}: ${count(value)}`}>
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm font-medium text-task-text">{label}</span>
        <span className="shrink-0 text-sm font-semibold tabular-nums text-task-text">{count(value)}</span>
      </span>
      <span aria-hidden className="mt-1.5 block h-2 overflow-hidden rounded-full bg-task-muted">
        <span className="flex h-full overflow-hidden rounded-full" style={{ width: `${width}%` }}>
          <span className="block h-full bg-gold" style={{ width: `${100 - second}%` }} />
          {second ? <span className="block h-full bg-success" style={{ width: `${second}%` }} /> : null}
        </span>
      </span>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Trusted sheets
// ---------------------------------------------------------------------------
function TrustedSheets({ onChanged }: { onChanged: () => void }) {
  const [page, setPage] = useState<TrustedSourcesPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<TrustedSource | null>(null);
  const [stopping, setStopping] = useState<TrustedSource | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setError(null);
    loadTrustedSources().then((value) => { if (current) setPage(value); }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [attempt]);
  // While a sheet is being applied or withdrawn, its progress is read again every 20 seconds.
  const working = page?.sources.some((item) => (item.trust && !item.trust.applied) || item.removing) ?? false;
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => setAttempt((value) => value + 1), 20_000);
    return () => window.clearInterval(timer);
  }, [working]);

  const [query, setQuery] = useState("");
  const changed = (next: TrustedSourcesPage) => { setPage(next); setEditing(null); setStopping(null); onChanged(); };
  const trusted = page?.sources.filter((item) => item.trust) ?? [];
  const shown = filterTrustedSources(page?.sources ?? [], query);
  // Trusted tabs first, then every tab grouped by spreadsheet.
  const groups = [...new Set(shown.map((item) => item.trust ? "Trusted" : item.sheet ?? "Other sheets"))]
    .map((name) => ({ name, items: shown.filter((item) => (item.trust ? "Trusted" : item.sheet ?? "Other sheets") === name) }));

  return (
    <div className="mt-10">
      <Panel count={page ? trusted.length : undefined} id="trusted-sheets" title="Trusted sheets">
        <p className="pb-2 text-sm text-task-text-muted">
          Every row of a trusted sheet verifies its customer's numbers written in that row, and nothing else. A staff check of a number always counts over a sheet.
          {page && !page.can_manage ? " Only a Super Admin can choose trusted sheets." : ""}
        </p>
        {error ? <ErrorPanel message={error} onRetry={() => setAttempt((value) => value + 1)} /> : null}
        {!page && !error ? <SkeletonRows label="Loading the sheets" rows={4} /> : null}
        {page ? (
          <label className="relative mb-2 block sm:max-w-sm">
            <span className="sr-only">Find a sheet or tab</span>
            <input className="field min-h-10" onChange={(event) => setQuery(event.target.value)} placeholder={`Find a sheet or tab (${page.sources.length} tabs)`} type="search" value={query} />
          </label>
        ) : null}
        {page && !shown.length ? <p className="py-3 text-sm text-task-text-muted">No tab matches.</p> : null}
        {page ? groups.map((group) => (
          <div className="mb-3" key={group.name}>
          <h3 className="border-b border-task-border py-1.5 text-xs font-semibold uppercase tracking-wide text-task-text-muted">{group.name} · {group.items.length}</h3>
          <ul className="divide-y divide-task-border border-b border-task-border">
            {group.items.map((item) => (
              <li className="flex flex-col gap-2 px-1 py-3 sm:flex-row sm:items-center" key={item.source}>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-semibold text-task-text">{trustedSourceTitle(item)}</span>
                    {item.trust && item.sheet ? <span className="truncate text-xs text-task-text-muted">{item.sheet}</span> : null}
                    {item.trust ? <Pill icon={<FileCheck2 />} tone="success">Trusted</Pill> : null}
                    {item.removing ? <Pill tone="warning">Removing its checks…</Pill> : null}
                    {item.one_time ? <Pill tone="muted">Read once</Pill> : null}
                  </p>
                  <p className="text-xs text-task-text-muted">
                    {item.tab && item.label !== item.tab ? `Shown in the CRM as "${item.label}" · ` : ""}
                    {item.rows !== null ? `${count(item.rows)} rows, ${count(item.customers)} customers` : "Rows not counted yet"}
                    {item.counted_at ? ` · counted ${formatDateTime(item.counted_at)}` : ""}
                  </p>
                  {item.trust ? (
                    <p className="mt-0.5 text-xs text-task-text">
                      {TRUSTED_SOURCE_SCOPE_LABELS[item.trust.scope]} · Confirms {item.trust.fields.map(fieldLabel).join(", ")}
                      {` · ${count(item.trust.customers)} customers verified`}
                      {item.trust.applied ? "" : ` · applying (${count(item.trust.applied_rows)} rows done)`}
                      {` · by ${item.trust.marked_by ?? "—"} on ${formatDate(item.trust.marked_at)}`}
                    </p>
                  ) : null}
                </div>
                {page.can_manage ? (
                  <div className="flex shrink-0 gap-2">
                    <Button className="min-h-9" onClick={() => setEditing(item)} variant="secondary">{item.trust ? "Change" : "Trust…"}</Button>
                    {item.trust ? <Button className="min-h-9" onClick={() => setStopping(item)} variant="ghost">Stop trusting</Button> : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          </div>
        )) : null}
        {page?.history.some((item) => item.removed_at) ? (
          <Disclosure className="mt-3" count={page.history.length} title="History">
            <ul className="space-y-1.5 py-1 text-xs text-task-text-muted">
              {page.history.map((item, index) => (
                <li key={`${item.source}-${item.marked_at}-${index}`}>
                  <span className="font-semibold text-task-text">{item.label}</span>: trusted by {item.marked_by ?? "—"} on {formatDate(item.marked_at)} ({TRUSTED_SOURCE_SCOPE_LABELS[item.scope].toLowerCase()}; {item.fields.map(fieldLabel).join(", ")})
                  {item.removed_at ? `, ended by ${item.removed_by ?? "—"} on ${formatDate(item.removed_at)}${item.remove_note ? ` (${item.remove_note})` : ""}` : ", in use"}
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
      </Panel>
      {editing ? <TrustDrawer item={editing} onClose={() => setEditing(null)} onSaved={changed} /> : null}
      {stopping ? <StopDrawer item={stopping} onClose={() => setStopping(null)} onSaved={changed} /> : null}
    </div>
  );
}

function TrustDrawer({ item, onClose, onSaved }: { item: TrustedSource; onClose: () => void; onSaved: (next: TrustedSourcesPage) => void }) {
  const [scope, setScope] = useState<TrustedSourceScope>(item.trust?.scope ?? "both");
  const [extra, setExtra] = useState<CustomerVerifyField[]>(() => (item.trust?.fields ?? []).filter((field): field is CustomerVerifyField => TRUSTED_SOURCE_EXTRA_FIELDS.includes(field as CustomerVerifyField)));
  const [note, setNote] = useState(item.trust?.note ?? "");
  const [preview, setPreview] = useState<TrustedSourcePreview | null>(item.preview);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const needsPreview = scope !== "future";

  // The preview is asked for when the drawer opens, then read again every 5 seconds until it is ready.
  useEffect(() => {
    if (!needsPreview) return;
    let current = true;
    let timer = 0;
    const ask = () => previewTrustedSource(item.source).then((value) => {
      if (!current) return;
      setPreview(value);
      if (!value.ready) timer = window.setTimeout(ask, 5_000);
    }).catch((reason: unknown) => { if (current) setFailure(errorMessage(reason)); });
    void ask();
    return () => { current = false; window.clearTimeout(timer); };
  }, [item.source, needsPreview]);

  const save = async () => {
    setSaving(true); setFailure(null);
    try { onSaved(await setTrustedSource(item.source, ["name", "phone", ...extra], scope, note.trim() || null)); }
    catch (reason) { setFailure(errorMessage(reason)); setSaving(false); }
  };
  const result = preview?.ready ? preview.result : null;
  return (
    <Drawer description={[trustedSourceTitle(item), item.sheet].filter(Boolean).join(" · ")} footer={<>
      <Button disabled={saving} onClick={onClose} variant="ghost">Cancel</Button>
      <Button disabled={saving || (needsPreview && !result)} onClick={() => void save()}>{saving ? "Saving…" : item.trust ? "Save change" : "Trust this sheet"}</Button>
    </>} onClose={onClose} title={item.trust ? "Change trusted sheet" : "Trust this sheet"} width="lg">
      <div className="space-y-4">
        <fieldset>
          <legend className="mb-1 text-[13px] font-semibold text-task-text">Which rows</legend>
          <div className="grid gap-1.5">
            {(Object.keys(TRUSTED_SOURCE_SCOPE_LABELS) as TrustedSourceScope[]).map((key) => (
              <label className={cn("flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm text-task-text", scope === key ? "border-gold" : "border-task-border")} key={key}>
                <input checked={scope === key} className="h-4 w-4" name="trust-scope" onChange={() => setScope(key)} type="radio" />{TRUSTED_SOURCE_SCOPE_LABELS[key]}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-[13px] font-semibold text-task-text">What the sheet confirms</legend>
          <p className="mb-1.5 text-xs text-task-text-muted">Name and number always. Tick only what this sheet gets right.</p>
          <div className="flex flex-wrap gap-1.5">
            {TRUSTED_SOURCE_EXTRA_FIELDS.map((field) => (
              <label className="flex min-h-10 items-center gap-2 rounded-lg border border-task-border px-3 text-sm text-task-text" key={field}>
                <input checked={extra.includes(field)} className="h-4 w-4" onChange={(event) => setExtra((current) => event.target.checked ? [...current, field] : current.filter((value) => value !== field))} type="checkbox" />
                {CUSTOMER_VERIFY_FIELD_LABELS[field]}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block">
          <span className="mb-1 block text-[13px] font-semibold text-task-text">Why it is trusted (optional)</span>
          <textarea className="field min-h-16" maxLength={500} onChange={(event) => setNote(event.target.value)} value={note} />
        </label>
        {needsPreview ? (
          <div>
            <h3 className="mb-1 text-[13px] font-semibold text-task-text">What it would do to the rows already read</h3>
            {result ? (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-task-border p-3 text-sm sm:grid-cols-3">
                <PreviewFact label="Rows" value={result.rows} />
                <PreviewFact label="Customers" value={result.customers} />
                <PreviewFact label="Numbers written in the rows" value={result.numbers} />
                <PreviewFact label="Become verified" strong value={result.become_verified} />
                <PreviewFact label="Already verified" value={result.already_verified} />
                <PreviewFact label="Rows without their customer's number (skipped)" value={result.rows_without_number} />
                <PreviewFact label="Numbers staff already checked (kept as staff found)" value={result.staff_checked_numbers} />
                <PreviewFact label="… of which staff found wrong" value={result.staff_wrong_numbers} />
              </dl>
            ) : <Notice tone="neutral">Counting this sheet{preview ? ` (${count(preview.rows_seen)} rows so far)` : ""}… This usually takes a minute or two.</Notice>}
            {preview?.counted_at ? <p className="mt-1 text-xs text-task-text-muted">Counted {formatDateTime(preview.counted_at)}.</p> : null}
          </div>
        ) : <p className="text-sm text-task-text-muted">Nothing changes now: only rows read from now on will verify their customers.</p>}
        {failure ? <p className="text-sm text-danger">{failure}</p> : null}
      </div>
    </Drawer>
  );
}

function PreviewFact({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-task-text-muted">{label}</dt>
      <dd className={cn("tabular-nums", strong ? "text-lg font-semibold text-success" : "font-semibold text-task-text")}>{compactCount(value)}</dd>
    </div>
  );
}

function StopDrawer({ item, onClose, onSaved }: { item: TrustedSource; onClose: () => void; onSaved: (next: TrustedSourcesPage) => void }) {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const stop = async () => {
    setSaving(true); setFailure(null);
    try { onSaved(await removeTrustedSource(item.source, note.trim() || null)); }
    catch (reason) { setFailure(errorMessage(reason)); setSaving(false); }
  };
  return (
    <Drawer description={[trustedSourceTitle(item), item.sheet].filter(Boolean).join(" · ")} footer={<>
      <Button disabled={saving} onClick={onClose} variant="ghost">Cancel</Button>
      <Button disabled={saving} onClick={() => void stop()} variant="danger">{saving ? "Stopping…" : "Stop trusting"}</Button>
    </>} onClose={onClose} title="Stop trusting this sheet">
      <div className="space-y-3 text-sm text-task-text">
        <p>The {count(item.trust?.customers)} customers this sheet verified lose that verification. Staff checks and other trusted sheets stay. The history keeps who trusted it and when.</p>
        <label className="block">
          <span className="mb-1 block text-[13px] font-semibold">Why (optional)</span>
          <textarea className="field min-h-16" maxLength={500} onChange={(event) => setNote(event.target.value)} value={note} />
        </label>
        {failure ? <p className="text-danger">{failure}</p> : null}
      </div>
    </Drawer>
  );
}
