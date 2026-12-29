import type { ReactNode } from "react";
import { ChevronDown, ClipboardList, ExternalLink, MessageCircle, Package, Phone, ShoppingBag, Store, type LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { callPartsLabel, callSummary, type CustomerJourney } from "@jewelos/core";
import { calmName, calmText } from "@jewelos/core/plainWords";
import { routineLabel, type TimelineFact, type TimelineLine } from "@jewelos/core/timelineLine";
import type { CustomerTimelineEntry } from "./api";
import { Pill } from "./crmUi";
import { appointmentLabel, channelLabel, followUpLabel, formatDate, RESULT_LABEL } from "./format";

const ZONE = "Asia/Kolkata";
const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: ZONE, day: "numeric", month: "short", year: "numeric" });
const dayMonth = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: ZONE, day: "numeric", month: "short" });
/** The time of day in India; sheets that give only a day are stored at midnight, and then the weekday is shown instead. */
function timeOf(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString("en-IN", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hour12: false }) === "00:00"
    ? date.toLocaleDateString("en-IN", { timeZone: ZONE, weekday: "short" }) : date.toLocaleTimeString("en-IN", { timeZone: ZONE, hour: "numeric", minute: "2-digit" });
}

const TONE = {
  milestone: "bg-gold text-on-gold", good: "bg-tint-green text-tint-green-ink", bad: "bg-tint-rose text-tint-rose-ink", plain: "bg-tint-slate text-tint-slate-ink", quiet: "bg-task-muted text-task-text-muted",
} as const;

/**
 * One line of the timeline (owner, 2026-12-29): the day at the left, a mark for what kind it is, what happened in bold, then
 * the words, then who and where in small. Only milestones have a box. The whole line opens what lies under it.
 */
export function TimelineRow({ id, day, time, icon: Icon, tone, title, badge, children, meta, expanded, onToggle, under }: {
  id?: string; /** Left out when it is the same day as the line above. */ day?: string | null; time?: string | null; icon: LucideIcon; tone: keyof typeof TONE; title: string; badge?: ReactNode; children?: ReactNode; meta?: readonly string[];
  expanded?: boolean; onToggle?: () => void; under?: ReactNode;
}) {
  const quiet = tone === "quiet";
  return (
    <li className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-x-1.5 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:gap-x-3" id={id}>
      <div className={cn("text-right tabular-nums", tone === "milestone" ? "pt-3" : "pt-2")}>
        {day ? <span className="block text-sm font-bold leading-5 text-task-text">{day}</span> : null}
        {time ? <span className={cn("block whitespace-nowrap text-xs text-task-text-muted", !day && "leading-5")}>{time}</span> : null}
      </div>
      <div className={cn("min-w-0 rounded-xl", tone === "milestone" ? "border border-gold/40 bg-gold/5" : onToggle && "hover:bg-task-muted/60")}>
        <div className={cn("relative flex min-w-0 items-start gap-3 px-3", tone === "milestone" ? "py-3" : "py-2")}>
          <span aria-hidden className={cn("mt-px grid shrink-0 place-items-center rounded-full", quiet ? "mx-1 size-6" : "size-8", TONE[tone])}><Icon className={quiet ? "size-3.5" : "size-4"} /></span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {onToggle ? (
                // It covers the whole line, so any place on it opens the details; there is one stop for the keyboard.
                <button aria-expanded={expanded} className={cn("min-w-0 break-words text-left after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-gold", quiet ? "text-sm font-medium text-task-text-muted" : "text-[15px] font-bold leading-6 text-task-text")} onClick={onToggle} type="button">{title}</button>
              ) : <span className="min-w-0 break-words text-[15px] font-bold leading-6 text-task-text">{title}</span>}
              {badge}
            </p>
            {children}
            {meta?.length ? <p className="mt-0.5 break-words text-xs text-task-text-muted">{meta.join(" · ")}</p> : null}
          </div>
          {onToggle ? <ChevronDown aria-hidden className={cn("mt-1 size-4 shrink-0 text-task-text-muted transition-transform motion-reduce:transition-none", !expanded && "-rotate-90")} /> : null}
        </div>
        {expanded && under ? <div className="px-3 pb-3 sm:pl-14">{under}</div> : null}
      </div>
    </li>
  );
}
/** The words of a line. */
export const TimelineWords = ({ children, clamp }: { children: ReactNode; clamp?: boolean }) => <p className={cn("mt-0.5 max-w-[80ch] whitespace-pre-line break-words text-[15px] leading-6 text-task-text", clamp && "line-clamp-3")}>{children}</p>;

