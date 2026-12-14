import { useEffect, useState, type ReactNode } from "react";
import { Equal, EqualNot, ExternalLink, Eye, History, Phone, UserCheck } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { customerTypeLabel, formatPhone } from "@jewelos/core";
import { loadCustomerClientPage, type CustomerClientPage, type CustomerReviewItem, type CustomerReviewSide } from "./api";
import { recallView, rememberView } from "./crmSession";
import { onCrmSessionReset } from "./crmSessionReset";
import { Drawer, EmptyState, ErrorPanel, Pill, Segmented, SkeletonRows } from "./crmUi";
import { formatDate } from "./format";
import { InfoRow, Tags } from "./parts";
import { clientText, PROFILE_GROUPS, profileFact, summaryFacts } from "./profileModel";

/**
 * The side-by-side comparison of two customer records, shared by every tab of
 * Review duplicates (migration 0553: also By rule): one row per field, the
 * records as column headings, Same / Differs on each row, and a quick look at
 * a record without leaving the review.
 */

/** Which tab an item comes from. */
export type ReviewTab = "rules" | "possible" | "same_name" | "shared_phone";

/** One item of any of the three queues, with what the screen needs to show and decide it. */
export type Item = Readonly<{
  id: string; tab: ReviewTab; group: "joined" | "possible" | "queue"; note: string | null;
  a: CustomerReviewSide; b: CustomerReviewSide | null; otherName: string | null; otherNameRows: number | null;
  linking: CustomerReviewItem["linking_rows"];
}>;


/** Full profiles read for the pairs on screen, kept for this session only (never stored). */
export const profiles = new Map<string, CustomerClientPage>();
onCrmSessionReset(() => { profiles.clear(); });

/* ---------------------------------------------------------------------------
 * The comparison: one row per fact, Record A and Record B side by side.
 * ------------------------------------------------------------------------- */
type SideKind = "active" | "historical" | "alternate";
/** A value, or a note saying why there is none; `kept: false` marks a field the record never had (a snapshot, an other name). */
type Cell = Readonly<{ text: string | null; note?: string; kept?: false }>;
type Row = Readonly<{ key: string; label: string; group: string; a: Cell; b: Cell; key_field?: boolean }>;
type Match = "same" | "different" | "missing" | "empty" | "unavailable";

