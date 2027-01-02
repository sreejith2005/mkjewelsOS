import { useState } from "react";
import { formatDuration, SCORE_BAND_LABEL, VISIT_LABEL, type ScoreBand } from "@jewelos/core";
import {
  SI_DOW_LABEL, SI_PRICE_BANDS, SI_PRIORITY_LABEL, SI_TIER_ACTION, siCategoryAdvice, siCategoryLabel, siChange, siCorrelationWord, siElementLabel, siFunnel, siHighlights, siHourLabel, siIsHighValue, siMoney, siPeak, siPriceBandLabel,
  siRank, siRate, siRateText, siRevenue, siStoreGaps, siTier, type SiAnalytics, type SiBranchRow, type SiBreakdown, type SiEmployeeRow, type SiPerson, type SiRankMetric,
} from "@jewelos/core/salesScore/analytics";
import { fetchChatPage } from "@jewelos/data";
import { Trophy } from "@/components/icons";
import { BarChart, Chip, Dot, HBars, Legend, LinkButton, Segmented, type Tone } from "@/components/kit";
import { cn } from "@/lib/utils";
import { averageScore, CountBar, FigureTable, Kpis, RateBar, ScaleBars, sentence, useAnalytics, type Column } from "./analyticsUi";
import { ComboChart, Donut, Scatter } from "./charts";
import { ChatRow } from "./ChatRow";
import { Delta } from "./HomeView";
import { siPath } from "./routes";
import { BAND_TONE, EmptyState, Panel, SkeletonRows } from "./ui";
import { useLoad } from "./useLoad";

