import { useState, type ReactNode } from "react";
import { CalendarOff, ChevronDown, ClipboardList, ExternalLink, MessageCircle, Package, Phone, ShoppingBag, Store, type LucideIcon } from "@/components/icons";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { callPartsLabel, callSummary, customerActivityTier, type CustomerActivityTier, type CustomerJourney } from "@jewelos/core";
import type { CustomerTimelineEntry } from "./api";
import { appointmentLabel, channelLabel, followUpLabel, formatDate, RESULT_LABEL } from "./format";
import { PlainNote, plainLine } from "./PlainNote";

const ZONE = "Asia/Kolkata";
const KIND_LABEL: Record<string, string> = { purchase: "Purchase", visit: "Store visit", call: "Call", message: "Message", other: "Other" };
const PURPOSE_LABEL: Record<string, string> = {
  enquiry: "Enquiry", offer: "Offer", exhibition: "Exhibition", kit: "Keep in touch", birthday: "Birthday", anniversary: "Anniversary",
  follow_up: "Follow-up", not_bought: "Not bought", referral: "Referral", order: "Order", repair: "Repair", visit: "Visit", purchase: "Purchase", other: "",
};
const RESULT_TEXT: Record<CustomerTimelineEntry["result"], string> = {
  positive: "text-success", negative: "text-danger", not_connected: "text-task-text-muted", neutral: "text-task-text-muted",
};

/** The time of day in India; sheets that give only a day are stored at midnight, and then only the day is shown. */
function when(iso: string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("en-IN", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
  const day = `${date.toLocaleDateString("en-IN", { timeZone: ZONE, weekday: "short" })}, ${date.toLocaleDateString("en-IN", { timeZone: ZONE, day: "numeric", month: "short", year: "numeric" })}`;
  return time === "00:00" ? day : `${day}, ${date.toLocaleTimeString("en-IN", { timeZone: ZONE, hour: "numeric", minute: "2-digit" })}`;
}
const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: ZONE, day: "numeric", month: "short", year: "numeric" });

/** A form filled in JewelOS (Forms Library, a task or an FMS step): it has no channel of its own, so it goes by its form. */
const formKind = (entry: CustomerTimelineEntry) => entry.source === "app_fms" ? "FMS" : entry.source === "app_form" ? "Form" : null;
/** The FMS (or the form), its step and its reference: what a contact was part of. */
function processOf(entry: CustomerTimelineEntry): string | null {
  const stage = entry.fms?.stage ?? entry.fms_stage;
  return [entry.fms?.name ?? entry.process_name, stage ? `Step: ${stage}` : null, entry.fms?.reference].filter(Boolean).join(" · ") || null;
}

function iconOf(entry: CustomerTimelineEntry): LucideIcon {
  if (entry.kind === "purchase" || entry.purpose === "purchase") return ShoppingBag;
  if (entry.kind === "visit") return Store;
  if (entry.purpose === "order") return Package;
  if (entry.kind === "message") return MessageCircle;
  if (formKind(entry)) return ClipboardList;
  return Phone;
}

function titleOf(entry: CustomerTimelineEntry, tier: CustomerActivityTier): string {
  const purpose = PURPOSE_LABEL[entry.purpose] ?? titleCase(entry.purpose);
  if (tier === 1) return entry.kind === "purchase" || entry.purpose === "purchase" ? "Purchase" : entry.kind === "visit" ? "Store visit" : purpose || "Order";
  if (formKind(entry)) return entry.outcome ?? entry.fms?.name ?? entry.process_name ?? "JewelOS form";
  return entry.outcome ?? (purpose || (entry.successful ? "Reached" : "Not reached"));
}

/**
 * One contact on the Timeline. Milestones (purchases, visits, orders) stand
 * out; conversations that went somewhere are a normal row; tries that did
 * not reach the customer are one quiet line. Everything else about the
 * contact opens under it, and the interaction's own page holds the rest.
 */