const norm = (value: string | null) => (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
function matchOf(row: Row): Match {
  if (row.a.note || row.b.note || row.a.kept === false || row.b.kept === false) return "unavailable";
  if (!row.a.text && !row.b.text) return "empty";
  if (!row.a.text || !row.b.text) return "missing";
  return norm(row.a.text) === norm(row.b.text) ? "same" : "different";
}
const MATCH_TEXT: Record<Match, string> = { same: "Same", different: "Differs", missing: "One missing", empty: "Not recorded", unavailable: "—" };
const MATCH_CLASS: Record<Match, string> = { same: "text-success", different: "text-gold-secondary", missing: "text-task-text-muted", empty: "text-task-text-muted", unavailable: "text-task-text-muted" };

function sideRows(item: Item, kindB: SideKind, pageA: CustomerClientPage | null, pageB: CustomerClientPage | null): Row[] {
  const a = item.a; const b = item.b;
  // A snapshot or an other name has no fuller details: shown as not kept, never as missing.
  const notKept: Cell = { text: null, kept: false };
  const cell = (side: CustomerReviewSide | null, value: (side: CustomerReviewSide) => string | null): Cell => side ? { text: value(side) } : { text: null, kept: false };
  const rows: Row[] = [
    // Name and client ID are on the record cards above, once each.
    { key: "other_names", group: "Identity", label: "Other names", a: { text: a.other_names.join(", ") || null }, b: cell(b, (side) => side.other_names.join(", ") || null) },
    { key: "phones", group: "Contact", label: "Numbers", key_field: true, a: { text: a.phones.map((phone) => formatPhone(phone)).join(", ") || null },
      b: kindB === "alternate" ? { text: a.phones.map((phone) => formatPhone(phone)).join(", ") || null } : cell(b, (side) => side.phones.map((phone) => formatPhone(phone)).join(", ") || null) },
    { key: "segment", group: "Classification", label: "Type", a: { text: a.segment ? customerTypeLabel(a.segment, a.probable_buyer) : null }, b: cell(b, (side) => side.segment ? customerTypeLabel(side.segment, side.probable_buyer) : null) },
    { key: "city", group: "Location", label: "City", key_field: true, a: { text: a.city }, b: cell(b, (side) => side.city) },
    { key: "franchise", group: "Location", label: "Franchise", a: { text: a.franchise }, b: cell(b, (side) => side.franchise) },
    { key: "first_source", group: "Source", label: "First source", a: { text: a.first_origin ?? a.first_source }, b: cell(b, (side) => side.first_origin ?? side.first_source) },
    { key: "first_seen", group: "Source", label: "First seen", a: { text: a.first_seen_at ? formatDate(a.first_seen_at) : null }, b: cell(b, (side) => side.first_seen_at ? formatDate(side.first_seen_at) : null) },
    { key: "last_contact", group: "Interactions", label: "Last contact", a: { text: a.last_contacted_at ? formatDate(a.last_contacted_at) : null }, b: cell(b, (side) => side.last_contacted_at ? formatDate(side.last_contacted_at) : null) },
    { key: "contacts", group: "Interactions", label: "Contacts", a: { text: a.interaction_count === null ? null : String(a.interaction_count) }, b: cell(b, (side) => side.interaction_count === null ? null : String(side.interaction_count)) },
    { key: "sheet_rows", group: "Source", label: "Sheet rows", a: { text: String(a.sheet_rows) },
      b: kindB === "alternate" ? { text: item.otherNameRows === null ? null : `${item.otherNameRows} written with this name` } : cell(b, (side) => String(side.sheet_rows)) },
  ];
  // Fuller details, read only for the active records of the selected pair.
  const fullA = pageA ? summaryFacts(pageA) : null;
  const fullB = pageB ? summaryFacts(pageB) : null;
  const detail = (group: string, key: string, label: string, key_field = false): Row => ({
    key, group, label, key_field,
    a: fullA ? { text: fullA[key] ?? null } : { text: null, note: "Loading…" },
    b: kindB !== "active" ? notKept : fullB ? { text: fullB[key] ?? null } : { text: null, note: "Loading…" },
  });
  rows.push(
    detail("Contact", "other_phones", "Other phones"), detail("Contact", "email", "Email", true),
    detail("Personal", "dob", "Date of birth", true), detail("Personal", "anniversary", "Anniversary"), detail("Personal", "gender", "Gender"),
    detail("Personal", "occupation", "Occupation"), detail("Personal", "community", "Community"),
    detail("Address", "address", "Address", true), detail("Address", "locality", "Locality / area"), detail("Address", "state", "State"), detail("Address", "pincode", "Pincode"),
    detail("Classification", "stage", "Stage"), detail("Classification", "ticket_size", "Ticket size"),
    detail("Purchases and visits", "first_purchase", "First purchase (billing)"), detail("Purchases and visits", "last_purchase", "Last purchase (billing)"),
    detail("Purchases and visits", "store", "Store"), detail("Purchases and visits", "salesperson", "Salesperson"),
    detail("Family", "family", "Family ID"), detail("Family", "referred_by", "Referred by"),
    detail("Source", "acquisition_source", "How they found us"), detail("Source", "sheets", "Sheets"),
  );
  return rows;
}

const GROUP_ORDER = ["Identity", "Contact", "Personal", "Address", "Location", "Classification", "Purchases and visits", "Interactions", "Family", "Source"];

/** A quick look at a customer without leaving the review. */
export function ProfilePreview({ code, note, onClose, onOpenClient }: { code: string; note: string | null; onClose: () => void; onOpenClient: (code: string) => void }) {
  const [page, setPage] = useState<CustomerClientPage | null>(() => profiles.get(code) ?? null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (profiles.has(code)) return;
    let current = true;
    loadCustomerClientPage(code).then((value) => { profiles.set(code, value); if (current) setPage(value); }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [code]);
  return (
    <Drawer description="The review stays as it is behind this panel." footer={<>
      <Button onClick={onClose} variant="ghost">Back to the comparison</Button>
      <Button onClick={() => onOpenClient(code)}><ExternalLink aria-hidden className="h-4 w-4" />Open full profile</Button>
    </>} onClose={onClose} title={page ? clientText(page, "primary_name") ?? code : code} width="lg">
      {note ? <div className="mb-3"><Notice>{note}</Notice></div> : null}
      {error ? <ErrorPanel message={error} /> : !page ? <SkeletonRows label="Loading customer" rows={6} /> : (
        <div className="space-y-3">
          <Tags keys={page.tags} segment={clientText(page, "segment")} />
          <dl>
            <InfoRow label="Client ID">{code}</InfoRow>
            {page.phones.map((item) => <InfoRow key={item.phone} label={item.kind === "primary" ? "Mobile" : item.kind === "billing" ? "Billing phone" : "Other phone"}>{formatPhone(item.phone)}</InfoRow>)}
            {page.names.length > 1 ? <InfoRow label="Also known as">{page.names.map((item) => item.name).filter((name) => name !== clientText(page, "primary_name")).join(", ")}</InfoRow> : null}
          </dl>
          {PROFILE_GROUPS.slice(0, 3).map((group) => {
            const facts = group.fields.map((field) => profileFact(page, field)).filter((fact) => fact.value);
            return facts.length ? (
              <section key={group.id}>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-task-text-muted">{group.title}</h3>
                <dl>{facts.map((fact) => <InfoRow earlier={fact.earlier} key={fact.key} label={fact.label}>{fact.value}</InfoRow>)}</dl>
              </section>
            ) : null;
          })}
          <p className="text-xs text-task-text-muted">Every detail, the Timeline and follow-ups are on the full profile; Back from there returns to this pair.</p>
        </div>
      )}
    </Drawer>
  );
}

export type Preview = Readonly<{ code: string; note: string | null }>;
type Mode = "all" | "differences" | "similarities" | "key";

const kindOfB = (item: Item): SideKind => !item.b ? "alternate" : item.group === "joined" ? "historical" : "active";

/**
 * A record as a column heading of the comparison: both columns have exactly
 * the same parts in the same places (which record, its status, the name,
 * its client ID once, View profile).
 */
function SideHead({ label, name, code, kind, detail, onView }: {
  label: string; name: string; code: string | null; kind: SideKind; detail: string | null; onView: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-task-text-muted">{label}</span>
        {kind === "active" ? <Pill icon={<UserCheck />} tone="success">Active</Pill>
          : kind === "historical" ? <Pill icon={<History />} tone="warning">Historical</Pill>
          : <Pill icon={<Phone />} tone="neutral">Other name</Pill>}
      </div>
      <p className="line-clamp-2 break-words text-[15px] font-semibold leading-snug text-task-text sm:text-base" title={name}>{name}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span className="text-[13px] tabular-nums text-task-text-muted">{code ?? "No client ID"}</span>
        <button className="inline-flex min-h-8 items-center gap-1 text-[13px] font-semibold text-gold-secondary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onView} type="button">
          <Eye aria-hidden className="h-4 w-4" />View profile
        </button>
      </div>
      {detail ? <p className="text-xs leading-snug text-task-text-muted">{detail}</p> : null}
    </div>
  );
}

function sideHeads(item: Item, onPreview: (preview: Preview) => void): [ReactNode, ReactNode] {
  const a = item.a;
  const kindB = kindOfB(item);
  const view = (code: string, note: string | null = null) => () => onPreview({ code, note });
  const headA = <SideHead code={a.client_code} detail={null} kind="active" label="Record A" name={a.name ?? "Unnamed"} onView={view(a.client_code)} />;
  const headB = kindB === "alternate" ? (
    <SideHead code={null} detail={`Written with ${a.client_code}'s number; not a separate record.`} kind="alternate" label="Record B" name={item.otherName ?? "Unnamed"}
      onView={view(a.client_code, `"${item.otherName ?? "This name"}" is not a customer of its own: it is written with ${a.client_code}'s number. This is ${a.client_code}.`)} />
  ) : kindB === "historical" ? (
    <SideHead code={item.b!.client_code} detail={`Merged into ${a.client_code}; a snapshot from when it was joined.`} kind="historical" label="Record B" name={item.b!.name ?? "Unnamed"}
      onView={view(a.client_code, `${item.b!.client_code} was merged into ${a.client_code} and has no profile of its own. This is ${a.client_code}, the customer it is part of now.`)} />
  ) : (
    <SideHead code={item.b!.client_code} detail={null} kind="active" label="Record B" name={item.b!.name ?? "Unnamed"} onView={view(item.b!.client_code)} />
  );
  return [headA, headB];
}

const MATCH_ICON: Record<Match, ReactNode> = {
  same: <Equal aria-hidden className="h-3.5 w-3.5" />, different: <EqualNot aria-hidden className="h-3.5 w-3.5" />,
  missing: null, empty: null, unavailable: null,
};

/** The two records side by side, one row per field, with the records as the column headings. */
export function Comparison({ item, onPreview }: { item: Item; onPreview: (preview: Preview) => void }) {
  const kindB = kindOfB(item);
  const [mode, setMode] = useState<Mode>(() => recallView<Mode>("review-mode") ?? "all");
  const [pageA, setPageA] = useState<CustomerClientPage | null>(() => profiles.get(item.a.client_code) ?? null);
  const [pageB, setPageB] = useState<CustomerClientPage | null>(() => item.b && kindB === "active" ? profiles.get(item.b.client_code) ?? null : null);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Full profiles only for this pair's active records, after a short pause (quick next-next skips them).
  useEffect(() => {
    let current = true;
    const codes = [item.a.client_code, ...(item.b && kindB === "active" ? [item.b.client_code] : [])];
    const timer = window.setTimeout(() => {
      for (const [index, code] of codes.entries()) {
        const hit = profiles.get(code);
        if (hit) { (index === 0 ? setPageA : setPageB)(hit); continue; }
        loadCustomerClientPage(code)
          .then((value) => { profiles.set(code, value); if (profiles.size > 12) profiles.delete(profiles.keys().next().value!); if (current) (index === 0 ? setPageA : setPageB)(value); })
          .catch((reason: unknown) => { if (current) setDetailError(errorMessage(reason)); });
      }
    }, 250);
    return () => { current = false; window.clearTimeout(timer); };
  }, [item.a.client_code, item.b, kindB]);

  const rows = sideRows(item, kindB, pageA, pageB);
  const isDifference = (row: Row) => { const match = matchOf(row); return match === "different" || match === "missing"; };
  const isSimilarity = (row: Row) => matchOf(row) === "same";
  const visible = rows.filter((row) => mode === "all" || (mode === "key" ? row.key_field : mode === "similarities" ? isSimilarity(row) : isDifference(row)));
  const groups = GROUP_ORDER.map((group) => ({ group, rows: visible.filter((row) => row.group === group) })).filter((entry) => entry.rows.length);
  const [headA, headB] = sideHeads(item, onPreview);
  const COLS = "grid grid-cols-2 gap-x-4 px-3 sm:px-4 md:grid-cols-[minmax(9rem,15rem)_minmax(0,1fr)_minmax(0,1fr)_7.5rem]";

  return (
    <section aria-label="Comparison" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 py-3">
        <h3 className="text-base font-semibold text-task-text">Compare the fields</h3>
        <Segmented className="w-full sm:w-auto" fill label="Fields to compare" onChange={(next) => { rememberView("review-mode", next); setMode(next); }} options={[
          { value: "all", label: "All fields", count: rows.length },
          { value: "differences", label: "Differences", count: rows.filter(isDifference).length },
          { value: "similarities", label: "Similarities", count: rows.filter(isSimilarity).length },
          { value: "key", label: "Key fields" },
        ]} value={mode} />
      </div>
      {detailError ? <div className="mb-2"><Notice tone="danger">Fuller details could not be read: {detailError}. The fields from the review itself are shown.</Notice></div> : null}
      <div className="border-y border-task-border">
        {/* The records head their columns and stay in view while the fields scroll under them. */}
        <div className={cn(COLS, "sticky top-[calc(3.5rem_+_env(safe-area-inset-top))] z-10 items-start border-b-2 border-task-border bg-task-bg py-3 md:top-[8.5rem]")}>
          <span className="hidden pt-0.5 text-xs font-semibold uppercase tracking-wide text-task-text-muted md:block">Field</span>
          {headA}
          {headB}
          <span className="hidden pt-0.5 text-right text-xs font-semibold uppercase tracking-wide text-task-text-muted md:block">Match</span>
        </div>
        {groups.length === 0 ? <EmptyState title={mode === "differences" ? "No differences in these fields." : mode === "similarities" ? "Nothing is the same in these fields." : "No fields to show."} /> : groups.map(({ group, rows: list }) => (
          <section aria-label={group} key={group}>
            <h4 className="border-b border-task-border bg-task-muted/60 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-task-text-muted sm:px-4">{group}</h4>
            <dl>
              {list.map((row) => {
                const match = matchOf(row);
                return (
                  <div className={cn(COLS, "items-baseline gap-y-1 border-b border-l-[3px] border-b-task-border/70 py-2.5 last:border-b-0",
                    match === "different" ? "border-l-gold bg-gold/[0.07]" : match === "same" ? "border-l-success/60" : "border-l-transparent")} key={row.key}>
                    <dt className="col-span-2 flex items-baseline justify-between gap-2 text-xs font-medium text-task-text-muted md:col-span-1 md:text-[13px]">
                      {row.label}
                      <span className={cn("inline-flex items-center gap-1 text-[11px] font-semibold md:hidden", MATCH_CLASS[match])}>{MATCH_ICON[match]}{MATCH_TEXT[match]}</span>
                    </dt>
                    {[row.a, row.b].map((value, index) => (
                      <dd className="min-w-0 break-words text-sm text-task-text sm:text-[15px]" key={index}>
                        {value.note ? <span className="text-xs italic text-task-text-muted">{value.note}</span>
                          : value.kept === false ? <span aria-label="Not kept for this record" className="text-task-text-muted/70">·</span>
                          : value.text ?? <span aria-label="Not recorded" className="text-task-text-muted">—</span>}
                      </dd>
                    ))}
                    <dd className={cn("hidden items-center justify-end gap-1 text-xs font-semibold md:flex", MATCH_CLASS[match])}>{MATCH_ICON[match]}{MATCH_TEXT[match]}</dd>
                  </div>
                );
              })}
            </dl>
          </section>
        ))}
      </div>
      <p className="mt-2 text-xs text-task-text-muted">
        {kindB === "historical" ? "Record B is a snapshot from when it was joined: only the fields kept then are shown (· means not kept). " : kindB === "alternate" ? "Record B is an other name on Record A's number, not a record: · means it has no such field. " : ""}
        Matching values are evidence, not proof that two records are one person.
      </p>
    </section>
  );
}
