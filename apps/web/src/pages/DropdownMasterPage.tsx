import { PageTitle } from "@/components/shell/sectionChrome";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { revealPageDetail } from "@/lib/revealPageDetail";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { ArrowLeft, Eye, EyeOff, FileText, Pencil, Plus, RotateCcw, Search, Trash2 } from "@/components/icons";
import { supabase } from "@jewelos/api-client";
import { useAuth } from "@/auth/AuthContext";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { Button, Field, Modal, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadOrganization, type OrganizationData } from "@jewelos/data/users/organization";
import type { DropdownMaster } from "@/types";
import { invalidateMasterOptions, loadDropdownListInsights, loadDropdownMasterRows, loadDropdownUsage, loadFormOnlyLists, type DropdownListInsights, type DropdownListOrigin, type DropdownUsage, type FormOnlyList } from "@/features/dropdowns/api";
import { DeleteList, DeleteOption, usageText } from "@/features/dropdowns/DeleteDropdown";
import { OrganizationList, PeopleButton, PeopleNames } from "@/features/dropdowns/OrganizationList";
import { DROPDOWN_GROUPS, dropdownGroup, dropdownListName, dropdownMasterCounts, dropdownMasterKey, type DropdownGroup, filterDropdownMasterItems, hasPermission, isDropdownMasterItemActive } from "@jewelos/core";
import { useBackLayer } from "@/lib/backStack";

const REQUIRED_EMPTY_CATEGORIES = ["designation", "week_off", "resignation_reason", "task_category", "task_priority", "crm_source", "client_type", "potential_category", "product_category", "buy_status", "not_bought_reason", "communication_preference"] as const;
const EMPTY_INSIGHTS: DropdownListInsights = { madeInForms: new Map(), builtIn: new Set(), usedBy: new Map(), complete: true };

const ORIGIN_LABEL: Record<DropdownListOrigin, string> = { master: "Made in Dropdown Master", form: "Made in a form", built_in: "Built-in" };

type DropdownDraft = {
  master_type: string;
  label: string;
  value: string;
  sort_order: number;
  is_active: boolean;
};

/** Branches, departments and choices made inside one form are not Dropdown Master rows; their address starts with "@". */
const BRANCHES = "@branches"; const DEPARTMENTS = "@departments"; const FORM = "@form:";
/** One list at the left. */
type ListSummary = Readonly<{ key: string; name: string; group: DropdownGroup; line: string; search: string; options: readonly string[] }>;
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