function iconOf(entry: CustomerTimelineEntry): LucideIcon {
  if (entry.kind === "purchase" || entry.purpose === "purchase") return ShoppingBag;
  if (entry.kind === "visit") return Store;
  if (entry.purpose === "order") return Package;
  if (entry.kind === "message") return MessageCircle;
  if (entry.kind === "call" || (!entry.kind && entry.channel === "call")) return Phone;
  return ClipboardList;
}
const ON_LINE: Readonly<Record<string, string>> = { not_bought_reasons: "Reason", product_requirement: "Asked for", categories_wanted: "Wants to see", feedback: "Feedback" };

/** How an entry was recorded: for whoever checks it, under the opened entry. */
function recordedAs(entry: CustomerTimelineEntry): readonly string[] {
  const form = entry.source === "app_fms" || entry.source === "app_form", stage = entry.fms?.stage ?? entry.fms_stage;
  return [
    form || entry.channel === "not_recorded" ? null : channelLabel(entry.channel), entry.fms?.name, entry.process_name, stage ? `Step: ${stage}` : null, entry.fms?.reference,
    form || entry.result === "neutral" ? null : RESULT_LABEL[entry.result], callPartsLabel(entry), callSummary(entry.call), entry.attended_by && entry.staff ? `Attended by ${entry.attended_by}` : null,
    entry.sheets && entry.sheets.length > 1 ? `In ${entry.sheets.length} sheets: ${entry.sheets.join(", ")}` : null,
  ].filter((item): item is string => Boolean(item));
}

export function TimelineEntry({ entry, line, day, onOpen, expanded, onToggle, details, facts = [] }: {
  entry: CustomerTimelineEntry; line: TimelineLine; day?: string | null; onOpen?: ((code: string) => void) | undefined; expanded: boolean; onToggle: () => void;
  /** The entry's whole record (0561), read when it is opened. */
  details: ReactNode;
  /** A visit's own answers; the ones that help to talk to the client stand on the line, the rest under it. */
  facts?: readonly TimelineFact[];
}) {
  const next = [...entry.follow_ups.filter((item) => item.status === "pending").map((item) => `${followUpLabel(item.kind)} on ${formatDate(item.due_at)}`),
    ...entry.appointments.filter((item) => item.status === "booked").map((item) => `${appointmentLabel(item.type)} on ${formatDate(item.scheduled_at)}`)];
  const known = [...line.products, ...facts.flatMap((fact) => ON_LINE[fact.key] ? [{ ...fact, label: ON_LINE[fact.key]!, value: calmText(fact.value) }] : []), ...(next.length ? [{ key: "next", label: "Next", value: next.join(", ") }] : [])];
  const bought = line.result ? /^bought/i.test(line.result) : false;
  return (
    <TimelineRow badge={line.result ? <Pill tone={bought ? "success" : "neutral"}>{line.result}</Pill> : null} day={day ?? null} expanded={expanded} icon={iconOf(entry)} id={`entry-${entry.interaction_code}`} meta={line.meta} onToggle={onToggle}
      time={entry.date_given === false ? null : timeOf(entry.occurred_at)} title={line.title} tone={line.tone}
      under={<div className="border-t border-task-border/70 pt-3">
        {details}
        <p className="mt-3 break-words text-xs text-task-text-muted">{onOpen ? (
          <button aria-label={`Open interaction ${entry.interaction_code}`} className="mr-2 inline-flex min-h-8 items-center gap-1 font-semibold text-gold-secondary hover:underline" onClick={() => onOpen(entry.interaction_code)} type="button"><ExternalLink aria-hidden className="size-3.5" />{entry.interaction_code}</button>
        ) : <span className="mr-2">{entry.interaction_code}</span>}{recordedAs(entry).join(" · ")}</p>
      </div>}>
      {line.said ? <TimelineWords clamp={!expanded}>{line.said}</TimelineWords> : null}
      {known.length ? <p className="mt-0.5 flex flex-wrap gap-x-4 text-sm text-task-text">{known.map((fact) => <span className="break-words" key={fact.key}><span className="text-task-text-muted">{fact.label}: </span>{fact.value}</span>)}</p> : null}
    </TimelineRow>
  );
}

