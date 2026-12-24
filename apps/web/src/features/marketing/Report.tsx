import { useState } from "react";
import { Plus } from "@/components/icons";
import { countedTwice, itemState, percent, type Activity, type Campaign, type Item, type MarketingStart, type Result } from "@jewelos/core/marketing";
import { Panel } from "@/features/customers/crmUi";
import { SIDES } from "./Campaigns";
import { OUTCOMES, ResultForm, ResultList, visitorsOf } from "./Item";
import { Mini, Rows, StatePill, Tile, day, longDay, num, promised, rupees, useMarket, type SheetData } from "./kit";

type Line = Readonly<{ id: string; activity: Activity; item: Item | null }>;
const linesOf = (activities: readonly Activity[]): readonly Line[] => activities.flatMap((activity): readonly Line[] => activity.items.length ? activity.items.map((item) => ({ id: item.id, activity, item })) : [{ id: activity.id, activity, item: null }]);
const agenciesOf = (campaign: Campaign) => {
  const groups = new Map<string | null, Item[]>();
  for (const activity of campaign.activities) groups.set(activity.agency_id, [...groups.get(activity.agency_id) ?? [], ...activity.items]);
  return [...groups].map(([id, items]) => ({ id: id ?? "own", agency: id, items: items.length, done: items.filter((item) => item.is_done).length, onTime: items.filter((item) => item.on_time).length, late: items.filter((item) => item.is_late).length, short: items.filter((item) => item.is_short).length }));
};
const resultName = (campaign: Campaign, row: Result) => campaign.activities.flatMap((activity) => [activity, ...activity.items]).find((item) => item.id === row.activity_id)?.name ?? "Whole campaign";

const received = (campaign: Campaign, item: Item | null): string => {
  if (!item) return "Plan not added yet";
  const visitors = visitorsOf(item, campaign.results);
  return [promised(item.outputs), visitors ? `Store visitors ${visitors}` : ""].filter(Boolean).join(" · ");
};

const GOAL_KEYS = ["enquiries", "visitors", "customers", "sales"] as const;
/** What came out of it, beside what was hoped for. "Not recorded" is said; it is never shown as zero. */
export function GoalList({ campaign }: { campaign: Campaign }) {
  const { start } = useMarket();
  const rows = OUTCOMES.filter(([key]) => (key !== "sales" || start.sees_money) && (campaign.recorded.includes(key) || (GOAL_KEYS as readonly string[]).includes(key)));
  const show = (key: (typeof OUTCOMES)[number][0], value: number | null) => key === "sales" ? rupees(value) : num(value);
  const twice = countedTwice(campaign.results);
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">{rows.map(([key, title]) => { const goal = key === "views" ? undefined : campaign.targets[key]; const known = campaign.recorded.includes(key); const share = goal && known ? percent(campaign[key] ?? 0, goal) : null; return (
        <div className="min-w-0" key={key}><dt className="text-[13px] text-task-text-muted">{title.replace(" (₹)", "")}</dt><dd className={known ? "text-lg font-extrabold tabular-nums" : "text-sm font-semibold text-task-text-muted"}>{known ? show(key, campaign[key]) : "Not recorded"}</dd>{goal !== undefined ? <dd className="text-[13px] text-task-text-muted">Goal {show(key, goal)}{share === null ? "" : (campaign[key] ?? 0) >= goal ? ", reached" : `, ${share}%`}</dd> : null}</div>); })}</dl>
      {twice.length ? <p className="mt-2 text-[13px] text-tint-amber-ink">{OUTCOMES.filter(([key]) => twice.includes(key)).map(([, title]) => title.replace(" (₹)", "")).join(", ")}: entered for the whole campaign and for single activities. They are added together, so enter each person or sale only once.</p> : null}
    </>
  );
}

