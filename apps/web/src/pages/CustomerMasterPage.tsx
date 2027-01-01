import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { ChevronDown, Columns3, Download, EyeOff, ListFilter, Pencil, Search, SlidersHorizontal, Star, Trash2, X } from "@/components/icons";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Avatar } from "@/components/kit";
import { Button } from "@/components/ui";
import { errorMessage, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { replaceUrl, scrollLeftHere } from "@/lib/backStack";
import { CUSTOMER_LIST_PAGE_SIZE, customerDeleteRequest, restoreCustomers, loadCustomerList, loadCustomerListFilters, loadCustomerTableFields } from "@/features/customers/api";
import { CustomerInteractionView } from "@/features/customers/CustomerInteractionView";
import { Client360 } from "@/features/crmV2/Client360";
import { CustomerDataSearchBox, CustomerDataSearchSummary, useCustomerDataWhy } from "@/features/customers/CustomerDataSearch";
import { CustomerSearchProofRow, rememberMatchedSearch } from "@/features/customers/CustomerSearchProof";
import { CustomerReviewView } from "@/features/customers/CustomerReviewView";
import type { CustomerTick } from "@/features/customers/CustomerExportDialog";
import { customerValueLabel } from "@/features/customers/customerValueLabels";
import { CardColumns, ColumnHeading, columnCell, SourceCell, ContactCell, FollowUpCell, indiaDay, isListColumn, LIST_COLUMN_LABELS, PlaceCell, pressWasForSomethingElse, sourceLabel, useElementHeight } from "@/features/customers/clientColumns";
import { CustomerStandardsView } from "@/features/customers/CustomerStandardsView";
import { CustomerVerifiedView } from "@/features/customers/CustomerVerifiedView";
import { VerificationBadge } from "@/features/customers/CustomerVerificationPanel";
import { DataHealth } from "@/features/customers/SheetReadProblems";
import { KeptOutTag } from "@/features/customers/KeptOutTag";
import { savedInUse, savedTerms, useKeptOutMatches, useSavedFilters } from "@/features/customers/savedFilters";
import type { SavedDialog } from "@/features/customers/CustomerSavedFilters";
import { CrmHomeView, useCrmSectionInfo } from "@/features/customers/CrmSection";
import { clearCrmSession, crmReturnFor, goCrmBack, invalidateSharedListFilters, loadSharedListFilters, openFromCrm, takePendingScroll } from "@/features/customers/crmSession";
import { onCrmSessionReset } from "@/features/customers/crmSessionReset";
import { CrmPageHeader, Drawer, EmptyState, ErrorPanel, Pager, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { SegmentTags, splitTags, Tag } from "@/features/customers/parts";
import {
  activeCustomerFilterCount, customerSourceLabel, clientPageLabel, type ClientPage, CUSTOMER_CONTACT_LABELS, CUSTOMER_VERIFICATION_FILTER_LABELS, CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_DATA_PROBLEMS, CUSTOMER_SORT_LABELS, CUSTOMER_STAGE_LABELS,
  CUSTOMER_MASTER_PATH, CUSTOMER_TABLE_PATH, customerDataProblemText, customerDataTermsPatch, customerInteractionPath, customerProfilePath, EMPTY_CUSTOMER_LIST_FILTERS, formatPhone,
  CUSTOMER_SEARCH_SCOPE_LABELS, customerConditionComplete, customerFilterCount, customerFilterText, customerListFilterPayload, EMPTY_CUSTOMER_FILTER, hasPermission, isCustomerLookup, parseCustomerMasterPath, withoutCustomerFilterItem,
  type CustomerContactWindow, type CustomerDataProblem, type CustomerDataTerm, type CustomerLifecycleStage, type CustomerListFilterOptions, type CustomerListFilters,
  type CustomerListPage, type CustomerListSort, type CustomerSegment, type CustomerSourceChoices, type CustomerTableField, type CustomerTableSort, type CustomerVerificationFilter,
} from "@jewelos/core";
import { DEFAULT_CLIENT_COLUMNS, sameCustomerColumns } from "@jewelos/core/customerColumns";
import { customerListFiltersFromRequest } from "@jewelos/core/customerRequest";
import { customerCanSave, customerKeptOutExplain, customerKeptOutText, customerRequestQuestion, customerRuleParts, mergeCustomerRule, type CustomerSavedFilter } from "@jewelos/core/customerSavedFilters";
import { customerSearchOffCount, customerSearchOffSummary } from "@jewelos/core/customerSearchPlaces";

// Opened by a press, so they stay out of the page until then.
const GroupEditor = lazy(() => import("@/features/customers/clientFilters").then((module) => ({ default: module.GroupEditor })));
const CustomerSourceFilter = lazy(() => import("@/features/customers/clientFilters").then((module) => ({ default: module.CustomerSourceFilter })));
const CustomerColumnsDrawer = lazy(() => import("@/features/customers/clientFilters").then((module) => ({ default: module.CustomerColumnsDrawer })));
const CustomerFoundIn = lazy(() => import("@/features/customers/clientRecords").then((module) => ({ default: module.CustomerFoundIn })));
const CustomerExportDialog = lazy(() => import("@/features/customers/clientFilters").then((module) => ({ default: module.CustomerExportDialog })));
const savedScreens = () => import("@/features/customers/clientFilters");
const SavedFiltersMenu = lazy(() => savedScreens().then((module) => ({ default: module.SavedFiltersMenu })));
const SaveFilterDialog = lazy(() => savedScreens().then((module) => ({ default: module.SaveFilterDialog })));
const SavedFilterDetails = lazy(() => savedScreens().then((module) => ({ default: module.SavedFilterDetails })));
const SavedFilterByHand = lazy(() => savedScreens().then((module) => ({ default: module.SavedFilterByHand })));
const ClientQuickEdit = lazy(() => import("@/features/customers/clientScreens").then((module) => ({ default: module.ClientQuickEdit })));
const deleteScreens = () => import("@/features/customers/clientScreens");
const DeleteClientsDialog = lazy(() => deleteScreens().then((module) => ({ default: module.DeleteClientsDialog })));
const DeletedClientsDialog = lazy(() => deleteScreens().then((module) => ({ default: module.DeletedClientsDialog })));

const SEARCH_DEBOUNCE_MS = 350;
const SAVE = "inline-flex min-h-8 items-center gap-1 rounded-full border border-gold px-3 text-xs font-semibold text-task-text hover:bg-tint-gold hover:text-tint-gold-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold";
const ROW_ACTION = "grid size-9 place-items-center rounded-lg text-task-text-muted hover:bg-task-bg hover:text-task-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold";
const INLINE = "min-h-8 rounded-md font-semibold text-gold-secondary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold";

/**
 * The list a person left is the list they come back to: filters, search text,
 * columns, ticks and page are kept in memory while the app is open (never stored), and
 * forgotten on sign-out.
 */
type RememberedList = { filters: CustomerListFilters; searchText: string; page: number; columns?: readonly string[]; tick?: CustomerTick; foundIn?: boolean; changing?: CustomerSavedFilter | null; scroll?: { left: number; top: number } };
let remembered: RememberedList | null = null;
/** CRM V2's Client database keeps its own (0556): the two lists are different customers. */
let rememberedV2: RememberedList | null = null;
onCrmSessionReset(() => { remembered = null; rememberedV2 = null; });
/** Test hook: forget the remembered list state and everything the CRM session holds. */
export function resetCustomerMasterListState(): void { remembered = null; rememberedV2 = null; clearCrmSession(); }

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
  // The Table view is part of Clients (2026-12-26): its address becomes the list's own, in place, so Back does not return to it.
  const moved = path === CUSTOMER_TABLE_PATH;
  useEffect(() => { if (moved) { replaceUrl(CUSTOMER_MASTER_PATH); navigate(CUSTOMER_MASTER_PATH); } }, [moved, navigate]);
  // The browser tab says the page's name; a client's name never stands there.
  const pageName = route.view === "client" || route.view === "interaction" ? null : clientPageLabel(route.view);
  useEffect(() => {
    if (!pageName) return;
    const before = document.title;
    document.title = `${pageName} · JewelOS`;
    return () => { document.title = before; };
  }, [pageName]);
  const from = route.view === "client" || route.view === "interaction" ? route.code : pageName!;
  const openClient = (code: string) => openFromCrm(navigate, customerProfilePath(code), from);
  const openInteraction = (code: string) => openFromCrm(navigate, customerInteractionPath(code), from);
  const back = (fallback: string) => goCrmBack(navigate, path, fallback);
  const backLabel = crmReturnFor(path)?.label;
  if (route.view === "client") {
    return <CrmFrame><Client360 clientCode={route.code} key={route.code} navigate={navigate} /></CrmFrame>;
  }
  if (route.view === "interaction") {
    return <CrmFrame><CustomerInteractionView backLabel={backLabel} interactionCode={route.code} key={route.code} onBack={(fallback) => back(fallback ?? CUSTOMER_MASTER_PATH)} onOpenClient={openClient} onOpenInteraction={openInteraction} /></CrmFrame>;
  }
  return <CrmFrame><CrmSectionPage navigate={navigate} onOpenClient={openClient} view={route.view} /></CrmFrame>;
}

/** Every CRM page: full width up to a comfortable reading limit, centred on very wide screens. */
function CrmFrame({ children }: { children: ReactNode }) {
  return <div className="w-full">{children}</div>;
}

function CrmSectionPage({ view, navigate, onOpenClient }: { view: ClientPage; navigate: (to: string) => void; onOpenClient: (code: string) => void }) {
  const openListWith = (preset: Partial<CustomerListFilters>) => {
    remembered = { filters: { ...EMPTY_CUSTOMER_LIST_FILTERS, ...preset }, searchText: "", page: 0 };
    navigate(CUSTOMER_MASTER_PATH);
  };
  return (
    <>
      {view === "home" ? <CrmOverview navigate={navigate} onOpenList={openListWith} />
        : view === "review" ? <CustomerReviewView onOpenClient={onOpenClient} />
        : view === "standards" ? <CustomerStandardsView onOpenClient={onOpenClient} />
        : view === "verified" ? <CustomerVerifiedView onOpenList={(preset) => openListWith({ ...preset, showKeptOut: true })} />
        : <CustomerMasterList onOpenClient={onOpenClient} />}
    </>
  );
}

function CrmOverview(props: Omit<Parameters<typeof CrmHomeView>[0], "info">) {
  return <CrmHomeView info={useCrmSectionInfo()} {...props} />;
}

/** The grid of the list: one template per width, the same for the header and every row. */
const GRID = "lg:grid lg:grid-cols-[minmax(0,2.3fr)_minmax(0,1.2fr)_minmax(0,1.5fr)_minmax(0,1.2fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,2.2fr)_minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1.1fr)_minmax(0,1.15fr)_minmax(0,1fr)_4rem] lg:items-center lg:gap-4";
/** With tick boxes the name has a little more room, so it is not the name that pays for them. */
const GRID_TICKS = "lg:grid lg:grid-cols-[minmax(0,2.7fr)_minmax(0,1.2fr)_minmax(0,1.5fr)_minmax(0,1.2fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,2.7fr)_minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1.1fr)_minmax(0,1.15fr)_minmax(0,1fr)_4rem] lg:items-center lg:gap-4";
/** With "Found in" beside the list there is room for the narrower set of columns only. */
const besideGrid = (grid: string) => grid.replace(/ xl:grid-cols-\[[^\]]*\]/, "");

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
  // What only the Clients tab does (CRM V1): choose columns, build conditions, tick and export.
  const auth = useOptionalAuth();
  const canExport = !v2 && Boolean(auth?.access && hasPermission(auth.access, "customers.export"));
  // Saved filters (0653): Clients tab only. Someone who manages them may tick clients to add or remove by hand.
  const canEdit = !v2 && Boolean(auth?.access && hasPermission(auth.access, "customers.edit"));
  const canDelete = !v2 && Boolean(auth?.access && hasPermission(auth.access, "customers.delete"));
  const canTick = canExport || canDelete || (!v2 && Boolean(auth?.access && hasPermission(auth.access, "customers.manage_saved_filters")));
  const [columns, setColumns] = useState<readonly string[]>(() => (v2 ? null : remembered?.columns) ?? DEFAULT_CLIENT_COLUMNS);
  const [tick, setTick] = useState<CustomerTick>(() => (v2 ? null : remembered?.tick) ?? { mode: "none" });
  const [panel, setPanel] = useState<"columns" | "export" | null>(null);
  // "Found in" (0652): open beside the list, or over it; and the switches before the last ones, for Undo.
  const [foundIn, setFoundIn] = useState(() => (v2 ? false : remembered?.foundIn) ?? false);
  const [savedPanel, setSavedPanel] = useState<"menu" | null>(null);
  const [savedDialog, setSavedDialog] = useState<SavedDialog | null>(null);
  const [savedDetails, setSavedDetails] = useState<CustomerSavedFilter | null>(null);
  /** The saved filter whose search is open in the list to be changed. */
  const [changing, setChanging] = useState<CustomerSavedFilter | null>(() => (v2 ? null : remembered?.changing) ?? null);
  // Changing or deleting without opening the client (0661).
  const [editingRow, setEditingRow] = useState<Readonly<{ code: string; name: string }> | null>(null);
  const [deleting, setDeleting] = useState<ReturnType<typeof customerDeleteRequest> | null>(null);
  const [deletedOpen, setDeletedOpen] = useState(false);
  const [deleted, setDeleted] = useState<Readonly<{ id: string; count: number; failed?: string }> | null>(null);
  const [optionsRound, setOptionsRound] = useState(0);
  const [sourceChoices, setSourceChoices] = useState<CustomerSourceChoices | null>(null);
  const [offBefore, setOffBefore] = useState<readonly (readonly CustomerDataTerm[])[]>([]);
  const [fields, setFields] = useState<readonly CustomerTableField[] | null>(null);
  const [fieldsError, setFieldsError] = useState<string | null>(null);
  const tableRef = useRef<HTMLUListElement>(null);
  const [barRef, barHeight] = useElementHeight<HTMLDivElement>();
  useEffect(() => {
    if (v2) rememberedV2 = { filters, searchText, page };
    else remembered = { ...remembered, filters, searchText, page, columns, tick, foundIn, changing };
  }, [v2, filters, searchText, page, columns, tick, foundIn, changing]);
  const [result, setResult] = useState<CustomerListPage | null>(null);
  const [options, setOptions] = useState<CustomerListFilterOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const requestRef = useRef(0);
  const restored = useRef(false);

  // Columns the list does not already carry are asked for with the page.
  const custom = !sameCustomerColumns(columns, DEFAULT_CLIENT_COLUMNS);
  const asked = columns.filter((key) => !isListColumn(key)).join(",");
  const load = useCallback(async () => {
    // A newer filter or page makes this response obsolete; it is then dropped.
    const request = ++requestRef.current;
    setLoading(true); setError(null);
    try {
      const next = await (v2 ? loadCustomerList(filters, page, "v2") : asked ? loadCustomerList(filters, page, "main", asked.split(",")) : loadCustomerList(filters, page));
      if (request === requestRef.current) setResult(next);
    } catch (reason) {
      if (request === requestRef.current) setError(errorMessage(reason));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [filters, page, v2, asked]);

  useEffect(() => { void load(); }, [load]);

  // Back from a customer: the list returns to where it was scrolled, once its rows are there.
  useEffect(() => {
    if (restored.current || !result) return;
    restored.current = true;
    if (v2) return;
    const inside = remembered?.scroll;
    if (inside && tableRef.current) { tableRef.current.scrollLeft = inside.left; tableRef.current.scrollTop = inside.top; }
    const y = takePendingScroll(CUSTOMER_MASTER_PATH) ?? scrollLeftHere();
    if (y) window.requestAnimationFrame(() => window.scrollTo({ top: y }));
  }, [result]);

  // Filter values are optional detail: the list works without them. They follow the franchise shown,
  // and the read is shared with the section bar's (same franchise, same moment).
  useEffect(() => {
    let current = true;
    (v2 ? loadCustomerListFilters(filters.franchise, "v2") : loadSharedListFilters(filters.franchise, filters.showKeptOut))
      .then((value) => { if (current) setOptions(value); }).catch(() => undefined);
    return () => { current = false; };
  }, [v2, filters.franchise, filters.showKeptOut, optionsRound]);

  useEffect(() => {
    // Nothing to do when the box already matches the applied search (first load, or coming back to the list).
    if (filters.query === searchText) return;
    const timer = window.setTimeout(() => {
      setFilters((existing) => ({ ...existing, query: searchText }));
      setPage(0); setTick({ mode: "none" });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchText, filters.query]);

  // The names and kinds of the fields, once something on the page needs them.
  const conditions = filters.filter ?? EMPTY_CUSTOMER_FILTER;
  const needsFields = !v2 && (custom || filtersOpen || panel !== null || savedPanel !== null || savedDetails !== null || conditions.items.length > 0);
  const loadFields = useCallback(() => {
    setFieldsError(null);
    loadCustomerTableFields().then(setFields).catch((reason: unknown) => setFieldsError(errorMessage(reason)));
  }, []);
  useEffect(() => { if (needsFields && !fields) loadFields(); }, [needsFields, fields, loadFields]);
  const byKey = useMemo(() => new Map((fields ?? []).map((field) => [field.key, field])), [fields]);

  const change = (patch: Partial<CustomerListFilters>) => {
    setFilters((existing) => ({ ...existing, ...patch })); setPage(0);
    // Ticks belong to one set of matches: another order keeps them, anything else starts again.
    if (Object.keys(patch).some((key) => key !== "sort" && key !== "columnSort")) setTick({ mode: "none" });
  };
  const clear = () => { setChanging(null); setSearchText(""); setOffBefore([]); setFilters(EMPTY_CUSTOMER_LIST_FILTERS); setPage(0); setTick({ mode: "none" }); };
  const total = result?.total ?? 0;
  const first = total === 0 ? 0 : page * CUSTOMER_LIST_PAGE_SIZE + 1;
  const last = Math.min(total, (page + 1) * CUSTOMER_LIST_PAGE_SIZE);
  const activeFilters = activeCustomerFilterCount({ ...filters, query: searchText });
  const wide = useMediaQuery("(min-width: 640px)");
  const desktop = useMediaQuery("(min-width: 1024px)");
  const roomy = useMediaQuery("(min-width: 1280px)");
  const today = indiaDay(Date.now());
  const dataTerms = filters.dataTerms ?? [];
  const setTerms = (terms: readonly CustomerDataTerm[]) => { setOffBefore([]); change(customerDataTermsPatch(filters, terms)); };
  const switchPlaces = (terms: readonly CustomerDataTerm[]) => { setOffBefore((value) => [...value.slice(-19), dataTerms]); change({ dataTerms: terms }); };
  const placesOff = customerSearchOffCount(dataTerms);
  const undoPlaces = () => {
    const before = offBefore.at(-1);
    setOffBefore(offBefore.slice(0, -1));
    change({ dataTerms: before ?? dataTerms.map(({ off: _off, ...term }) => term) });
  };
  const { saved, reload: reloadSaved } = useSavedFilters(!v2 && result !== null);
  const inUse = savedInUse(filters, saved);
  // With a saved filter on and no search on top, where it was found is about the saved search.
  const shownTerms = dataTerms.length ? dataTerms : savedTerms(inUse);
  const foundFilters = dataTerms.length ? filters : { ...filters, dataTerms: shownTerms };
  const showFoundIn = !v2 && foundIn && shownTerms.length > 0;
  const why = useCustomerDataWhy(shownTerms, result?.rows.map((row) => row.client_code) ?? [], filters.searchScope ?? "");

  // The search goes with the client, in memory only, so the page can say why they matched.
  const openClient = (code: string) => { if (!v2) rememberMatchedSearch(code, shownTerms, filters.searchScope ?? ""); if (!v2 && remembered) remembered.scroll = { left: tableRef.current?.scrollLeft ?? 0, top: tableRef.current?.scrollTop ?? 0 }; onOpenClient(code); };

  const pageCodes = result?.rows.map((row) => row.client_code) ?? [];
  const isTicked = (code: string) => tick.mode === "some" ? tick.codes.includes(code) : tick.mode === "all" ? !tick.except.includes(code) : false;
  const tickedCount = tick.mode === "some" ? tick.codes.length : tick.mode === "all" ? Math.max(0, total - tick.except.length) : 0;
  const pageTicked = pageCodes.length > 0 && pageCodes.every(isTicked);
  const toggleTicks = (codes: readonly string[], on: boolean) => setTick((value) => {
    if (value.mode === "all") return { mode: "all", except: on ? value.except.filter((code) => !codes.includes(code)) : [...new Set([...value.except, ...codes])] };
    const now = value.mode === "some" ? value.codes : [];
    const next = on ? [...new Set([...now, ...codes])] : now.filter((code) => !codes.includes(code));
    return next.length ? { mode: "some", codes: next } : { mode: "none" };
  });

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
  if (filters.searchScope && dataTerms.length) chips.push({ label: `Only in: ${CUSTOMER_SEARCH_SCOPE_LABELS[filters.searchScope]}`, clear: { searchScope: "" } });
  if (filters.lifecycleStage) chips.push({ label: CUSTOMER_STAGE_LABELS[filters.lifecycleStage], clear: { lifecycleStage: "" } });
  if (filters.city) chips.push({ label: filters.city, clear: { city: "" } });
  if (filters.community) chips.push({ label: filters.community, clear: { community: "" } });
  if (filters.firstSource) chips.push({ label: sourceLabel(options, filters.firstSource), clear: { firstSource: "" } });
  for (const key of filters.sources ?? []) chips.push({ label: `Source: ${customerSourceLabel(key)}`, clear: { sources: filters.sources!.filter((item) => item !== key) } });
  for (const key of filters.anySources ?? []) chips.push({ label: `Any source: ${customerSourceLabel(key)}`, clear: { anySources: filters.anySources!.filter((item) => item !== key) } });
  for (const key of filters.sheets ?? []) { const sheet = sourceChoices?.sheets.find((item) => item.value === key); chips.push({ label: `Sheet: ${sheet?.label ?? titleCase(key)}`, clear: { sheets: filters.sheets!.filter((item) => item !== key) } }); }
  if (filters.contact !== "any") chips.push({ label: CUSTOMER_CONTACT_LABELS[filters.contact], clear: { contact: "any" } });
  if (filters.followUpDue) chips.push({ label: "Follow-up due", clear: { followUpDue: false } });
  if (filters.dataProblem) chips.push({ label: filters.dataProblem === "any" ? "All data problems" : CUSTOMER_DATA_PROBLEM_LABELS[filters.dataProblem], clear: { dataProblem: "" } });
  if (filters.verification) chips.push({ label: CUSTOMER_VERIFICATION_FILTER_LABELS[filters.verification], clear: { verification: "" } });
  for (const item of conditions.items) {
    if ("items" in item ? customerFilterCount(item) === 0 : !customerConditionComplete(item)) continue;
    chips.push({ label: customerFilterText(item, (key) => byKey.get(key)?.label ?? titleCase(key), customerValueLabel), clear: { filter: withoutCustomerFilterItem(conditions, item.id) } });
  }
  /** The source as recorded: CRM V2, and CRM V1 when a request saved before the standard sources (0681) uses it. */
  const firstSourceFilter = (
    <SelectFilter<string> label="First source" onChange={(firstSource) => change({ firstSource })} value={filters.firstSource}>
      <option value="">All sources</option>
      {options?.first_sources.map((item) => <option key={item.value} value={item.value}>{item.label ?? item.value} ({item.count})</option>)}
    </SelectFilter>
  );
  const panelFilters = chips.length;
  for (const id of filters.saved ?? []) chips.push({ label: saved?.filters.find((item) => item.id === id)?.name ?? "Saved filter", clear: { saved: filters.saved!.filter((item) => item !== id) } });
  for (const id of filters.savedNot ?? []) chips.push({ label: `Without ${saved?.filters.find((item) => item.id === id)?.name ?? "a saved filter"}`, clear: { savedNot: filters.savedNot!.filter((item) => item !== id) } });
  const fieldLabel = (key: string) => byKey.get(key)?.label ?? titleCase(key.replace(/_/g, " "));
  if (filters.inside) chips.push({ label: customerRuleParts(filters.inside, fieldLabel, customerValueLabel, (id) => franchises.find((item) => item.id === id)?.name ?? null).join(" · "), clear: { inside: {} } });
  if (filters.showKeptOut && !changing && saved?.filters.some((item) => item.keep_out)) chips.push({ label: "Everyone, also kept out", clear: { showKeptOut: false } });

  const request = customerListFilterPayload(filters);
  const onTop = Object.keys(customerRequestQuestion(request)).some((key) => key !== "include_data_problems");
  const plainSaved = inUse !== null && !filters.savedNot?.length;
  const canSave = saved !== null && !changing && customerCanSave(request) && !(plainSaved && !onTop);
  /** Shows another question from its start. */
  const show = (next: CustomerListFilters) => { setSearchText(next.query); setOffBefore([]); setFilters(next); setPage(0); setTick({ mode: "none" }); };
  const showSaved = (ids: readonly string[]) => show({ ...EMPTY_CUSTOMER_LIST_FILTERS, franchise: filters.franchise, saved: ids });
  const pickSaved = (ids: readonly string[], close: boolean) => {
    setChanging(null);
    // A name starts its own question, so the list is the number beside it; ticking a second one adds to what is there.
    if (ids.length && (close || !filters.saved?.length)) showSaved(ids); else change({ saved: ids });
    if (close) setSavedPanel(null);
  };
  const refreshSaved = () => { invalidateSharedListFilters(); setOptionsRound((value) => value + 1); void reloadSaved(); void load(); };
  const keptOut = filters.saved?.length || filters.showKeptOut ? null : options?.kept_out ?? null;
  const keptOutText = customerKeptOutText(keptOut);
  const keptOutMatches = useKeptOutMatches(filters, keptOutText !== null && onTop && !loading && !isCustomerLookup(filters.query));

  const columnSort: CustomerTableSort | undefined = filters.columnSort?.[0];
  const sortBy = (sort: CustomerTableSort) => change({ columnSort: [sort] });
  // The Clients tab is a table on a computer (chosen columns scroll sideways inside it) and cards on a phone.
  const table = desktop && !v2;
  const scrolls = table && custom;
  const beside = showFoundIn && roomy;
  const fullGrid = canTick ? GRID_TICKS : GRID;
  const grid = beside ? besideGrid(fullGrid) : fullGrid;
  const extra = beside ? "hidden" : "hidden xl:block";
  const context = { options, today, severalFranchises: showingSeveralFranchises, fields: byKey };
  // Every row and the headings get the same width, so the columns line up; with few columns they share the space there is.
  const template = { gridTemplateColumns: `minmax(19rem, 2fr) repeat(${columns.length}, minmax(9rem, 1fr))`, minWidth: `${20 + columns.length * 10}rem` };
  const heading = (key: string, className?: string) => (
    <ColumnHeading className={className ?? ""} column={key} field={byKey.get(key)} key={key} label={LIST_COLUMN_LABELS[key] ?? byKey.get(key)?.label ?? titleCase(key)} onSort={sortBy} sort={columnSort} />
  );
  const rowPress = (code: string) => (event: ReactMouseEvent<HTMLElement>) => {
    if (pressWasForSomethingElse(event.target)) return;
    if (event.button === 1 || event.ctrlKey || event.metaKey) window.open(customerProfilePath(code), "_blank", "noopener");
    else if (event.button === 0) openClient(code);
  };

  return (
    <section className="w-full">
      <CrmPageHeader
        actions={options && !v2 ? <DataHealth items={options.import} /> : null}
        meta={<>
          {v2 ? "CRM V2 · " : ""}
          {mainTotal !== undefined ? `${mainTotal.toLocaleString("en-IN")} clients and leads` : "Every client and lead"}
          {options?.with_data_problems ? ` · ${options.with_data_problems.toLocaleString("en-IN")} set aside for data problems` : ""}
        </>}
        inline={!v2}
        title={v2 ? "Client Database" : clientPageLabel("list")}
      />

      {/* One row on a computer (kept in view while scrolling); three tidy rows on a phone. */}
      <div className="ds-card z-20 mb-3 grid grid-cols-3 gap-2 p-3 sm:flex sm:flex-wrap sm:items-center sm:px-4 md:sticky md:top-20" ref={barRef}>
        <label className="relative col-span-3 block min-w-0 sm:min-w-[15rem] sm:max-w-sm sm:flex-1">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-task-text-muted" />
          <input aria-label="Search customers" className="field min-h-10 pl-9" onChange={(event) => setSearchText(event.target.value)}
            placeholder={v2 ? "Find a customer: name, phone or MKV" : "Find a customer: name, phone, MKC, MKF or MKREF"} type="search" value={searchText} />
        </label>
        {v2 ? null : (
          <div className="col-span-3 min-w-0 sm:basis-[34rem] sm:flex-[2]">
            <CustomerDataSearchBox onChange={setTerms} terms={dataTerms} />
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
          <select aria-label="Sort by" className="min-h-10 w-full min-w-0 rounded-full border border-task-border bg-task-bg px-3 text-sm font-semibold text-task-text sm:w-auto" onChange={(event) => { if (event.target.value !== "column") change({ sort: event.target.value as CustomerListSort, ...(filters.columnSort ? { columnSort: null } : {}) }); }} value={columnSort ? "column" : filters.sort}>
            {columnSort ? <option value="column">{columnSort.field === "name" ? "Name" : LIST_COLUMN_LABELS[columnSort.field] ?? byKey.get(columnSort.field)?.label ?? titleCase(columnSort.field)}, {columnSort.dir === "asc" ? "up" : "down"}</option> : null}
            {(Object.keys(CUSTOMER_SORT_LABELS) as CustomerListSort[]).filter((key) => key !== "best" || dataTerms.length > 0).map((key) => <option key={key} value={key}>{CUSTOMER_SORT_LABELS[key]}</option>)}
          </select>
        </label>
        {v2 ? null : (
          <>
          <span className="relative col-span-2 flex min-w-0">
            <button aria-expanded={savedPanel !== null} aria-haspopup="dialog" className={cn("inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full border px-3 text-sm font-semibold sm:gap-2 sm:px-4",
              filters.saved?.length || filters.savedNot?.length ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border bg-task-bg text-task-text hover:border-gold/60")} data-saved-filters-button onClick={() => setSavedPanel(savedPanel ? null : "menu")} type="button">
              Saved filters<ChevronDown aria-hidden className="h-4 w-4 shrink-0" />
            </button>
            {savedPanel ? <Suspense fallback={null}><SavedFiltersMenu chosen={filters.saved ?? []} fieldLabel={fieldLabel} franchise={filters.franchise} left={filters.savedNot ?? []}
              onChange={(filter) => { setSavedPanel(null); setChanging(filter); show({ ...customerListFiltersFromRequest(filter.rule ?? {}), ...(filter.keep_out ? { showKeptOut: true } : {}) }); }}
              onClose={() => setSavedPanel(null)} onDeleted={(id) => { if (filters.saved?.includes(id) || filters.savedNot?.includes(id)) change({ saved: (filters.saved ?? []).filter((item) => item !== id), savedNot: (filters.savedNot ?? []).filter((item) => item !== id) }); }}
              onDetails={(filter) => { setSavedPanel(null); setSavedDetails(filter); }} onDialog={(dialog) => { setSavedPanel(null); setSavedDialog(dialog); }}
              onLeaveOut={(id) => { setSavedPanel(null); change({ saved: (filters.saved ?? []).filter((item) => item !== id), savedNot: [...new Set([...(filters.savedNot ?? []), id])] }); }}
              onReloaded={refreshSaved} onUse={pickSaved} wide={wide} /></Suspense> : null}
          </span>
          <button aria-haspopup="dialog" className={cn("inline-flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-full border px-2 text-sm font-semibold sm:gap-2 sm:px-4",
            custom ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border bg-task-bg text-task-text hover:border-gold/60")} onClick={() => setPanel("columns")} type="button">
            <Columns3 aria-hidden className={cn("h-4 w-4 shrink-0", custom && "hidden sm:block")} />Columns
            {custom ? <span className="rounded-full bg-gold px-1.5 text-xs text-on-gold">{columns.length}</span> : null}
          </button>
          </>
        )}
        {canExport ? (
          <Button className="col-span-3 min-h-10 rounded-full" disabled={total === 0} onClick={() => setPanel("export")}>
            <Download aria-hidden className="h-4 w-4 shrink-0" />Export{tickedCount ? ` (${tickedCount.toLocaleString("en-IN")} ticked)` : ""}
          </Button>
        ) : null}
      </div>

      {v2 ? null : (
        <CustomerDataSearchSummary elsewhere={keptOutMatches.length > 0} franchise={filters.franchise} includeDataProblems={filters.includeDataProblems ?? false}
          onStrength={(searchStrength) => change({ searchStrength })} onTerms={setTerms} scope={filters.searchScope ?? ""}
          strength={filters.searchStrength ?? ""} terms={dataTerms}
          within={filters.saved?.length || filters.savedNot?.length || filters.showKeptOut ? { ...EMPTY_CUSTOMER_LIST_FILTERS, franchise: filters.franchise, saved: filters.saved ?? [], savedNot: filters.savedNot ?? [], showKeptOut: filters.showKeptOut ?? false } : null} />
      )}

      <div className="mb-2 flex min-h-8 flex-wrap items-center gap-1.5">
        <p aria-live="polite" className="mr-2 text-[13px] font-medium tabular-nums text-task-text">
          {loading && !result ? "Loading…" : total === 0 ? "No customers match." : `${first.toLocaleString("en-IN")}–${last.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")}`}
          {loading && result ? <span className="ml-2 font-normal text-task-text-muted">Updating…</span> : null}
        </p>
        {keptOutText && keptOut ? <span className="mr-1 inline-flex items-center gap-1 text-[13px] text-task-text-muted" data-testid="kept-out" title={customerKeptOutExplain(keptOut)}>
          <EyeOff aria-hidden className="h-4 w-4 shrink-0" />
          {/* A search says who of its matches is kept out; without one, how many are in all. */}
          {keptOutMatches.length ? keptOutMatches.map((item) => <span className="mr-1" key={item.id}>{item.clients.toLocaleString("en-IN")} more in {item.name} <button aria-label={`Show the ${item.clients.toLocaleString("en-IN")} in ${item.name}`} className={INLINE} onClick={() => change({ saved: [item.id] })} type="button">Show</button></span>)
            : <>{keptOutText} <button aria-label={`Show everyone. ${customerKeptOutExplain(keptOut)}`} className={INLINE} onClick={() => change({ showKeptOut: true })} type="button">Show</button></>}
        </span> : null}
        {result?.set_aside ? <span className="mr-1 text-[13px] text-task-text-muted">{result.set_aside.toLocaleString("en-IN")} more with wrong data <button className={INLINE} onClick={() => change({ includeDataProblems: true })} type="button">Show</button></span> : null}
        {!v2 && shownTerms.length > 0 ? (
          <button aria-expanded={showFoundIn} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold", showFoundIn ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border bg-task-bg text-task-text hover:border-gold/60")}
            onClick={() => setFoundIn(!foundIn)} type="button"><ListFilter aria-hidden className="h-4 w-4 shrink-0" />Found in</button>
        ) : null}
        {!v2 && placesOff > 0 ? (
          <span className="inline-flex min-h-8 items-center gap-1 rounded-full bg-tint-gold pl-3 pr-1 text-xs font-semibold text-tint-gold-ink" title={customerSearchOffSummary(dataTerms) ?? undefined}>
            {placesOff} {placesOff === 1 ? "place" : "places"} off
            <button aria-label="Undo the last switch" className="min-h-8 rounded-full px-2 underline underline-offset-2" onClick={undoPlaces} type="button">Undo</button>
          </span>
        ) : null}
        {chips.map((chip) => (
          <button aria-label={`Remove filter ${chip.label}`} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-tint-gold pl-3 pr-2 text-xs font-semibold text-tint-gold-ink hover:brightness-95" key={chip.label} onClick={() => change(chip.clear)} type="button">
            {chip.label}<X aria-hidden className="h-3.5 w-3.5" />
          </button>
        ))}
        {activeFilters > 0 ? <Button className="min-h-8 px-2 text-xs" onClick={clear} variant="ghost">Clear all</Button> : null}
        {canSave && plainSaved && inUse?.can_change && inUse.rule ? <button className={SAVE} onClick={() => setSavedDialog({ request: mergeCustomerRule(inUse.rule!, request), filter: inUse })} type="button">Update {inUse.name}</button> : null}
        {canSave ? <button className={SAVE} onClick={() => setSavedDialog({ request, filter: null })} type="button"><Star aria-hidden className="h-3.5 w-3.5" />{plainSaved ? "Save as new" : "Save this filter"}</button> : null}
        <span className="flex-1" />
        {canDelete ? <Button className="min-h-8 px-2 text-xs" onClick={() => setDeletedOpen(true)} variant="ghost"><Trash2 aria-hidden className="h-4 w-4" />Deleted</Button> : null}
        {/* 0544: data problems stay out unless asked for here (a search never brings them in); for this visit only. */}
        <label className={cn("inline-flex min-h-8 items-center gap-2 rounded-full border px-3 text-xs font-semibold",
          filters.includeDataProblems ? "border-transparent bg-tint-rose text-tint-rose-ink" : "border-task-border text-task-text")}>
          <input checked={filters.includeDataProblems ?? false} className="h-4 w-4" onChange={(event) => change({ includeDataProblems: event.target.checked })} type="checkbox" />
          Include data problems
          {filters.includeDataProblems && result?.data_problem_total ? <span className="tabular-nums text-danger">({result.data_problem_total.toLocaleString("en-IN")} shown)</span> : null}
        </label>
      </div>

      {changing ? (
        <div className="mb-2 flex min-h-11 flex-wrap items-center gap-2 rounded-xl border border-gold/40 bg-gold/10 px-3 py-1 text-sm text-task-text">
          <span className="mr-auto font-semibold">Changing {changing.name}</span>
          <Button className="min-h-9" disabled={!customerCanSave(request)} onClick={() => setSavedDialog({ request, filter: changing })}>Save changes</Button>
          <Button className="min-h-9" disabled={!customerCanSave(request)} onClick={() => setSavedDialog({ request, filter: null })} variant="secondary">Save as new</Button>
          <Button className="min-h-9" onClick={() => { setChanging(null); showSaved([changing.id]); }} variant="ghost">Cancel</Button>
        </div>
      ) : null}
      {deleted ? (
        <div className="mb-2 flex min-h-11 flex-wrap items-center gap-x-3 rounded-xl bg-task-muted px-3 py-1 text-sm text-task-text" role="status">
          <span className="mr-auto">{deleted.failed ?? `${deleted.count.toLocaleString("en-IN")} client${deleted.count === 1 ? "" : "s"} deleted.`}</span>
          <Button className="min-h-9" onClick={() => { restoreCustomers(deleted.id).then(() => { setDeleted(null); refreshSaved(); }).catch((reason: unknown) => setDeleted({ ...deleted, failed: errorMessage(reason) })); }} variant="secondary">Undo</Button>
          <Button aria-label="Close this message" className="size-9 p-0" onClick={() => setDeleted(null)} variant="ghost"><X aria-hidden className="h-4 w-4" /></Button>
        </div>
      ) : null}
      {inUse?.problem ? <p className="mb-2 rounded-lg bg-tint-rose px-3 py-2 text-sm text-tint-rose-ink" role="alert">{inUse.name} is switched off: {inUse.problem}</p> : null}

      {canTick && tick.mode !== "none" ? (
        <div className="mb-2 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-gold/40 bg-gold/10 px-3 py-1 text-sm text-task-text">
          {table ? null : (
            <label className="flex min-h-11 items-center gap-2 font-medium">
              <input checked={pageTicked} className="h-5 w-5" onChange={() => toggleTicks(pageCodes, !pageTicked)} type="checkbox" />Tick this page
            </label>
          )}
          <span role="status">{tick.mode === "all"
            ? `All ${tickedCount.toLocaleString("en-IN")} clients that match are ticked${tick.except.length ? ` (${tick.except.length.toLocaleString("en-IN")} unticked)` : ""}.`
            : `${tickedCount.toLocaleString("en-IN")} ticked.`}</span>
          {tick.mode === "some" && pageTicked && total > tickedCount ? (
            <button className="min-h-9 font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setTick({ mode: "all", except: [] })} type="button">Tick all {total.toLocaleString("en-IN")} that match</button>
          ) : null}
          <button className="min-h-9 font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setTick({ mode: "none" })} type="button">Clear ticks</button>
          {tick.mode === "some" && tick.codes.length <= 1000 && saved?.can_manage ? <Suspense fallback={null}><SavedFilterByHand codes={tick.codes} onDone={refreshSaved} saved={saved} /></Suspense> : null}
          {canDelete ? <Button className="ml-auto min-h-9 text-danger" disabled={!tickedCount} onClick={() => setDeleting(tick.mode === "all" ? customerDeleteRequest(filters, tick.except) : customerDeleteRequest(null, tick.codes))} variant="ghost"><Trash2 aria-hidden className="h-4 w-4" />Delete {tickedCount.toLocaleString("en-IN")}</Button> : null}
        </div>
      ) : null}

      {fieldsError ? <div className="mb-3"><ErrorPanel message={fieldsError} onRetry={loadFields} /></div> : null}
      {error ? <div className="mb-3"><ErrorPanel message={error} onRetry={() => void load()} retrying={loading} /></div> : null}

      <div className={cn(beside && "flex items-start gap-4")}>
      <div className={cn(beside && "min-w-0 flex-1")}>
      <ul aria-busy={loading} aria-label={table ? "Clients" : undefined} className={cn("ds-card transition-opacity motion-reduce:transition-none", loading && result && "opacity-70",
        // Chosen columns scroll inside the card, both ways, with the headings and the name in view; the page itself never moves sideways.
        scrolls ? "max-h-[calc(100dvh-13rem)] min-h-64 overflow-auto overscroll-x-contain" : table ? "overflow-clip" : "overflow-hidden")} ref={tableRef} role={table ? "table" : undefined} tabIndex={scrolls ? 0 : undefined}>
        {table ? (
          <li className={cn("z-[15] border-b border-task-border bg-task-bg px-4 py-3 text-[13px] font-semibold text-task-text-muted", scrolls ? "sticky top-0 grid items-center gap-4 pl-0" : cn("sticky", grid))}
            role="row" style={scrolls ? template : { top: 80 + barHeight }}>
            <span className={cn("flex min-w-0 items-center gap-3", scrolls && "sticky left-0 z-10 -my-3 self-stretch border-r border-task-border bg-task-bg py-3 pl-4 pr-2")}>
              {canTick ? <input aria-label="Tick every client on this page" checked={pageTicked} className="h-5 w-5 shrink-0" disabled={!pageCodes.length} onChange={() => toggleTicks(pageCodes, !pageTicked)} type="checkbox" /> : null}
              <ColumnHeading className="flex-1" column="name" label="Customer" onSort={sortBy} sort={columnSort} />
            </span>
            {scrolls ? columns.map((key) => heading(key)) : <>
              {heading("segment")}{heading("lifecycle_stage", extra)}{heading("city")}{heading("source", extra)}
              {heading("last_contacted_at")}{heading("next_follow_up_at")}{heading("interaction_count", cn(extra, "text-right"))}
            </>}
          </li>
        ) : (
          <li aria-hidden className={cn("hidden border-b border-task-border px-4 py-3 text-[13px] font-semibold text-task-text-muted", GRID)}>
            <span>Customer</span><span>Type</span><span className="hidden xl:block">Stage</span><span>Location</span><span className="hidden xl:block">Source</span>
            <span>Last contact</span><span>Next follow-up</span><span className="hidden text-right xl:block">Contacts</span>
          </li>
        )}
        {result?.rows.map((row) => {
          const { stores, other } = splitTags(row.tags, row.segment);
          const ticked = isTicked(row.client_code);
          const problem = customerDataProblemText(row.data_problems, row.data_review);
          const who = row.primary_name ?? row.client_code;
          const act = <>
            {canEdit ? <button aria-label={`Edit ${who}`} className={ROW_ACTION} onClick={() => setEditingRow({ code: row.client_code, name: who })} title="Edit" type="button"><Pencil aria-hidden className="h-4 w-4" /></button> : null}
            {canDelete ? <button aria-label={`Delete ${who}`} className={ROW_ACTION} onClick={() => setDeleting(customerDeleteRequest(null, [row.client_code]))} title="Delete" type="button"><Trash2 aria-hidden className="h-4 w-4" /></button> : null}
          </>;
          const name = (
            <span className={cn("relative flex min-w-0 items-center gap-3", scrolls && cn("sticky left-0 z-10 -my-2 self-stretch border-r border-task-border/70 py-2 pl-4 pr-2 group-focus-within:bg-task-muted group-hover:bg-task-muted", ticked ? "bg-tint-gold" : "bg-task-bg"))} role={table ? "cell" : undefined}>
              {canTick ? (
                <label className="relative z-10 -m-2 grid shrink-0 cursor-pointer place-items-center p-2">
                  <input aria-label={`Tick ${row.primary_name ?? row.client_code}`} checked={ticked} className="h-5 w-5" onChange={() => toggleTicks([row.client_code], !ticked)} type="checkbox" />
                </label>
              ) : null}
              <Avatar name={row.primary_name} size={42} /><span className="min-w-0">
                <span className="flex min-w-0 items-center gap-1.5">
                  {v2 ? <span className="truncate text-[15px] font-bold text-task-text">{row.primary_name ?? "No name"}</span> : (
                    // A real link, so a middle click, Ctrl-click or a long press opens the client in another tab.
                    <a aria-label={`Open ${row.primary_name ?? row.client_code}`} className="truncate rounded text-[15px] font-bold text-task-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" href={customerProfilePath(row.client_code)} onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                      event.preventDefault(); openClient(row.client_code);
                    }}>{row.primary_name ?? "No name"}</a>
                  )}
                  <VerificationBadge className="h-5" status={row.verify_status} />
                  {problem ? <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-tint-rose px-2 text-xs font-semibold text-tint-rose-ink">Data problem: {problem}</span> : null}
                </span>
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-task-text-muted">
                  <span className="shrink-0 tabular-nums">{row.primary_phone ? formatPhone(row.primary_phone) : row.client_code}</span>
                  {!v2 && options?.kept_out && !changing && (filters.showKeptOut || filters.query) ? <KeptOutTag code={row.client_code} /> : null}
                  {other.length ? <span className="flex min-w-0 gap-1 overflow-hidden">{other.slice(0, 2).map((tag) => <Tag key={tag.key} tag={tag} />)}{other.length > 2 ? <span className="shrink-0">+{other.length - 2}</span> : null}</span> : null}
                </span>
              </span>
              {(canEdit || canDelete) && table ? <span className="z-10 ml-auto flex shrink-0 pl-1 group-focus-within:!opacity-100 group-hover:!opacity-100 [@media(hover:hover)]:absolute [@media(hover:hover)]:right-0 [@media(hover:hover)]:rounded-lg [@media(hover:hover)]:bg-task-muted [@media(hover:hover)]:opacity-0">{act}</span> : null}
              </span>
          );
          const proof = shownTerms.length ? <CustomerSearchProofRow className={scrolls ? "sticky left-4 col-span-full mt-1 w-fit max-w-[44rem] pl-[54px]" : "col-span-full lg:-mt-2 lg:pl-[54px]"} code={row.client_code} scope={filters.searchScope ?? ""} terms={shownTerms} why={why} /> : null;
          if (scrolls) {
            return (
              <li className="border-b border-task-border/70 last:border-b-0" key={row.client_id} role="row" style={{ minWidth: template.minWidth }}>
                <div className={cn("group grid min-h-12 cursor-pointer items-center gap-x-4 gap-y-1 py-2 pr-4 focus-within:bg-task-muted hover:bg-task-muted", ticked && "bg-tint-gold")} onAuxClick={rowPress(row.client_code)} onClick={rowPress(row.client_code)} style={template}>
                  {name}
                  {columns.map((key) => <span className="block min-w-0" key={key} role="cell">{columnCell(key, row, context)}</span>)}
                  {proof}
                </div>
              </li>
            );
          }
          const cell = table ? "cell" : undefined;
          return (
            <li className="border-b border-task-border/70 last:border-b-0" key={row.client_id} role={table ? "row" : undefined}>
              {/* The whole row opens the client; what is inside it (tick, proof, More) keeps its own press. */}
              <div className={cn("group relative grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3 text-left focus-within:bg-task-muted hover:bg-task-muted lg:min-h-12 lg:py-2", grid, !v2 && "cursor-pointer", ticked && "bg-tint-gold")}
                {...(v2 ? {} : { onAuxClick: rowPress(row.client_code), onClick: rowPress(row.client_code) })}>
                {v2 ? <button aria-label={`Open ${row.primary_name ?? row.client_code}`} className="absolute inset-0 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold" onClick={() => openClient(row.client_code)} type="button" /> : null}
                {name}
                {/* Phone layout: the contact sits top right, the type and place under the name. */}
                <span className="lg:hidden"><ContactCell compact row={row} /></span>
                <span className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 lg:col-span-1" role={cell}>
                  <SegmentTags keys={row.tags} segment={row.segment} />
                  <span className="min-w-0 flex-1 basis-24 truncate text-xs text-task-text-muted lg:hidden">{[row.place ?? row.city, stores.join(", "), showingSeveralFranchises ? row.franchise : null].filter(Boolean).join(" · ")}</span>
                  {row.next_follow_up_at ? <span className="lg:hidden"><FollowUpCell iso={row.next_follow_up_at} today={today} /></span> : null}
                  {(canEdit || canDelete) && !table ? <span className="relative z-10 -my-1.5 ml-auto flex shrink-0">{act}</span> : null}
                </span>
                <span className={cn(extra, "truncate text-[13px] text-task-text")} role={cell}>{CUSTOMER_STAGE_LABELS[row.lifecycle_stage] ?? titleCase(row.lifecycle_stage)}</span>
                <span className="hidden min-w-0 lg:block" role={cell}><PlaceCell row={row} severalFranchises={showingSeveralFranchises} /></span>
                <span className={cn(extra, "min-w-0")} role={cell}><SourceCell options={options} row={row} /></span>
                <span className="hidden lg:block" role={cell}><ContactCell row={row} /></span>
                <span className="hidden lg:block" role={cell}><FollowUpCell iso={row.next_follow_up_at} today={today} /></span>
                <span className={cn(extra, "text-right text-[13px] tabular-nums text-task-text")} role={cell} title={`${row.interaction_count} contacts, ${row.successful_interaction_count} reached`}>
                  {row.interaction_count}<span className="text-task-text-muted"> / {row.successful_interaction_count}</span>
                </span>
                {proof}
                {custom && !table ? <CardColumns columns={columns} context={context} row={row} /> : null}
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
      {beside || (custom && !columns.includes("interaction_count")) ? null : <p className="mt-1 hidden text-right text-xs text-task-text-muted xl:block">Contacts: all / reached</p>}

      <Pager loading={loading} onPage={(next) => { setPage(next); window.scrollTo?.({ top: 0 }); if (tableRef.current) tableRef.current.scrollTop = 0; }} page={page} size={CUSTOMER_LIST_PAGE_SIZE} total={total} />
      </div>
      {showFoundIn ? <Suspense fallback={null}><CustomerFoundIn beside={beside} filters={foundFilters} onClose={() => setFoundIn(false)} onTerms={switchPlaces} top={88 + barHeight} /></Suspense> : null}
      </div>

      {filtersOpen ? (
        <Drawer description="Results update as you choose." footer={<>
          {panelFilters ? <Button onClick={() => change({ lifecycleStage: "", city: "", community: "", firstSource: "", sources: [], anySources: [], sheets: [], contact: "any", followUpDue: false, dataProblem: "", verification: "", ...(filters.filter ? { filter: EMPTY_CUSTOMER_FILTER } : {}) })} variant="ghost">Clear filters</Button> : null}
          <Button onClick={() => setFiltersOpen(false)}>Done</Button>
        </>} onClose={() => setFiltersOpen(false)} title={`Filters${panelFilters ? ` (${panelFilters})` : ""}`} width={v2 ? "md" : "lg"}>
          {v2 ? null : <Suspense fallback={<SkeletonRows label="Loading the sources" rows={4} />}><CustomerSourceFilter fallback={filters.firstSource ? null : <div className="mb-3">{firstSourceFilter}</div>} filters={filters} onChange={change} onLoaded={setSourceChoices} /></Suspense>}
          <div className={cn("grid gap-3", !v2 && "sm:grid-cols-2")} id="customer-filters">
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
            {v2 || filters.firstSource ? firstSourceFilter : null}
            <SelectFilter<CustomerDataProblem | "any" | ""> label="Data problems" onChange={(dataProblem) => change({ dataProblem })} value={filters.dataProblem}>
              <option value="">Hidden (not in the list)</option>
              <option value="any">All data problems{options?.with_data_problems !== undefined ? ` (${options.with_data_problems})` : ""}</option>
              {CUSTOMER_DATA_PROBLEMS.map((key) => <option key={key} value={key}>{CUSTOMER_DATA_PROBLEM_LABELS[key]}{options?.data_problems ? ` (${options.data_problems[key] ?? 0})` : ""}</option>)}
            </SelectFilter>
            {!options ? <p className="text-xs text-task-text-muted">City, community and source choices are still loading.</p> : null}
          </div>
          {v2 ? null : (
            <section aria-label="Advanced conditions" className="mt-5 border-t border-task-border pt-4">
              <h3 className="mb-2 text-base font-extrabold tracking-[-0.02em] text-task-text">Advanced conditions</h3>
              {fields ? <Suspense fallback={<SkeletonRows label="Loading the conditions" rows={2} />}><GroupEditor depth={0} fields={fields} franchise={filters.franchise} group={conditions} onChange={(filter) => change({ filter })} /></Suspense>
                : fieldsError ? <ErrorPanel message={fieldsError} onRetry={loadFields} /> : <SkeletonRows label="Loading the conditions" rows={2} />}
            </section>
          )}
        </Drawer>
      ) : null}
      {panel === "columns" && fields ? (
        <Suspense fallback={null}><CustomerColumnsDrawer columns={columns} fields={fields} filters={filters} onClose={() => setPanel(null)} onApply={setColumns} /></Suspense>
      ) : null}
      {panel === "export" && fields ? (
        <Suspense fallback={null}><CustomerExportDialog columns={columns} fields={fields} filters={filters} onClose={() => setPanel(null)} onFilters={(next) => { setSearchText(next.query); setOffBefore([]); setFilters(next); setPage(0); setTick({ mode: "none" }); }} savedNames={[...(filters.saved ?? []).map((id) => saved?.filters.find((item) => item.id === id)?.name ?? id), ...(filters.savedNot ?? []).map((id) => `without ${saved?.filters.find((item) => item.id === id)?.name ?? id}`)]} tick={tick} total={total} /></Suspense>
      ) : null}
      {savedDialog ? (
        <Suspense fallback={null}><SaveFilterDialog canManage={saved?.can_manage ?? false} dialog={savedDialog} onClose={() => setSavedDialog(null)} onSaved={(filter) => {
          const opens = savedDialog.request !== null || filters.saved?.includes(filter.id);
          setSavedDialog(null); setChanging(null); refreshSaved();
          // What was just saved is what the list now shows, under its name.
          if (opens) showSaved([filter.id]);
        }} ticks={tick.mode !== "none"} /></Suspense>
      ) : null}
      {editingRow ? <Suspense fallback={null}><ClientQuickEdit code={editingRow.code} key={editingRow.code} name={editingRow.name} onChanged={refreshSaved} onClose={() => setEditingRow(null)}
        onDelete={canDelete ? () => setDeleting(customerDeleteRequest(null, [editingRow.code])) : undefined} onOpen={() => openClient(editingRow.code)} /></Suspense> : null}
      {deleting ? <Suspense fallback={null}><DeleteClientsDialog onClose={() => setDeleting(null)} onDeleted={(done) => { setDeleting(null); setTick({ mode: "none" }); setPage(0); setDeleted({ id: done.id, count: done.deleted }); refreshSaved(); }} request={deleting} /></Suspense> : null}
      {deletedOpen ? <Suspense fallback={null}><DeletedClientsDialog onClose={() => setDeletedOpen(false)} onRestored={refreshSaved} /></Suspense> : null}
      {savedDetails ? <Suspense fallback={null}><SavedFilterDetails fieldLabel={fieldLabel} filter={savedDetails} onChanged={refreshSaved} onClose={() => setSavedDetails(null)} onOpenClient={openClient} options={options} /></Suspense> : null}
    </section>
  );
}
