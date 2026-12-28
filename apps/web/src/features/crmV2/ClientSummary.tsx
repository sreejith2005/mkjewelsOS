import { CalendarClock, PhoneCall, ShoppingBag, Sparkles, Store } from "@/components/icons";
import type { IconType } from "@/components/icons/createIcon";
import { clientSummary, type SummaryProof } from "@jewelos/core/clientSummary";
import { daysAway, nearDay, plainDate } from "@jewelos/core/plainWords";
import type { CrmV2Client360 } from "@jewelos/data/customers/crmV2";
import { SkeletonRows } from "@/features/customers/crmUi";
import { followUpLabel } from "@/features/customers/format";
import { indiaToday } from "@/features/crm/CrmShared";
import { cn } from "@/lib/utils";
import type { ClientFactsRead } from "./clientFacts";

export type ProfileTile = "follow_ups" | "purchases" | "visits" | "timeline";

const TITLES = { relationship: "Who they are", likes: "What they want", shops: "Visits and calls", said: "Last said", next: "Do next" } as const;

/** The client in a few plain paragraphs, by rules from recorded facts (@jewelos/core/clientSummary). A bold part opens what it rests on. */
export function ClientSummary({ data, facts, source, onProof }: { data: CrmV2Client360; /** Where they came from, as the record knows it. */ source: string | null; facts: ClientFactsRead; onProof: (proof: SummaryProof) => void }) {
  const sentences = clientSummary({ ...data, client: { ...data.client, original_source: source }, persona: facts.persona, brief: facts.brief }, indiaToday());
  return (
    <section aria-label="Client summary" className="rounded-[1.375rem] bg-tint-gold px-5 py-4">
      <h2 className="flex items-center gap-2 text-[1.0625rem] font-extrabold leading-6 tracking-[-0.015em] text-tint-gold-ink"><Sparkles aria-hidden size={20} weight="duotone" />Summary</h2>
      {facts.ready ? (
        <dl className="read-summary mt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
          {sentences.map((sentence) => (
            <div className="sm:contents" key={sentence.key}>
              <dt className="text-[0.8125rem] font-bold leading-6 text-tint-gold-ink">{TITLES[sentence.key]}</dt>
              <dd className="max-w-[90ch] text-pretty">{sentence.parts.map((part, index) => typeof part === "string" ? part : (
                // A span, because a button never breaks over two lines and would tear the sentence apart on a phone.
                <span className="cursor-pointer rounded font-extrabold underline decoration-tint-gold-ink/40 decoration-2 underline-offset-4 hover:decoration-tint-gold-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" key={index} onClick={() => onProof(part.proof)}
                  onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onProof(part.proof); } }} role="button" tabIndex={0} title="Show where this comes from">{part.text}</span>
              ))}</dd>
            </div>
          ))}
        </dl>
      ) : <div className="mt-1.5"><SkeletonRows label="Loading the client summary" rows={2} /></div>}
      {facts.ready && (facts.error || facts.unread) ? (
        <p className="mt-2 text-sm text-task-text" role={facts.error ? "alert" : undefined}>Some contacts could not be read, so something may be missing.{facts.error ? ` ${facts.error}` : ""} <button className="font-semibold underline underline-offset-2" onClick={facts.reload} type="button">Read again</button></p>
      ) : null}
    </section>
  );
}

function Tile({ icon: Icon, label, value, sub, alert, onOpen }: { icon: IconType; label: string; value: string; sub: string | null; alert?: boolean; onOpen: () => void }) {
  return (
    <button className={cn("flex min-w-0 flex-col rounded-[1.375rem] px-4 py-3 text-left shadow-card transition-shadow hover:shadow-lift focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold motion-reduce:transition-none", alert ? "bg-tint-rose text-tint-rose-ink" : "bg-task-bg text-task-text")} onClick={onOpen} type="button">
      <span className={cn("flex items-center gap-1.5 text-[0.8125rem] font-medium leading-5", !alert && "text-task-text-muted")}><Icon aria-hidden className="shrink-0" size={18} weight="duotone" />{label}</span>
      <span className="mt-1 break-words text-xl font-extrabold leading-7 tracking-[-0.02em] tabular-nums">{value}</span>
      {sub ? <span className={cn("break-words text-[0.8125rem] leading-5", !alert && "text-task-text-muted")}>{sub}</span> : null}
    </button>
  );
}

/** The four things to know before talking to the client; each opens what is behind it. */
export function ClientTiles({ data, facts, onOpen }: { data: CrmV2Client360; facts: ClientFactsRead; onOpen: (tab: ProfileTile) => void }) {
  const today = indiaToday();
  const { client, journey, next_follow_up: next } = data;
  const away = next ? daysAway(next.due_at, today) : null;
  const quiet = client.do_not_call || client.archive_reason === "do_not_contact";
  const day = next ? nearDay(next.due_at, today) : null;
  const calls = Math.max(journey.counts.call, facts.persona?.journey.calls ?? 0);
  const reached = facts.persona?.journey.calls_reached;
  const last = (at: string | null | undefined) => at ? `Last on ${plainDate(at)}` : null;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="client-tiles">
      <Tile alert={quiet || (away !== null && away <= 0)} icon={CalendarClock} label="Next step" onOpen={() => onOpen("follow_ups")} sub={next ? followUpLabel(next.kind) : null}
        value={quiet ? client.archive_reason === "do_not_contact" ? "Do not contact" : "Do not call" : away === null ? "None planned" : away < 0 ? `${-away} ${away === -1 ? "day" : "days"} late` : day!.charAt(0).toUpperCase() + day!.slice(1)} />
      <Tile icon={ShoppingBag} label="Bought" onOpen={() => onOpen("purchases")} sub={last(journey.last_purchase_at)} value={journey.counts.purchase ? `${journey.counts.purchase} ${journey.counts.purchase === 1 ? "time" : "times"}` : "Not yet"} />
      <Tile icon={Store} label="Store visits" onOpen={() => onOpen("visits")} sub={last(data.recent_visit?.occurred_at)} value={journey.counts.visit ? String(journey.counts.visit) : "None"} />
      <Tile icon={PhoneCall} label={reached === undefined ? "Calls" : "Calls answered"} onOpen={() => onOpen("timeline")} sub={null} value={!calls ? "No calls" : reached === undefined ? `${calls} made` : `${Math.min(reached, calls)} of ${calls}`} />
    </div>
  );
}
