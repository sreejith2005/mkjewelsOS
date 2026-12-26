import { useEffect, useState, type ReactNode } from "react";
import { CalendarClock, Database, MapPin, Phone, ShoppingBag, Store, Tag } from "@/components/icons";
import { CRM_STORE_PATHS, crmCustomerPath, crmStoreOfClient, customerProfilePath, hasPermission } from "@jewelos/core";
import { visitResultLabel } from "@jewelos/core/activityBrief";
import { isCrmV2Merged, loadCrmV2Client360, type CrmV2Client360 } from "@jewelos/data/customers/crmV2";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Button } from "@/components/ui";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BackButton, EmptyState, ErrorPanel, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { channelLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { formatPhone, useServerRead } from "@/features/crm/CrmShared";
import { Client360Timeline } from "./Client360Timeline";
import { ContactTab, EnquiriesTab, FamilyTab, FollowUpsTab, PurchasesTab } from "./Client360Tabs";
import { FollowUpDrawer, RemarkDrawer, RemarksCard } from "./Client360Actions";
import { ConsentCard, ConsentDrawer, ConsentHistoryDrawer } from "./Client360Consent";
import { ClientOrdersTab } from "./ClientOrdersTab";
import { ClientBriefCard } from "./ClientBriefCard";
import { ClientFacts, ClientHead } from "./ClientHead";
import { WhatsAppMessage } from "@/features/calling/WhatsAppButtons";

type Tab = "overview" | "orders" | "timeline" | "visits" | "purchases" | "enquiries" | "forms_fms" | "follow_ups" | "family";
type Open = "follow_up" | "remark" | "consent" | "consent_history" | null;

/** Whole days between two instants, at least 0. */
export function journeyDays(first: string | null, latest: string | null): number | null {
  if (!first || !latest) return null;
  return Math.max(0, Math.round((new Date(latest).getTime() - new Date(first).getTime()) / 86_400_000));
}

/**
 * Client 360° (CRM V2, and CRM V1 since migration 0566): who the customer is on the left, their journey in the
 * middle (Overview and the full Timeline), and what matters next on the
 * right. Everything comes from the one customer master (migration 0532).
 */
export function Client360({ clientCode, navigate }: { clientCode: string; navigate: (to: string) => void }) {
  const read = useServerRead(() => loadCrmV2Client360(clientCode), [clientCode]);
  const [tab, setTab] = useState<Tab>("overview");
  const [open, setOpen] = useState<Open>(null);
  // Bumped after a follow-up, remark or consent is saved, so the tabs and cards read again.
  const [round, setRound] = useState(0);
  const changed = () => { setRound((value) => value + 1); read.reload(); };
  const merged = read.data && isCrmV2Merged(read.data) ? read.data.merged_into : null;
  useEffect(() => { if (merged) navigate(crmCustomerPath(merged)); }, [merged, navigate]);
  useEffect(() => { setTab("overview"); }, [clientCode]);

  const back = <BackButton label="Client database" onClick={() => navigate(CRM_STORE_PATHS[crmStoreOfClient(clientCode)].database)} />;
  if (read.error && !read.data) {
    const notFound = /not found/i.test(read.error);
    return <div>{back}{notFound
      ? <EmptyState title="Customer not found">No customer you can open has the ID {clientCode}.</EmptyState>
      : <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />}</div>;
  }
  if (!read.data || merged) return <div>{back}<SkeletonRows label="Loading the customer" rows={8} /></div>;
  const data = read.data as CrmV2Client360;
  const code = data.client.client_code;
  const name = data.client.name ?? code;

  return (
    <div>
      {back}
      <div className="grid items-start gap-4 lg:grid-cols-[21rem_minmax(0,1fr)] 2xl:grid-cols-[21rem_minmax(0,1fr)_20rem]">
        <aside aria-label="Customer identity" className="contents lg:block lg:space-y-4">
          <section aria-label="Client" className="ds-card client-glow min-w-0 p-5">
            <ClientHead data={data} navigate={navigate} onFollowUp={() => setOpen("follow_up")} onRemark={() => setOpen("remark")} title={<h1 className="break-words text-[1.625rem] font-extrabold leading-8 tracking-[-0.02em] text-task-text">{data.client.name ?? "Name not given"}</h1>} />
            <ClientFacts className="mt-5 border-t border-task-border pt-4" data={data} />
          </section>
          <div className="max-lg:order-4"><Identity data={data} navigate={navigate} /></div>
        </aside>
        <main aria-label="Customer workspace" className="ds-card min-w-0 p-4 sm:p-5">
          <ClientBriefCard data={data} key={code} />
          <Segmented historyKey="client360" label="Client 360 view" onChange={setTab} options={[
            { value: "overview", label: "Overview" },
            { value: "orders", label: "Orders" },
            { value: "timeline", label: "Timeline", count: data.journey.total },
            { value: "visits", label: "Visits", count: data.journey.counts.visit },
            { value: "purchases", label: "Purchases", count: data.journey.counts.purchase },
            { value: "enquiries", label: "Enquiries" },
            { value: "forms_fms", label: "Forms & FMS" },
            { value: "follow_ups", label: "Follow-ups", count: data.journey.follow_ups },
            { value: "family", label: "Family & referrals" },
          ]} value={tab} />
          <div className="mt-4">
            {tab === "overview" ? <Overview data={data} onTimeline={() => setTab("timeline")} />
              : tab === "orders" ? <ClientOrdersTab clientCode={code} key={code} navigate={navigate} />
              : tab === "timeline" ? <Client360Timeline branches={data.branches} clientCode={code} navigate={navigate} />
              : tab === "visits" || tab === "forms_fms" ? <ContactTab clientCode={code} key={tab} navigate={navigate} tab={tab} />
              : tab === "purchases" ? <PurchasesTab clientCode={code} navigate={navigate} />
              : tab === "enquiries" ? <EnquiriesTab clientCode={code} />
              : tab === "follow_ups" ? <FollowUpsTab clientCode={code} onChanged={changed} onCreate={() => setOpen("follow_up")} round={round} />
              : <FamilyTab clientCode={code} navigate={navigate} />}
          </div>
        </main>
        <Related consent={<ConsentCard clientCode={code} onHistory={() => setOpen("consent_history")} onRecord={() => setOpen("consent")} round={round} />}
          data={data} onTimeline={() => setTab("timeline")} remarks={<RemarksCard clientCode={code} onAdd={() => setOpen("remark")} onChanged={changed} round={round} />} />
      </div>
      {open === "follow_up" ? <FollowUpDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} onDone={changed} /> : null}
      {open === "remark" ? <RemarkDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} onDone={changed} /> : null}
      {open === "consent" ? <ConsentDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} onDone={changed} /> : null}
      {open === "consent_history" ? <ConsentHistoryDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

/** Who the client is on record: numbers, place, where they came from. */
function Identity({ data, navigate }: { data: CrmV2Client360; navigate: (to: string) => void }) {
  const auth = useOptionalAuth();
  const { client } = data;
  const phones = client.phones;
  const canMessage = hasPermission(auth?.access ?? null, "crm.make_calls") && hasPermission(auth?.access ?? null, "calls.view") && crmStoreOfClient(client.client_code) === "v1" && !client.do_not_call && phones.length > 0;
  const place = [client.locality, client.city, client.state, client.pincode].filter(Boolean).join(", ");
  return (
    <section aria-label="On record" className="ds-card p-4 sm:p-5">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3.5 text-[15px]">
        <Fact className="col-span-2" icon={<Phone />} label="Mobile">
          {phones.length ? phones.map((item, index) => <span className="block tabular-nums" key={`${item.kind}-${index}`}>{formatPhone(item.phone)}{item.kind !== "primary" ? <span className="text-task-text-muted"> · {titleCase(item.kind)}</span> : null}</span>) : "—"}
        </Fact>
        <Fact className="col-span-2" icon={<MapPin />} label="Location">{place || "—"}</Fact>
        <Fact label="Original source">{client.original_source ?? "—"}</Fact>
        <Fact label="Customer type">{client.customer_type ? titleCase(client.customer_type) : "—"}</Fact>
        <Fact label="Last interaction">{client.last_contacted_at ? formatDate(client.last_contacted_at) : "—"}</Fact>
        <Fact label="First seen">{client.first_seen_at ? formatDate(client.first_seen_at) : "—"}</Fact>
      </dl>
      {canMessage ? <WhatsAppMessage className="mt-3" clientCode={client.client_code} clientName={client.name} /> : null}
      {/* CRM V1's own customer page, where the record is corrected, verified and merged. */}
      {crmStoreOfClient(client.client_code) === "v1" ? (
        <Button className="mt-3 min-h-11 w-full rounded-2xl" onClick={() => navigate(customerProfilePath(client.client_code))} type="button" variant="secondary"><Database aria-hidden className="h-4 w-4" />Full record and edits</Button>
      ) : null}
    </section>
  );
}

function Overview({ data, onTimeline }: { data: CrmV2Client360; onTimeline: () => void }) {
  const { journey, sources } = data;
  const days = journeyDays(journey.first_interaction_at, journey.latest_interaction_at);
  const tiles: readonly [string, ReactNode][] = [
    ["First interaction", journey.first_interaction_at ? formatDate(journey.first_interaction_at) : "—"],
    ["Latest interaction", journey.latest_interaction_at ? formatDate(journey.latest_interaction_at) : "—"],
    ["Journey", days === null ? "—" : days === 0 ? "Same day" : `${days} day${days === 1 ? "" : "s"}`],
    ["Total interactions", journey.total],
    ["Store visits", journey.counts.visit],
    ["Branches visited", journey.branches_visited],
    ["Follow-ups", journey.open_follow_ups ? `${journey.follow_ups} (${journey.open_follow_ups} open)` : journey.follow_ups],
    ["Purchases", journey.counts.purchase],
    ["Last purchase", journey.last_purchase_at ? formatDate(journey.last_purchase_at) : "—"],
  ];
  return (
    <div className="space-y-6">
      {journey.total === 0 ? <EmptyState title="No contacts yet">This customer has no recorded contacts. A walk-in or a call adds the first one.</EmptyState> : null}
      <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3" data-testid="crm-v2-journey">
        {tiles.map(([label, value]) => (
          <div className="flex flex-col-reverse justify-end rounded-2xl bg-task-muted px-3.5 py-3 last:col-span-2 sm:last:col-span-1" key={label}>
            <dt className="text-xs text-task-text-muted">{label}</dt>
            <dd className="text-lg font-extrabold tabular-nums tracking-[-0.02em] text-task-text">{value}</dd>
          </div>
        ))}
      </dl>
      <section aria-labelledby="crm-v2-sources">
        <h2 className="text-base font-extrabold tracking-[-0.02em] text-task-text" id="crm-v2-sources">Where this customer came from</h2>
        <dl className="mt-2 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <Row label="Original source" value={sources.original_source} />
          <Row label="First captured" value={sources.first_capture_at ? formatDateTime(sources.first_capture_at) : null} />
          <Row label="Latest channel" value={sources.latest_channel ? channelLabel(sources.latest_channel) : null} />
          <Row label="Latest source" value={sources.latest_source} />
          <Row label="Conversion branch" value={sources.conversion_branch} hint="Where the first purchase happened" />
        </dl>
      </section>
      {journey.total ? <Button onClick={onTimeline} type="button" variant="secondary">View full timeline</Button> : null}
    </div>
  );
}

function Related({ data, onTimeline, remarks, consent }: { data: CrmV2Client360; onTimeline: () => void; remarks: ReactNode; consent: ReactNode }) {
  // A CRM V2 visit has no page of its own (migration 0535): the card opens the Timeline, which holds it.
  const open = (_code: string) => onTimeline();
  return (
    <aside aria-label="Related information" className="grid min-w-0 gap-4 sm:max-2xl:grid-cols-2 lg:max-2xl:col-start-2 [&>*]:min-w-0">
      {remarks}
      {consent}
      <Card icon={<Store />} title="Recent visit">
        {data.recent_visit ? <MiniEvent at={data.recent_visit.occurred_at} branch={data.recent_visit.branch} onOpen={() => open(data.recent_visit!.interaction_code)} outcome={data.recent_visit.outcome} /> : <Muted>No store visit yet.</Muted>}
      </Card>
      <Card icon={<ShoppingBag />} title="Latest purchase">
        {data.latest_purchase ? <MiniEvent at={data.latest_purchase.occurred_at} branch={data.latest_purchase.branch} onOpen={() => open(data.latest_purchase!.interaction_code)} outcome={data.latest_purchase.outcome} /> : <Muted>No purchase recorded.</Muted>}
      </Card>
      <Card icon={<CalendarClock />} title="Upcoming follow-up">
        {data.next_follow_up ? (
          <div className="text-sm">
            <p className="font-semibold text-task-text">{followUpLabel(data.next_follow_up.kind)}</p>
            <p className={cn("text-task-text-muted", new Date(data.next_follow_up.due_at) < new Date() && "font-semibold text-danger")}>
              {new Date(data.next_follow_up.due_at) < new Date() ? "Overdue since " : "Due "}{formatDate(data.next_follow_up.due_at)}
            </p>
            {data.next_follow_up.assigned_to ? <p className="text-task-text-muted">With {data.next_follow_up.assigned_to}</p> : null}
            {data.next_follow_up.reason ? <p className="mt-1 text-task-text">{data.next_follow_up.reason}</p> : null}
          </div>
        ) : <Muted>No open follow-up.</Muted>}
      </Card>
      <Card icon={<Tag />} title="Product categories">
        {data.categories.length ? (
          <ul className="space-y-1 text-sm">
            {data.categories.map((item) => (
              <li className="flex items-baseline justify-between gap-2" key={item.category}>
                <span className="min-w-0 truncate text-task-text">{item.category}</span>
                <span className="shrink-0 text-xs text-task-text-muted">{[item.seen ? `${item.seen} seen` : null, item.bought ? `${item.bought} bought` : null].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        ) : <Muted>No products recorded yet.</Muted>}
      </Card>
      <Card title="Contact preferences">
        <dl className="space-y-1 text-sm">
          <Row label="Preferred channel" value={data.client.communication_preference ? channelLabel(data.client.communication_preference) : null} />
          <Row label="Birthday on file" value={data.client.has_birthday ? "Yes" : "No"} />
          <Row label="Anniversary on file" value={data.client.has_anniversary ? "Yes" : "No"} />
        </dl>
      </Card>
    </aside>
  );
}

function MiniEvent({ at, branch, outcome, onOpen }: { at: string; branch: string | null; outcome: string | null; onOpen: () => void }) {
  return (
    <button className="w-full rounded-lg text-left text-sm hover:text-gold-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onOpen} type="button">
      <span className="block font-semibold text-task-text">{formatDate(at)}{branch ? ` · ${branch}` : ""}</span>
      {outcome ? <span className="block text-task-text-muted">{visitResultLabel(outcome)}</span> : null}
    </button>
  );
}

function Card({ title, icon, children }: { title: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <section className="ds-card p-4 sm:p-5">
      <h2 className="mb-3 flex items-center gap-2.5 text-base font-extrabold tracking-[-0.02em] text-task-text">
        {icon ? <span aria-hidden className="grid size-9 place-items-center rounded-xl bg-tint-gold text-tint-gold-ink [&>svg]:size-5">{icon}</span> : null}{title}
      </h2>
      {children}
    </section>
  );
}

function Fact({ label, icon, children, className }: { label: string; icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="flex items-center gap-1 text-[13px] text-task-text-muted">{icon ? <span aria-hidden className="inline-flex [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span> : null}{label}</dt>
      <dd className="mt-0.5 font-medium text-task-text">{children}</dd>
    </div>
  );
}

function Row({ label, value, hint }: { label: string; value: string | null; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-task-text-muted" title={hint}>{label}</dt>
      <dd className="min-w-0 truncate text-right font-medium text-task-text">{value ?? "—"}</dd>
    </div>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <p className="text-sm text-task-text-muted">{children}</p>;
}