function slugify(label: string): string {
  return label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

/**
 * Where a list came from. "Made in a form" comes from the audit record the
 * form editor writes; built-in lists are the system categories or rows the
 * app seeded (no author). Everything else was made on this page.
 */
function listOrigin(key: string, rows: readonly DropdownMaster[], insights: DropdownListInsights): DropdownListOrigin {
  if (insights.madeInForms.has(key)) return "form";
  if (insights.builtIn.has(key) || (REQUIRED_EMPTY_CATEGORIES as readonly string[]).includes(key) || (rows.length > 0 && rows.every((row) => !row.created_by))) return "built_in";
  return "master";
}

function DropdownEditor({ item, category, codeEditable, existingLists, onClose, onSaved }: { item: DropdownMaster | null; category: string | null; codeEditable: boolean; existingLists: readonly string[]; onClose: () => void; onSaved: (list: string) => Promise<void> }) {
  const newList = !item && category === null;
  const canEditValue = !item || codeEditable;
  const [draft, setDraft] = useState<DropdownDraft>(() => ({
    master_type: item?.master_type ?? category ?? "",
    label: item?.label ?? "",
    value: item?.value ?? "",
    sort_order: item?.sort_order ?? 0,
    is_active: item?.is_active ?? true,
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // List keys share one format with lists made in the form editor, so a list
  // typed here as "Lead Source" is the same list a form finds as lead_source.
  const listKey = item || !newList ? draft.master_type : dropdownMasterKey(draft.master_type);
  const listExists = newList && !!listKey && existingLists.includes(listKey);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = item && (!canEditValue || draft.value === item.value) ? undefined : draft.value.trim();
    if (!listKey.trim() || !draft.label.trim() || value === "") return setError("List, label, and value are required.");
    setSaving(true); setError(null);
    try {
      const { error: saveError } = await supabase.rpc("change_dropdown_with_audit", {
        p_operation: item ? "update" : "create", ...(item?.id ? { p_record_id: item.id } : {}), p_master_type: listKey.trim(), p_label: draft.label.trim(), ...(value === undefined ? {} : { p_value: value }), p_sort_order: draft.sort_order, p_is_active: draft.is_active,
      });
      if (saveError) setError(saveError.message); else { invalidateMasterOptions(); await onSaved(listKey.trim()); onClose(); }
    } catch (caught) { setError(errorMessage(caught)); } finally { setSaving(false); }
  };

  return (
    <Modal onClose={onClose} title={item ? "Edit dropdown item" : newList ? "New list" : `Add item to ${dropdownListName(draft.master_type)}`}>
      <form className="space-y-4" onSubmit={submit}>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {newList ? <>
          <Field label="List name"><input className="field" onChange={(e) => setDraft((value) => ({ ...value, master_type: e.target.value }))} placeholder="e.g. Lead Source" required value={draft.master_type} /></Field>
          {listExists ? <Notice>&ldquo;{dropdownListName(listKey)}&rdquo; already exists. This item will be added to it.</Notice> : null}
          <p className="text-xs text-soft-grey">Add the first item now. Open the list afterwards to add more.</p>
        </> : <p className="text-sm text-soft-grey">List: <span className="font-semibold text-champagne">{dropdownListName(draft.master_type)}</span></p>}
        <Field label="Label"><input className="field" onChange={(e) => setDraft((current) => ({ ...current, label: e.target.value, value: item ? current.value : slugify(e.target.value) }))} required value={draft.label} /></Field>
        <Field label="Value">
          <input aria-describedby={canEditValue ? undefined : "dropdown-value-help"} className="field font-mono" onChange={(e) => setDraft((value) => ({ ...value, value: e.target.value }))} readOnly={!canEditValue} required={canEditValue} value={draft.value} />
        </Field>
        {!canEditValue ? <p className="text-xs text-soft-grey" id="dropdown-value-help">Change the label to update the name shown across the app. The stored value is protected.</p> : null}
        <Field label="Sort Order"><input className="field" onChange={(e) => setDraft((value) => ({ ...value, sort_order: Number(e.target.value) }))} type="number" value={draft.sort_order} /></Field>
        <label className="flex items-center gap-3 rounded-lg border border-gold/20 bg-obsidian p-3 text-sm text-champagne"><input checked={draft.is_active} onChange={(e) => setDraft((value) => ({ ...value, is_active: e.target.checked }))} type="checkbox" />Active</label>
        <div className="flex justify-end gap-3"><Button onClick={onClose} type="button" variant="secondary">Cancel</Button><Button disabled={saving} type="submit">{saving ? "Saving…" : "Save"}</Button></div>
      </form>
    </Modal>
  );
}

export function DropdownMasterPage() {
  const { access, profile } = useAuth();
  const canOrganize = hasPermission(access, "organization.manage");
  const [rows, setRows] = useState<DropdownMaster[]>([]);
  const [insights, setInsights] = useState<DropdownListInsights>(EMPTY_INSIGHTS);
  const [insightsPending, setInsightsPending] = useState(true);
  const metadataReady = !insightsPending && insights.complete;
  const [organization, setOrganization] = useState<OrganizationData | null>(null);
  const [formLists, setFormLists] = useState<readonly FormOnlyList[]>([]);
  const [usage, setUsage] = useState<Readonly<{ list: string; data: DropdownUsage }> | null>(null);
  // null = every list. "Open in Dropdown Master" in the form builder links straight to one list with ?category=<list>.
  const [category, setCategoryState] = useState<string | null>(() => new URLSearchParams(window.location.search).get("category")?.trim() || null);
  const detailsRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (category) revealPageDetail(detailsRef.current); }, [category]);
  const [editing, setEditing] = useState<DropdownMaster | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<DropdownMaster | "list" | null>(null);
  const [peopleOf, setPeopleOf] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [listSearch, setListSearch] = useState("");
  const [group, setGroup] = useState<DropdownGroup | "all">("all");
  const [status, setStatus] = useState<"all" | "active" | "inactive" | "deleted">("all");
  /** "New list" starts a list even while another list is open. */
  const [newList, setNewList] = useState(false);
  const generation = useRef(0);
  useEffect(() => () => { generation.current += 1; }, []);
  // Back (browser, phone) returns to the list (lib/backStack).
  useBackLayer(() => setCategory(null), category !== null);

  const setCategory = (next: string | null) => {
    if (next === category) revealPageDetail(detailsRef.current);
    setCategoryState(next); setSearch(""); setStatus("all"); setPeopleOf(null);
    const params = new URLSearchParams(window.location.search);
    if (next) params.set("category", next); else params.delete("category");
    const query = params.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  };

  const load = useCallback(async () => {
    const request = ++generation.current;
    const current = () => request === generation.current;
    setLoading(true); setError(null);
    setInsightsPending(true);
    // Everything beside the options themselves arrives when it is ready and never holds them up.
    void loadDropdownListInsights().catch(() => ({ ...EMPTY_INSIGHTS, complete: false })).then((facts) => { if (current()) { setInsights(facts); setInsightsPending(false); } });
    void loadFormOnlyLists().then((lists) => { if (current()) setFormLists(lists); }).catch(() => undefined);
    if (canOrganize) void loadOrganization().then((data) => { if (current()) setOrganization(data); }).catch((caught: unknown) => { if (current()) setError(errorMessage(caught)); });
    try {
      const next = await loadDropdownMasterRows();
      if (current()) setRows(next);
    } catch (caught) { if (current()) setError(errorMessage(caught)); }
    finally { if (current()) setLoading(false); }
  }, [canOrganize]);
  useEffect(() => { void load(); }, [load]);
  useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: ["organization", "settings"], refresh: load });

  const masterList = category !== null && !category.startsWith("@") ? category : null;
  // Where the open list's options are used: read again whenever the options change.
  useEffect(() => {
    if (!masterList) return;
    let current = true;
    loadDropdownUsage(masterList).then((data) => { if (current) setUsage({ list: masterList, data }); }).catch(() => { if (current) setUsage(null); });
    return () => { current = false; };
  }, [masterList, rows]);
  const used = usage?.list === masterList ? usage?.data : undefined;

  const items = useMemo(() => rows.filter((row) => !row.removed_at), [rows]);
  const byList = useMemo(() => {
    const lists = new Map<string, DropdownMaster[]>(REQUIRED_EMPTY_CATEGORIES.map((key) => [key, []]));
    for (const item of items) lists.set(item.master_type, [...(lists.get(item.master_type) ?? []), item]);
    return lists;
  }, [items]);
  const listKeys = useMemo(() => [...byList.keys()].sort(), [byList]);

  const lists = useMemo<ListSummary[]>(() => {
    const unit = (key: string, name: string, units: readonly Readonly<{ name: string; code: string; is_active: boolean | null }>[] | undefined): ListSummary[] =>
      units ? [{ key, name, group: "company", line: `${units.filter((item) => item.is_active).length} active`, search: name, options: units.map((item) => `${item.name} ${item.code}`) }] : [];
    return [
      ...unit(BRANCHES, "Branches", organization?.branches), ...unit(DEPARTMENTS, "Departments", organization?.departments),
      ...listKeys.map((key): ListSummary => {
        const options = byList.get(key) ?? []; const active = options.filter(isDropdownMasterItemActive).length; const forms = insights.usedBy.get(key)?.length ?? 0;
        return { key, name: dropdownListName(key), group: dropdownGroup(key), search: `${key} ${dropdownListName(key)}`, options: options.map((row) => row.label),
          line: [`${active} active`, options.length > active ? `${options.length - active} off` : null, forms ? `in ${plural(forms, "form")}` : null].filter(Boolean).join(" · ") };
      }).sort((a, b) => a.name.localeCompare(b.name)),
      ...formLists.map((list): ListSummary => ({ key: `${FORM}${list.key}`, name: list.question, group: "forms", line: `${plural(list.options.length, "choice")} · ${list.form}`, search: `${list.question} ${list.form}`, options: list.options })),
    ];
  }, [byList, formLists, insights, listKeys, organization]);
  const needle = listSearch.trim().toLowerCase();
  const shownLists = useMemo(() => lists.flatMap((list) => {
    if (group !== "all" && list.group !== group) return [];
    if (!needle || list.search.toLowerCase().includes(needle)) return [{ ...list, matches: [] as string[] }];
    const matches = list.options.filter((label) => label.toLowerCase().includes(needle));
    return matches.length ? [{ ...list, matches }] : [];
  }), [group, lists, needle]);

  const categoryItems = useMemo(() => !masterList ? []
    : status === "deleted" ? rows.filter((row) => row.master_type === masterList && row.removed_at && `${row.label} ${row.value}`.toLowerCase().includes(search.trim().toLowerCase()))
    : filterDropdownMasterItems(items, masterList, status, search) as DropdownMaster[], [items, masterList, rows, search, status]);
  const counts = useMemo(() => dropdownMasterCounts(items, masterList ?? "", categoryItems), [categoryItems, items, masterList]);
  const deleted = masterList ? rows.filter((row) => row.master_type === masterList && row.removed_at).length : 0;

  // Off: hidden from forms and lists for now. On again also brings a deleted option back.
  const setActive = async (item: DropdownMaster, active: boolean) => {
    if (!active && !window.confirm(`Turn off “${item.label}”? It stops appearing in forms and lists. Saved answers keep it, and you can turn it back on at any time.`)) return;
    try {
      const { error: changeError } = await supabase.rpc("change_dropdown_with_audit", {
        p_operation: "update", p_record_id: item.id, p_master_type: item.master_type,
        p_label: item.label, p_sort_order: item.sort_order ?? 0,
        p_is_active: active,
      });
      if (changeError) throw changeError;
      invalidateMasterOptions(); await load();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  const wide = useMediaQuery("(min-width: 1280px)");
  if (!hasPermission(access, "dropdowns.manage")) {
    return <Notice tone="danger">You cannot change dropdown values. Ask an admin if you need to.</Notice>;
  }

  const origin = masterList ? listOrigin(masterList, byList.get(masterList) ?? [], insights) : null;
  const currentForms = masterList ? insights.usedBy.get(masterList) ?? [] : [];
  const formList = category?.startsWith(FORM) ? formLists.find((list) => `${FORM}${list.key}` === category) : undefined;
  const waiting = <p className="py-10 text-center text-task-text-muted">Loading dropdowns…</p>;

  const listTools = <div className="space-y-2">
    <label className="relative block"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label="Search lists and options" className="field pl-9" onChange={(event) => setListSearch(event.target.value)} placeholder="Search lists and options" type="search" value={listSearch} /></label>
    <div aria-label="Groups of lists" className="scroll-x no-scrollbar flex gap-1.5 xl:flex-wrap" role="group">{([["all", "All"], ...DROPDOWN_GROUPS] as const).filter(([id]) => id === "all" || lists.some((list) => list.group === id)).map(([id, label]) => <button aria-pressed={group === id} className={cn("min-h-11 shrink-0 rounded-full border px-3 text-xs font-semibold md:min-h-9", group === id ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border text-task-text-muted hover:text-task-text")} key={id} onClick={() => setGroup(id)} type="button">{label}</button>)}</div>
    {!insights.complete && !insightsPending ? <p className="text-xs text-task-text-muted">Some details (where a list came from or which forms use it) could not be loaded. The lists themselves are complete.</p> : null}
  </div>;
  const listRows = loading && !rows.length ? waiting : !shownLists.length ? <p className="p-10 text-center text-task-text-muted">No lists match.</p>
    : DROPDOWN_GROUPS.map(([id, label]) => { const inGroup = shownLists.filter((list) => list.group === id); return inGroup.length ? <section aria-label={label} key={id}>
      <h2 className="border-b border-task-border bg-task-muted px-4 py-2 text-xs font-bold text-task-text-muted">{label}</h2>
      <ul className="divide-y divide-task-border border-b border-task-border">{inGroup.map((list) => <li key={list.key}>
        <button aria-current={category === list.key ? "true" : undefined} aria-label={`Open ${list.name}`} className={cn("flex min-h-12 w-full flex-col justify-center gap-0.5 px-4 py-2 text-left hover:bg-gold/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gold", category === list.key && "bg-tint-gold/60")} onClick={() => setCategory(list.key)} type="button">
          <span className="break-words text-sm font-semibold text-task-text">{list.name}</span>
          <span className="break-words text-xs text-task-text-muted">{list.line}</span>
          {list.matches.length ? <span className="w-full truncate text-xs text-gold-secondary">Matches: {list.matches.slice(0, 4).join(", ")}{list.matches.length > 4 ? "…" : ""}</span> : null}
        </button></li>)}</ul></section> : null; });

  const detail = category === null ? null
    : category === BRANCHES || category === DEPARTMENTS ? organization ? <OrganizationList data={organization} key={category} kind={category === BRANCHES ? "branch" : "department"} onChanged={load} /> : canOrganize ? waiting : <div className="p-4"><Notice>Branches and departments are changed by someone who manages the organization.</Notice></div>
    : category.startsWith(FORM) ? formList ? <>
      <div className="flex flex-wrap items-center gap-2 border-b border-task-border px-4 py-3"><div className="min-w-0 flex-1"><h2 className="break-words text-lg font-extrabold tracking-[-0.02em] text-task-text">{formList.question}</h2><p className="text-xs text-task-text-muted">{formList.form}</p></div>
        <a className="inline-flex min-h-11 items-center gap-2 rounded-full border border-task-border px-4 text-sm font-semibold text-task-text hover:bg-task-muted" href={`/forms?editForm=${encodeURIComponent(formList.familyId)}`}><Pencil className="size-4" />Edit in the form</a></div>
      <ul className="divide-y divide-task-border">{formList.options.map((option, index) => <li className="break-words px-4 py-2.5 text-sm font-semibold text-task-text" key={`${index}-${option}`}>{option}</li>)}</ul></> : waiting
    : <>
      <div className="space-y-2 border-b border-task-border px-4 py-3">
        <div className="flex flex-wrap items-center gap-2"><h2 className="min-w-0 flex-1 break-words text-lg font-extrabold tracking-[-0.02em] text-task-text">{dropdownListName(category)}</h2>{metadataReady && origin ? <span className="rounded bg-task-muted px-2 py-0.5 text-xs font-semibold text-task-text-muted">{ORIGIN_LABEL[origin]}</span> : null}
          {metadataReady && origin !== "built_in" && !currentForms.length && (byList.get(category)?.length ?? 0) > 0 ? <Button onClick={() => setDeleting("list")} variant="ghost"><Trash2 className="size-4" />Delete list</Button> : null}
          <Button onClick={() => { setNewList(false); setEditing(null); }}><Plus className="size-4" />Add option</Button></div>
        {currentForms.length ? <div className="flex flex-wrap items-center gap-1.5"><span className="text-xs font-semibold text-task-text-muted">Used in forms</span>{currentForms.map((form) => <span className="inline-flex items-center gap-1 rounded-full bg-tint-gold px-2.5 py-0.5 text-xs text-tint-gold-ink" key={form.formTemplateId}><FileText className="size-3" />{form.name}{form.lifecycle === "draft" ? " (draft)" : ""}: {form.questions.join(", ")}</span>)}</div>
          : metadataReady ? <p className="text-xs text-task-text-muted">In no form.</p> : null}
        <div className="flex flex-wrap items-center gap-2"><label className="relative min-w-[12rem] flex-1"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label="Search this list" className="field pl-9" onChange={(event) => setSearch(event.target.value)} placeholder="Search label or code" type="search" value={search} /></label>
          <select aria-label="Status" className="field w-auto" onChange={(event) => setStatus(event.target.value as typeof status)} value={status}><option value="all">All</option><option value="active">Active</option><option value="inactive">Inactive</option>{deleted ? <option value="deleted">Deleted ({deleted})</option> : null}</select>
          <span className="text-xs tabular-nums text-task-text-muted">{counts.active} active · {counts.inactive} inactive</span></div>
      </div>
      {loading && !rows.length ? waiting : !categoryItems.length ? <p className="p-10 text-center text-task-text-muted">No options here.</p> : <ul className="divide-y divide-task-border">{categoryItems.map((item) => {
        const use = used?.options.get(item.id); const where = usageText(use); const off = item.is_active === false;
        return <li className="px-4 py-2" key={item.id}><div className="flex flex-wrap items-center gap-x-2">
          <div className={cn("min-w-0 flex-1 basis-40", off && "opacity-60")}><h3 className="break-words text-sm font-semibold text-task-text">{item.label}{off && !item.removed_at ? <span className="ml-2 rounded bg-task-muted px-2 py-0.5 text-xs font-medium text-task-text-muted">Inactive</span> : null}</h3>
            <p className="break-words text-xs text-task-text-muted">{used ? where ? `Used in: ${where}` : (use?.people?.length ? null : "Not used") : null}</p></div>
          {use?.people ? <PeopleButton count={use.people.length} name={item.label} onClick={() => setPeopleOf(peopleOf === item.id ? null : item.id)} open={peopleOf === item.id} /> : null}
          <div className="flex shrink-0">{item.removed_at ? <Button onClick={() => void setActive(item, true)} variant="ghost"><RotateCcw className="size-4" />Put back</Button> : <>
            <Button aria-label={`Edit ${item.label}`} className="size-11 min-h-11 p-0" onClick={() => setEditing(item)} title="Edit" variant="ghost"><Pencil className="size-4" /></Button>
            <Button aria-label={`Turn ${off ? "on" : "off"} ${item.label}`} className="size-11 min-h-11 p-0" onClick={() => void setActive(item, off)} title={off ? "Turn on" : "Turn off"} variant="ghost">{off ? <Eye className="size-4" /> : <EyeOff className="size-4" />}</Button>
            {used?.fixed ? null : <Button aria-label={`Delete ${item.label}`} className="size-11 min-h-11 p-0" onClick={() => setDeleting(item)} title="Delete" variant="ghost"><Trash2 className="size-4 text-danger" /></Button>}</>}</div>
        </div>{peopleOf === item.id && use?.people?.length ? <PeopleNames names={use.people.map((person) => ({ ...person, place: [person.place, person.active ? "" : "Not active"].filter(Boolean).join(" · ") }))} /> : null}</li>;
      })}</ul>}
    </>;

  return (
    <section className="w-full">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><PageTitle>Dropdown Master</PageTitle><p className="text-xs tabular-nums text-task-text-muted">{plural(lists.length, "list")}</p></div>
        {wide || category === null ? <Button className="w-full sm:w-auto" onClick={() => { setNewList(true); setEditing(null); }}><Plus className="size-4" />New list</Button> : null}
      </header>
      {error ? <div className="mb-3"><Notice tone="danger">{error}</Notice><Button className="mt-3" onClick={() => void load()} variant="secondary">Retry</Button></div> : null}

      {/* Both columns grow with their content and share the page scroll. */}
      {wide ? <div className="grid grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)] items-start gap-4">
        <div className="ds-card overflow-hidden"><div className="border-b border-task-border p-3">{listTools}</div>{listRows}</div>
        <div className="ds-card min-h-[16rem] min-w-0 scroll-mt-32 overflow-hidden xl:sticky xl:top-20 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto" ref={detailsRef}>{detail ?? <p className="p-10 text-center text-task-text-muted">Choose a list.</p>}</div>
      </div> : category === null ? <div className="ds-card overflow-hidden"><div className="border-b border-task-border p-3">{listTools}</div>{listRows}</div>
        : <div className="ds-card scroll-mt-32 overflow-hidden" ref={detailsRef}>
          <div className="px-2 pt-2"><Button className="min-h-11 px-2" onClick={() => setCategory(null)} variant="ghost"><ArrowLeft className="size-4" />All lists</Button></div>
          {detail}
        </div>}
      {editing !== undefined ? <DropdownEditor category={newList ? null : masterList} codeEditable={editing !== null && used?.options.get(editing.id)?.codeEditable === true} existingLists={listKeys} item={editing} onClose={() => setEditing(undefined)} onSaved={async (list) => { await load(); if (newList || !category) setCategory(list); }} /> : null}
      {deleting === "list" && masterList ? <DeleteList count={byList.get(masterList)?.length ?? 0} listKey={masterList} name={dropdownListName(masterList)} onClose={() => setDeleting(null)} onDone={async () => { setCategory(null); await load(); }} />
        : deleting && deleting !== "list" ? <DeleteOption item={deleting} onClose={() => setDeleting(null)} onDone={load} options={byList.get(deleting.master_type) ?? []} use={used?.options.get(deleting.id)} /> : null}
    </section>
  );
}
