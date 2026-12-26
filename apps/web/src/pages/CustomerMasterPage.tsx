import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Search, SlidersHorizontal, X } from "@/components/icons";
import { Avatar } from "@/components/kit";
import { Button } from "@/components/ui";
import { errorMessage, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { CUSTOMER_LIST_PAGE_SIZE, loadCustomerList, loadCustomerListFilters } from "@/features/customers/api";
import { CustomerInteractionView } from "@/features/customers/CustomerInteractionView";
import { CustomerProfileView } from "@/features/customers/CustomerProfileView";
import { CustomerDataSearchBox, CustomerDataSearchSummary, useCustomerDataWhy } from "@/features/customers/CustomerDataSearch";
import { CustomerSearchProofRow, rememberMatchedSearch } from "@/features/customers/CustomerSearchProof";
import { CustomerReviewView } from "@/features/customers/CustomerReviewView";
import { CustomerTableView } from "@/features/customers/CustomerTableView";
import { CustomerStandardsView } from "@/features/customers/CustomerStandardsView";
import { CustomerVerifiedView } from "@/features/customers/CustomerVerifiedView";
import { VerificationBadge } from "@/features/customers/CustomerVerificationPanel";
import { DataHealth } from "@/features/customers/SheetReadProblems";
import { CrmHomeView, CrmSectionNav, useCrmSectionInfo, type CrmSectionInfo } from "@/features/customers/CrmSection";
import { clearCrmSession, crmReturnFor, goCrmBack, loadSharedListFilters, openFromCrm, takePendingScroll } from "@/features/customers/crmSession";
import { onCrmSessionReset } from "@/features/customers/crmSessionReset";
import { CrmPageHeader, Drawer, EmptyState, ErrorPanel, Pager, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { formatDate } from "@/features/customers/format";
import { SegmentTags, splitTags, Tag } from "@/features/customers/parts";
import {
  activeCustomerFilterCount, CUSTOMER_CONTACT_LABELS, CUSTOMER_VERIFICATION_FILTER_LABELS, CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_DATA_PROBLEMS, CUSTOMER_SORT_LABELS, CUSTOMER_STAGE_LABELS,
  crmCustomerPath, CUSTOMER_MASTER_PATH, customerDataProblemText, customerDataTermsPatch, customerInteractionPath, customerProfilePath, daysAgoLabel, EMPTY_CUSTOMER_LIST_FILTERS, formatPhone,
  parseCustomerMasterPath,
  type CustomerContactWindow, type CustomerDataProblem, type CustomerLifecycleStage, type CustomerListFilterOptions, type CustomerListFilters,
  type CustomerListPage, type CustomerListRow, type CustomerListSort, type CustomerSegment, type CustomerVerificationFilter,
} from "@jewelos/core";

const SEARCH_DEBOUNCE_MS = 350;

/**
 * The list a person left is the list they come back to: filters, search text
 * and page are kept in memory while the app is open (never stored), and
 * forgotten on sign-out.
 */
type RememberedList = { filters: CustomerListFilters; searchText: string; page: number };
let remembered: RememberedList | null = null;
/** CRM V2's Client database keeps its own (0556): the two lists are different customers. */
let rememberedV2: RememberedList | null = null;
onCrmSessionReset(() => { remembered = null; rememberedV2 = null; });
/** Test hook: forget the remembered list state and everything the CRM session holds. */
export function resetCustomerMasterListState(): void { remembered = null; rememberedV2 = null; clearCrmSession(); }

const SECTION_LABEL: Record<"home" | "list" | "review" | "table" | "standards" | "verified", string> = {
  home: "Overview", list: "Client database", review: "Review duplicates", table: "Table view", standards: "Clean up data", verified: "Verified data",
};

function sourceLabel(options: CustomerListFilterOptions | null, source: string | null): string {
  if (!source) return "";
  return options?.first_sources.find((item) => item.value === source)?.label ?? titleCase(source);
}

function SelectFilter<T extends string>({ label, value, onChange, children }: { label: string; value: T; onChange: (value: T) => void; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[13px] font-medium text-task-text">{label}</span>
      {/* The option values are exactly the T members rendered by the caller. */}
      <select className="field" onChange={(event) => onChange(event.target.value as T)} value={value}>{children}</select>
    </label>
  );
}

/** The Client database preserves the originating list or review when opening a detail. */
export function CustomerMasterPage({ path, navigate }: { path: string; navigate: (to: string) => void }) {
  const route = parseCustomerMasterPath(path) ?? { view: "list" as const };
  const info = useCrmSectionInfo();
  const activeView = route.view === "client" || route.view === "interaction" ? "list" : route.view;
  const sectionNav = <CrmSectionNav current={activeView} info={info} navigate={navigate} />;
  const from = route.view === "client" || route.view === "interaction" ? route.code : SECTION_LABEL[route.view];
  const openClient = (code: string) => openFromCrm(navigate, customerProfilePath(code), from);
  const openInteraction = (code: string) => openFromCrm(navigate, customerInteractionPath(code), from);
  const back = (fallback: string) => goCrmBack(navigate, path, fallback);
  const backLabel = crmReturnFor(path)?.label;
  if (route.view === "client") {
    return <CrmFrame>{sectionNav}<CustomerProfileView backLabel={backLabel ?? "Client database"} clientCode={route.code} key={route.code} onBack={() => back(CUSTOMER_MASTER_PATH)} onOpen360={() => navigate(crmCustomerPath(route.code))} onOpenClient={openClient} onOpenInteraction={openInteraction} /></CrmFrame>;
  }
  if (route.view === "interaction") {
    return <CrmFrame>{sectionNav}<CustomerInteractionView backLabel={backLabel} interactionCode={route.code} key={route.code} onBack={(fallback) => back(fallback ?? CUSTOMER_MASTER_PATH)} onOpenClient={openClient} onOpenInteraction={openInteraction} /></CrmFrame>;
  }
  return <CrmFrame>{sectionNav}<CrmSectionPage info={info} navigate={navigate} onOpenClient={openClient} view={route.view} /></CrmFrame>;
}

/** Every CRM page: full width up to a comfortable reading limit, centred on very wide screens. */
function CrmFrame({ children }: { children: ReactNode }) {
  return <div className="w-full">{children}</div>;
}

function CrmSectionPage({ view, navigate, onOpenClient, info }: { view: "home" | "list" | "review" | "table" | "standards" | "verified"; navigate: (to: string) => void; onOpenClient: (code: string) => void; info: CrmSectionInfo }) {
  const openListWith = (preset: Partial<CustomerListFilters>) => {
    remembered = { filters: { ...EMPTY_CUSTOMER_LIST_FILTERS, ...preset }, searchText: "", page: 0 };
    navigate(CUSTOMER_MASTER_PATH);
  };
  return (
    <>
      {view === "home" ? <CrmHomeView info={info} navigate={navigate} onOpenList={openListWith} />
        : view === "review" ? <CustomerReviewView onOpenClient={onOpenClient} />
        : view === "table" ? <CustomerTableView onOpenClient={onOpenClient} />
        : view === "standards" ? <CustomerStandardsView onOpenClient={onOpenClient} />
        : view === "verified" ? <CustomerVerifiedView onOpenList={openListWith} />
        : <CustomerMasterList onOpenClient={onOpenClient} />}
    </>
  );
}

/** Today in India, as YYYY-MM-DD: follow-up dates are compared by the business day. */
function indiaDay(iso: string | number | Date): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** The grid of the list: one template per width, the same for the header and every row. */
const GRID = "lg:grid lg:grid-cols-[minmax(0,2.3fr)_minmax(0,1.2fr)_minmax(0,1.5fr)_minmax(0,1.2fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,2.2fr)_minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1.1fr)_minmax(0,1.15fr)_minmax(0,1fr)_4rem] lg:items-center lg:gap-4";

function ContactCell({ row, compact = false }: { row: CustomerListRow; compact?: boolean }) {
  // A reached contact and a try that did not reach them are never confused.
  const reached = row.last_contacted_at ? daysAgoLabel(row.last_contacted_at) : null;
  const tried = row.last_attempt_at && (!row.last_contacted_at || row.last_attempt_at > row.last_contacted_at) ? daysAgoLabel(row.last_attempt_at) : null;
  return (
    <span className={cn("block min-w-0", compact && "text-right")}>
      <span className={cn("block truncate text-sm", reached ? "font-medium text-task-text" : "text-task-text-muted")}>{reached ?? (row.last_attempt_at ? "Not reached" : "Never")}</span>
      {tried ? <span className="block truncate text-xs text-task-text-muted">Tried {tried === "Today" || tried === "Yesterday" ? tried.toLowerCase() : tried}</span> : null}
    </span>
  );
}

function FollowUpCell({ iso, today }: { iso: string | null; today: string }) {
  if (!iso) return <span className="text-sm text-task-text-muted">—</span>;
  const day = indiaDay(iso);
  const overdue = day < today;
  return (
    <span className={cn("block truncate text-sm", overdue ? "font-semibold text-danger" : day === today ? "font-semibold text-task-text" : "text-task-text")}>
      {overdue ? "Overdue · " : day === today ? "Today · " : ""}{formatDate(iso)}
    </span>
  );
}

/**
 * Every client and lead in one filtered list (/crm/master). The same list, types, tags, filters and sort
 * show CRM V2's own customers in CRM V2's Client database (store "v2", migration 0556).
 */
export function CustomerMasterList({ onOpenClient, store = "main" }: { onOpenClient: (clientCode: string) => void; store?: "main" | "v2" }) {
  const v2 = store === "v2";
  const [filters, setFilters] = useState<CustomerListFilters>(() => {
    const kept = v2 ? rememberedV2 : remembered;
    return { ...EMPTY_CUSTOMER_LIST_FILTERS, ...kept?.filters, franchise: kept?.filters?.franchise || "all" };
  });
  const [searchText, setSearchText] = useState(() => (v2 ? rememberedV2 : remembered)?.searchText ?? "");
  const [page, setPage] = useState(() => (v2 ? rememberedV2 : remembered)?.page ?? 0);
  useEffect(() => {
    if (v2) rememberedV2 = { filters, searchText, page };
    else remembered = { filters, searchText, page };
  }, [v2, filters, searchText, page]);
  const [result, setResult] = useState<CustomerListPage | null>(null);
  const [options, setOptions] = useState<CustomerListFilterOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const requestRef = useRef(0);
  const restored = useRef(false);

  const load = useCallback(async () => {
    // A newer filter or page makes this response obsolete; it is then dropped.
    const request = ++requestRef.current;
    setLoading(true); setError(null);
    try {
      const next = await (v2 ? loadCustomerList(filters, page, "v2") : loadCustomerList(filters, page));
      if (request === requestRef.current) setResult(next);
    } catch (reason) {
      if (request === requestRef.current) setError(errorMessage(reason));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [filters, page, v2]);

  useEffect(() => { void load(); }, [load]);

  // Back from a customer: the list returns to where it was scrolled, once its rows are there.
  useEffect(() => {
    if (restored.current || !result) return;
    restored.current = true;
    if (v2) return;
    const y = takePendingScroll(CUSTOMER_MASTER_PATH);
    if (y) window.requestAnimationFrame(() => window.scrollTo({ top: y }));
  }, [result]);

  // Filter values are optional detail: the list works without them. They follow the franchise shown,
  // and the read is shared with the section bar's (same franchise, same moment).
  useEffect(() => {
    let current = true;
    (v2 ? loadCustomerListFilters(filters.franchise, "v2") : loadSharedListFilters(filters.franchise))
      .then((value) => { if (current) setOptions(value); }).catch(() => undefined);
    return () => { current = false; };
  }, [v2, filters.franchise]);

  useEffect(() => {
    // Nothing to do when the box already matches the applied search (first load, or coming back to the list).
    if (filters.query === searchText) return;
    const timer = window.setTimeout(() => {
      setFilters((existing) => ({ ...existing, query: searchText }));
      setPage(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchText, filters.query]);

  const change = (patch: Partial<CustomerListFilters>) => { setFilters((existing) => ({ ...existing, ...patch })); setPage(0); };
  const clear = () => { setSearchText(""); setFilters(EMPTY_CUSTOMER_LIST_FILTERS); setPage(0); };
  const total = result?.total ?? 0;
  const first = total === 0 ? 0 : page * CUSTOMER_LIST_PAGE_SIZE + 1;
  const last = Math.min(total, (page + 1) * CUSTOMER_LIST_PAGE_SIZE);
  const activeFilters = activeCustomerFilterCount({ ...filters, query: searchText });
  const wide = useMediaQuery("(min-width: 640px)");
  const today = indiaDay(Date.now());
  const dataTerms = filters.dataTerms ?? [];
  const why = useCustomerDataWhy(dataTerms, result?.rows.map((row) => row.client_code) ?? [], filters.searchScope ?? "");

  // The search goes with the client, in memory only, so the page can say why they matched.
  const openClient = (code: string) => { if (!v2) rememberMatchedSearch(code, dataTerms, filters.searchScope ?? ""); onOpenClient(code); };

  const franchises = options?.franchises ?? [];
  // The franchise buttons: only for people who may read more than one franchise.
  const activeFranchise = filters.franchise || (options?.franchise_view?.length === 1 ? options.franchise_view[0] : "all");
  const showingSeveralFranchises = franchises.length > 1 && activeFranchise === "all";
  // Probable buyers (0554, 0555) are counted with Clients, not Leads; "Billing clients only" leaves them out.
  const possibleCount = options?.possible_clients ?? 0;
  const leadCount = options ? Math.max(0, (options.segments.lead ?? 0) + (options.segments["non-buyer"] ?? 0) - possibleCount) : undefined;
  const clientCount = options ? (options.segments.buyer ?? 0) + (filters.clientsOnly ? 0 : possibleCount) : undefined;
  const mainTotal = options ? options.total - (options.with_data_problems ?? 0) : undefined;
  type Chip = { label: string; clear: Partial<CustomerListFilters> };
  const chips: Chip[] = [];
  if (filters.lifecycleStage) chips.push({ label: CUSTOMER_STAGE_LABELS[filters.lifecycleStage], clear: { lifecycleStage: "" } });
  if (filters.city) chips.push({ label: filters.city, clear: { city: "" } });
  if (filters.community) chips.push({ label: filters.community, clear: { community: "" } });
  if (filters.firstSource) chips.push({ label: sourceLabel(options, filters.firstSource), clear: { firstSource: "" } });
  if (filters.contact !== "any") chips.push({ label: CUSTOMER_CONTACT_LABELS[filters.contact], clear: { contact: "any" } });
  if (filters.followUpDue) chips.push({ label: "Follow-up due", clear: { followUpDue: false } });
  if (filters.dataProblem) chips.push({ label: filters.dataProblem === "any" ? "All data problems" : CUSTOMER_DATA_PROBLEM_LABELS[filters.dataProblem], clear: { dataProblem: "" } });
  if (filters.verification) chips.push({ label: CUSTOMER_VERIFICATION_FILTER_LABELS[filters.verification], clear: { verification: "" } });
  const panelFilters = chips.length;

  return (
    <section className="w-full">
      <CrmPageHeader
        actions={options && !v2 ? <DataHealth items={options.import} /> : null}
        meta={<>
          {v2 ? "CRM V2 · " : ""}
          {mainTotal !== undefined ? `${mainTotal.toLocaleString("en-IN")} clients and leads` : "Every client and lead"}
          {options?.with_data_problems ? ` · ${options.with_data_problems.toLocaleString("en-IN")} set aside for data problems` : ""}
        </>}
        title="Client database"
      />

      {/* One row on a computer (kept in view while scrolling); three tidy rows on a phone. */}
      <div className="ds-card z-20 mb-3 grid grid-cols-3 gap-2 p-3 sm:flex sm:flex-wrap sm:items-center sm:px-4 md:sticky md:top-20">
        <label className="relative col-span-3 block min-w-0 sm:min-w-[15rem] sm:max-w-sm sm:flex-1">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-task-text-muted" />
          <input aria-label="Search customers" className="field min-h-10 pl-9" onChange={(event) => setSearchText(event.target.value)}
            placeholder={v2 ? "Find a customer: name, phone or MKV" : "Find a customer: name, phone, MKC, MKF or MKREF"} type="search" value={searchText} />
        </label>
        {v2 ? null : (
          <div className="col-span-3 min-w-0 sm:basis-[34rem] sm:flex-[2]">
            <CustomerDataSearchBox onChange={(terms) => change(customerDataTermsPatch(filters, terms))} terms={dataTerms} />
          </div>
        )}
        <Segmented<CustomerSegment | ""> className="col-span-3 sm:w-auto" fill={!wide} label="Type" onChange={(segment) => change({ segment })} options={[
          { value: "", label: "All", count: mainTotal }, { value: "buyer", label: "Clients", count: clientCount }, { value: "lead", label: "Leads", count: leadCount },
        ]} value={filters.segment === "non-buyer" ? "lead" : filters.segment} />
        {filters.segment === "buyer" ? (
          <label className="col-span-3 flex min-h-10 items-center gap-2 text-[13px] text-task-text sm:col-span-1" title="Clients in the billing data only; probable buyers (marked a buyer elsewhere, such as the billing software account list) are left out.">
            <input checked={Boolean(filters.clientsOnly)} className="h-4 w-4" onChange={(event) => change({ clientsOnly: event.target.checked })} type="checkbox" />
            Billing clients only{possibleCount && !filters.clientsOnly ? <span className="text-task-text-muted">({possibleCount.toLocaleString("en-IN")} probable buyers included)</span> : null}
          </label>
        ) : null}
        {franchises.length > 1 ? wide ? (
          <Segmented<string> label="Franchise" onChange={(franchise) => change({ franchise, city: "", community: "", firstSource: "" })} options={[
            { value: "all", label: "All franchises" }, ...franchises.map((item) => ({ value: item.id, label: item.name })),
          ]} value={activeFranchise ?? "all"} />
        ) : (
          <select aria-label="Franchise" className="min-h-10 min-w-0 rounded-full border border-task-border bg-task-bg px-3 text-sm font-semibold text-task-text" onChange={(event) => change({ franchise: event.target.value, city: "", community: "", firstSource: "" })} value={activeFranchise ?? "all"}>
            <option value="all">All franchises</option>
            {franchises.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        ) : null}
        <span className="hidden flex-1 lg:block" />
        <button aria-expanded={filtersOpen} aria-haspopup="dialog" className={cn("inline-flex min-h-10 min-w-0 items-center justify-center gap-2 rounded-full border px-4 text-sm font-semibold",
          franchises.length > 1 ? "" : "col-span-1",
          panelFilters ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border bg-task-bg text-task-text hover:border-gold/60")} onClick={() => setFiltersOpen(true)} type="button">
          <SlidersHorizontal aria-hidden className="h-4 w-4 shrink-0" />Filters
          {panelFilters ? <span className="rounded-full bg-gold px-1.5 text-xs text-on-gold">{panelFilters}</span> : null}
        </button>
        <label className={cn("flex min-w-0 items-center gap-2 text-[13px] text-task-text-muted", franchises.length > 1 ? "" : "col-span-2")}>
          <span className="hidden sm:inline">Sort</span>
          {/* The option values are exactly the CustomerListSort keys rendered below. */}
          <select aria-label="Sort by" className="min-h-10 w-full min-w-0 rounded-full border border-task-border bg-task-bg px-3 text-sm font-semibold text-task-text sm:w-auto" onChange={(event) => change({ sort: event.target.value as CustomerListSort })} value={filters.sort}>
            {(Object.keys(CUSTOMER_SORT_LABELS) as CustomerListSort[]).filter((key) => key !== "best" || dataTerms.length > 0).map((key) => <option key={key} value={key}>{CUSTOMER_SORT_LABELS[key]}</option>)}
          </select>
        </label>
      </div>

      {v2 ? null : (
        <CustomerDataSearchSummary franchise={filters.franchise} includeDataProblems={filters.includeDataProblems ?? false} onScope={(searchScope) => change({ searchScope, searchStrength: "" })}
          onStrength={(searchStrength) => change({ searchStrength })} onTerms={(terms) => change(customerDataTermsPatch(filters, terms))} scope={filters.searchScope ?? ""}
          strength={filters.searchStrength ?? ""} terms={dataTerms} />
      )}

      <div className="mb-2 flex min-h-8 flex-wrap items-center gap-1.5">
        <p aria-live="polite" className="mr-2 text-[13px] font-medium tabular-nums text-task-text">
          {loading && !result ? "Loading…" : total === 0 ? "No customers match." : `${first.toLocaleString("en-IN")}–${last.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")}`}
          {loading && result ? <span className="ml-2 font-normal text-task-text-muted">Updating…</span> : null}
        </p>
        {chips.map((chip) => (
          <button aria-label={`Remove filter ${chip.label}`} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-tint-gold pl-3 pr-2 text-xs font-semibold text-tint-gold-ink hover:brightness-95" key={chip.label} onClick={() => change(chip.clear)} type="button">
            {chip.label}<X aria-hidden className="h-3.5 w-3.5" />
          </button>
        ))}
        {activeFilters > 0 ? <Button className="min-h-8 px-2 text-xs" onClick={clear} variant="ghost">Clear all</Button> : null}
        <span className="flex-1" />
        {/* 0544: data problems stay out unless asked for here (a search never brings them in); for this visit only. */}
        <label className={cn("inline-flex min-h-8 items-center gap-2 rounded-full border px-3 text-xs font-semibold",
          filters.includeDataProblems ? "border-transparent bg-tint-rose text-tint-rose-ink" : "border-task-border text-task-text")}>
          <input checked={filters.includeDataProblems ?? false} className="h-4 w-4" onChange={(event) => change({ includeDataProblems: event.target.checked })} type="checkbox" />
          Include data problems
          {filters.includeDataProblems && result?.data_problem_total ? <span className="tabular-nums text-danger">({result.data_problem_total.toLocaleString("en-IN")} shown)</span> : null}
        </label>
      </div>

      {error ? <div className="mb-3"><ErrorPanel message={error} onRetry={() => void load()} retrying={loading} /></div> : null}

      <ul aria-busy={loading} className={cn("ds-card overflow-hidden transition-opacity motion-reduce:transition-none", loading && result && "opacity-70")}>
        <li aria-hidden className={cn("hidden border-b border-task-border px-4 py-3 text-[13px] font-semibold text-task-text-muted", GRID)}>
          <span>Customer</span><span>Type</span><span className="hidden xl:block">Stage</span><span>Location</span><span className="hidden xl:block">First source</span>
          <span>Last contact</span><span>Next follow-up</span><span className="hidden text-right xl:block">Contacts</span>
        </li>
        {result?.rows.map((row) => {
          const { stores, other } = splitTags(row.tags, row.segment);
          const place = row.place ?? row.city;
          const where = [stores.join(", "), showingSeveralFranchises ? row.franchise : null].filter(Boolean);
          return (
            <li className="border-b border-task-border/70 last:border-b-0" key={row.client_id}>
              {/* The whole row opens the client through one button laid over it; the proof's own button sits above that one. */}
              <div className={cn("relative grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3 text-left focus-within:bg-task-muted hover:bg-task-muted lg:min-h-12 lg:py-2", GRID)}>
                <button aria-label={`Open ${row.primary_name ?? row.client_code}`} className="absolute inset-0 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold" onClick={() => openClient(row.client_code)} type="button" />
                <span className="flex min-w-0 items-center gap-3"><Avatar name={row.primary_name} size={42} /><span className="min-w-0">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[15px] font-bold text-task-text">{row.primary_name ?? "No name"}</span>
                    <VerificationBadge className="h-5" status={row.verify_status} />
                    {customerDataProblemText(row.data_problems, row.data_review) ? (
                      <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-tint-rose px-2 text-xs font-semibold text-tint-rose-ink">Data problem: {customerDataProblemText(row.data_problems, row.data_review)}</span>
                    ) : null}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-task-text-muted">
                    <span className="shrink-0 tabular-nums">{row.primary_phone ? formatPhone(row.primary_phone) : row.client_code}</span>
                    {other.length ? <span className="flex min-w-0 gap-1 overflow-hidden">{other.slice(0, 2).map((tag) => <Tag key={tag.key} tag={tag} />)}{other.length > 2 ? <span className="shrink-0">+{other.length - 2}</span> : null}</span> : null}
                  </span>
                </span></span>
                {/* Phone layout: the contact sits top right, the type and place under the name. */}
                <span className="lg:hidden"><ContactCell compact row={row} /></span>
                <span className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 lg:col-span-1">
                  <SegmentTags keys={row.tags} segment={row.segment} />
                  <span className="min-w-0 truncate text-xs text-task-text-muted lg:hidden">{[place, ...where].filter(Boolean).join(" · ")}</span>
                  {row.next_follow_up_at ? <span className="lg:hidden"><FollowUpCell iso={row.next_follow_up_at} today={today} /></span> : null}
                </span>
                <span className="hidden truncate text-[13px] text-task-text xl:block">{CUSTOMER_STAGE_LABELS[row.lifecycle_stage] ?? titleCase(row.lifecycle_stage)}</span>
                <span className="hidden min-w-0 lg:block">
                  <span className="block truncate text-sm text-task-text">{place ?? <span className="text-task-text-muted">—</span>}</span>
                  {where.length ? <span className="block truncate text-xs text-task-text-muted"><span>{where.join(" · ")}</span></span> : null}
                </span>
                <span className="hidden truncate text-[13px] text-task-text xl:block">{row.first_origin ?? sourceLabel(options, row.first_source) ?? ""}</span>
                <span className="hidden lg:block"><ContactCell row={row} /></span>
                <span className="hidden lg:block"><FollowUpCell iso={row.next_follow_up_at} today={today} /></span>
                <span className="hidden text-right text-[13px] tabular-nums text-task-text xl:block" title={`${row.interaction_count} contacts, ${row.successful_interaction_count} reached`}>
                  {row.interaction_count}<span className="text-task-text-muted"> / {row.successful_interaction_count}</span>
                </span>
                {dataTerms.length ? <CustomerSearchProofRow className="col-span-full lg:-mt-2 lg:pl-[54px]" code={row.client_code} scope={filters.searchScope ?? ""} terms={dataTerms} why={why} /> : null}
              </div>
            </li>
          );
        })}
        {result && result.rows.length === 0 && !loading ? (
          <li>{activeFilters > 0
            ? <EmptyState action={<Button onClick={clear} variant="secondary">Clear all filters</Button>} title="No customers match these filters.">Remove a filter or change the search to see more.</EmptyState>
            : <EmptyState title="No customers yet.">{v2 ? "They appear here as walk-ins and forms add them." : "They appear here as the sheets are read."}</EmptyState>}</li>
        ) : null}
        {result === null && loading ? <li><SkeletonRows label="Loading customers" rows={8} /></li> : null}
        {result === null && !loading && error ? <li><EmptyState title="The list could not be loaded.">Retry above; nothing is shown until it loads.</EmptyState></li> : null}
      </ul>
      <p className="mt-1 hidden text-right text-xs text-task-text-muted xl:block">Contacts: all / reached</p>

      <Pager loading={loading} onPage={(next) => { setPage(next); window.scrollTo?.({ top: 0 }); }} page={page} size={CUSTOMER_LIST_PAGE_SIZE} total={total} />

      {filtersOpen ? (
        <Drawer description="Results update as you choose." footer={<>
          {panelFilters ? <Button onClick={() => change({ lifecycleStage: "", city: "", community: "", firstSource: "", contact: "any", followUpDue: false, dataProblem: "", verification: "" })} variant="ghost">Clear filters</Button> : null}
          <Button onClick={() => setFiltersOpen(false)}>Done</Button>
        </>} onClose={() => setFiltersOpen(false)} title={`Filters${panelFilters ? ` (${panelFilters})` : ""}`}>
          <div className="grid gap-3" id="customer-filters">
            <SelectFilter<CustomerVerificationFilter> label="Verified" onChange={(verification) => change({ verification })} value={filters.verification}>
              <option value="">Everyone</option>
              {(Object.keys(CUSTOMER_VERIFICATION_FILTER_LABELS) as Exclude<CustomerVerificationFilter, "">[]).map((key) => {
                const counts = options?.verification;
                const n = !counts ? undefined : key === "checked" ? (counts.verified ?? 0) + (counts.partial ?? 0) : key === "not_checked" ? undefined : counts[key] ?? 0;
                return <option key={key} value={key}>{CUSTOMER_VERIFICATION_FILTER_LABELS[key]}{n !== undefined ? ` (${n.toLocaleString("en-IN")})` : ""}</option>;
              })}
            </SelectFilter>
            <SelectFilter<CustomerLifecycleStage | ""> label="Stage" onChange={(lifecycleStage) => change({ lifecycleStage })} value={filters.lifecycleStage}>
              <option value="">All stages</option>
              {(Object.keys(CUSTOMER_STAGE_LABELS) as CustomerLifecycleStage[]).map((key) => <option key={key} value={key}>{CUSTOMER_STAGE_LABELS[key]}</option>)}
            </SelectFilter>
            <SelectFilter<CustomerContactWindow> label="Last contact" onChange={(contact) => change({ contact })} value={filters.contact}>
              {(Object.keys(CUSTOMER_CONTACT_LABELS) as CustomerContactWindow[]).map((key) => <option key={key} value={key}>{CUSTOMER_CONTACT_LABELS[key]}</option>)}
            </SelectFilter>
            <label className="flex min-h-11 items-center gap-3 rounded-lg border border-task-border px-3 text-sm font-medium text-task-text">
              <input checked={filters.followUpDue} className="h-5 w-5" onChange={(event) => change({ followUpDue: event.target.checked })} type="checkbox" />
              Follow-up due (today or overdue)
            </label>
            <SelectFilter<string> label="City" onChange={(city) => change({ city })} value={filters.city}>
              <option value="">All cities</option>
              {options?.cities.map((item) => <option key={item.value} value={item.value}>{item.value} ({item.count})</option>)}
            </SelectFilter>
            <SelectFilter<string> label="Community" onChange={(community) => change({ community })} value={filters.community}>
              <option value="">All communities</option>
              {options?.communities.map((item) => <option key={item.value} value={item.value}>{item.value} ({item.count})</option>)}
            </SelectFilter>
            <SelectFilter<string> label="First source" onChange={(firstSource) => change({ firstSource })} value={filters.firstSource}>
              <option value="">All sources</option>
              {options?.first_sources.map((item) => <option key={item.value} value={item.value}>{item.label ?? item.value} ({item.count})</option>)}
            </SelectFilter>
            <SelectFilter<CustomerDataProblem | "any" | ""> label="Data problems" onChange={(dataProblem) => change({ dataProblem })} value={filters.dataProblem}>
              <option value="">Hidden (not in the list)</option>
              <option value="any">All data problems{options?.with_data_problems !== undefined ? ` (${options.with_data_problems})` : ""}</option>
              {CUSTOMER_DATA_PROBLEMS.map((key) => <option key={key} value={key}>{CUSTOMER_DATA_PROBLEM_LABELS[key]}{options?.data_problems ? ` (${options.data_problems[key] ?? 0})` : ""}</option>)}
            </SelectFilter>
            {!options ? <p className="text-xs text-task-text-muted">City, community and source choices are still loading.</p> : null}
          </div>
        </Drawer>
      ) : null}
    </section>
  );
}
