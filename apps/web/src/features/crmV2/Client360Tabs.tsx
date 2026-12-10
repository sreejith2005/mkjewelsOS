import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarPlus, Check, ExternalLink, X } from "lucide-react";
import { crmV2ClientPath, customerInteractionPath } from "@jewelos/core";
import {
  CRM_V2_TAB_PAGE_SIZE, closeCrmV2FollowUp, loadCrmV2Family, loadCrmV2Tab,
  type CrmV2ContactRow, type CrmV2ContactTab, type CrmV2EnquiryRow, type CrmV2Family, type CrmV2FollowUpRow, type CrmV2TabPage,
} from "@jewelos/data/customers/crmV2";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorPanel, Pill, SkeletonRows } from "@/features/customers/crmUi";
import { appointmentLabel, channelLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { formatPhone, useServerRead } from "@/features/crm/CrmShared";

type PagedTab = "visits" | "purchases" | "orders" | "forms_fms" | "enquiries" | "follow_ups" | "appointments";

/**
 * One tab's rows, a page at a time: the first page follows the customer and a
 * reload round; "Show more" appends only to the same customer and round.
 */
export function usePagedTab<T extends PagedTab>(clientCode: string, tab: T, round = 0) {
  const [state, setState] = useState<{ key: string; page: CrmV2TabPage<T> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const key = `${clientCode}|${tab}|${round}`;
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
  return { page: current, error, loadingMore: more, hasMore: !!current && current.rows.length < current.total, loadMore };
}

function TabFrame<T extends PagedTab>({ tab, title, empty, children }: {
  tab: ReturnType<typeof usePagedTab<T>>; title?: ReactNode; empty: ReactNode; children: (rows: CrmV2TabPage<T>["rows"]) => ReactNode;
}) {
  if (tab.error && !tab.page) return <ErrorPanel message={tab.error} />;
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

function ContactRows({ rows, navigate, kind }: { rows: readonly CrmV2ContactRow[]; navigate: (to: string) => void; kind: CrmV2ContactTab }) {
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
              {row.notes ? <p className="mt-1 line-clamp-2 text-[13px] text-task-text">{row.notes}</p> : null}
            </div>
            <button className="inline-flex min-h-8 items-center gap-1 text-xs font-semibold text-gold-secondary hover:underline" onClick={() => navigate(customerInteractionPath(row.interaction_code))} type="button">
              <ExternalLink aria-hidden className="h-3.5 w-3.5" />{row.interaction_code}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function ContactTab({ clientCode, tab, navigate }: { clientCode: string; tab: "visits" | "forms_fms"; navigate: (to: string) => void }) {
  const state = usePagedTab(clientCode, tab);
  return (
    <TabFrame empty={tab === "visits" ? "No store or exhibition visit recorded." : "No contact came with a form or from an FMS process."} tab={state}>
      {(rows) => <ContactRows kind={tab} navigate={navigate} rows={rows} />}
    </TabFrame>
  );
}

/** Purchases and orders side by side: an order is not a completed purchase. */
export function PurchasesTab({ clientCode, navigate }: { clientCode: string; navigate: (to: string) => void }) {
  const purchases = usePagedTab(clientCode, "purchases");
  const orders = usePagedTab(clientCode, "orders");
  return (
    <div className="space-y-6">
      <TabFrame empty="No completed purchase recorded." tab={purchases} title="Purchases">{(rows) => <ContactRows kind="purchases" navigate={navigate} rows={rows} />}</TabFrame>
      <TabFrame empty="No order placed." tab={orders} title="Orders placed">{(rows) => <ContactRows kind="orders" navigate={navigate} rows={rows} />}</TabFrame>
      <p className="text-xs text-task-text-muted">Orders are kept apart from purchases: an order counts as a purchase only when it is billed.</p>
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

/** Follow-ups (open first) with Mark done / Cancel, and appointments under them. */
export function FollowUpsTab({ clientCode, round, onCreate, onChanged }: { clientCode: string; round: number; onCreate: () => void; onChanged: () => void }) {
  const followUps = usePagedTab(clientCode, "follow_ups", round);
  const appointments = usePagedTab(clientCode, "appointments", round);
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
              </li>
            ))}
          </ul>
        )}
      </TabFrame>
    </div>
  );
}

export function FamilyTab({ clientCode, navigate }: { clientCode: string; navigate: (to: string) => void }) {
  const read = useServerRead<CrmV2Family>(() => loadCrmV2Family(clientCode), [clientCode]);
  if (read.error && !read.data) return <ErrorPanel message={read.error} onRetry={read.reload} />;
  if (!read.data) return <SkeletonRows label="Loading" rows={4} />;
  const family = read.data;
  const link = (code: string | null, name: string | null) => code
    ? <button className="font-semibold text-task-text hover:text-gold-secondary hover:underline" onClick={() => navigate(crmV2ClientPath(code))} type="button">{name ?? code}</button>
    : <span className="font-semibold text-task-text">{name ?? "—"}</span>;
  const nothing = !family.household && !family.referred_by && !family.referred_by_entries.length && !family.referrals_given.length;
  if (nothing) return <EmptyState title="No family or referrals recorded">Household members and referrals appear here once they are recorded (Add referrals in the CRM menu).</EmptyState>;
  return (
    <div className="space-y-6 text-sm">
      {family.household ? (
        <section>
          <h3 className="text-sm font-semibold text-task-text">Household <span className="font-normal text-task-text-muted">{family.household.household_code}</span></h3>
          <ul className="mt-1 space-y-1">
            {family.household.members.map((member) => (
              <li className="flex items-center gap-2" key={member.client_code}>
                {member.is_this ? <span className="font-semibold text-task-text">{member.name ?? member.client_code} (this customer)</span> : link(member.client_code, member.name)}
                {member.is_main ? <Pill tone="muted">Main member</Pill> : null}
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
