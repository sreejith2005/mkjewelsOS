import { useEffect, useMemo, useState } from "react";
import { CHAT_OUTCOME_LABEL, chatFiltersFromQuery, chatFiltersToQuery, chatTitle, conversationStatus, formatDuration, groupByIstDay, istDateKey, visitLabel, type ChatFilters, type ConversationCard } from "@jewelos/core";
import { siAddDays } from "@jewelos/core/salesScore/analytics";
import { CHATS_PER_PAGE, fetchChatPage } from "@jewelos/data";
import { fetchSiOptions } from "@jewelos/data/recordingAnalytics";
import { ArrowRight, Lightbulb, Search } from "@/components/icons";
import { Avatar, Chip } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { Button } from "@/components/ui";
import { ChatRow } from "./ChatRow";
import { rememberChats, siPath } from "./routes";
import { EmptyState, ErrorState, OutcomeChip, Pager, PillSelect, ScorePill, SkeletonRows, StatStrip } from "./ui";
import { useLoad } from "./useLoad";

const SCORES = [{ value: "80-100", label: "80 and above" }, { value: "65-79.99", label: "65 to 80" }, { value: "50-64.99", label: "50 to 65" }, { value: "0-49.99", label: "Below 50" }] as const;
const LENGTHS = [{ value: "0-5", label: "Under 5 min" }, { value: "5-15", label: "5 to 15 min" }, { value: "15-30", label: "15 to 30 min" }, { value: "30-240", label: "Over 30 min" }] as const;
const DATES = [{ value: "0-0", label: "Today" }, { value: "1-1", label: "Yesterday" }, { value: "6-0", label: "Last 7 days" }, { value: "29-0", label: "Last 30 days" }] as const;
const STATES = [{ value: "review:waiting", label: "To review" }, { value: "review:flagged", label: "Flagged" }, { value: "stage:processing", label: "Being prepared" }, { value: "stage:needs_attention", label: "Needs attention" }] as const;
const range = (min: number | undefined, max: number | undefined, choices: readonly Readonly<{ value: string }>[]) => choices.find((item) => item.value === `${min}-${max}`)?.value ?? "";

