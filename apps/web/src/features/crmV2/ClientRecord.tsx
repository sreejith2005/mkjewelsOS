import { createContext, useContext, useState, type ReactNode } from "react";
import { CircleCheck } from "@/components/icons";
import {
  CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_STAGE_LABELS, CUSTOMER_VERIFY_OUTCOME_LABELS, hasPermission,
  type CustomerDataProblem, type CustomerFinal, type CustomerLifecycleStage, type CustomerVerifyOutcome,
} from "@jewelos/core";
import { calmText } from "@jewelos/core/plainWords";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Chip } from "@/components/kit";
import { Button, Notice } from "@/components/ui";
import { errorMessage, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatPhone } from "@/features/crm/CrmShared";
import { restoreCustomers, setCustomerDataReview, type CustomerClientPage } from "@/features/customers/api";
import { invalidateSharedListFilters } from "@/features/customers/crmSession";
import { VerificationBadge } from "@/features/customers/CustomerVerificationPanel";
import { formatDate } from "@/features/customers/format";
import { splitTags, type EarlierValue } from "@/features/customers/parts";
import { clientText, factHeld, firstSourceLabel, profileFact, recordFact, recordGroups, type ProfileFact } from "@/features/customers/profileModel";

import { EditSpot, useEditable } from "./clientEdit";
import type { EditTarget } from "./clientEditModel";

/**
 * The whole client record on the one CRM V1 profile (owner 2026-12-26): what the old customer page alone
 * showed, in Client 360's look. Which field goes where is decided in customers/profileModel.
 */

export const phoneKindLabel = (kind: string) => kind === "primary" ? "Main" : kind === "whatsapp" ? "WhatsApp" : titleCase(kind);

/** A client code that opens the client, or a contact code that opens the contact. */
export function RecordLink({ children, label, onClick }: { children: ReactNode; label?: string; onClick: () => void }) {
  return <button aria-label={label} className="press-area min-h-6 text-left font-semibold text-gold-secondary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onClick} type="button">{children}</button>;
}

