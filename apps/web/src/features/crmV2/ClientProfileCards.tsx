import { useId, useState, type ReactNode } from "react";
import { CalendarClock, ChevronDown, Gem, ShoppingBag, Store, UserRound } from "@/components/icons";
import type { ActivityBriefKey, ClientBriefRow } from "@jewelos/core/activityBrief";
import { visitResultLabel } from "@jewelos/core/activityBrief";
import { clientPersonaGroups, clientPersonaTags } from "@jewelos/core/clientPersona";
import { calmName, calmText, daysAway, nearDay, plainDate, wantedThings } from "@jewelos/core/plainWords";
import type { CrmV2Client360 } from "@jewelos/data/customers/crmV2";
import type { CustomerClientPage } from "@/features/customers/api";
import { Pill } from "@/features/customers/crmUi";
import { channelLabel, followUpLabel } from "@/features/customers/format";
import { PlainNote } from "@/features/customers/PlainNote";
import { factHeld, recordFact, type ProfileFact } from "@/features/customers/profileModel";
import { formatPhone, indiaToday } from "@/features/crm/CrmShared";
import { useVisitExtras, VisitPhotos } from "@/features/crm/VisitRows";
import type { CrmVisitExtras } from "@/features/crm/api";
import { cn } from "@/lib/utils";
import { titleCase } from "@/lib/format";
import { EditSpot } from "./clientEdit";
import { DetailsGroup, RecordLink, RecordValue } from "./ClientRecord";
import type { ClientFactsRead } from "./clientFacts";

