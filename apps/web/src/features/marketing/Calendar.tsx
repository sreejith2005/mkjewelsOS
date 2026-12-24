import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Megaphone } from "@/components/icons";
import { addDays, byNeed, campaignOptions, marketingCampaignPath, unitsText, workState, workTitle, type CampaignRow, type Side, type State, type Work } from "@jewelos/core/marketing";
import { readCampaigns, readWork } from "@jewelos/data/marketing/api";
import { CollapsibleFilters } from "@/components/CollapsibleFilters";
import { Button } from "@/components/ui";
import { CrmPageHeader, Drawer, EmptyState } from "@/features/customers/crmUi";
import { replaceUrl } from "@/lib/backStack";
import { cn } from "@/lib/utils";
import { AgencyFilter, Loaded, Mini, PersonPick, Pick, longDay, useLoad, useMarket } from "./kit";
import { StateIcon, WorkEditor, WorkList } from "./Work";

const weekday = (value: string) => (new Date(`${value}T00:00:00Z`).getUTCDay() + 6) % 7;
const moveMonth = (value: string, by: number) => new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 10);
const monthTitle = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
type Mark = Readonly<{ id: string; title: string; campaign: string }>;
type Day = Readonly<{ marks: readonly Mark[]; work: readonly Work[] }>;

/** The first, main and last day of each campaign. */
function marksOf(campaigns: readonly CampaignRow[]): readonly (readonly [string, Mark])[] {
  return campaigns.filter((row) => row.state !== "cancelled").flatMap((row) => [
    [row.start, { id: `${row.id}s`, title: row.start === row.end ? row.name : `${row.name} starts`, campaign: row.id }] as const,
    ...(row.key_date && row.key_date !== row.start && row.key_date !== row.end ? [[row.key_date, { id: `${row.id}k`, title: `${row.name}: main day`, campaign: row.id }] as const] : []),
    ...(row.end !== row.start ? [[row.end, { id: `${row.id}e`, title: `${row.name} ends`, campaign: row.id }] as const] : []),
  ]);
}
const LOOK: Readonly<Record<State["tone"], string>> = { muted: "border-task-border bg-task-muted text-task-text-muted", neutral: "border-task-text-muted bg-tint-slate text-tint-slate-ink", gold: "border-warning bg-tint-amber text-tint-amber-ink", warning: "border-warning bg-tint-amber text-tint-amber-ink", success: "border-success bg-tint-green text-tint-green-ink", danger: "border-danger bg-tint-rose text-tint-rose-ink" };

const FILTERS = ["campaign", "store", "person", "agency", "side", "state", "what"] as const;
type Filters = Readonly<Record<(typeof FILTERS)[number], string | null>>;
const STATES: readonly (readonly [string, string, (work: Work) => boolean])[] = [
  ["open", "Not done", (work) => !work.is_done], ["going", "Partly done", (work) => !work.is_done && work.started], ["late", "Late", (work) => work.is_late], ["stuck", "Blocked or waiting", (work) => !work.is_done && (work.has_problem || !!work.held)], ["done", "Done", (work) => work.is_done], ["short", "Less than promised", (work) => work.is_short],
];
const choice = (rows: readonly (readonly [string, string, ...unknown[]])[]) => rows.map(([id, name]) => ({ id, name, active: true }));

