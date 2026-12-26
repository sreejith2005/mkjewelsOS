import { useState } from "react";
import { CalendarClock, ChevronDown, Gift, MessageSquareText, UserPlus, UserRound, type LucideIcon } from "@/components/icons";
import { clientPersonaGroups, clientPersonaTags, type ClientPersona, type ClientPersonaEvent } from "@jewelos/core/clientPersona";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Pill } from "@/features/customers/crmUi";
import { JourneySummary } from "@/features/customers/CustomerTimeline";
import { appointmentLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { indiaToday } from "@/features/crm/CrmShared";
import { BriefList } from "./CrmV2ActivityDetail";

/** On a phone the details start folded, so the journey itself is not pushed far down. */
const startsOpen = () => typeof window.matchMedia !== "function" || window.matchMedia("(min-width: 640px)").matches;

/**
 * Who the client is, above their journey (owner request 2026-12-16): what the Client Database's 360 page
 * keeps about them and the habits their visits and calls show. Rules only, no AI; what nobody recorded is left out.
 */
export function ClientPersonaCard({ persona, journey = true }: { persona: ClientPersona; journey?: boolean }) {
  const [open, setOpen] = useState(startsOpen);
  const today = indiaToday();
  const tags = clientPersonaTags(persona, today);
  const groups = clientPersonaGroups(persona, today);
  return (
    <div className={journey ? "mb-4" : undefined}>
      {tags.length || groups.length ? (
        <section aria-label="Client persona" className={cn("rounded-2xl bg-task-muted px-4 py-3", journey && "mb-3")}>
          <div className="flex items-center gap-1.5">
            <h2 className="flex flex-1 items-center gap-1.5 text-base font-extrabold tracking-[-0.02em] text-task-text"><UserRound aria-hidden className="h-4 w-4 text-gold" />Client persona</h2>
            {groups.length ? (
              <button aria-controls="client-persona-details" aria-expanded={open} className="inline-flex min-h-11 items-center gap-1 text-xs font-semibold text-task-text-muted hover:text-task-text sm:min-h-8" onClick={() => setOpen((value) => !value)} type="button">
                <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />{open ? "Hide persona" : "Show persona"}
              </button>
            ) : null}
          </div>
          {tags.length ? (
            <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1.5">
              {tags.map((tag) => <li className="flex min-w-0 items-center gap-1.5 text-xs text-task-text-muted" key={tag.key}><Pill tone={tag.tone}>{tag.label}</Pill>{tag.why}</li>)}
            </ul>
          ) : null}
          {open && groups.length ? (
            <div className="mt-3 grid gap-x-8 gap-y-4 border-t border-task-border/70 pt-3 text-[13px] xl:grid-cols-2" id="client-persona-details">
              {groups.map((group) => (
                <section aria-label={group.title} key={group.key}>
                  <h3 className="mb-1 text-xs font-semibold text-task-text-muted">{group.title}</h3>
                  <BriefList label={group.title} rows={group.rows} />
                </section>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}
      {journey ? <JourneySummary journey={persona.journey} /> : null}
    </div>
  );
}

const EVENT: Readonly<Record<ClientPersonaEvent["type"], Readonly<{ icon: LucideIcon; label: string }>>> = {
  remark: { icon: MessageSquareText, label: "Remark" }, follow_up: { icon: CalendarClock, label: "Follow-up" }, appointment: { icon: CalendarClock, label: "Appointment" },
  referral: { icon: UserPlus, label: "Referral given" }, gift: { icon: Gift, label: "Gift certificate" },
};

/** A remark, follow-up, appointment, referral or gift that was not part of a contact, in its place in the journey. */
export function PersonaEventRow({ event }: { event: ClientPersonaEvent }) {
  const { icon: Icon, label } = EVENT[event.type];
  const planned = event.type === "follow_up" || event.type === "appointment";
  const title = event.type === "follow_up" && event.kind ? followUpLabel(event.kind) : event.type === "appointment" && event.kind ? appointmentLabel(event.kind) : label;
  const when = event.due_at ? (event.type === "appointment" ? formatDateTime(event.due_at) : formatDate(event.due_at)) : null;
  const line = [planned && when ? `${event.type === "appointment" ? "For" : "Due"} ${when}` : null, planned && event.state ? titleCase(event.state) : null,
    event.by ? event.type === "follow_up" ? `Assigned to ${event.by}` : `By ${event.by}` : null].filter(Boolean).join(" · ");
  return (
    <li className="relative py-1 pl-10">
      <span aria-hidden className="absolute left-0.5 top-2.5 grid size-7 place-items-center rounded-lg bg-tint-gold text-tint-gold-ink"><Icon size={16} weight="duotone" /></span>
      <div className="min-w-0 rounded-xl bg-task-muted px-3 py-2">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium text-task-text">{title}{event.type === "remark" && event.state === "important" ? <Pill tone="warning">Important</Pill> : null}</p>
        {event.text ? <p className="whitespace-pre-wrap break-words text-[13px] text-task-text">{event.text}</p> : null}
        {line ? <p className="text-xs text-task-text-muted">{line}</p> : null}
      </div>
    </li>
  );
}