/** Calls in a row about which nothing was written: one quiet line that opens them. */
export function RoutineRun({ entries, expanded, onToggle, children }: { entries: readonly CustomerTimelineEntry[]; expanded: boolean; onToggle: () => void; children: ReactNode }) {
  // One month at most: "26–27 Dec", the earlier day first whatever the order of the list.
  const [from, to] = [entries[0]!, entries.at(-1)!].map((entry) => entry.occurred_at).sort().map(dayMonth);
  const day = entries[0]!.date_given === false ? null : from === to ? from! : `${from!.split(" ")[0]}–${to!}`;
  const people = [...new Set(entries.flatMap((entry) => entry.staff ? [calmName(entry.staff)] : []))];
  return (
    <TimelineRow day={day} expanded={expanded} icon={Phone} meta={people.slice(0, 3)} onToggle={onToggle} title={routineLabel(entries)} tone="quiet"
      under={<ol className="-ml-3 space-y-1 border-t border-task-border/70 pt-2 sm:-ml-10">{children}</ol>} />
  );
}
export { dayMonth };

/** The whole history in a few facts (migration 0548), whatever the list below is filtered to. */
export function JourneySummary({ journey }: { journey: CustomerJourney }) {
  const facts: { label: string; value: string; hint?: string }[] = [
    { label: "First contact", value: journey.first_contact_at ? shortDay(journey.first_contact_at) : "None", ...(journey.first_source ? { hint: journey.first_source } : {}) },
    { label: "First visit", value: journey.first_visit_at ? shortDay(journey.first_visit_at) : "None", hint: `${journey.visits} visit${journey.visits === 1 ? "" : "s"}` },
    { label: "First purchase", value: journey.first_purchase_at ? shortDay(journey.first_purchase_at) : "None", hint: journey.last_purchase_at && journey.last_purchase_at !== journey.first_purchase_at ? `Last ${shortDay(journey.last_purchase_at)}` : `${journey.purchases} purchase${journey.purchases === 1 ? "" : "s"}` },
    { label: "Calls", value: journey.calls.toLocaleString("en-IN"), hint: `${journey.calls_reached} reached` },
    { label: "Last reached", value: journey.last_reached_at ? shortDay(journey.last_reached_at) : "Never" },
  ];
  return (
    <section aria-label="Journey" className="mb-3">
      <h3 className="mb-1 text-xs font-semibold text-task-text-muted">Journey</h3>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {facts.map((fact) => (
          <div className="rounded-lg border border-task-border bg-task-bg px-3 py-2" key={fact.label}>
            <dt className="text-xs text-task-text-muted">{fact.label}</dt>
            <dd className="text-sm font-semibold tabular-nums text-task-text">{fact.value}</dd>
            {fact.hint ? <dd className="truncate text-xs text-task-text-muted">{fact.hint}</dd> : null}
          </div>
        ))}
      </dl>
      {journey.undated ? <p className="mt-1 text-xs text-task-text-muted">{journey.undated} contact{journey.undated === 1 ? " has" : "s have"} no date in the sheet and {journey.undated === 1 ? "is" : "are"} not counted in the dates.</p> : null}
    </section>
  );
}