export function TimelineEntry({ entry, onOpen, expanded: controlled, onToggle, details, facts = [] }: {
  // Without onOpen the code is shown as text: a CRM V2 customer's visits have no page of their own (migration 0535).
  entry: CustomerTimelineEntry; onOpen?: ((code: string) => void) | undefined; expanded?: boolean; onToggle?: () => void;
  /** CRM V2 (0561): the entry's whole record, shown in place of the short details when opened. */
  details?: ReactNode;
  /** Short facts shown without opening it (Client 360). */
  facts?: readonly Readonly<{ key: string; label: string; value: string }>[];
}) {
  const [own, setOwn] = useState(false);
  const expanded = controlled ?? own;
  const toggle = onToggle ?? (() => setOwn((value) => !value));
  const tier = customerActivityTier(entry);
  const Icon = iconOf(entry);
  const led = [...entry.follow_ups.map((item) => `${followUpLabel(item.kind)} on ${formatDate(item.due_at)}`), ...entry.appointments.map((item) => `${appointmentLabel(item.type)} on ${formatDate(item.scheduled_at)}`)];
  const who = [entry.staff ? `By ${entry.staff}` : null, entry.attended_by ? `Attended by ${entry.attended_by}` : null, entry.branch].filter(Boolean).join(" · ");
  const purpose = PURPOSE_LABEL[entry.purpose] ?? titleCase(entry.purpose);
  const form = formKind(entry);
  const kind = form ?? (entry.kind ? KIND_LABEL[entry.kind] : null);
  const title = titleOf(entry, tier);
  // A form says which FMS, step and form it was; its title is not said twice.
  const process = processOf(entry)?.split(" · ").filter((part) => part !== title).join(" · ") || null;
  const how = [form ? (entry.fms?.name && entry.process_name ? `Form: ${entry.process_name}` : null) : entry.channel === "not_recorded" && process ? null : channelLabel(entry.channel), process].filter(Boolean).join(" · ");
  const purchase = entry.kind === "purchase" || entry.purpose === "purchase";
  const named = (items: CustomerTimelineEntry["products"]) => items.map((item) => [item.category, item.code ? `Tag ${item.code}` : null].filter(Boolean).join(", ")).filter(Boolean).join("; ");
  const isBought = (interest: string) => interest === "bought" || (purchase && interest !== "ordered" && interest !== "seen");
  const products = [
    ["Bought", named(entry.products.filter((item) => isBought(item.interest)))],
    ["Ordered", named(entry.products.filter((item) => item.interest === "ordered"))],
    ["Looked at", named(entry.products.filter((item) => !isBought(item.interest) && item.interest !== "ordered"))],
  ].filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join(" · ");
  const undated = entry.date_given === false;
  const parts = callPartsLabel(entry);
  const date = undated ? <span className="inline-flex items-center gap-1"><CalendarOff aria-hidden className="h-3.5 w-3.5" />No date (sheet read {formatDate(entry.occurred_at)})</span> : when(entry.occurred_at);
  const source = entry.sheets && entry.sheets.length > 1 ? `In ${entry.sheets.length} sheets: ${entry.sheets.join(", ")}` : entry.source_label ? `From: ${entry.source_label}` : null;
  const hasMore = details !== undefined || Boolean(entry.notes || led.length || (products.length && tier !== 1) || parts || source || who);
  const detailsId = `timeline-${entry.interaction_id}`;
  return (
    <li className={cn("relative pl-8", tier === 3 ? "py-0.5" : "py-1")} id={`entry-${entry.interaction_code}`}>
      <span aria-hidden className={cn("absolute left-0 top-2.5 flex items-center justify-center rounded-full border",
        tier === 1 ? "h-6 w-6 border-gold bg-tint-gold text-tint-gold-ink" : tier === 2 ? "left-0.5 h-5 w-5 border-task-border bg-task-bg text-task-text" : "left-1 h-4 w-4 border-task-border bg-task-muted text-task-text-muted")}>
        <Icon className={tier === 3 ? "h-2.5 w-2.5" : "h-3 w-3"} />
      </span>
      <div className={cn("min-w-0 rounded-lg", tier === 1 ? "border border-gold/40 bg-gold/5 px-3 py-2" : tier === 2 ? "border border-task-border bg-task-bg px-3 py-2" : "px-1 py-1")}>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className={cn("min-w-0 truncate", tier === 1 ? "text-sm font-semibold text-task-text" : tier === 2 ? "text-sm font-medium text-task-text" : "text-[13px] text-task-text")}>
            {tier !== 1 && kind ? <span className="text-task-text-muted">{kind} · </span> : null}
            {title}{entry.non_contact_reason ? ` (${entry.non_contact_reason})` : ""}
            {tier !== 1 && purpose && entry.outcome && purpose !== kind ? <span className="font-normal text-task-text-muted"> · {purpose}</span> : null}
          </span>
          {form && entry.result === "neutral" ? null : <span className={cn("text-xs font-semibold", RESULT_TEXT[entry.result])}>{RESULT_LABEL[entry.result]}</span>}
          <span className="flex-1" />
          <span className="whitespace-nowrap text-xs text-task-text-muted">{date}</span>
        </div>
        {tier !== 3 ? (
          <p className="break-words text-xs text-task-text-muted">{[how, who].filter(Boolean).join(" · ")}</p>
        ) : null}
        {tier === 1 && products ? <p className="mt-0.5 text-[13px] text-task-text">{products}</p> : null}
        {facts.length && !expanded ? <p className="mt-0.5 text-[13px] text-task-text">{facts.map((fact, index) => <span key={fact.key}>{index ? " · " : ""}<span className="text-task-text-muted">{fact.label}:</span> {fact.value}</span>)}</p> : null}
        {tier === 1 && source && !expanded ? <p className="text-xs text-task-text-muted">{source}</p> : null}
        {(tier === 2 || facts.length) && entry.notes && !expanded ? <p className="mt-0.5 line-clamp-1 text-[13px] text-task-text">{plainLine(entry.notes)}</p> : null}
        {parts && !expanded ? <p className="mt-0.5 text-xs text-task-text-muted">{parts} · {callSummary(entry.call)}</p> : null}
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3">
          {hasMore ? (
            <button aria-controls={detailsId} aria-expanded={expanded} className="inline-flex min-h-11 items-center gap-1 text-xs font-semibold text-task-text-muted hover:text-task-text sm:min-h-8" onClick={toggle} type="button">
              <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 transition-transform motion-reduce:transition-none", !expanded && "-rotate-90")} />{details !== undefined ? expanded ? "Hide details" : "View details" : expanded ? "Less" : "More"}
            </button>
          ) : null}
          {onOpen ? (
            <button aria-label={`Open interaction ${entry.interaction_code}`} className="inline-flex min-h-8 items-center gap-1 text-xs font-semibold text-gold-secondary hover:underline" onClick={() => onOpen(entry.interaction_code)} type="button">
              <ExternalLink aria-hidden className="h-3.5 w-3.5" />{entry.interaction_code}
            </button>
          ) : <span className="inline-flex min-h-8 items-center text-xs text-task-text-muted">{entry.interaction_code}</span>}
        </div>
        {expanded && details !== undefined ? <div className="mb-1 border-t border-task-border/70 pt-2" id={detailsId}>{details}</div> : null}
        {expanded && details === undefined ? (
          <div className="mb-1 space-y-1 border-t border-task-border/70 pt-1.5 text-[13px]" id={detailsId}>
            {tier === 3 && who ? <p className="text-task-text-muted">{[how, who].filter(Boolean).join(" · ")}</p> : null}
            {tier !== 1 && products ? <p className="text-task-text">{products}</p> : null}
            {parts ? (
              <p className="text-task-text-muted">
                <span className="mr-2 rounded border border-task-border px-1.5 py-0.5 text-xs font-semibold text-task-text">{parts}</span>
                {callSummary(entry.call)}
              </p>
            ) : null}
            {entry.notes ? <PlainNote className="rounded-md bg-task-muted p-2 text-task-text" text={entry.notes} /> : null}
            {led.length ? <p className="text-task-text-muted">Led to: {led.join(", ")}</p> : null}
            {source ? <p className="text-xs text-task-text-muted">{source}</p> : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** The purchases, visits and orders among the loaded contacts; pressing one goes to it. */
export function Milestones({ entries, total }: { entries: readonly CustomerTimelineEntry[]; total: number }) {
  const milestones = entries.filter((entry) => entry.date_given !== false && customerActivityTier(entry) === 1);
  if (!milestones.length) return null;
  const jump = (code: string) => {
    const target = document.getElementById(`entry-${code}`);
    target?.scrollIntoView?.({ block: "center" });
    (target?.querySelector<HTMLElement>("button[aria-label^='Open interaction']") ?? target?.querySelector("button"))?.focus({ preventScroll: true });
  };
  return (
    <div className="mb-3 border-b border-task-border pb-2">
      <p className="text-xs text-task-text-muted">
        Milestones in the {entries.length.toLocaleString("en-IN")} contacts loaded{total > entries.length ? ` of ${total.toLocaleString("en-IN")}` : ""}
      </p>
      <ol aria-label="Milestones" className="scroll-x no-scrollbar mt-1 flex gap-1.5 pb-0.5">
        {milestones.slice(0, 24).map((entry) => {
          const Icon = iconOf(entry);
          return (
            <li className="shrink-0" key={entry.interaction_id}>
              <button className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-gold/40 bg-gold/5 px-2 text-xs font-medium text-task-text hover:border-gold sm:min-h-8" onClick={() => jump(entry.interaction_code)} type="button">
                <Icon aria-hidden className="h-3.5 w-3.5 text-gold-secondary" />{titleOf(entry, 1)} · {shortDay(entry.occurred_at)}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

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
