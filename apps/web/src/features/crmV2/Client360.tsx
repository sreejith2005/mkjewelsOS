import { useEffect, useState, type ReactNode } from "react";
import { CalendarClock, ClipboardList, Database, MapPin, Phone, ShoppingBag, Store, Tag } from "lucide-react";
import { CRM_V2_PATH, crmV2ClientPath, crmWalkinRegisterPath, customerInteractionPath, customerProfilePath, hasPermission } from "@jewelos/core";
import { isCrmV2Merged, loadCrmV2Client360, type CrmV2Client360 } from "@jewelos/data/customers/crmV2";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Button } from "@/components/ui";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BackButton, EmptyState, ErrorPanel, Pill, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { channelLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { formatPhone, useServerRead } from "@/features/crm/CrmShared";
import { Client360Timeline } from "./Client360Timeline";

type Tab = "overview" | "timeline";

/** Whole days between two instants, at least 0. */
export function journeyDays(first: string | null, latest: string | null): number | null {
  if (!first || !latest) return null;
  return Math.max(0, Math.round((new Date(latest).getTime() - new Date(first).getTime()) / 86_400_000));
}

/**
 * Client 360° (CRM V2): who the customer is on the left, their journey in the
 * middle (Overview and the full Timeline), and what matters next on the
 * right. Everything comes from the one customer master (migration 0531).
 */
export function Client360({ clientCode, navigate }: { clientCode: string; navigate: (to: string) => void }) {
  const read = useServerRead(() => loadCrmV2Client360(clientCode), [clientCode]);
  const [tab, setTab] = useState<Tab>("overview");
  const merged = read.data && isCrmV2Merged(read.data) ? read.data.merged_into : null;
  useEffect(() => { if (merged) navigate(crmV2ClientPath(merged)); }, [merged, navigate]);
  useEffect(() => { setTab("overview"); }, [clientCode]);

  const back = <BackButton label="CRM V2" onClick={() => navigate(CRM_V2_PATH)} />;
  if (read.error && !read.data) {
    const notFound = /not found/i.test(read.error);
    return <div>{back}{notFound
      ? <EmptyState title="Customer not found">No customer you can open has the ID {clientCode}.</EmptyState>
      : <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />}</div>;
  }
  if (!read.data || merged) return <div>{back}<SkeletonRows label="Loading the customer" rows={8} /></div>;
  const data = read.data as CrmV2Client360;

  return (
    <div>
      {back}
      <div className="grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)_17rem]">
        <Identity data={data} navigate={navigate} />
        <main aria-label="Customer workspace" className="min-w-0">
          <Segmented fill label="Client 360 view" onChange={setTab} options={[{ value: "overview", label: "Overview" }, { value: "timeline", label: "Timeline", count: data.journey.total }]} value={tab} />
          <div className="mt-4">
            {tab === "overview"
              ? <Overview data={data} onTimeline={() => setTab("timeline")} />
              : <Client360Timeline branches={data.branches} clientCode={data.client.client_code} navigate={navigate} />}
          </div>
        </main>
        <Related data={data} navigate={navigate} />
      </div>
    </div>
  );
}

function Identity({ data, navigate }: { data: CrmV2Client360; navigate: (to: string) => void }) {
  const auth = useOptionalAuth();
  const canWalkin = !!auth?.access && hasPermission(auth.access, "crm.walkin");
  const { client } = data;
  const primary = client.phones[0]?.phone ?? null;
  const place = [client.locality, client.city, client.state, client.pincode].filter(Boolean).join(", ");
  return (
    <aside aria-label="Customer identity" className="min-w-0 space-y-4">
      <div>
        <h1 className="page-title break-words">{client.name ?? "Name not given"}</h1>
        <p className="mt-0.5 text-sm font-semibold tabular-nums text-task-text-muted">{client.client_code}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {client.verify_status === "verified" ? <Pill tone="success">Verified</Pill> : null}
          {client.do_not_call ? <Pill tone="danger">Do not call</Pill> : null}
          {client.archived ? <Pill tone="warning">Archived</Pill> : null}
          {client.franchise ? <Pill tone="muted">{client.franchise}</Pill> : null}
        </div>
      </div>
      <dl className="space-y-3 text-sm">
        <Fact icon={<Phone />} label="Mobile">
          {client.phones.length ? client.phones.map((item) => <span className="block tabular-nums" key={item.phone}>{formatPhone(item.phone)}{item.kind !== "primary" ? <span className="text-task-text-muted"> · {titleCase(item.kind)}</span> : null}</span>) : "—"}
        </Fact>
        <Fact icon={<MapPin />} label="Location">{place || "—"}</Fact>
        <Fact label="Original source">{client.original_source ?? "—"}</Fact>
        <Fact label="Customer type">{client.customer_type ? titleCase(client.customer_type) : "—"}</Fact>
        <Fact label="Last interaction">{client.last_contacted_at ? formatDate(client.last_contacted_at) : "—"}</Fact>
        <Fact label="First seen">{client.first_seen_at ? formatDate(client.first_seen_at) : "—"}</Fact>
      </dl>
      <div className="flex flex-col gap-2">
        {canWalkin ? (
          <Button onClick={() => navigate(crmWalkinRegisterPath({ phone: primary ? primary.replace(/^91(?=\d{10}$)/, "") : null, name: client.name }))} type="button">
            <ClipboardList aria-hidden className="h-4 w-4" />Add walk-in
          </Button>
        ) : null}
        <Button onClick={() => navigate(customerProfilePath(client.client_code))} type="button" variant="ghost">
          <Database aria-hidden className="h-4 w-4" />Open in Client database
        </Button>
      </div>
    </aside>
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
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-task-border bg-task-border sm:grid-cols-3" data-testid="crm-v2-journey">
        {tiles.map(([label, value]) => (
          <div className="bg-task-bg px-3 py-2.5 last:col-span-2 sm:last:col-span-1" key={label}>
            <dt className="text-xs text-task-text-muted">{label}</dt>
            <dd className="mt-0.5 text-base font-semibold tabular-nums text-task-text">{value}</dd>
          </div>
        ))}
      </dl>
      <section aria-labelledby="crm-v2-sources">
        <h2 className="text-base font-semibold text-task-text" id="crm-v2-sources">Where this customer came from</h2>
        <dl className="mt-2 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <Row label="Original source" value={sources.original_source} />
          <Row label="First captured" value={sources.first_capture_at ? formatDateTime(sources.first_capture_at) : null} />
          <Row label="Latest channel" value={sources.latest_channel ? channelLabel(sources.latest_channel) : null} />
          <Row label="Latest source" value={sources.latest_source} />
          <Row label="Conversion branch" value={sources.conversion_branch} hint="Where the first purchase happened" />
        </dl>
        <p className="mt-2 text-xs text-task-text-muted">The original source is kept from the first contact; later visits never replace it.</p>
      </section>
      {journey.total ? <Button onClick={onTimeline} type="button" variant="secondary">View full timeline</Button> : null}
    </div>
  );
}

function Related({ data, navigate }: { data: CrmV2Client360; navigate: (to: string) => void }) {
  const open = (code: string) => navigate(customerInteractionPath(code));
  return (
    <aside aria-label="Related information" className="min-w-0 space-y-4">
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
      {outcome ? <span className="block text-task-text-muted">{outcome}</span> : null}
    </button>
  );
}

function Card({ title, icon, children }: { title: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-task-border bg-task-bg p-3">
      <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-task-text-muted">
        {icon ? <span aria-hidden className="inline-flex [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span> : null}{title}
      </h2>
      {children}
    </section>
  );
}

function Fact({ label, icon, children }: { label: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt className="flex items-center gap-1 text-xs text-task-text-muted">{icon ? <span aria-hidden className="inline-flex [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span> : null}{label}</dt>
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