/** The cards of the client profile (owner, 2026-12-28). One card, one subject; a card with nothing to say is left out. */
export function ProfileCard({ title, icon, action, children, className, id, label }: { title: string; icon?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; id?: string; label?: string }) {
  return (
    <section aria-label={label ?? title} className={cn("ds-card min-w-0 scroll-mt-24 p-5", className)} id={id}>
      <header className="mb-3 flex items-center gap-2.5">
        {icon ? <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-xl bg-tint-gold text-tint-gold-ink [&>svg]:size-[1.125rem]">{icon}</span> : null}
        <h2 className="read-title min-w-0 flex-1">{title}</h2>{action}
      </header>
      {children}
    </section>
  );
}

/** A closed part at the bottom of the page: seldom needed, never lost. */
export function ProfileFold({ title, note, open, onToggle, children, id }: { title: string; note?: string | null; open: boolean; onToggle: () => void; children: ReactNode; id: string }) {
  const body = useId();
  return (
    <section className="ds-card min-w-0 scroll-mt-24" id={id}>
      <h2><button aria-controls={body} aria-expanded={open} className="flex min-h-12 w-full items-center gap-3 rounded-[1.375rem] px-5 py-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onToggle} type="button">
        <span className="min-w-0 flex-1"><span className="block text-[1.0625rem] font-extrabold leading-6 tracking-[-0.02em] text-task-text">{title}</span>{note ? <span className="block text-sm text-task-text-muted">{note}</span> : null}</span>
        <ChevronDown aria-hidden className={cn("size-5 shrink-0 text-task-text-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button></h2>
      {open ? <div className="px-5 pb-5" id={body}>{children}</div> : null}
    </section>
  );
}

/** A label above its value, for facts worked out from the contacts: while the page is edited, a press says why they cannot be corrected here. */
export function Fact({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <div className={cn("relative min-w-0", className)}><EditSpot label={label} target={COUNTED} /><dt className="read-label">{label}</dt><dd className="read-value mt-0.5 break-words">{children}</dd></div>;
}
const COUNTED = { kind: "why", text: "Worked out from the contacts, so it changes when they do. Correct the contact, or the field it comes from, instead." } as const;
const FACTS = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-x-5 gap-y-4";

/** Fields of the record that have a better place than Details. */
export const LIFTED = {
  who: ["occupation", "acquisition_source", "beverage", "sugar", "snack"],
  likes: ["client_category", "product_requirement", "categories_wanted", "potential", "potential_reason", "bridal", "wedding_month", "wedding_year"],
  contact: ["dob", "anniversary"],
} as const;
export const LIFTED_KEYS: ReadonlySet<string> = new Set([...Object.values(LIFTED).flat(), "email"]);

/** The recorded fields among these, in their order. An empty one stays in Details, so nothing moves when editing starts. */
function lifted(record: CustomerClientPage | null, keys: readonly string[]): readonly ProfileFact[] {
  return record ? keys.map((key) => recordFact(record, key)).filter(factHeld) : [];
}
function LiftedFacts({ record, facts }: { record: CustomerClientPage; facts: readonly ProfileFact[] }) {
  return <>{facts.map((fact) => <RecordValue fact={fact} key={fact.key} label={fact.key === "acquisition_source" ? "Came through" : fact.label} record={record} />)}</>;
}
const briefRow = (facts: ClientFactsRead, key: ActivityBriefKey) => facts.brief.find((row) => row.key === key);
const personaRow = (facts: ClientFactsRead, key: string) => facts.persona ? clientPersonaGroups(facts.persona, indiaToday()).flatMap((group) => group.rows).find((row) => row.key === key) : undefined;
const said = (row: ClientBriefRow) => row.at ? <span className="block text-sm font-normal text-task-text-muted">Said on {plainDate(row.at)}</span> : null;

/** What they like: categories seen and bought, in words and as a bar, then what they want now. */
export function LikesCard({ data, facts, record }: { data: CrmV2Client360; facts: ClientFactsRead; record: CustomerClientPage | null }) {
  const [all, setAll] = useState(false);
  const categories = [...data.categories].sort((a, b) => b.bought - a.bought || b.seen - a.seen);
  const most = Math.max(1, ...categories.map((item) => Math.max(item.seen, item.bought)));
  const wants = briefRow(facts, "looking_for");
  const fields = lifted(record, LIFTED.likes);
  const recorded = new Set(fields.filter((fact) => fact.value !== null).map((fact) => fact.key));
  // The same thing from the visit forms, only where the record does not hold it.
  const more = ([["wants_more", "categories_wanted"], ["budget", ""], ["occasion", "wedding_month"], ["potential", "potential"], ["ordered", ""], ["not_bought_reason", ""]] as const)
    .flatMap(([key, field]) => { const row = briefRow(facts, key); return row && !recorded.has(field) ? [row] : []; });
  const derived = record ? [] : ["ticket", "requirement"].flatMap((key) => personaRow(facts, key) ?? []);
  if (!categories.length && !wants && !fields.length && !more.length && !derived.length) return null;
  return (
    <ProfileCard icon={<Gem />} id="client-likes" title="What they like">
      {categories.length ? (
        <ul className="space-y-3">
          {(all ? categories : categories.slice(0, 5)).map((item) => (
            <li key={item.category}>
              <span className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="read-value min-w-0 break-words">{calmText(item.category)}</span>
                <span className="text-sm tabular-nums text-task-text">{[item.seen ? `Seen ${item.seen}` : null, item.bought ? `${item.seen ? "b" : "B"}ought ${item.bought}` : null].filter(Boolean).join(", ")}</span></span>
              <span aria-hidden className="mt-1 flex h-2 gap-0.5 overflow-hidden rounded-full bg-tint-slate">
                {item.bought ? <span className="rounded-full bg-success" style={{ width: `${(item.bought / most) * 100}%` }} /> : null}
                {item.seen > item.bought ? <span className="rounded-full bg-gold" style={{ width: `${((item.seen - item.bought) / most) * 100}%` }} /> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {categories.length > 5 ? <button aria-expanded={all} className="mt-2 min-h-9 text-sm font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setAll(!all)} type="button">{all ? "Show fewer" : `Show ${categories.length - 5} more`}</button> : null}
      {wants || fields.length || more.length || derived.length ? (
        <dl className={cn(FACTS, categories.length && "mt-4 border-t border-task-border pt-4")}>
          {wants ? <Fact className="col-span-full" label="Looking for">{wantedThings(wants.value).map((item, index) => <span className="block" key={index}>{item.words || "Item"}{item.codes.length ? <span className="ml-2 text-sm font-normal text-task-text-muted">{item.codes.join(", ")}</span> : null}</span>)}{said(wants)}</Fact> : null}
          {record ? <LiftedFacts facts={fields} record={record} /> : null}
          {[...more, ...derived].map((row) => <Fact key={row.key} label={row.label}>{calmText(row.value)}</Fact>)}
        </dl>
      ) : null}
    </ProfileCard>
  );
}

/** Who they are: work, how they came, who attends them and what to offer them. */
export function WhoCard({ facts, record, source, empty }: { facts: ClientFactsRead; record: CustomerClientPage | null; source: string | null; /** Said when neither this nor a remark is there. */ empty: ReactNode }) {
  const fields = lifted(record, LIFTED.who);
  const staff = facts.persona?.staff[0]?.name ?? null;
  const met = briefRow(facts, "attended_by");
  const tags = facts.persona ? clientPersonaTags(facts.persona, indiaToday()).filter((tag) => ["bridal", "hard", "refers"].includes(tag.key)) : [];
  const derived = record ? [] : ["person", "occupation", "refreshments"].flatMap((key) => personaRow(facts, key) ?? []);
  const offered = briefRow(facts, "refreshments");
  const offer = offered && !derived.some((row) => row.key === "refreshments") && !fields.some((fact) => ["beverage", "sugar", "snack"].includes(fact.key) && fact.value) ? offered : null;
  const came = fields.some((fact) => fact.key === "acquisition_source") ? null : personaRow(facts, "source")?.value ?? source;
  if (!fields.length && !staff && !met && !tags.length && !derived.length && !offer && !came) return !facts.ready || briefRow(facts, "remark") ? null : <>{empty}</>;
  return (
    <section aria-labelledby="client-who">
      <h2 className="read-title mb-3 flex items-center gap-2" id="client-who"><UserRound aria-hidden className="size-5 text-gold" />Who they are</h2>
      {tags.length ? <ul className="mb-3 space-y-1.5">{tags.map((tag) => <li className="flex flex-wrap items-center gap-x-2 text-sm text-task-text" key={tag.key}><Pill tone={tag.tone}>{tag.label}</Pill>{tag.why}</li>)}</ul> : null}
      <dl className={FACTS}>
        {record ? <LiftedFacts facts={fields.filter((fact) => fact.key === "occupation" || fact.key === "acquisition_source")} record={record} /> : null}
        {came ? <Fact label="Came through">{calmText(came)}</Fact> : null}
        {staff || met ? <Fact label={staff ? "Usually attended by" : "Last attended by"}>{staff ? calmName(staff) : met!.value.split(" · ").map(calmName).join(", ")}</Fact> : null}
        {record ? <LiftedFacts facts={fields.filter((fact) => fact.key !== "occupation" && fact.key !== "acquisition_source")} record={record} /> : null}
        {derived.map((row) => <Fact key={row.key} label={row.key === "refreshments" ? "Offer them" : row.label}>{calmText(row.value)}</Fact>)}
        {offer ? <Fact label="Offer them">{calmText(offer.value)}</Fact> : null}
      </dl>
    </section>
  );
}

/** The newest remark of a contact, in plain words, with the way to that contact. */
export function LastRemark({ facts, names, onOpen }: { facts: ClientFactsRead; names: readonly (string | null | undefined)[]; onOpen: (code: string) => void }) {
  const row = briefRow(facts, "remark");
  if (!row) return null;
  return (
    <section aria-labelledby="client-last-remark">
      <h2 className="read-title" id="client-last-remark">Last remark</h2>
      {row.at || row.code ? <p className="read-label mb-1.5">{row.at ? plainDate(row.at) : ""}{row.code ? <>{row.at ? " · " : ""}<RecordLink onClick={() => onOpen(row.code!)}>Open this contact</RecordLink></> : null}</p> : null}
      <PlainNote className="read-text" names={names} text={row.value} />
    </section>
  );
}

/** A visit or purchase that stands out: when and where, who was there, how it ended, why, what was written, and its photos. */
function MomentCard({ title, icon, event, more, onOpen, children }: { title: string; icon: ReactNode; event: NonNullable<CrmV2Client360["recent_visit"]>; more: CrmVisitExtras | undefined; onOpen: (code: string) => void; children?: ReactNode }) {
  const result = event.outcome ? calmText(visitResultLabel(event.outcome) ?? event.outcome) : null;
  return (
    <ProfileCard icon={icon} title={title}>
      <button className="read-value block w-full rounded-lg text-left hover:text-gold-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onOpen(event.interaction_code)} type="button">{plainDate(event.occurred_at)}{event.branch ? `, ${event.branch}` : ""}</button>
      <p className="mt-1 flex flex-wrap gap-1.5">{more?.channel ? <Pill tone="gold">{channelLabel(more.channel)}</Pill> : null}{result ? <Pill tone="neutral">{result}</Pill> : null}</p>
      {more?.crm || more?.salesperson || more?.reason ? (
        <dl className={cn(FACTS, "mt-3")}>
          {more.crm ? <Fact label="CRM person">{calmName(more.crm)}</Fact> : null}
          {more.salesperson ? <Fact label="Salesperson">{calmName(more.salesperson)}</Fact> : null}
          {more.reason ? <Fact className="col-span-full" label="Why not bought">{calmText(more.reason)}</Fact> : null}
        </dl>
      ) : null}
      {more?.files?.length ? <div className="mt-3"><VisitPhotos files={more.files} /></div> : null}
      {children}
    </ProfileCard>
  );
}

/** What happened last. */
export function VisitCard({ data, onOpen }: { data: CrmV2Client360; onOpen: (code: string) => void }) {
  const visit = data.recent_visit;
  const more = useVisitExtras([visit?.interaction_code], data.client.client_code);
  return visit ? <MomentCard event={visit} icon={<Store />} more={more[visit.interaction_code]} onOpen={onOpen} title="Recent visit" /> : null;
}
export function PurchaseCard({ data, facts, onOpen }: { data: CrmV2Client360; facts: ClientFactsRead; onOpen: (code: string) => void }) {
  const purchase = data.latest_purchase;
  const more = useVisitExtras([purchase?.interaction_code], data.client.client_code);
  const bought = briefRow(facts, "bought");
  return purchase ? <MomentCard event={purchase} icon={<ShoppingBag />} more={more[purchase.interaction_code]} onOpen={onOpen} title="Latest purchase">
    {bought ? <p className="read-text mt-3"><span className="text-task-text-muted">Bought so far: </span>{wantedThings(bought.value).map((item) => [item.words, ...item.codes].filter(Boolean).join(" ")).join(", ")}</p> : null}</MomentCard> : null;
}
export function ProductsCard({ record, onOpen }: { record: CustomerClientPage | null; onOpen: (code: string) => void }) {
  const [all, setAll] = useState(false);
  const products = record?.products ?? [];
  if (!products.length) return null;
  return (
    <ProfileCard icon={<Gem />} title="Products looked at">
      <ul className="space-y-2.5">
        {(all ? products : products.slice(0, 4)).map((product, index) => (
          <li key={`${product.interaction_code}:${index}`}>
            <span className="read-value block break-words">{product.category ? calmText(product.category) : product.code ?? "Product not named"}{product.category && product.code ? <span className="ml-2 text-sm font-normal text-task-text-muted">{product.code}</span> : null}</span>
            <span className="block text-sm text-task-text-muted">{titleCase(product.interest)}, {plainDate(product.occurred_at)}, <RecordLink label={`Open interaction ${product.interaction_code}`} onClick={() => onOpen(product.interaction_code)}>{product.interaction_code}</RecordLink></span>
          </li>
        ))}
      </ul>
      {products.length > 4 ? <button aria-expanded={all} className="mt-2 min-h-9 text-sm font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setAll(!all)} type="button">{all ? "Show fewer" : `Show ${products.length - 4} more`}</button> : null}
    </ProfileCard>
  );
}
/** What comes next. */
export function NextCard({ data }: { data: CrmV2Client360 }) {
  const today = indiaToday(), next = data.next_follow_up;
  if (!next) return null;
  return (
    <ProfileCard icon={<CalendarClock />} title="Next follow-up">
      <p className="read-value">{followUpLabel(next.kind)}</p>
      <p className={cn("read-text", daysAway(next.due_at, today) < 0 && "font-semibold text-danger")}>{daysAway(next.due_at, today) < 0 ? `Late since ${plainDate(next.due_at)}` : nearDay(next.due_at, today) === plainDate(next.due_at) ? `On ${plainDate(next.due_at)}` : `${nearDay(next.due_at, today).replace(/^in/, "In")}, ${plainDate(next.due_at)}`}</p>
      {next.assigned_to ? <p className="read-text">With {calmName(next.assigned_to)}</p> : null}
      {next.reason ? <PlainNote className="read-text mt-1" text={next.reason} /> : null}
    </ProfileCard>
  );
}

/** How to reach them, where they live, their family, and their days with the nearest first. A CRM V2 client: from the overview. */
export function ContactCard({ data, facts, record, phones, onFamily, message }: { data: CrmV2Client360; facts: ClientFactsRead; record: CustomerClientPage | null; phones: ReactNode; onFamily: () => void; message?: ReactNode }) {
  const today = indiaToday();
  const { client } = data;
  const place = [client.locality, client.city, client.state, client.pincode].filter(Boolean).join(", ");
  const family = record ? (record.family?.members ?? []).filter((member) => member.client_code !== client.client_code).length : facts.persona?.family ?? 0;
  const next = (value: string | null) => { const at = value ? comingDay(value, today) : null; return at === null ? 999 : daysAway(at, today); };
  const days = record ? lifted(record, LIFTED.contact).map((fact) => ({ fact, away: next(fact.value) })).sort((a, b) => a.away - b.away) : [];
  const known = facts.persona && !record ? (["birthday", "anniversary"] as const).flatMap((key) => personaRow(facts, key) ?? []) : [];
  return (
    <ProfileCard title="Contact">
      <dl className="space-y-4">
        {phones ?? <Fact label={client.phones.length > 1 ? "Numbers" : "Number"}>{client.phones.length ? client.phones.map((item, index) => <span className="block tabular-nums" key={index}>{formatPhone(item.phone)}{item.kind !== "primary" ? <span className="text-sm font-normal text-task-text-muted"> {titleCase(item.kind)}</span> : null}</span>) : "No number"}</Fact>}
        {record ? null : place ? <Fact label="Lives in">{place}</Fact> : null}
        {family ? <Fact label="Family"><button className="press-area min-h-6 text-left text-gold-secondary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onFamily} type="button">{family} other {family === 1 ? "member" : "members"}</button></Fact> : null}
        {record ? days.map(({ fact, away }) => <RecordValue fact={fact} key={fact.key} label={fact.key === "dob" ? "Birthday" : "Anniversary"} record={record}>{away <= 30 ? <span className="block text-sm font-semibold text-tint-gold-ink">{away === 0 ? "Today" : away === 1 ? "Tomorrow" : `In ${away} days`}</span> : null}</RecordValue>) : null}
        {known.map((row) => <Fact key={row.key} label={row.label}>{row.value}</Fact>)}
      </dl>
      {message}
    </ProfileCard>
  );
}
/** The next time the day and month of "14 January 1986" comes, as YYYY-MM-DD. */
function comingDay(value: string, today: string): string | null {
  const match = /^(\d{1,2}) ([A-Za-z]+)/.exec(value);
  const month = match ? new Date(`${match[2]} 1, 2000`).getMonth() + 1 : NaN;
  if (!match || Number.isNaN(month)) return null;
  const at = (year: number) => `${year}-${String(month).padStart(2, "0")}-${match[1]!.padStart(2, "0")}`;
  const year = Number(today.slice(0, 4));
  return at(year) < today ? at(year + 1) : at(year);
}

/** Persona rows that a CRM V1 record already holds as fields, and the ones the cards above say. */
const IN_RECORD: ReadonlySet<string> = new Set(["person", "community", "occupation", "contact", "refreshments", "marketing", "instagram", "review", "testimonial", "feedback", "gift", "requirement", "wants_more", "ticket", "potential", "occasion", "source"]);
const ON_CARDS: ReadonlySet<string> = new Set(["birthday", "anniversary", "family", "bought", "looked", "staff", "person", "occupation", "refreshments", "source", "ticket", "requirement"]);
const BRIEF_ON_CARDS: ReadonlySet<ActivityBriefKey> = new Set(["remark", "result", "looking_for", "wants_more", "bought", "ordered", "not_bought_reason", "budget", "occasion", "potential", "refreshments", "attended_by"]);

/** What the visits and calls show beyond the cards: two groups of Details, so nothing the old summary said is lost. */
export function habitCards(facts: ClientFactsRead, record: CustomerClientPage | null): readonly Readonly<{ key: string; node: ReactNode }>[] {
  const rows = facts.persona ? clientPersonaGroups(facts.persona, indiaToday()).flatMap((group) => group.rows).filter((row) => !ON_CARDS.has(row.key) && !(record && IN_RECORD.has(row.key))) : [];
  const said = facts.brief.filter((row) => !BRIEF_ON_CARDS.has(row.key) && !rows.some((item) => item.key === row.key));
  return [
    { key: "habits", node: rows.length ? <DetailsGroup title="How they shop and answer">{rows.map((row) => <Fact key={row.key} label={row.label}>{calmText(row.value)}</Fact>)}</DetailsGroup> : null },
    { key: "last-contacts", node: said.length ? <DetailsGroup title="From their last contacts">{said.map((row) => <Fact key={row.key} label={row.label}>{calmText(row.value)}{row.at ? <span className="block text-sm font-normal text-task-text-muted">{plainDate(row.at)}</span> : null}</Fact>)}</DetailsGroup> : null },
  ];
}