/** The whole campaign on one page: what was promised, what was done, and what came out of it. */
export function CampaignReport({ campaign }: { campaign: Campaign }) {
  const { agency, person, store } = useMarket();
  const [form, setForm] = useState<Result | "new" | null>(null);
  const onTime = percent(campaign.on_time, campaign.done);
  const over = campaign.budget !== null && campaign.spent !== null && campaign.budget > 0 && campaign.spent > campaign.budget;
  return (
    <div className="space-y-6">
      {campaign.closed ? null : <p className="text-sm font-semibold">So far. The campaign is not closed yet.</p>}
      <header data-print className="hidden border-b-2 border-gold pb-3"><h2 className="text-xl font-extrabold tracking-[-0.02em]">{campaign.name}</h2><p className="text-sm text-task-text-muted">{longDay(campaign.start)} to {longDay(campaign.end)} · {campaign.branch_ids.length ? campaign.branch_ids.map(store).join(", ") : "All stores"} · {person(campaign.owner_id)}</p>{campaign.objective ? <p className="mt-1.5 text-sm">{campaign.objective}</p> : null}{campaign.offer ? <p className="mt-1.5 whitespace-pre-line text-sm">{campaign.offer}</p> : null}</header>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Tile label="Delivered" value={campaign.items ? `${campaign.done} of ${campaign.items}` : "—"} />
        <Tile label="Done on time" value={onTime === null ? "—" : `${onTime}%`} />
        <Tile danger={campaign.late > 0} label="Late now" value={campaign.late} />
        <Tile danger={campaign.short > 0} label="Less than promised" value={campaign.short} />
        {campaign.spent !== null ? <><Tile danger={over} label="Spent" value={rupees(campaign.spent)} /><Tile label="Budget" value={rupees(campaign.budget)} /></> : null}
      </div>
      <Panel title="What it brought"><GoalList campaign={campaign} />{campaign.no_results_reason ? <p className="mt-2 text-sm">No results: {campaign.no_results_reason}</p> : null}</Panel>
      {campaign.close_note ? <Panel title="When it was closed"><p className="whitespace-pre-line text-sm">{campaign.close_note}</p></Panel> : null}
      {SIDES.map(([side, title]) => { const lines = linesOf(campaign.activities.filter((activity) => activity.side === side)); return lines.length ? (
        <Panel key={side} title={title}><Rows columns={[
          { title: "What", show: (line: Line) => line.item ? <>{line.item.name}<span className="block text-xs font-normal text-task-text-muted">{line.activity.name}</span></> : line.activity.name },
          { title: "Agency", show: (line) => line.activity.agency_id ? agency(line.activity.agency_id) : "Our own team" },
          { title: "Received", show: (line) => received(campaign, line.item) || "—" },
          { title: "By", show: (line) => <span className="whitespace-nowrap">{day(line.item?.due_on ?? line.activity.due_on)}</span> },
          { title: "Done on", show: (line) => line.item?.done_on ? <span className="whitespace-nowrap">{day(line.item.done_on)}</span> : "—" },
          { title: "Status", show: (line) => line.item ? <><StatePill state={itemState(line.item)} />{line.item.is_short && line.item.done_note ? <span className="block text-xs text-task-text-muted">{line.item.done_note}</span> : null}</> : "—" },
        ]} rows={lines} /></Panel>) : null; })}
      {campaign.activities.length ? <Panel title="Agencies"><Rows columns={[{ title: "Agency", show: (row) => row.agency ? agency(row.agency) : "Our own team" }, { title: "Promised", right: true, show: (row) => row.items }, { title: "Done", right: true, show: (row) => row.done }, { title: "On time", right: true, show: (row) => row.onTime }, { title: "Late now", right: true, show: (row) => row.late }, { title: "Less than promised", right: true, show: (row) => row.short }]} rows={agenciesOf(campaign)} /></Panel> : null}
      <Panel action={campaign.can_plan ? <span data-screen><Mini onClick={() => setForm("new")}><Plus className="size-4" />Add result</Mini></span> : null} title="Results as entered">
        {campaign.results.length ? <div className="space-y-3">{[...new Set(campaign.results.map((row) => row.activity_id))].map((id) => { const rows = campaign.results.filter((row) => row.activity_id === id); return <section key={id ?? "all"}><h3 className="text-sm font-semibold">{resultName(campaign, rows[0]!)}</h3><ResultList onOpen={setForm} rows={rows} /></section>; })}</div> : <p className="text-sm text-task-text-muted">Not recorded yet.</p>}
      </Panel>
      {form ? <ResultForm activityId={form === "new" ? null : form.activity_id} campaignId={campaign.id} onClose={() => setForm(null)} row={form === "new" ? null : form} /> : null}
    </div>
  );
}

export function reportSheets(campaign: Campaign, start: MarketingStart): readonly SheetData[] {
  const name = (list: MarketingStart["people"], id: string | null) => list.find((item) => item.id === id)?.name ?? "";
  return [
    { name: "Work", head: ["Online or offline", "Activity", "What", "Agency", "Person", "Store", "Place", "Received", "Finish by", "Done on", "Status", "Note", ...(start.sees_money ? ["Fee"] : [])], rows: SIDES.flatMap(([side]) => linesOf(campaign.activities.filter((activity) => activity.side === side)).map(({ activity, item }) => [side === "online" ? "Online" : "Offline", activity.name, item?.name ?? "", name(start.agencies, activity.agency_id), name(start.people, item?.owner_id ?? activity.owner_id), name(start.branches, item?.branch_id ?? null), item?.place ?? "", received(campaign, item), item?.due_on ?? activity.due_on, item?.done_on ?? "", item ? itemState(item).text : "", item?.done_note ?? item?.problem ?? "", ...(start.sees_money ? [item?.fee ?? null] : [])])) },
    { name: "Summary", head: ["", "Result", "Goal"], rows: [["Goal", campaign.objective ?? "", ""], ["State", campaign.closed ? "Closed" : "Not closed yet", ""], ["Delivered", campaign.done, campaign.items], ...OUTCOMES.filter(([key]) => key !== "sales" || start.sees_money).map(([key, title]) => [title, campaign.recorded.includes(key) ? campaign[key] : "Not recorded", key === "views" ? "" : campaign.targets[key] ?? ""])] },
    { name: "Checklist", head: ["Activity", "Task", "Must be confirmed", "Person", "By", "Done on", "State", "Note"], rows: campaign.activities.flatMap((activity) => activity.steps.filter((step) => step.level !== "tip").map((step) => [activity.name, step.title, step.level === "must" ? "Yes" : "", name(start.people, step.owner_id), step.due_on ?? "", step.done_on ?? "", step.done ? "Done" : step.skipped ? "Not needed" : "Open", step.outcome_note ?? ""])) },
    { name: "Agencies", head: ["Agency", "Promised", "Done", "On time", "Late now", "Less than promised"], rows: agenciesOf(campaign).map((row) => [name(start.agencies, row.agency) || "Our own team", row.items, row.done, row.onTime, row.late, row.short]) },
    { name: "Results", head: ["Date", "For", ...OUTCOMES.filter(([key]) => key !== "sales" || start.sees_money).map(([, title]) => title), "Note"], rows: campaign.results.map((row) => [row.on, resultName(campaign, row), ...OUTCOMES.filter(([key]) => key !== "sales" || start.sees_money).map(([key]) => row.recorded.includes(key) ? row[key] : null), row.note ?? ""]) },
  ];
}