/** "+2 other values": each with its source and date. */
export function OtherValues({ label, values }: { label: string; values: readonly EarlierValue[] }) {
  const [open, setOpen] = useState(false);
  if (!values.length) return null;
  return (
    <>
      <button aria-expanded={open} aria-label={`${label}: ${open ? "hide" : "show"} ${values.length} other ${values.length === 1 ? "value" : "values"}`} className="press-area inline-flex min-h-6 items-center text-xs font-semibold text-gold-secondary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => setOpen((value) => !value)} type="button">
        {open ? "Hide other values" : `+${values.length} other ${values.length === 1 ? "value" : "values"}`}
      </button>
      {open ? (
        <ul className="mt-1 space-y-1.5 rounded-xl bg-task-muted p-2.5 text-[13px]">
          {values.map((item, index) => (
            <li className="break-words text-task-text" key={`${item.value}:${index}`}>{item.value}<span className="block text-xs text-task-text-muted">{[item.source, item.date].filter(Boolean).join(", ")}</span></li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** Who confirmed the value as the final one. */
export function Confirmed({ final }: { final: CustomerFinal | undefined }) {
  if (!final) return null;
  return <span className="flex items-center gap-1 text-xs font-normal text-task-text-muted"><CircleCheck aria-hidden className="h-3.5 w-3.5 shrink-0 text-success" />Confirmed{final.by ? ` by ${final.by}` : ""}, {formatDate(final.at)}</span>;
}
const finalOf = (record: CustomerClientPage, key: string) => record.decisions?.final.find((item) => item.field_key === key);

/** A quiet label above, the value below. While the page is edited it can be pressed. */
export function RecordFact({ label, children, className, others = [], edit, final, note }: { /** Said under the value, such as "In 17 days". */ note?: ReactNode; label: string; children: ReactNode; className?: string | undefined; others?: readonly EarlierValue[]; edit?: EditTarget; final?: CustomerFinal | undefined }) {
  const editable = useEditable(edit);
  return (
    <div className={cn("relative scroll-mt-32 rounded-lg", className)} data-field={edit?.kind === "field" ? edit.key : undefined}>
      <dt className="read-label">{label}</dt>
      <dd className="read-value mt-0.5 min-w-0 whitespace-pre-wrap break-words">
        {children !== null ? children : editable ? <span className="font-normal text-gold-secondary">+ Add {label.charAt(0).toLowerCase() + label.slice(1)}</span> : <span aria-label="Not recorded" className="font-normal text-task-text-muted">—</span>}
        {note}
        <Confirmed final={final} />
        {others.length ? <span className="block font-normal"><OtherValues label={label} values={others} /></span> : null}
      </dd>
      {edit ? <EditSpot label={label} target={edit} /> : null}
    </div>
  );
}

/** A field of the record in its place on the page: its value, who confirmed it, its other values, and the way to correct it. */
export function RecordValue({ record, fact, label, className, children }: { record: CustomerClientPage; fact: ProfileFact; label?: string; className?: string | undefined; children?: ReactNode }) {
  return <RecordFact className={className ?? "min-w-0"} edit={{ kind: "field", key: fact.key }} final={finalOf(record, fact.key)} label={label ?? fact.label} note={children} others={fact.earlier}>{fact.value === null ? null : calmText(fact.value)}</RecordFact>;
}

/** Family ID, stage and store, and the client's categories, under the name. */
/** With no tag to press, the status still has its place while editing. */
function EditStatus() {
  return useEditable({ kind: "status" }) ? <p className="relative mx-auto w-fit px-1 text-sm text-task-text"><EditSpot label="Status" target={{ kind: "status" }} />Status <span className="font-semibold">Correct</span></p> : null;
}

export function RecordMeta({ record }: { record: CustomerClientPage }) {
  const { stores, tier, other } = splitTags(record.tags);
  // The database constrains this column to these values (migration 0405 check constraint).
  const stage = clientText(record, "lifecycle_stage") as CustomerLifecycleStage | null;
  const status = record.verification?.status;
  // "Do not call" and "Verified" are said by the head itself.
  const chips = other.filter((tag) => tag.key !== "do_not_call");
  const chip = (tag: (typeof chips)[number]) => <Chip className="max-w-full" key={tag.key} tone={tag.tone === "danger" ? "rose" : tag.tone === "warning" ? "amber" : tag.tone === "neutral" || tag.tone === "tier_base" ? "slate" : "gold"}><span className="truncate">{tag.label}</span></Chip>;
  return (
    <div className="mt-2 space-y-2">
      {tier.length ? <div className="relative mx-auto flex w-fit max-w-full justify-center gap-1.5"><EditSpot label="Ticket size" target={{ kind: "field", key: "client_category" }} />{tier.map(chip)}</div> : null}
      {chips.length || (status && status !== "verified") ? (
        <div className="relative mx-auto flex w-fit max-w-full flex-wrap justify-center gap-1.5">
          <EditSpot label="Status" target={{ kind: "status" }} />
          {status && status !== "verified" ? <VerificationBadge status={status} /> : null}
          {chips.map(chip)}
        </div>
      ) : <EditStatus />}
      <p className="flex flex-wrap justify-center gap-x-3 gap-y-0.5 text-sm text-task-text-muted">
        {record.family ? <span>Family ID <span className="font-semibold text-task-text">{record.family.household_code}</span></span> : null}
        <Confirmed final={finalOf(record, "name")} />
        {stage ? <span className="relative"><EditSpot label="Stage" target={{ kind: "stage" }} />Stage <span className="font-semibold text-task-text">{CUSTOMER_STAGE_LABELS[stage]}</span></span> : null}
        {stores.length ? <span className="min-w-0 break-words">Store <span className="font-semibold text-task-text">{stores.join(", ")}</span></span> : null}
      </p>
    </div>
  );
}

/** What must be known before anything else: do not contact, do not call, archived, a data problem with its decision. */
export function RecordNotices({ record, onChanged }: { record: CustomerClientPage; onChanged: () => void }) {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const canDelete = hasPermission(useOptionalAuth()?.access ?? null, "customers.delete");
  const doNotContact = record.archive_reason === "do_not_contact";
  const problems = record.data_problems ?? [];
  const inMain = record.data_review === "main";
  const doNotCall = record.client.do_not_call === true && !doNotContact;
  if (!doNotContact && !record.archived && !doNotCall && !problems.length) return null;
  const archivedOn = clientText(record, "archived_at");
  const decide = async () => {
    setSaving(true); setFailure(null);
    try { await setCustomerDataReview(String(record.client.client_code), !inMain); invalidateSharedListFilters(); onChanged(); }
    catch (reason) { setFailure(errorMessage(reason)); } finally { setSaving(false); }
  };
  const putBack = async () => {
    setSaving(true); setFailure(null);
    try { await restoreCustomers(null, [String(record.client.client_code)]); invalidateSharedListFilters(); onChanged(); }
    catch (reason) { setFailure(errorMessage(reason)); } finally { setSaving(false); }
  };
  return (
    <div className="mb-4 space-y-2">
      {doNotContact ? <Notice tone="danger">Do not contact this customer. They asked not to be contacted, so they are hidden from the list and from calling.{archivedOn ? ` Since ${formatDate(archivedOn)}.` : ""}</Notice>
        : record.archive_reason === "deleted" ? <Notice tone="danger"><span className="flex flex-wrap items-center gap-x-3 gap-y-2"><span className="min-w-0 flex-1 basis-56">This client was deleted{archivedOn ? ` on ${formatDate(archivedOn)}` : ""}. They are in no list, search or export.</span>
          {canDelete ? <Button className="min-h-9" disabled={saving} onClick={() => void putBack()} variant="secondary">Put back</Button> : null}</span>{failure ? <span className="mt-1 block text-danger" role="alert">{failure}</span> : null}</Notice>
        : record.archived ? <Notice>This customer is archived{record.archive_reason ? ` (${titleCase(record.archive_reason)})` : ""}{archivedOn ? ` since ${formatDate(archivedOn)}` : ""}.</Notice> : null}
      {doNotCall ? <Notice tone="danger">Do not call this customer.</Notice> : null}
      {problems.length ? (
        <Notice tone={inMain ? "neutral" : "task"}>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="min-w-0 flex-1 basis-56">
              Data problem: {problems.map((key) => CUSTOMER_DATA_PROBLEM_LABELS[key as CustomerDataProblem] ?? titleCase(key)).join(", ")}.{" "}
              {inMain
                ? `Moved into the main customer list${record.data_reviewed_by ? ` by ${record.data_reviewed_by}` : ""}${record.data_reviewed_at ? ` on ${formatDate(record.data_reviewed_at)}` : ""}.`
                : "Set aside: not in the main customer list (find it under Filters, Data problems)."}
            </span>
            {record.can_review_data ? <Button className="min-h-9" disabled={saving} onClick={() => void decide()} variant="secondary">{inMain ? "Set aside again" : "Move to main list"}</Button> : null}
          </span>
          {failure ? <span className="mt-1 block text-danger" role="alert">{failure}</span> : null}
        </Notice>
      ) : null}
    </div>
  );
}

const PHONE_STATE: Record<CustomerVerifyOutcome, string> = { confirmed: "Verified", partial: "Number verified", needs_check: "Needs checking", wrong_number: "Wrong number" };

/** What is known about each number: its kind, and what a check found. */
export function phoneState(record: CustomerClientPage, item: CustomerClientPage["phones"][number]): string {
  const outcome = record.verification?.phones.find((phone) => phone.phone === item.phone)?.outcome;
  const listed = (key: string) => { const value = (record.client as Readonly<Record<string, unknown>>)[key]; return Array.isArray(value) && value.includes(item.phone); };
  const state = outcome ? PHONE_STATE[outcome] ?? CUSTOMER_VERIFY_OUTCOME_LABELS[outcome] : listed("wrong_phones") ? "Wrong number" : listed("verified_phones") ? "Number verified" : "Not checked";
  return [phoneKindLabel(item.kind), state, item.is_valid === false ? "Not a valid number" : null].filter(Boolean).join(" · ");
}

/** Every number with what is known about it, where they live, and the email address. */
export function RecordReach({ record }: { record: CustomerClientPage }) {
  const place = ["locality", "city", "state", "pincode"].map((key) => profileFact(record, { key, label: key }).value ?? clientText(record, key)).filter(Boolean).join(", ");
  const email = recordFact(record, "email");
  return (
    <>
      <div className="relative">
        <EditSpot label={record.phones.length > 1 ? "Numbers" : "Number"} target={{ kind: "phones" }} />
        <dt className="read-label">{record.phones.length > 1 ? "Numbers" : "Number"}</dt>
        <dd className="mt-0.5 space-y-1.5">
          {record.phones.length ? record.phones.map((item) => (
            <span className="read-value block tabular-nums" key={item.phone}>{formatPhone(item.phone)}<span className="block text-sm font-normal text-task-text-muted">{phoneState(record, item)}</span></span>
          )) : <span aria-label="Not recorded" className="text-task-text-muted">—</span>}
        </dd>
      </div>
      <div className="relative">
        <EditSpot label="Location" target={{ kind: "field", key: "city" }} />
        <dt className="read-label">Lives in</dt>
        <dd className="read-value mt-0.5 break-words">{place || "—"}</dd>
      </div>
      {factHeld(email) ? <RecordValue fact={email} label="Email" record={record} /> : null}
    </>
  );
}

const dayOf = (record: CustomerClientPage, key: string) => { const value = clientText(record, key); return value ? formatDate(value) : null; };
/** Names, IDs and what kind of client the records say it is: a group of Details. */
function RecordIds({ record }: { record: CustomerClientPage }) {
  const name = clientText(record, "primary_name");
  const names = record.names.filter((item) => item.name !== name);
  const email = profileFact(record, { key: "email", label: "Email" });
  // An empty address is only something to look at while the page is edited.
  const editable = useEditable({ kind: "field", key: "email" });
  return (
    <DetailsGroup title="Names and IDs">
      {names.length ? <RecordFact className="col-span-full" edit={{ kind: "name" }} label="Other names">{names.map((item) => <span className="block" key={item.name}>{item.name}</span>)}</RecordFact> : null}
      <RecordFact edit={{ kind: "field", key: "identifier" }} label="Referral ID">{clientText(record, "referral_code")}</RecordFact>
      {record.identifiers.filter((item) => !(item.type === "email" && item.value === email.value)).map((item) => <RecordFact className="min-w-0" edit={{ kind: "field", key: "identifier" }} key={`${item.type}:${item.value}`} label={titleCase(item.type)}>{item.value}</RecordFact>)}
      <RecordFact edit={{ kind: "segment" }} label="Customer type">{clientText(record, "segment") ? titleCase(clientText(record, "segment")!) : null}</RecordFact>
      {editable && email.value === null && !recordFact(record, "email").earlier.length ? <RecordFact edit={{ kind: "field", key: "email" }} label="Email">{null}</RecordFact> : null}
    </DetailsGroup>
  );
}
/** How they want to be written to, as the record says it. */
export function RecordChannels({ record }: { record: CustomerClientPage }) {
  return <>{([["communication_preference", "Prefers"], ["marketing_message", "Marketing messages"]] as const).map(([key, label]) => <RecordValue fact={recordFact(record, key)} key={key} label={label} record={record} />)}</>;
}
/** Where and when the record began. */
export function RecordOrigin({ record, source, standard = false }: { record: CustomerClientPage; source: string | null; /** The source is the standard one (0682), not a name to fall back on. */ standard?: boolean }) {
  return <>
    <RecordFact edit={{ kind: "field", key: "first_source" }} label="First source">{(standard ? source : null) ?? clientText(record, "first_origin") ?? source ?? firstSourceLabel(record)}</RecordFact>
    {standard && clientText(record, "first_origin") ? <RecordFact edit={{ kind: "field", key: "first_source" }} label="Source as first written">{clientText(record, "first_origin")}</RecordFact> : null}
    <RecordFact edit={{ kind: "field", key: "first_seen" }} label="First seen">{dayOf(record, "first_seen_at")}</RecordFact>
    <RecordFact edit={{ kind: "field", key: "last_contacted_at" }} label="Last interaction">{dayOf(record, "last_contacted_at")}</RecordFact>
  </>;
}

/** Whether the empty fields of every card are shown. */
export const ShowEmpty = createContext(false);

/** One group of Details: a title and its facts, in as many columns as fit. */
export function DetailsGroup({ title, children, foot }: { title: string; children: ReactNode; foot?: ReactNode }) {
  return (
    <section aria-label={title} className="ds-card min-w-0 p-5">
      <h3 className="read-title">{title}</h3>
      <dl className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))] gap-x-5 gap-y-4">{children}</dl>
      {foot}
    </section>
  );
}

function DetailsCard({ title, facts, record }: { title: string; facts: readonly ProfileFact[]; record: CustomerClientPage }) {
  const all = useContext(ShowEmpty);
  const [own, setOwn] = useState(false);
  const filled = facts.filter(factHeld);
  const empty = facts.filter((fact) => !factHeld(fact));
  if (!filled.length && !all) return null;
  return (
    <DetailsGroup foot={empty.length && !all ? (
      <button aria-expanded={own} className="mt-2 min-h-8 text-sm font-semibold text-task-text-muted hover:text-task-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => setOwn((value) => !value)} type="button">
        {own ? "Hide empty fields" : `Show ${empty.length} empty ${empty.length === 1 ? "field" : "fields"}`}
      </button>
    ) : null} title={title}>
      {[...filled, ...(own || all ? empty : [])].map((fact) => <RecordValue className={fact.value && fact.value.length > 48 ? "col-span-full" : undefined} fact={fact} key={fact.key} record={record} />)}
    </DetailsGroup>
  );
}

/** The groups of Details, each a card of its own. A filled field is always visible; empty ones are counted. */
export function recordDetailCards(record: CustomerClientPage | null, placed: ReadonlySet<string>): Readonly<{ cards: readonly Readonly<{ key: string; node: ReactNode }>[]; empty: number }> {
  if (!record) return { cards: [], empty: 0 };
  const groups = recordGroups(record, placed);
  return {
    cards: [{ key: "ids", node: <RecordIds record={record} /> }, ...groups.map((group) => ({ key: `group-${group.id}`, node: <DetailsCard facts={group.facts} record={record} title={group.title} /> }))],
    empty: groups.reduce((sum, group) => sum + group.facts.filter((fact) => !factHeld(fact)).length, 0),
  };
}

/** Who referred them, and who may be the same person. */
export function RecordRelations({ record, onOpenClient }: { record: CustomerClientPage; onOpenClient: (code: string) => void }) {
  const by = record.referred_by;
  const relation = clientText(record, "referral_relation");
  const same = record.possibly_same_as ?? [];
  if (!by && !relation && !same.length) return null;
  return (
    <dl className="space-y-3 border-t border-task-border/70 py-3 text-sm">
      {by || relation ? <RecordFact label="Referred by">{by ? <><RecordLink onClick={() => onOpenClient(by.client_code)}>{by.name ?? "Unnamed"}</RecordLink><span className="block text-xs font-normal text-task-text-muted">{[by.client_code, by.referral_code, relation].filter(Boolean).join(" · ")}</span></> : relation}</RecordFact> : null}
      {same.length ? <RecordFact label="Possibly same person">{same.map((other) => <span className="block" key={other.client_code}><RecordLink onClick={() => onOpenClient(other.client_code)}>{other.name ?? "Unnamed"}</RecordLink><span className="text-xs font-normal text-task-text-muted"> {other.client_code}</span></span>)}</RecordFact> : null}
    </dl>
  );
}
