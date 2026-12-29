import { useState } from "react";
import { CalendarClock, ChevronDown, Gift, MessageSquareText, UserPlus, UserRound, type LucideIcon } from "@/components/icons";
import { clientPersonaGroups, clientPersonaTags, type ClientPersona, type ClientPersonaEvent } from "@jewelos/core/clientPersona";
import { calmName, calmText } from "@jewelos/core/plainWords";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Pill } from "@/features/customers/crmUi";
import { JourneySummary, TimelineRow, TimelineWords } from "@/features/customers/CustomerTimeline";
import { appointmentLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { indiaToday } from "@/features/crm/CrmShared";
import { BriefList } from "./CrmV2ActivityDetail";

/**
 * Who the client is, above their journey (owner request 2026-12-16): what the Client Database's 360 page
 * keeps about them and the habits their visits and calls show. Rules only, no AI; what nobody recorded is left out. Closed until pressed (2026-12-29): the summary
 * above already says the most of it, and the timeline is what was opened.
 */
export function ClientPersonaCard({ persona }: { persona: ClientPersona }) {
  const [open, setOpen] = useState(false);
  const today = indiaToday();
  const tags = clientPersonaTags(persona, today);
  const groups = clientPersonaGroups(persona, today);
  return (
        <section aria-label="Client persona" className="mb-4 rounded-2xl bg-task-muted px-4 py-2.5">
          <div className="flex items-center gap-1.5">
            <h2 className="flex flex-1 items-center gap-1.5 text-base font-extrabold tracking-[-0.02em] text-task-text"><UserRound aria-hidden className="h-4 w-4 text-gold" />Client persona</h2>
              <button aria-controls="client-persona-details" aria-expanded={open} className="inline-flex min-h-11 items-center gap-1 text-xs font-semibold text-task-text-muted hover:text-task-text sm:min-h-8" onClick={() => setOpen((value) => !value)} type="button">
                <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />{open ? "Hide persona" : "Show persona"}
              </button>
          </div>
          {tags.length ? (
            <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1.5">
              {tags.map((tag) => <li className="flex min-w-0 items-center gap-1.5 text-xs text-task-text-muted" key={tag.key}><Pill tone={tag.tone}>{tag.label}</Pill>{tag.why}</li>)}
            </ul>
          ) : null}
          {open ? (
            <div className="mt-3 border-t border-task-border/70 pt-3" id="client-persona-details">
              <JourneySummary journey={persona.journey} />
              <div className="grid gap-x-8 gap-y-4 text-[13px] xl:grid-cols-2">
              {groups.map((group) => (
                <section aria-label={group.title} key={group.key}>
                  <h3 className="mb-1 text-xs font-semibold text-task-text-muted">{group.title}</h3>
                  <BriefList label={group.title} rows={group.rows} />
                </section>
              ))}
              </div>
            </div>
          ) : null}
        </section>
  );
}

const EVENT: Readonly<Record<ClientPersonaEvent["type"], Readonly<{ icon: LucideIcon; label: string }>>> = {
  remark: { icon: MessageSquareText, label: "Remark" }, follow_up: { icon: CalendarClock, label: "Follow-up" }, appointment: { icon: CalendarClock, label: "Appointment" },
  referral: { icon: UserPlus, label: "Referral given" }, gift: { icon: Gift, label: "Gift certificate" },
};

/** A remark, follow-up, appointment, referral or gift that was not part of a contact, in its place in the journey. */
export function PersonaEventRow({ event, day }: { event: ClientPersonaEvent; day?: string | null }) {
  const { icon: Icon, label } = EVENT[event.type];
  const planned = event.type === "follow_up" || event.type === "appointment";
  const title = event.type === "follow_up" && event.kind ? followUpLabel(event.kind) : event.type === "appointment" && event.kind ? appointmentLabel(event.kind) : label;
  const when = event.due_at ? (event.type === "appointment" ? formatDateTime(event.due_at) : formatDate(event.due_at)) : null;
  const meta = [planned && when ? `${event.type === "appointment" ? "For" : "Due"} ${when}` : null, planned && event.state ? titleCase(event.state) : null,
    event.by ? event.type === "follow_up" ? `Assigned to ${calmName(event.by)}` : calmName(event.by) : null].filter((item): item is string => Boolean(item));
  return (
    <TimelineRow badge={event.type === "remark" && event.state === "important" ? <Pill tone="warning">Important</Pill> : null} day={day ?? null} icon={Icon} meta={meta} title={title} tone="plain">
      {event.text ? <TimelineWords>{calmText(event.text)}</TimelineWords> : null}
    </TimelineRow>
  );
}