/** Every chat the person may see, newest first, with a short look at the one chosen. */
export function ChatsView({ isReviewer, search, navigate }: { isReviewer: boolean; search: string; navigate: (path: string) => void }) {
  const filters = useMemo(() => chatFiltersFromQuery(search), [search]);
  const key = chatFiltersToQuery(filters);
  const [q, setQ] = useState(filters.q ?? "");
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const page = useLoad(() => fetchChatPage(filters, offset), [key, offset], 30_000);
  const options = useLoad(async () => (isReviewer ? await fetchSiOptions() : null), [isReviewer]);
  useEffect(() => { setOffset(0); }, [key]);
  const apply = (patch: { [K in keyof ChatFilters]?: ChatFilters[K] | undefined }) => {
    const next = Object.fromEntries(Object.entries({ ...filters, ...patch }).filter(([, value]) => value !== undefined && value !== "")) as ChatFilters; // Undefined entries removed.
    navigate(siPath.conversations(chatFiltersToQuery(next)));
  };
  // Search as you type, once the typing pauses.
  useEffect(() => { const value = q.trim(); if (value === (filters.q ?? "")) return; const timer = setTimeout(() => apply({ q: value || undefined }), 400); return () => clearTimeout(timer); /* eslint-disable-next-line react-hooks/exhaustive-deps -- only typing starts a search */ }, [q]);
  const data = page.data; const rows = data?.rows ?? [];
  useEffect(() => { rememberChats(rows.map((row) => row.id)); /* eslint-disable-next-line react-hooks/exhaustive-deps -- the page decides the order */ }, [data]);
  const chosen = rows.find((row) => row.id === picked) ?? rows[0] ?? null;
  const open = (card: ConversationCard) => navigate(siPath.conversation(card.id));
  // Beside the list there is room for a look first; on a phone a tap opens the chat.
  const select = (card: ConversationCard) => { if (window.matchMedia?.("(min-width: 1280px)").matches && chosen?.id !== card.id) setPicked(card.id); else open(card); };
  const today = istDateKey(new Date());
  const date = DATES.find((item) => { const [from, to] = item.value.split("-").map(Number); return filters.date_from === siAddDays(today, -from!) && filters.date_to === siAddDays(today, -to!); })?.value ?? ""; // Both parts are numbers above.
  const state = filters.review ? `review:${filters.review}` as const : filters.stage ? `stage:${filters.stage}` as const : "";
  const s = data?.summary;
  const people = (options.data?.employees ?? []).filter((person) => !filters.branch_id || person.branch_id === filters.branch_id);
  const outcome = (value: NonNullable<ChatFilters["outcome"]>) => ({ onClick: () => apply({ outcome: filters.outcome === value ? undefined : value }), selected: filters.outcome === value });
  return <div className="space-y-4">
    <PageTitle>Customer chats</PageTitle>
    {s ? <StatStrip items={[
      { label: "Chats", value: s.total }, { label: "Avg score", value: s.average_score === null ? "—" : Math.round(s.average_score) },
      { label: CHAT_OUTCOME_LABEL.converted, value: s.converted, dot: "bg-success", ...outcome("converted") }, { label: CHAT_OUTCOME_LABEL.follow_up, value: s.follow_up, dot: "bg-warning", ...outcome("follow_up") },
      { label: CHAT_OUTCOME_LABEL.lost, value: s.lost, dot: "bg-danger", ...outcome("lost") }, { label: "Not scored", value: s.not_scored },
      ...(data?.top ? [{ label: "Top associate", value: <span className="text-base">{data.top.name} · {Math.round(data.top.average)}</span> }] : []),
    ]} label="These chats" /> : null}
    <div className="space-y-2">
      <label className="relative block"><span className="sr-only">Search chats</span><Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-task-text-muted" />
        <input className="field pl-11" onChange={(event) => setQ(event.target.value)} placeholder="Name, product or topic" type="search" value={q} /></label>
      <div className="scroll-x no-scrollbar flex items-center gap-2">
        {people.length ? <PillSelect all="Associate" label="Associate" onChange={(value) => apply({ employee_id: value || undefined })} options={people.map(({ id, name }) => ({ value: id, label: name }))} value={filters.employee_id ?? ""} /> : null}
        {(options.data?.branches.length ?? 0) > 1 ? <PillSelect all="Store" label="Store" onChange={(value) => apply({ branch_id: value || undefined, employee_id: undefined })} options={options.data!.branches.map(({ id, name }) => ({ value: id, label: name }))} value={filters.branch_id ?? ""} /> : null}
        <PillSelect all="Any date" label="Date" onChange={(value) => { const [from, to] = value.split("-").map(Number); apply(value ? { date_from: siAddDays(today, -from!), date_to: siAddDays(today, -to!) } : { date_from: undefined, date_to: undefined }); }} options={DATES} value={date} />
        <PillSelect all="Score" label="Score" onChange={(value) => { const [min, max] = value.split("-").map(Number); apply({ min_score: value ? min : undefined, max_score: value ? max : undefined }); }} options={SCORES} value={range(filters.min_score, filters.max_score, SCORES) as (typeof SCORES)[number]["value"] | ""} />
        <PillSelect all="Length" label="Length" onChange={(value) => { const [min, max] = value.split("-").map(Number); apply({ min_minutes: value ? min : undefined, max_minutes: value ? max : undefined }); }} options={LENGTHS} value={range(filters.min_minutes, filters.max_minutes, LENGTHS) as (typeof LENGTHS)[number]["value"] | ""} />
        <PillSelect all="Status" label="Status" onChange={(value) => { const [kind, name] = value.split(":"); apply({ review: undefined, stage: undefined, ...(kind ? { [kind]: name } : {}) }); }} options={isReviewer ? STATES : STATES.slice(2)} value={state as (typeof STATES)[number]["value"] | ""} />
        {key ? <Button className="shrink-0" onClick={() => { setQ(""); navigate(siPath.conversations()); }} type="button" variant="ghost">Clear</Button> : null}
      </div>
    </div>
    {page.error && !data ? <ErrorState message={page.error} onRetry={page.reload} /> : !data ? <SkeletonRows label="Loading chats" rows={6} />
      : !rows.length ? <EmptyState title={key ? "No chats match" : "No chats yet"} />
      : <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="space-y-3">
          {groupByIstDay(rows).map((day) => { const due = day.items.filter((card) => card.outcome === "follow_up").length; return <section className="ds-card p-2" key={day.key}>
            <h2 className="flex items-center gap-2 px-2 pb-1 pt-1.5 text-sm font-extrabold text-task-text">{day.label}{due ? <Chip tone="amber">{due} follow up</Chip> : null}</h2>
            <ul>{day.items.map((card) => <li key={card.id}><ChatRow card={card} onOpen={() => select(card)} selected={chosen?.id === card.id} showPerson={isReviewer} /></li>)}</ul>
          </section>; })}
          <Pager busy={page.loading} limit={CHATS_PER_PAGE} offset={offset} onOffset={setOffset} total={s?.total ?? rows.length} />
        </div>
        {chosen ? <Preview card={chosen} onOpen={() => open(chosen)} /> : null}
      </div>}
  </div>;
}