const rateOf = (row: { known: number; converted: number }, min: number) => siRate(row.converted, row.known, min);
const priorRate = (row: SiPerson, min: number) => siRate(row.prior_converted, row.prior_known, min);
const round = (value: number | null) => (value === null ? "—" : Math.round(value));
const percent = (value: number) => `${Math.round(value)}%`;
/** Follow-up is a result too: conversion is the converted share of the chats whose end is known. */
const CONVERSION = "Converted chats out of those whose outcome is known.";
const REVENUE = "Converted chats × the average sale value in Settings. An estimate, not billing.";
const weekLabel = (key: string) => new Date(`${key}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const teamWeeks = (data: SiAnalytics) => data.by_week.filter((week) => week.branch_id === null);
const PRIORITY_TONE: Readonly<Record<keyof typeof SI_PRIORITY_LABEL, Tone>> = { top: "green", act: "rose", watch: "amber", keep: "slate" };
function TierChip({ tier }: { tier: ScoreBand | null }) { return tier ? <Chip tone={BAND_TONE[tier]}>{SCORE_BAND_LABEL[tier]}</Chip> : <span className="text-task-text-muted">Too few</span>; }

export function SalesPage() {
  const { data, drill } = useAnalytics(); const min = data.meta.min_sample;
  const { current: c, prior: p } = data; const rate = rateOf(c.outcome, min); const before = rateOf(p.outcome, min);
  const [show, setShow] = useState<"sessions" | "conversion" | "sales">("sessions"); const ticket = data.meta.ticket_inr;
  const weeks = teamWeeks(data); const { steps, leak } = siFunnel(c.funnel); const peak = siPeak(data.by_hour);
  const hours = data.by_hour.length ? Array.from({ length: Math.max(...data.by_hour.map((h) => h.hour)) - Math.min(...data.by_hour.map((h) => h.hour)) + 1 }, (_, i) => Math.min(...data.by_hour.map((h) => h.hour)) + i) : [];
  const days = SI_DOW_LABEL.map((label, index) => ({ label, value: data.by_dow.find((day) => day.dow === index + 1)?.sessions ?? 0 })); const busiest = days.reduce((best, day, index) => (day.value > (days[best]?.value ?? 0) ? index : best), 0);
  const revenue = siRevenue(c.outcome.converted, data.meta.ticket_inr);
  return <>
    <Kpis items={[
      { label: "Chats", value: c.sessions, change: siChange(c.sessions, p.sessions, "count"), better: "up" as const, drill: "sessions" },
      { label: "Conversion", value: siRateText(rate, c.outcome.known), change: siChange(rate, before, "points"), better: "up" as const, info: CONVERSION, drill: "outcome:converted" },
      { label: "Follow ups", value: c.outcome.follow_up, change: siChange(c.outcome.follow_up, p.outcome.follow_up, "count"), drill: "outcome:follow_up" },
      { label: "Interested, not sold", value: c.at_risk, change: siChange(c.at_risk, p.at_risk, "count"), better: "down" as const, info: "The customer showed interest but the chat ended as follow up or lost.", drill: "at_risk" },
      { label: "Average length", value: c.average_duration_ms === null ? "—" : formatDuration(c.average_duration_ms), change: siChange(c.average_duration_ms, p.average_duration_ms, "count") },
      ...(revenue === null ? [] : [{ label: "Est. sales", value: siMoney(revenue), change: siChange(revenue, siRevenue(p.outcome.converted, data.meta.ticket_inr), "count"), better: "up" as const, info: REVENUE }]),
    ]} />
    <ByDay />
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel action={<Segmented label="Show" onChange={setShow} options={[{ id: "sessions" as const, label: "Chats" }, { id: "conversion" as const, label: "Conversion" }, ...(ticket === null ? [] : [{ id: "sales" as const, label: "Est. sales" }])]} value={show} />} title="Week by week">
        {show === "sessions" ? <BarChart height={210} label="Chats a week" points={weeks.map((week) => ({ label: weekLabel(week.week), value: week.sessions }))} />
          : show === "sales" ? <ComboChart format={siMoney} label="Estimated sales a week" labels={weeks.map((week) => weekLabel(week.week))} lines={[{ name: "Estimated sales", values: weeks.map((week) => week.converted * (ticket ?? 0)), className: "stroke-gold" }]} />
          : <ComboChart domain={[0, 60]} format={percent} label="Conversion a week" labels={weeks.map((week) => weekLabel(week.week))} lines={[{ name: "Conversion", values: weeks.map((week) => siRate(week.converted, week.known, 1)), className: "stroke-gold" }]} />}
      </Panel>
      <Panel info="Each step counts the chats that reached it, out of those where the customer talked." title="Where customers drop off">
        <ul className="space-y-1">{steps.map((step) => <li key={step.key}><button className={cn("grid w-full grid-cols-[7.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-task-muted", leak?.key === step.key && "bg-tint-rose hover:bg-tint-rose")} onClick={() => drill({ title: step.label, metric: `funnel:${step.key}` })} type="button">
          <span className="text-sm font-semibold text-task-text">{step.label}</span><span aria-hidden className="h-5 rounded-lg bg-tint-slate"><span className="block h-5 rounded-lg bg-gold" style={{ width: `${step.share ?? 0}%` }} /></span><span className="text-right text-sm tabular-nums text-task-text"><b>{step.value}</b>{step.share === null ? "" : ` · ${step.share}%`}</span></button></li>)}</ul>
        {leak ? <p className="mt-2 text-sm text-task-text">Biggest leak: <b>{leak.dropped} chats</b> stop before “{leak.label.toLowerCase()}”.</p> : null}
      </Panel>
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Busy hours">{hours.length ? <><ComboChart bars={hours.map((hour) => data.by_hour.find((item) => item.hour === hour)?.sessions ?? 0)} height={180} label="Chats by hour" labels={hours.map(siHourLabel)} lines={[]} />
        {peak ? <p className="text-sm text-task-text">Busiest <b>{siHourLabel(peak.from)}–{siHourLabel(peak.to)}</b>, {peak.share}% of chats with {peak.employees} {peak.employees === 1 ? "person" : "people"} recording.</p> : null}</> : <p className="text-sm text-task-text-muted">No chats yet.</p>}</Panel>
      <Panel title="Busy days"><BarChart height={200} highlight={busiest} label="Chats by day of the week" points={days} /></Panel>
    </div>
      <Panel info="What customers asked for, as they said it." title={`Top products${data.product_count > data.products.length ? ` of ${data.product_count}` : ""}`}>{data.products.length ? <HBars onSelect={(text) => drill({ title: sentence(text), metric: `product:${text}` })} rows={data.products.slice(0, 8).map((item) => ({ key: item.text, label: sentence(item.text), value: item.sessions }))} /> : <p className="text-sm text-task-text-muted">None yet.</p>}</Panel>
  </>;
}

/** Every day of the period: the chats, and the day's average beside the period's. */
function ByDay() {
  const { data } = useAnalytics(); const [line, setLine] = useState<"score" | "duration">("score"); const c = data.current;
  const byDate = new Map(data.by_day.map((day) => [day.date, day])); const days: { label: string; day: SiAnalytics["by_day"][number] | undefined }[] = [];
  for (let at = Date.parse(`${data.meta.from}T00:00:00Z`); at <= Date.parse(`${data.meta.to}T00:00:00Z`); at += 86_400_000) { const key = new Date(at).toISOString().slice(0, 10); days.push({ label: weekLabel(key), day: byDate.get(key) }); }
  if (days.length < 2) return null;
  const minutes = (ms: number | null | undefined) => (ms == null ? null : Math.round(ms / 6000) / 10); const score = line === "score"; const average = score ? c.average_score : minutes(c.average_duration_ms);
  return <Panel action={<Segmented label="Line" onChange={setLine} options={[{ id: "score", label: "Score" }, { id: "duration", label: "Length" }]} value={line} />} info="Bars are chats a day. The line is the day's average; the dotted line is the average of the period." title="Day by day">
    <ComboChart bars={days.map(({ day }) => day?.sessions ?? 0)} domain={score ? [0, 100] : [0, 5]} format={score ? (value) => String(Math.round(value)) : (value) => `${Math.round(value * 10) / 10}m`} label="Chats a day" labels={days.map(({ label }) => label)}
      lines={[{ name: score ? "Score" : "Length", values: days.map(({ day }) => (score ? day?.average_score ?? null : minutes(day?.average_duration_ms))), className: "stroke-gold" },
        ...(average === null ? [] : [{ name: "Average", values: days.map(() => average), className: "stroke-task-text-muted", dashed: true }])]} />
  </Panel>;
}

function StoresTable() {
  const { data, focus } = useAnalytics(); const min = data.meta.min_sample; const ticket = data.meta.ticket_inr; const gaps = siStoreGaps(data.by_branch, ticket, min); const top = Math.max(...[...gaps.values()].map((gap) => gap.rate ?? 0), 1);
  const columns: Column<SiBranchRow>[] = [
    { label: "Store", cell: (row) => row.branch_name }, { label: "Chats", cell: (row) => row.sessions },
    { label: "Conversion", cell: (row) => <RateBar rate={rateOf(row, min)} scale={top} whole={row.known} /> }, { label: "Change", cell: (row) => <Delta better="up" change={siChange(rateOf(row, min), priorRate(row, min), "points")} /> },
    { label: "Score", cell: (row) => averageScore(row, min) },
    ...(ticket === null ? [] : [{ label: "Est. sales", cell: (row: SiBranchRow) => siMoney(row.converted * ticket) }]),
    { label: "Behind best", cell: (row: SiBranchRow) => { const gap = gaps.get(row.branch_id); return gap?.behind ? `${Math.round(gap.behind)}pts${gap.gap_inr === null ? "" : ` · ${siMoney(gap.gap_inr)}`}` : "—"; } }, { label: "Weakest area", left: true, cell: (row: SiBranchRow) => row.weakest ?? "—" },
    { label: "Priority", cell: (row) => { const priority = gaps.get(row.branch_id)?.priority; return priority ? <Chip tone={PRIORITY_TONE[priority]}>{SI_PRIORITY_LABEL[priority]}</Chip> : "—"; } },
  ];
  return <Panel info={`${CONVERSION} “Behind best” is the gap to the store that converts most${ticket === null ? "" : ", and what closing it would be worth at the average sale value"}.`} title="Stores"><FigureTable columns={columns} label="Stores" onRow={(row) => focus({ branch_ids: [row.branch_id], employee_ids: [] })} rowKey={(row) => row.branch_id} rows={[...data.by_branch].sort((a, b) => (rateOf(b, min) ?? -1) - (rateOf(a, min) ?? -1))} /></Panel>;
}
/** The lowest score first. */
function CoachTable({ title, limit }: { title: string; limit: number }) {
  const { data, focus } = useAnalytics(); const min = data.meta.min_sample; const [all, setAll] = useState(false);
  const byScore = (row: SiEmployeeRow) => (row.scored >= min ? row.average_score ?? 101 : 101);
  const rows = [...data.by_employee].sort((a, b) => byScore(a) - byScore(b) || b.sessions - a.sessions); const top = Math.max(...rows.map((row) => rateOf(row, min) ?? 0), 1);
  const store = (id: string | null) => data.meta.branches.find((branch) => branch.id === id)?.name ?? "";
  const columns: Column<SiEmployeeRow>[] = [
    { label: "Associate", cell: (row) => <span>{row.employee_name}<span className="block text-xs font-normal text-task-text-muted">{store(row.branch_id)}</span></span> }, { label: "Chats", cell: (row) => row.sessions }, { label: "Score", cell: (row) => averageScore(row, min) },
    { label: "Conversion", cell: (row) => <RateBar rate={rateOf(row, min)} scale={top} whole={row.known} /> },
    { label: "Weakest area", left: true, cell: (row: SiEmployeeRow) => row.focus ?? "—" }, { label: "Next step", left: true, cell: (row: SiEmployeeRow) => { const tier = siTier(row, min); return tier ? <Chip tone={BAND_TONE[tier]}>{SI_TIER_ACTION[tier]}</Chip> : "—"; } },
  ];
  return <Panel title={title}>{rows.length ? <FigureTable columns={columns} label={title} onRow={(row) => focus({ employee_ids: [row.employee_id] })} rowKey={(row) => row.employee_id} rows={all ? rows : rows.slice(0, limit)} /> : <p className="text-sm text-task-text-muted">No chats yet.</p>}
    {rows.length > limit ? <LinkButton onClick={() => setAll((value) => !value)}>{all ? "Show fewer" : `Show all ${rows.length}`}</LinkButton> : null}</Panel>;
}

const BAND_STROKE = { excellent: "stroke-tint-green-ink", good: "stroke-success", average: "stroke-warning", below: "stroke-danger" } as const;
const BAND_DOT = { excellent: "bg-tint-green-ink", good: "bg-success", average: "bg-warning", below: "bg-danger" } as const;
export function CoachingPage() {
  const { data, filters, drill, navigate } = useAnalytics(); const min = data.meta.min_sample; const { current: c, prior: p } = data;
  const people = data.by_employee; const tiers = people.map((row) => ({ row, tier: siTier(row, min) })).filter((item): item is { row: SiEmployeeRow; tier: ScoreBand } => item.tier !== null);
  const bands = (["excellent", "good", "average", "below"] as const).map((band) => { const rows = tiers.filter((item) => item.tier === band).map((item) => item.row); return { band, count: rows.length, rate: siRate(rows.reduce((sum, row) => sum + row.converted, 0), rows.reduce((sum, row) => sum + row.known, 0), min), known: rows.reduce((sum, row) => sum + row.known, 0) }; });
  const weakest = data.dimensions[0] ? data.dimensions.reduce((low, item) => (item.average < low.average ? item : low)) : null;
  const weeks = teamWeeks(data); const stores = data.by_branch.filter((row) => row.scored >= min && row.average_score !== null); const lowest = stores.length > 1 ? stores.reduce((low, row) => ((row.average_score ?? 0) < (low.average_score ?? 0) ? row : low)) : null;
  const scatter = people.flatMap((row) => { const rate = rateOf(row, min); return row.scored >= min && row.average_score !== null && rate !== null ? [{ key: row.employee_id, label: row.employee_name, x: row.average_score, y: rate }] : []; });
  const range = { date_from: filters.from, date_to: filters.to, ...(filters.branch_ids[0] ? { branch_id: filters.branch_ids[0] } : {}), ...(filters.employee_ids[0] ? { employee_id: filters.employee_ids[0] } : {}) };
  const chats = useLoad(async () => { const [good, flagged] = await Promise.all([fetchChatPage({ ...range, min_score: 65 }, 0, 3, "best"), fetchChatPage({ ...range, review: "flagged" }, 0, 3)]); return { good: good.rows, flagged: flagged.rows }; }, [JSON.stringify(range)]);
  return <>
    <Kpis items={[
      { label: "Average score", value: round(c.average_score), change: siChange(c.average_score, p.average_score, "points"), better: "up" as const, drill: "scored" },
      { label: "To review", value: c.unreviewed, sub: c.flagged ? `${c.flagged} flagged` : undefined, drill: "unreviewed" },
      { label: "Need coaching", value: tiers.filter((item) => item.tier === "below" || item.tier === "average").length, sub: `of ${tiers.length} scored`, info: `People whose average score is below 65, with at least ${min} scored chats.` },
      { label: "Weakest area", value: <span className="text-lg">{weakest?.label ?? "—"}</span>, sub: weakest ? `${weakest.average.toFixed(1)} out of 10` : undefined },
    ]} />
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel info={`By average score: excellent 80 and above, good 65, average 50. People with fewer than ${min} scored chats are left out.`} title="Associates by level">
        <div className="flex flex-wrap items-center gap-6"><Donut label={bands.map((item) => `${SCORE_BAND_LABEL[item.band]} ${item.count}`).join(", ")} parts={bands.map((item) => ({ value: item.count, className: BAND_STROKE[item.band] }))}><span className="block text-2xl font-extrabold tabular-nums text-task-text">{tiers.length}</span><span className="text-xs text-task-text-muted">people</span></Donut>
          <ul className="min-w-[12rem] flex-1 space-y-2 text-sm">{bands.map((item) => <li className="flex items-center gap-2" key={item.band}><Dot className={BAND_DOT[item.band]} /><span className="flex-1 text-task-text">{SCORE_BAND_LABEL[item.band]}</span><b className="tabular-nums text-task-text">{item.count}</b><span className="w-24 text-right tabular-nums text-task-text-muted">{item.known ? `${siRateText(item.rate, item.known)} sold` : ""}</span></li>)}</ul></div>
      </Panel>
      <Panel info="One dot a person with enough chats. A link between score and sales is not proof that one causes the other." title="Does a better score sell more?">{scatter.length > 1 ? <><Scatter points={scatter} /><p className="mt-2 text-sm text-task-text">Link across {data.correlation.n} chats: <b>{siCorrelationWord(data.correlation.r, data.correlation.n, min)}</b></p></> : <p className="text-sm text-task-text-muted">Needs two people with {min} or more chats.</p>}</Panel>
    </div>
    <CoachTable limit={10} title="Who to coach" />
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel action={<Legend items={[{ label: "Everyone", className: "bg-gold" }, ...(lowest ? [{ label: lowest.branch_name, className: "bg-danger" }] : [])]} />} title="Score week by week"><ComboChart domain={[0, 100]} format={(value) => String(Math.round(value))} label="Average score a week" labels={weeks.map((week) => weekLabel(week.week))}
        lines={[{ name: "Everyone", values: weeks.map((week) => week.average_score), className: "stroke-gold" }, ...(lowest ? [{ name: lowest.branch_name, values: weeks.map((week) => data.by_week.find((item) => item.week === week.week && item.branch_id === lowest.branch_id)?.average_score ?? null), className: "stroke-danger" }] : [])]} /></Panel>
      <Panel title="Score by area"><ScaleBars max={10} onSelect={(key) => drill({ title: data.dimensions.find((item) => item.key === key)?.label ?? key, metric: `dimension:${key}` })} rows={[...data.dimensions].sort((a, b) => a.average - b.average).map((item) => ({ key: item.key, label: item.label, value: item.average }))} /></Panel>
    </div>
    <div className="grid gap-4 lg:grid-cols-2">{([["Best chats to learn from", "good", ""], ["Flagged chats", "flagged", "?review=flagged"]] as const).map(([title, key, query]) => <Panel action={query ? <LinkButton onClick={() => navigate(siPath.conversations(query))}>See all</LinkButton> : null} key={key} title={title}>
      {!chats.data ? <SkeletonRows label="Loading chats" rows={2} /> : chats.data[key].length ? <ul>{chats.data[key].map((card) => <li key={card.id}><ChatRow card={card} onOpen={() => navigate(siPath.conversation(card.id))} showDate showPerson /></li>)}</ul> : <p className="text-sm text-task-text-muted">None in this period.</p>}</Panel>)}</div>
  </>;
}

const GROUPS = [{ id: "category", label: "Product type" }, { id: "element", label: "Metal and design" }, { id: "price_band", label: "Budget" }, { id: "visit", label: "Visit" }] as const;
type Group = (typeof GROUPS)[number]["id"];
export function CustomersPage() {
  const { data, drill } = useAnalytics(); const min = data.meta.min_sample; const [group, setGroup] = useState<Group>("category");
  const network = rateOf(data.current.outcome, min); const rows: { key: string; label: string; metric: string; row: SiBreakdown }[] = group === "category" ? data.categories.map((row) => ({ key: row.key, label: siCategoryLabel(row.key), metric: `category:${row.key}`, row }))
    : group === "element" ? data.elements.map((row) => ({ key: row.key, label: siElementLabel(row.key), metric: `element:${row.key}`, row }))
      : group === "price_band" ? SI_PRICE_BANDS.flatMap((key) => { const row = data.price_bands.find((item) => item.key === key); return row ? [{ key, label: siPriceBandLabel(key), metric: `price_band:${key}`, row }] : []; })
        : data.visits.map((row) => ({ key: `${row.kind}:${row.key}`, label: VISIT_LABEL[row.kind as keyof typeof VISIT_LABEL]?.[row.key] ?? row.key, metric: `${row.kind}:${row.key}`, row })); // An unknown kind simply has no label.
  const top = [...data.categories].sort((a, b) => b.sessions - a.sessions)[0]; const rated = data.categories.flatMap((row) => { const rate = rateOf(row, min); return rate === null ? [] : [{ row, rate }]; }).sort((a, b) => b.rate - a.rate)[0];
  const high = data.price_bands.filter((row) => siIsHighValue(row.key)).reduce((sum, row) => sum + row.sessions, 0); const returning = data.visits.find((row) => row.kind === "visit" && row.key === "returning"); const visits = data.visits.filter((row) => row.kind === "visit").reduce((sum, row) => sum + row.sessions, 0);
  const highlights = siHighlights(data); const TONE = { good: "bg-tint-green text-tint-green-ink", watch: "bg-tint-amber text-tint-amber-ink", act: "bg-tint-rose text-tint-rose-ink" } as const;
  const list = (title: string, items: readonly Readonly<{ text: string; sessions: number }>[], metric: string) => <Panel title={title}>{items.length ? <ol className="space-y-0.5">{items.slice(0, 6).map((item) => <li key={item.text}><button className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2 py-1 text-left text-sm text-task-text hover:bg-task-muted md:min-h-9" onClick={() => drill({ title: sentence(item.text), metric: `${metric}:${item.text}` })} type="button"><span>{sentence(item.text)}</span><b className="tabular-nums">{item.sessions}</b></button></li>)}</ol> : <p className="text-sm text-task-text-muted">None yet.</p>}</Panel>;
  return <>
    <Kpis items={[
      { label: "Most asked for", value: <span className="text-lg">{top ? siCategoryLabel(top.key) : "—"}</span>, sub: top ? `${top.sessions} chats` : undefined, ...(top ? { drill: `category:${top.key}` } : {}) },
      { label: "Converts best", value: <span className="text-lg">{rated ? siCategoryLabel(rated.row.key) : "—"}</span>, sub: rated ? `${Math.round(rated.rate)}% of ${rated.row.known}` : undefined, info: CONVERSION },
      { label: "Budget ₹1L and above", value: high, info: "Chats where the customer said a budget of one lakh or more." },
      { label: "Been here before", value: returning && visits ? `${Math.round((returning.sessions / visits) * 100)}%` : "—", sub: visits ? `of ${visits} who said` : undefined },
      { label: "Top objection", value: <span className="text-lg">{sentence(data.mentions.concerns[0]?.text ?? "—")}</span>, sub: data.mentions.concerns[0] ? `${data.mentions.concerns[0].sessions} chats` : undefined },
    ]} />
    {highlights.length ? <div className="grid gap-3 md:grid-cols-3">{highlights.map((item) => <div className={cn("rounded-2xl p-4", TONE[item.tone])} key={item.title}><p className="font-extrabold">{item.title}</p><p className="mt-0.5 text-sm">{item.text}</p></div>)}</div> : null}
    <Panel action={<Segmented label="Group by" onChange={setGroup} options={GROUPS} value={group} />} info={`${CONVERSION} Only what customers said; age, gender and other personal traits are never guessed.`} title="Demand and conversion">
      {rows.length ? <FigureTable columns={[
        { label: GROUPS.find((item) => item.id === group)?.label ?? "", cell: (item) => item.label }, { label: "Chats", cell: (item) => <CountBar top={Math.max(...rows.map((other) => other.row.sessions))} value={item.row.sessions} /> },
        { label: "Conversion", cell: (item) => <RateBar rate={rateOf(item.row, min)} whole={item.row.known} /> },
      ]} label="Demand and conversion" onRow={(item) => drill({ title: item.label, metric: item.metric })} rowKey={(item) => item.key} rows={rows} /> : <p className="text-sm text-task-text-muted">Nothing said yet.</p>}
    </Panel>
    {data.categories.length ? <Panel title="What to do by product"><ul className="divide-y divide-task-border">{data.categories.slice(0, 8).map((row) => { const advice = siCategoryAdvice(row, network, min); return <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3" key={row.key}><span className="w-36 font-bold text-task-text">{siCategoryLabel(row.key)}</span><span className="min-w-0 flex-[1_1_14rem] text-sm text-task-text-muted">{row.questions[0] ? `“${sentence(row.questions[0])}”` : `${row.sessions} chats`}</span><Chip className="max-w-full whitespace-normal" tone={advice.tone === "good" ? "green" : advice.tone === "act" ? "rose" : advice.tone === "watch" ? "amber" : "slate"}>{advice.text}</Chip></li>; })}</ul></Panel> : null}
    <div className="grid gap-4 lg:grid-cols-3">{list("Objections", data.mentions.concerns, "concern")}{list("Other stores named", data.mentions.competitors, "competitor")}{list("Questions asked most", data.mentions.questions, "question")}</div>
  </>;
}

const LINES = ["stroke-gold", "stroke-success", "stroke-danger", "stroke-warning", "stroke-task-text-muted"] as const;
const DOTS = ["bg-gold", "bg-success", "bg-danger", "bg-warning", "bg-task-text-muted"] as const;
export function LeadershipPage() {
  const { data } = useAnalytics(); const min = data.meta.min_sample; const ticket = data.meta.ticket_inr;
  const gaps = siStoreGaps(data.by_branch, ticket, min); const best = data.by_branch.find((row) => gaps.get(row.branch_id)?.priority === "top"); const recover = [...gaps.values()].reduce((sum, gap) => sum + (gap.gap_inr ?? 0), 0);
  const weeks = teamWeeks(data); const stores = [...data.by_branch].sort((a, b) => b.converted - a.converted).slice(0, 5); const perWeek = (branch: string, week: string) => (data.by_week.find((item) => item.branch_id === branch && item.week === week)?.converted ?? 0) * (ticket ?? 1);
  return <>
    <Kpis items={[
      ...(ticket === null ? [] : [{ label: "If all matched the best", value: recover ? siMoney(recover) : "—", info: "What the other stores would add at the best store's conversion and the average sale value. Something to aim for, not a forecast." }]),
      { label: "Best store", value: <span className="text-lg">{best?.branch_name ?? "—"}</span>, sub: best ? siRateText(rateOf(best, min), best.known) : undefined },
    ]} />
    <Panel action={<Legend items={stores.map((row, index) => ({ label: row.branch_name, className: DOTS[index] ?? "bg-gold" }))} />} {...(ticket === null ? {} : { info: REVENUE })} title={ticket === null ? "Converted chats a week" : "Estimated sales a week"}>
      <ComboChart format={ticket === null ? (value) => String(Math.round(value)) : siMoney} label="By store and week" labels={weeks.map((week) => weekLabel(week.week))} lines={stores.map((row, index) => ({ name: row.branch_name, values: weeks.map((week) => perWeek(row.branch_id, week.week)), className: LINES[index] ?? "stroke-gold" }))} />
    </Panel>
    <StoresTable />
  </>;
}

export function RankingsPage() {
  const { data, focus } = useAnalytics(); const min = data.meta.min_sample; const [metric, setMetric] = useState<SiRankMetric>("conversion");
  type Row = SiPerson & Readonly<{ id: string; name: string; store: string; weakest: string | null }>;
  const store = (id: string | null) => data.meta.branches.find((branch) => branch.id === id)?.name ?? "";
  const rows: Row[] = data.by_employee.map((row) => ({ ...row, id: row.employee_id, name: row.employee_name, store: store(row.branch_id), weakest: row.focus }));
  const ranked = siRank(rows, metric, min); const left = rows.length - ranked.length; const top = Math.max(...ranked.map((item) => item.value), 1);
  return <>
    <Segmented label="By" onChange={setMetric} options={[{ id: "conversion", label: "Conversion" }, { id: "score", label: "Score" }]} value={metric} />
    {ranked.length ? <>
      <div className="grid gap-3 sm:grid-cols-3">{ranked.slice(0, 3).map((item) => <button className="ds-card flex items-center gap-3 p-4 text-left hover:shadow-lift" key={item.row.id} onClick={() => focus({ employee_ids: [item.row.id] })} type="button"><span className={cn("grid size-11 shrink-0 place-items-center rounded-full text-lg font-extrabold", item.rank === 1 ? "bg-gold text-on-gold" : "bg-tint-slate text-tint-slate-ink")}>{item.rank === 1 ? <Trophy aria-label="First" className="size-5" weight="fill" /> : item.rank}</span><span className="min-w-0"><span className="block truncate font-extrabold text-task-text">{item.row.name}</span><span className="text-sm text-task-text-muted">{metric === "score" ? `Score ${Math.round(item.value)}` : `${Math.round(item.value)}% converted`} · {item.row.sessions} chats</span></span></button>)}</div>
      <Panel info={`Only those with at least ${min} ${metric === "score" ? "scored chats" : "chats whose outcome is known"} are ranked.`} title="Full ranking"><FigureTable columns={[
        { label: "Name", cell: (item) => <span><span className="mr-2 inline-block w-5 tabular-nums text-task-text-muted">{item.rank}</span>{item.row.name}{item.row.store ? <span className="ml-2 text-xs font-normal text-task-text-muted">{item.row.store}</span> : null}</span> },
        { label: metric === "score" ? "Score" : "Conversion", cell: (item) => metric === "score" ? averageScore(item.row, min) : <RateBar rate={item.value} scale={top} whole={item.row.known} /> },
        { label: metric === "score" ? "Conversion" : "Score", cell: (item) => metric === "score" ? siRateText(rateOf(item.row, min), item.row.known) : averageScore(item.row, min) }, { label: "Chats", cell: (item) => item.row.sessions },
        { label: "Change", cell: (item) => <Delta better="up" change={metric === "score" ? siChange(item.row.average_score, item.row.prior_scored >= min ? item.row.prior_average_score : null, "points") : siChange(rateOf(item.row, min), priorRate(item.row, min), "points")} /> },
        { label: "Level", cell: (item) => <TierChip tier={siTier(item.row, min)} /> }, { label: "Weakest area", left: true, cell: (item) => item.row.weakest ?? "—" },
      ]} label="Ranking" onRow={(item) => focus({ employee_ids: [item.row.id] })} rowKey={(item) => item.row.id} rows={ranked} />
        {left ? <p className="mt-2 text-[13px] text-task-text-muted">{left} not ranked yet: too few chats.</p> : null}</Panel></>
      : <EmptyState title="Too few chats to rank" />}
  </>;
}
