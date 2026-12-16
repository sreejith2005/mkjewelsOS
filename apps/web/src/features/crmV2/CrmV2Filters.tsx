import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, SlidersHorizontal, X } from "lucide-react";
import {
  CRM_FILTER_CHOICES, CRM_FILTER_LISTS, CRM_FILTER_LIST_LABELS, crmMonthChoices, crmMonthRange, crmServerFilters,
  type CrmFilterChoice, type CrmFilterList, type CrmFilterState,
} from "@jewelos/core/crmAnalytics";
import { CRM_DASHBOARD_PERIOD_LABELS, type CrmDashboardPeriod } from "@jewelos/core/crmWorkspace";
import type { CrmFilterOption, CrmFilterOptions } from "@jewelos/data/customers/crmAnalytics";
import { cn } from "@/lib/utils";
import { QUICK_PERIODS } from "@/features/crm/crmDashboardParts";
import { indiaToday } from "@/features/crm/CrmShared";
import { formatDate } from "@/features/customers/format";

const START: CrmFilterState = { period: "this_month", from: "", to: "", lists: {}, choices: {} };
const monthName = (value: string) => /^\d{4}$/.test(value) ? `Year ${value}` : new Date(`${value}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const MAIN_LISTS: readonly CrmFilterList[] = ["branches", "crms", "salespeople"];
const MORE_LISTS: readonly CrmFilterList[] = CRM_FILTER_LISTS.filter((list) => !MAIN_LISTS.includes(list));

/** The dashboard's one set of filters. Every tab, figure and list is asked with them. */
export function useCrmV2Filters() {
  const [state, setState] = useState<CrmFilterState>(START);
  const [names, setNames] = useState<Record<string, string>>({});
  const server = useMemo(() => crmServerFilters(state), [state]);
  const setList = (list: CrmFilterList, values: readonly string[]) => setState((now) => ({ ...now, lists: { ...now.lists, [list]: values } }));
  return {
    state, server, names,
    ready: state.period !== "custom" || (state.from !== "" && state.to !== ""),
    setPeriod: (period: CrmDashboardPeriod) => setState((now) => ({ ...now, period })),
    setRange: (from: string, to: string) => setState((now) => ({ ...now, period: "custom", from, to })),
    setList,
    setChoice: (choice: CrmFilterChoice, value: string) => setState((now) => ({ ...now, choices: { ...now.choices, [choice]: value } })),
    /** Pressing a row: only it; pressing it again: everyone. */
    pick: (list: CrmFilterList, value: string, label: string) => {
      setNames((now) => ({ ...now, [`${list}:${value}`]: label }));
      setState((now) => { const chosen = now.lists[list] ?? []; return { ...now, lists: { ...now.lists, [list]: chosen.length === 1 && chosen[0] === value ? [] : [value] } }; });
    },
    remember: (list: CrmFilterList, options: readonly CrmFilterOption[]) => setNames((now) => ({ ...now, ...Object.fromEntries(options.map((option) => [`${list}:${option.value}`, option.label])) })),
    clear: () => setState(START),
  };
}
export type CrmV2Filters = ReturnType<typeof useCrmV2Filters>;

/**
 * Period, month, stores, people and, with the analytics of migration 0565, the marketing filters. `options` is what
 * CRM V2 has recorded; without it (`many` off) only the filters the dashboard always had are offered, one at a time.
 */
export function FilterCard({ filters, options, many, loading }: { filters: CrmV2Filters; options: CrmFilterOptions; many: boolean; loading: boolean }) {
  const { state, names } = filters;
  const [more, setMore] = useState(false);
  const chosen = useRef<HTMLButtonElement>(null);
  useEffect(() => { chosen.current?.scrollIntoView?.({ block: "nearest", inline: "center" }); }, [state.period]);
  const months = useMemo(() => crmMonthChoices(indiaToday()), []);
  const years = [...new Set(months.map((month) => month.slice(0, 4)))];
  const month = state.period === "custom" ? [...years, ...months].find((value) => { const range = crmMonthRange(value); return range?.from === state.from && range.to === state.to; }) ?? "" : "";
  const label = (list: CrmFilterList, value: string) => options[list]?.find((option) => option.value === value)?.label ?? names[`${list}:${value}`] ?? "Chosen";
  const chips: { key: string; text: string; clear: () => void }[] = [];
  if (state.period === "custom" && state.from && state.to) chips.push({ key: "period", text: month ? monthName(month) : state.from === state.to ? formatDate(state.from) : `${formatDate(state.from)} – ${formatDate(state.to)}`, clear: () => filters.setPeriod("this_month") });
  for (const list of CRM_FILTER_LISTS) for (const value of state.lists[list] ?? []) chips.push({
    key: `${list}:${value}`, text: `${CRM_FILTER_LIST_LABELS[list]}: ${label(list, value)}`, clear: () => filters.setList(list, (state.lists[list] ?? []).filter((item) => item !== value)),
  });
  for (const choice of Object.keys(CRM_FILTER_CHOICES) as CrmFilterChoice[]) {
    const value = state.choices[choice];
    if (value) chips.push({ key: choice, text: (CRM_FILTER_CHOICES[choice].options as Readonly<Record<string, string>>)[value] ?? value, clear: () => filters.setChoice(choice, "") });
  }
  const moreCount = MORE_LISTS.filter((list) => state.lists[list]?.length).length + Object.values(state.choices).filter(Boolean).length;
  const picker = (list: CrmFilterList) => (
    <Picker key={list} label={CRM_FILTER_LIST_LABELS[list]} many={many} options={options[list] ?? []} selected={state.lists[list] ?? []}
      nameOf={(value) => label(list, value)} onChange={(values) => { filters.remember(list, (options[list] ?? []).filter((option) => values.includes(option.value))); filters.setList(list, values); }} />
  );
  return (
    <section aria-label="Filters" className="relative z-20 space-y-3 ds-card p-3 sm:p-4">
      <div aria-label="Period" className="scroll-x no-scrollbar -mx-1 flex gap-1.5 px-1" role="group">
        {QUICK_PERIODS.map((value) => (
          <button aria-pressed={state.period === value} className={cn(
            "min-h-10 shrink-0 rounded-xl border px-3.5 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none",
            state.period === value ? "border-task-text bg-task-text text-task-bg" : "border-task-border text-task-text hover:border-gold/45",
          )} key={value} onClick={() => filters.setPeriod(value)} ref={state.period === value ? chosen : undefined} type="button">{CRM_DASHBOARD_PERIOD_LABELS[value]}</button>
        ))}
      </div>
      {state.period === "custom" ? (
        <div className="grid grid-cols-2 gap-2 sm:max-w-md sm:gap-3">
          <Choice label="From"><input className="field" onChange={(event) => filters.setRange(event.target.value, state.to)} type="date" value={state.from} /></Choice>
          <Choice label="To"><input className="field" min={state.from || undefined} onChange={(event) => filters.setRange(state.from, event.target.value)} type="date" value={state.to} /></Choice>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Choice label="Month / year">
          <select className="field" onChange={(event) => { const range = crmMonthRange(event.target.value); if (range) filters.setRange(range.from, range.to); else filters.setPeriod("this_month"); }} value={month}>
            <option value="">Any month</option>
            <optgroup label="Year">{years.map((value) => <option key={value} value={value}>{monthName(value)}</option>)}</optgroup>
            <optgroup label="Month">{months.map((value) => <option key={value} value={value}>{monthName(value)}</option>)}</optgroup>
          </select>
        </Choice>
        {MAIN_LISTS.map(picker)}
      </div>
      {many ? (
        <button aria-expanded={more} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-task-border px-3.5 text-sm font-semibold text-task-text hover:border-gold/45" onClick={() => setMore((value) => !value)} type="button">
          <SlidersHorizontal aria-hidden className="size-4" />{more ? "Fewer filters" : "More filters"}{moreCount ? <span className="rounded-full bg-gold/20 px-2 text-xs tabular-nums">{moreCount}</span> : null}
        </button>
      ) : loading ? null : <p className="text-xs text-task-text-muted">City, source and the other marketing filters appear after the database update 0565.</p>}
      {many && more ? (
        <div className="grid grid-cols-2 gap-2 border-t border-task-border pt-3 sm:gap-3 lg:grid-cols-4">
          {MORE_LISTS.map(picker)}
          {(Object.keys(CRM_FILTER_CHOICES) as CrmFilterChoice[]).map((choice) => (
            <Choice key={choice} label={CRM_FILTER_CHOICES[choice].label}>
              <select className="field" onChange={(event) => filters.setChoice(choice, event.target.value)} value={state.choices[choice] ?? ""}>
                <option value="">All</option>
                {Object.entries(CRM_FILTER_CHOICES[choice].options).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select>
            </Choice>
          ))}
        </div>
      ) : null}
      {chips.length ? (
        <ul aria-label="Active filters" className="flex flex-wrap items-center gap-1.5">
          {chips.map((chip) => (
            <li key={chip.key}><button aria-label={`Remove ${chip.text}`} className="flex min-h-9 items-center gap-1.5 rounded-full bg-gold/15 px-3 text-left text-xs font-semibold text-task-text hover:bg-gold/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold sm:min-h-8" onClick={chip.clear} type="button">{chip.text}<X aria-hidden className="size-3.5 shrink-0" /></button></li>
          ))}
          <li><button className="min-h-9 px-2 text-xs font-semibold text-gold-secondary hover:underline sm:min-h-8" onClick={filters.clear} type="button">Clear all</button></li>
        </ul>
      ) : null}
    </section>
  );
}

function Choice({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1 block truncate text-xs font-semibold text-task-text">{label}</span>{children}</label>;
}

/** A list to choose from, several at once when `many`: a button with what is chosen, and the choices with a search under it. */
function Picker({ label, options, selected, many, nameOf, onChange }: {
  label: string; options: readonly CrmFilterOption[]; selected: readonly string[]; many: boolean; nameOf: (value: string) => string; onChange: (values: readonly string[]) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  // Opens towards the middle of the screen, so a list in the right-hand column stays on a phone's screen.
  const [fromRight, setFromRight] = useState(false);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const wanted = text.trim().toLowerCase();
  const shown = options.filter((option) => !wanted || option.label.toLowerCase().includes(wanted));
  const toggle = (value: string) => {
    if (!many) { onChange(selected[0] === value ? [] : [value]); setOpen(false); return; }
    onChange(selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]);
  };
  return (
    <div className="relative min-w-0" onKeyDown={(event) => { if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); } }} ref={root}>
      <span className="mb-1 block truncate text-xs font-semibold text-task-text" id={`${id}-label`}>{label}</span>
      <button aria-controls={open ? `${id}-list` : undefined} aria-expanded={open} aria-labelledby={`${id}-label ${id}-value`} className="field flex items-center justify-between gap-2 text-left" onClick={() => { const box = root.current?.getBoundingClientRect(); setFromRight(!!box && box.left + box.width / 2 > window.innerWidth / 2); setOpen((value) => !value); }} type="button">
        <span className={cn("min-w-0 truncate", !selected.length && "text-task-text-muted")} id={`${id}-value`}>{selected.length === 0 ? "All" : selected.length === 1 ? nameOf(selected[0]!) : `${selected.length} chosen`}</span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {open ? (
        <div aria-label={label} className={cn("absolute z-30 mt-1 w-64 min-w-full max-w-[calc(100vw-3rem)] rounded-xl border border-task-border bg-task-bg p-2 shadow-lg", fromRight ? "right-0" : "left-0")} id={`${id}-list`} role="group">
          {options.length > 8 ? <input aria-label={`Find in ${label}`} autoFocus className="field mb-2" onChange={(event) => setText(event.target.value)} placeholder="Find" value={text} /> : null}
          <ul className="max-h-64 overflow-y-auto overscroll-contain">
            {shown.map((option) => (
              <li key={option.value}>
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm hover:bg-task-muted sm:min-h-9">
                  <input checked={selected.includes(option.value)} className="size-4 shrink-0 accent-gold" onChange={() => toggle(option.value)} type="checkbox" />
                  <span className="min-w-0 flex-1 break-words text-task-text">{option.label}</span>
                  <span className="shrink-0 text-xs tabular-nums text-task-text-muted">{option.count.toLocaleString("en-IN")}</span>
                </label>
              </li>
            ))}
            {!shown.length ? <li className="px-2 py-3 text-sm text-task-text-muted">{options.length ? "Nothing found." : "Nothing recorded yet."}</li> : null}
          </ul>
          <div className="mt-2 flex justify-between border-t border-task-border pt-2">
            <button className="min-h-9 px-2 text-sm font-semibold text-task-text-muted disabled:opacity-40" disabled={!selected.length} onClick={() => onChange([])} type="button">Clear</button>
            <button className="min-h-9 px-2 text-sm font-semibold text-gold-secondary" onClick={() => setOpen(false)} type="button">Done</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