function Preview({ card, onOpen }: { card: ConversationCard; onOpen: () => void }) {
  const a = card.analysis;
  const facts = [visitLabel("visit", a?.visit), visitLabel("buying_for", a?.buying_for), visitLabel("occasion", a?.occasion)].filter((value): value is string => value !== null);
  const line = (label: string, value: string | null | undefined) => value ? <div><dt className="text-xs font-semibold text-task-text-muted">{label}</dt><dd className="text-sm text-task-text">{value}</dd></div> : null;
  return <aside aria-label="Selected chat" className="ds-card sticky top-20 hidden space-y-4 p-5 xl:block">
    <div className="flex items-start justify-between gap-3"><h2 className="text-lg font-extrabold leading-6 tracking-[-0.02em] text-task-text">{chatTitle(card)}</h2><ScorePill managerScored={a?.manager_scored ?? false} score={a?.score ?? null} /></div>
    <div className="flex items-center gap-2.5"><Avatar name={card.employee_name} size={34} /><div className="min-w-0 flex-1"><p className="truncate text-sm font-bold text-task-text">{card.employee_name}</p><p className="truncate text-xs text-task-text-muted">{card.branch_name}{card.duration_ms ? ` · ${formatDuration(card.duration_ms)}` : ""}</p></div><OutcomeChip outcome={card.outcome} /></div>
    {a ? <dl className="space-y-3">
      {line("Customer", a.summary)}
      {facts.length ? <div className="flex flex-wrap gap-1.5">{facts.map((fact) => <Chip key={fact}>{fact}</Chip>)}</div> : null}
      {line("Asked for", a.products.join(", "))}{line("Not in stock", a.stock_gap)}{line("Why they left", a.blocker)}
    </dl> : <p className="text-sm text-task-text-muted">{conversationStatus(card).detail ?? "No review yet."}</p>}
    {a?.tip ? <p className="flex gap-2 rounded-xl bg-tint-gold p-3 text-sm text-tint-gold-ink"><Lightbulb aria-hidden className="mt-0.5 size-4 shrink-0" />{a.tip}</p> : null}
    <Button className="w-full" onClick={onOpen} type="button">View details<ArrowRight aria-hidden className="size-4" /></Button>
  </aside>;
}