/** A month of campaigns and work, and the place to update it. On a phone it is a list of days. */
export function MarketingCalendar() {
  const { start, go, search, store } = useMarket();
  const asked = search.get("month");
  const [month, setMonth] = useState(asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? `${asked}-01` : `${start.today.slice(0, 7)}-01`);
  const [filters, setFilters] = useState<Filters>(() => Object.fromEntries(FILTERS.map((key) => [key, search.get(key)])) as Filters);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Work | null>(null);
  // The month and the filters stay in the address, so Back and a shared link show the same calendar.
  const keep = (nextMonth: string, next: Filters) => {
    setMonth(nextMonth); setFilters(next);
    const params = new URLSearchParams({ month: nextMonth.slice(0, 7) });
    for (const key of FILTERS) if (next[key]) params.set(key, next[key]!);
    replaceUrl(`/marketing/calendar?${params}`);
  };
  const from = addDays(month, -weekday(month));
  const last = addDays(moveMonth(month, 1), -1);
  const to = addDays(last, 6 - weekday(last));
  const campaigns = useLoad(() => readCampaigns("all", { from, to }), [from, to]);
  const work = useLoad(() => readWork({ from, to, done: true }), [from, to]);
  const days = useMemo(() => Array.from({ length: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 }, (_, index) => addDays(from, index)), [from, to]);
  const set = (key: keyof Filters) => (value: string | null) => keep(month, { ...filters, [key]: value });
  const active = FILTERS.filter((key) => filters[key]).length;
  const passes = (row: Work) => (!filters.campaign || row.campaign_id === filters.campaign) && (!filters.store || row.branch_id === filters.store) && (!filters.person || row.owner_id === filters.person) && (!filters.agency || row.agency_id === filters.agency) && (!filters.side || row.side === filters.side as Side)
    && (!filters.what || (filters.what === "item" ? row.what !== "step" : row.what === "step")) && (STATES.find(([id]) => id === filters.state)?.[2](row) ?? true);
  const chip = (row: Work) => { const state = workState(row); const units = row.units.length === 1 ? unitsText(row.units) : ""; return (
    <button aria-label={`${workTitle(row)}. ${state.text}${units ? `, ${units}` : ""}. ${row.campaign}`} className={cn("flex w-full min-w-0 items-center gap-1 rounded-md border-l-4 px-1.5 py-0.5 text-left text-xs hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", LOOK[state.tone])} key={row.id} onClick={() => setEditing(row)} title={`${workTitle(row)} · ${state.text}`} type="button">
      <StateIcon work={row} /><span className="min-w-0 flex-1 truncate font-semibold">{workTitle(row)}</span>{row.units.length === 1 && !row.is_done ? <span className="shrink-0 tabular-nums">{Number(row.units[0]!.done)}/{Number(row.units[0]!.qty)}</span> : null}
    </button>); };
  const mark = (entry: Mark, long = false) => <button className={cn("flex w-full min-w-0 items-center gap-1.5 rounded-md bg-hero px-1.5 text-left font-semibold text-hero-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", long ? "min-h-11 py-1.5 text-sm" : "py-0.5 text-xs")} key={entry.id} onClick={() => go(marketingCampaignPath(entry.campaign))} title={entry.title} type="button"><Megaphone aria-hidden className="size-3.5 shrink-0 text-hero-gold" /><span className={cn("min-w-0", !long && "truncate")}>{entry.title}</span></button>;
  return (
    <>
      <CrmPageHeader title="Calendar" />
      <div className="mb-3 flex flex-wrap items-center gap-2"><Button aria-label="Month before" className="size-11 p-0" onClick={() => keep(moveMonth(month, -1), filters)} variant="secondary"><ChevronLeft className="size-4" /></Button><h2 aria-live="polite" className="min-w-40 text-center text-base font-semibold">{monthTitle(month)}</h2><Button aria-label="Next month" className="size-11 p-0" onClick={() => keep(moveMonth(month, 1), filters)} variant="secondary"><ChevronRight className="size-4" /></Button>{month.slice(0, 7) === start.today.slice(0, 7) ? null : <Button onClick={() => keep(`${start.today.slice(0, 7)}-01`, filters)} variant="ghost">This month</Button>}</div>
      <Loaded state={campaigns}>{(rows) => <Loaded state={work}>{(list) => {
        const on = new Map<string, { marks: Mark[]; work: Work[] }>();
        const at = (date: string) => { const found = on.get(date) ?? { marks: [], work: [] }; on.set(date, found); return found; };
        for (const [date, entry] of marksOf(rows)) if (!filters.campaign || entry.campaign === filters.campaign) at(date).marks.push(entry);
        const shown = list.rows.filter(passes).sort(byNeed);
        for (const row of shown) if (row.due_on) at(row.due_on).work.push(row);
        const listed = days.filter((date) => date.startsWith(month.slice(0, 7)) && on.has(date));
        const names = campaignOptions(list.rows);
        const inMonth = shown.filter((row) => row.due_on?.startsWith(month.slice(0, 7)));
        const byCampaign = (entry: Day) => campaignOptions(entry.work).map(({ id, name }) => <section key={id}><h3 className="mb-0.5 mt-3 text-[13px] font-semibold text-task-text-muted">{name}</h3><WorkList inCampaign={false} onOpen={setEditing} rows={entry.work.filter((row) => row.campaign_id === id)} /></section>);
        return <>
          <div className="mb-3"><CollapsibleFilters id="marketing-calendar" summary={[`${inMonth.length} to deliver or do`, inMonth.filter((row) => row.is_done).length ? `${inMonth.filter((row) => row.is_done).length} done` : "", inMonth.filter((row) => row.is_late).length ? `${inMonth.filter((row) => row.is_late).length} late` : "", active ? `${active} ${active === 1 ? "filter" : "filters"}` : ""].filter(Boolean).join(" · ")}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Pick empty="All campaigns" label="Campaign" onChange={set("campaign")} options={names} value={filters.campaign} /><Pick empty="All stores" label="Store" onChange={set("store")} options={start.branches} value={filters.store} /><PersonPick empty="Everyone" label="Person" onChange={set("person")} value={filters.person} /><AgencyFilter onChange={set("agency")} value={filters.agency} /><Pick empty="Online and offline" label="Kind of marketing" onChange={set("side")} options={choice([["online", "Online"], ["offline", "Offline"]])} value={filters.side} /><Pick empty="Any" label="State" onChange={set("state")} options={choice(STATES)} value={filters.state} /><Pick empty="Deliveries and tasks" label="Work" onChange={set("what")} options={choice([["item", "Deliveries and plans"], ["step", "Tasks"]])} value={filters.what} /></div>
            {active ? <Mini onClick={() => keep(month, Object.fromEntries(FILTERS.map((key) => [key, null])) as Filters)}>Clear filters</Mini> : null}
          </CollapsibleFilters></div>
          <div className="hidden grid-cols-7 gap-px overflow-hidden rounded-xl border border-task-border bg-task-border md:grid">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((text) => <div className="bg-task-muted px-2 py-1 text-xs font-semibold text-task-text-muted" key={text}>{text}</div>)}
            {days.map((date) => { const entry = on.get(date); const all = (entry?.marks.length ?? 0) + (entry?.work.length ?? 0); const room = Math.max(0, 4 - (entry?.marks.length ?? 0)); return <div className={cn("min-h-28 min-w-0 space-y-1 bg-task-bg p-1.5", !date.startsWith(month.slice(0, 7)) && "opacity-50")} key={date}><button aria-label={`${longDay(date)}, ${all} entries`} className={cn("inline-grid min-h-6 min-w-6 place-items-center rounded-full px-1 text-xs tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", date === start.today && "bg-gold font-bold text-on-gold")} disabled={!all} onClick={() => setOpen(date)} type="button">{Number(date.slice(8))}</button>{entry?.marks.slice(0, 4).map((item) => mark(item))}{entry?.work.slice(0, room).map(chip)}{all > 4 ? <button className="min-h-6 text-xs font-semibold text-gold-secondary hover:underline" onClick={() => setOpen(date)} type="button">{all - Math.min(4, entry!.marks.length) - Math.min(room, entry!.work.length)} more</button> : null}</div>; })}</div>
          <ul className="space-y-4 md:hidden">{listed.map((date) => { const entry = on.get(date)!; return <li key={date}><h3 className={cn("mb-1.5 text-sm font-semibold", date === start.today && "text-gold-secondary")}>{date === start.today ? "Today" : longDay(date)}</h3><div className="ds-card px-3 py-1.5">{entry.marks.length ? <div className="space-y-1.5 py-1.5">{entry.marks.map((item) => mark(item, true))}</div> : null}<WorkList onOpen={setEditing} rows={entry.work} /></div></li>; })}</ul>
          {listed.length ? null : <div className="md:hidden"><EmptyState title={active ? "Nothing matches these filters" : "Nothing in this month"} /></div>}
          {open && on.get(open) ? <Drawer onClose={() => setOpen(null)} title={longDay(open)} width="lg"><div className="space-y-1.5 pb-4">{on.get(open)!.marks.map((item) => mark(item, true))}{byCampaign(on.get(open)!)}</div></Drawer> : null}
        </>;
      }}</Loaded>}</Loaded>
      {filters.store ? <p className="mt-3 text-[13px] text-task-text-muted">Only work that names {store(filters.store)}.</p> : null}
      {editing ? <WorkEditor key={editing.id} onClose={() => setEditing(null)} work={editing} /> : null}
    </>
  );
}
