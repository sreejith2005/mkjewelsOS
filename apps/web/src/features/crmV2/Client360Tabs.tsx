import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarPlus, Check, X } from "@/components/icons";
import { crmCustomerPath } from "@jewelos/core";
import {
  CRM_V2_TAB_PAGE_SIZE, closeCrmV2FollowUp, loadCrmV2Family, loadCrmV2Tab,
  type CrmV2ContactRow, type CrmV2ContactTab, type CrmV2EnquiryRow, type CrmV2Family, type CrmV2FollowUpRow, type CrmV2TabPage,
} from "@jewelos/data/customers/crmV2";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorPanel, Pill, SkeletonRows } from "@/features/customers/crmUi";
import type { CustomerClientPage } from "@/features/customers/api";
import { appointmentLabel, channelLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { formatPhone, useServerRead } from "@/features/crm/CrmShared";
import { plainLine } from "@/features/customers/PlainNote";

type PagedTab = "visits" | "purchases" | "orders" | "forms_fms" | "enquiries" | "follow_ups" | "appointments";

/**
 * One tab's rows, a page at a time: the first page follows the customer and a
 * reload round; "Show more" appends only to the same customer and round.
 */
export function usePagedTab<T extends PagedTab>(clientCode: string, tab: T, round = 0) {
  const [state, setState] = useState<{ key: string; page: CrmV2TabPage<T> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const key = `${clientCode}|${tab}|${round}|${attempt}`;
  const keyRef = useRef(key);
  keyRef.current = key;
  useEffect(() => {
    let live = true;
    setError(null);
    loadCrmV2Tab(clientCode, tab)
      .then((page) => { if (live) setState({ key, page }); })
      .catch((caught: unknown) => { if (live) setError(errorMessage(caught)); });
    return () => { live = false; };
  }, [clientCode, tab, key]);
  const current = state && state.key === key ? state.page : null;
  const loadMore = useCallback(() => {
    if (!current || more) return;
    const asked = key;
    setMore(true);
    loadCrmV2Tab(clientCode, tab, current.rows.length)
      .then((page) => {
        if (keyRef.current !== asked) return;
        setState((previous) => previous && previous.key === asked ? { key: asked, page: { ...previous.page, rows: [...previous.page.rows, ...page.rows] } } : previous);
      })
      .catch((caught: unknown) => setError(errorMessage(caught)))
      .finally(() => setMore(false));
  }, [clientCode, current, key, more, tab]);
  return { page: current, error, loadingMore: more, hasMore: !!current && current.rows.length < current.total, loadMore, retry: () => setAttempt((value) => value + 1) };
}

function TabFrame<T extends PagedTab>({ tab, title, empty, children }: {
  tab: ReturnType<typeof usePagedTab<T>>; title?: ReactNode; empty: ReactNode; children: (rows: CrmV2TabPage<T>["rows"]) => ReactNode;
}) {
  if (tab.error && !tab.page) return <ErrorPanel message={tab.error} onRetry={tab.retry} />;
  if (!tab.page) return <SkeletonRows label="Loading" rows={4} />;
  return (
    <section className="space-y-2">
      {title ? <h3 className="flex items-center gap-2 text-sm font-semibold text-task-text">{title}<span className="rounded bg-task-muted px-1.5 text-xs tabular-nums text-task-text-muted">{tab.page.total}</span></h3> : null}
      {tab.page.rows.length ? children(tab.page.rows) : <p className="text-sm text-task-text-muted">{empty}</p>}
      {tab.error ? <ErrorPanel message={tab.error} /> : null}
      {tab.hasMore ? (
        <Button disabled={tab.loadingMore} onClick={tab.loadMore} type="button" variant="secondary">
          {tab.loadingMore ? "Loading…" : `Show ${Math.min(CRM_V2_TAB_PAGE_SIZE, tab.page.total - tab.page.rows.length)} more`}
        </Button>
      ) : null}
    </section>
  );
}

type OpenContact = ((code: string) => void) | undefined;

/** The contact's code: a link on CRM V1. A CRM V2 visit has no page of its own (migration 0535): there it is for reference. */
function ContactCode({ code, onOpen }: { code: string; onOpen: OpenContact }) {
  return onOpen
    ? <button aria-label={`Open interaction ${code}`} className="inline-flex min-h-8 items-center text-xs font-semibold text-gold-secondary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onOpen(code)} type="button">{code}</button>
    : <span className="inline-flex min-h-8 items-center text-xs text-task-text-muted">{code}</span>;
}

function ContactRows({ rows, kind, onOpen }: { rows: readonly CrmV2ContactRow[]; kind: CrmV2ContactTab; onOpen: OpenContact }) {
  return (
    <ul className="divide-y divide-task-border rounded-xl border border-task-border">
      {rows.map((row) => {
        const products = row.products.map((item) => [item.category, item.code ? `Tag ${item.code}` : null].filter(Boolean).join(", ")).filter(Boolean);
        return (
          <li className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2.5" key={row.interaction_code}>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-task-text">
                {row.date_given ? formatDateTime(row.occurred_at) : `No date (sheet read ${formatDate(row.occurred_at)})`}
                {kind === "visits" ? <Pill tone={row.bought ? "success" : "muted"}>{row.bought ? "Bought" : "Did not buy"}</Pill> : null}
                {kind === "forms_fms" && row.has_interaction_form ? <Pill tone="gold">Form</Pill> : null}
              </p>
              <p className="text-xs text-task-text-muted">
                {[kind === "forms_fms" ? [row.process_name, row.fms_stage].filter(Boolean).join(" · ") || row.source_label : channelLabel(row.channel), row.branch, row.staff ? `By ${row.staff}` : null].filter(Boolean).join(" · ")}
              </p>
              {row.outcome ? <p className="mt-0.5 text-sm text-task-text">{row.outcome}</p> : null}
              {products.length ? <p className="text-[13px] text-task-text-muted">{kind === "purchases" ? "Bought" : kind === "orders" ? "Ordered" : "Products"}: {products.join("; ")}</p> : null}
              {row.notes ? <p className="mt-1 line-clamp-2 text-[13px] text-task-text">{plainLine(row.notes)}</p> : null}
            </div>
            <ContactCode code={row.interaction_code} onOpen={onOpen} />
          </li>
        );
      })}
    </ul>
  );
}

export function ContactTab({ clientCode, tab, onOpen }: { clientCode: string; tab: "visits" | "forms_fms"; onOpen?: OpenContact }) {
  const state = usePagedTab(clientCode, tab);
  return (
    <TabFrame empty={tab === "visits" ? "No store or exhibition visit recorded." : "No contact came with a form or from an FMS process."} tab={state}>
      {(rows) => <ContactRows kind={tab} onOpen={onOpen} rows={rows} />}
    </TabFrame>
  );
}

/** Purchases and orders side by side: an order is not a completed purchase. */
export function PurchasesTab({ clientCode, onOpen }: { clientCode: string; onOpen?: OpenContact }) {
  const purchases = usePagedTab(clientCode, "purchases");
  const orders = usePagedTab(clientCode, "orders");
  return (
    <div className="space-y-6">
      <TabFrame empty="No completed purchase recorded." tab={purchases} title="Purchases">{(rows) => <ContactRows kind="purchases" onOpen={onOpen} rows={rows} />}</TabFrame>
      <TabFrame empty="No order placed." tab={orders} title="Orders placed">{(rows) => <ContactRows kind="orders" onOpen={onOpen} rows={rows} />}</TabFrame>
    </div>
  );
}

export function EnquiriesTab({ clientCode }: { clientCode: string }) {
  const state = usePagedTab(clientCode, "enquiries");
  return (
    <TabFrame empty="No enquiry recorded." tab={state}>
      {(rows) => (
        <ul className="divide-y divide-task-border rounded-xl border border-task-border">
          {rows.map((row: CrmV2EnquiryRow) => (
            <li className="px-3 py-2.5" key={row.enquiry_code}>
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-task-text">
                {row.received_at ? formatDateTime(row.received_at) : "Date not given"}
                <Pill tone={row.closed_at ? "muted" : "gold"}>{row.closed_at ? (row.outcome ? row.outcome.replace(/^\w/, (c) => c.toUpperCase()) : "Closed") : "Open"}</Pill>
                <span className="text-xs font-normal text-task-text-muted">{row.enquiry_code}</span>
              </p>
              <p className="text-xs text-task-text-muted">{[row.source_label, row.channel ? channelLabel(row.channel) : null, row.lead_source].filter(Boolean).join(" · ")}</p>
              <p className="mt-0.5 text-sm text-task-text">
                {[row.current_stage ? `Stage: ${row.current_stage}` : null, row.current_status, row.product_number ? `Product ${row.product_number}` : null].filter(Boolean).join(" · ") || "—"}
              </p>
              {!row.closed_at && (row.next_stage || row.next_due_at) ? (
                <p className="text-[13px] text-task-text-muted">Next: {[row.next_stage, row.next_due_at ? formatDate(row.next_due_at) : null, row.next_doer_name].filter(Boolean).join(" · ")}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </TabFrame>
  );
}

/** Its own code, and the contacts it came from and led to (CRM V1). */
function CameFrom({ code, links, onOpen }: { code: string; links: readonly (readonly [string, string | null | undefined])[]; onOpen: OpenContact }) {
  const known = links.filter((link): link is readonly [string, string] => Boolean(link[1]));
  if (!onOpen) return null;
  return <p className="flex flex-wrap items-center gap-x-2 text-xs text-task-text-muted"><span>{code}</span>{known.map(([label, contact]) => <span className="inline-flex items-center gap-1" key={label}>{label} <ContactCode code={contact} onOpen={onOpen} /></span>)}</p>;
}

/** Follow-ups (open first) with Mark done / Cancel, and appointments under them. */
export function FollowUpsTab({ clientCode, round, onCreate, onChanged, onOpen, record }: {
  clientCode: string; round: number; onCreate: () => void; onChanged: () => void;
  /** CRM V1: the contacts each came from and was closed by, from the client's record. */
  onOpen?: OpenContact; record?: CustomerClientPage | null;
}) {
  const followUps = usePagedTab(clientCode, "follow_ups", round);
  const appointments = usePagedTab(clientCode, "appointments", round);
  const fromFollowUp = new Map((record?.follow_ups ?? []).map((item) => [item.code, item]));
  const fromAppointment = new Map((record?.appointments ?? []).map((item) => [item.code, item]));
  const [closing, setClosing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = async (row: CrmV2FollowUpRow, status: "done" | "cancelled") => {
    setClosing(row.code); setError(null);
    try { await closeCrmV2FollowUp(row.code, status); onChanged(); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setClosing(null); }
  };
  return (
    <div className="space-y-6">
      <div className="flex justify-end"><Button onClick={onCreate} type="button"><CalendarPlus aria-hidden className="h-4 w-4" />Create follow-up</Button></div>
      {error ? <ErrorPanel message={error} /> : null}
      <TabFrame empty="No follow-up yet." tab={followUps} title="Follow-ups">
        {(rows) => (
          <ul className="divide-y divide-task-border rounded-xl border border-task-border">
            {rows.map((row: CrmV2FollowUpRow) => (
              <li className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start sm:gap-3" data-testid="crm-v2-follow-up" key={row.code}>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-task-text">
                    {followUpLabel(row.kind)}
                    <Pill tone={row.status === "pending" ? (row.overdue ? "danger" : "gold") : row.status === "done" ? "success" : "muted"}>
                      {row.status === "pending" ? (row.overdue ? "Overdue" : "Open") : row.status === "done" ? "Done" : "Cancelled"}
                    </Pill>
                  </p>
                  <p className={cn("text-xs text-task-text-muted", row.overdue && "font-semibold text-danger")}>
                    Due {formatDateTime(row.due_at)}{row.assigned_to ? ` · With ${row.assigned_to}` : ""}{row.closed_at ? ` · Closed ${formatDate(row.closed_at)}` : ""}
                  </p>
                  {row.reason ? <p className="mt-0.5 text-sm text-task-text">{row.reason}</p> : null}
                  <CameFrom code={row.code} links={[["From", fromFollowUp.get(row.code)?.origin_interaction_code], ["Closed by", fromFollowUp.get(row.code)?.closed_by_interaction_code]]} onOpen={onOpen} />
                </div>
                {row.status === "pending" ? (
                  <div className="flex shrink-0 flex-wrap gap-1">
                    <Button disabled={closing === row.code} onClick={() => void close(row, "done")} type="button" variant="secondary"><Check aria-hidden className="h-4 w-4" />Mark done</Button>
                    <Button disabled={closing === row.code} onClick={() => void close(row, "cancelled")} type="button" variant="ghost"><X aria-hidden className="h-4 w-4" />Cancel follow-up</Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </TabFrame>
      <TabFrame empty="No appointment." tab={appointments} title="Appointments">
        {(rows) => (
          <ul className="space-y-1 text-sm">
            {rows.map((row) => (
              <li className="flex flex-wrap gap-x-2" key={row.code}>
                <span className="font-semibold text-task-text">{appointmentLabel(row.type)}</span>
                <span className="text-task-text-muted">{formatDateTime(row.scheduled_at)}{row.branch ? ` · ${row.branch}` : ""} · {row.status.replace("_", " ")}</span>
                <CameFrom code={row.code} links={[["Booked in", fromAppointment.get(row.code)?.origin_interaction_code], ["Visit", fromAppointment.get(row.code)?.visit_interaction_code]]} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        )}
      </TabFrame>
    </div>
  );
}

/** Who-is-who checks (migration 0562), one sentence each around the other person's name. */
const CHECK_TEXT: Record<"ambiguous" | "shared_phone_check" | "same_name_check" | "possible_same_person", (other: ReactNode) => ReactNode> = {
  shared_phone_check: (other) => <>Shares a mobile number with {other}.</>,
  same_name_check: (other) => <>Same name as {other} in another family: possibly the same person.</>,
  ambiguous: (other) => <>A visit could also have been {other}&apos;s.</>,
  possible_same_person: (other) => <>Could be the same person as {other}.</>,
};

export function FamilyTab({ clientCode, navigate, onOpenClient }: { clientCode: string; navigate: (to: string) => void; onOpenClient?: ((code: string) => void) | undefined }) {
  const openClient = onOpenClient ?? ((code: string) => navigate(crmCustomerPath(code)));
  const read = useServerRead<CrmV2Family>(() => loadCrmV2Family(clientCode), [clientCode]);
  if (read.error && !read.data) return <ErrorPanel message={read.error} onRetry={read.reload} />;
  if (!read.data) return <SkeletonRows label="Loading" rows={4} />;
  const family = read.data;
  const link = (code: string | null, name: string | null) => code
    ? <button className="font-semibold text-task-text hover:text-gold-secondary hover:underline" onClick={() => openClient(code)} type="button">{name ?? code}</button>
    : <span className="font-semibold text-task-text">{name ?? "—"}</span>;
  const nothing = !family.checks?.length && !family.household && !family.referred_by && !family.referred_by_entries.length && !family.referrals_given.length;
  if (nothing) return <EmptyState title="No family or referrals recorded">Household members and referrals appear here once they are recorded (Add referrals in the CRM navigation).</EmptyState>;
  return (
    <div className="space-y-6 text-sm">
      {family.checks?.length ? (
        <section aria-label="Needs a check" className="rounded-xl border border-warning/45 bg-warning/10 px-3 py-2">
          <h3 className="text-sm font-semibold text-task-text">Needs a check</h3>
          <ul className="mt-1 space-y-1">
            {family.checks.map((check, index) => (
              <li className="text-task-text" key={`${check.reason}-${check.other_code ?? index}`}>
                {CHECK_TEXT[check.reason](check.other_code ? link(check.other_code, check.other_name) : <span className="font-semibold">{check.other_name ?? "another person"}</span>)}
                <span className="text-task-text-muted"> · {formatDate(check.created_at)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-task-text-muted">Nothing was merged. They stay separate people until someone checks.</p>
        </section>
      ) : null}
      {family.household ? (
        <section>
          <h3 className="text-sm font-semibold text-task-text">
            Family <span className="font-normal text-task-text-muted">{family.household.household_code} · {family.household.members.length} {family.household.members.length === 1 ? "member" : "members"}</span>
          </h3>
          <ul className="mt-2 grid gap-2 md:grid-cols-2">
            {family.household.members.map((member) => (
              <li className={cn("rounded-xl border px-3 py-2", member.is_this ? "border-gold/50 bg-gold/5" : "border-task-border bg-task-bg")} key={member.client_code}>
                <p className="flex flex-wrap items-center gap-2">
                  {member.is_this ? <span className="font-semibold text-task-text">{member.name ?? member.client_code}</span> : link(member.client_code, member.name)}
                  <span className="text-xs text-task-text-muted">{member.client_code}</span>
                  {member.is_this ? <Pill tone="gold">This customer</Pill> : null}
                  {member.is_main ? <Pill tone="muted">Main member</Pill> : null}
                </p>
                <dl className="mt-1 grid grid-cols-[7rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-[13px]">
                  <dt className="text-task-text-muted">Mobile</dt><dd className="text-task-text">{member.phone ? formatPhone(member.phone) : "None of their own"}</dd>
                  {member.billing_phone ? <><dt className="text-task-text-muted">Billing mobile</dt><dd className="text-task-text">{formatPhone(member.billing_phone)}</dd></> : null}
                  {member.used_phones?.length ? <><dt className="text-task-text-muted">Also used</dt><dd className="text-task-text">{member.used_phones.map(formatPhone).join(", ")} <span className="text-task-text-muted">(shared)</span></dd></> : null}
                  {member.visits !== undefined ? <><dt className="text-task-text-muted">Visits</dt><dd className="text-task-text">{member.visits}{member.last_visit_at ? <span className="text-task-text-muted"> · last {formatDate(member.last_visit_at)}</span> : null}</dd></> : null}
                </dl>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {family.referred_by || family.referred_by_entries.length ? (
        <section>
          <h3 className="text-sm font-semibold text-task-text">Referred by</h3>
          <ul className="mt-1 space-y-1">
            {family.referred_by ? <li>{link(family.referred_by.client_code, family.referred_by.name)}{family.referred_by.relation ? <span className="text-task-text-muted"> · {family.referred_by.relation}</span> : null}</li> : null}
            {family.referred_by_entries.filter((entry) => entry.client_code !== family.referred_by?.client_code).map((entry, index) => (
              <li key={`${entry.client_code ?? entry.name}-${index}`}>{link(entry.client_code, entry.name)}<span className="text-task-text-muted"> · {formatDate(entry.created_at)}</span></li>
            ))}
          </ul>
        </section>
      ) : null}
      <section>
        <h3 className="text-sm font-semibold text-task-text">Referrals given <span className="font-normal text-task-text-muted">{family.referrals_given.length}</span></h3>
        {family.referrals_given.length ? (
          <ul className="mt-1 space-y-1">
            {family.referrals_given.map((entry, index) => (
              <li key={`${entry.client_code ?? entry.phone}-${index}`}>
                {link(entry.client_code, entry.name)}
                <span className="text-task-text-muted"> · {[entry.phone ? formatPhone(entry.phone) : null, entry.branch, formatDate(entry.created_at)].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-task-text-muted">None recorded.</p>}
      </section>
    </div>
  );
}
