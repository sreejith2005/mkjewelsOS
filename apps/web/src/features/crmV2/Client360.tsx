import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarClock, EyeOff, GitMerge, MapPin, Pencil, Phone, ShoppingBag, Store, Tag } from "@/components/icons";
import { CRM_STORE_PATHS, crmCustomerPath, crmStoreOfClient, CUSTOMER_MASTER_PATH, customerInteractionPath, customerProfilePath, hasPermission } from "@jewelos/core";
import { visitResultLabel } from "@jewelos/core/activityBrief";
import { isCrmV2Merged, loadCrmClientPersona, loadCrmV2Client360, type CrmV2Client360 } from "@jewelos/data/customers/crmV2";
import { useOptionalAuth } from "@/auth/AuthContext";
import { ActionMenu } from "@/components/ActionMenu";
import { Button } from "@/components/ui";
import { replaceUrl } from "@/lib/backStack";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadCustomerProfileRead, type CustomerClientPage } from "@/features/customers/api";
import { crmReturnFor, goCrmBack, invalidateSharedListFilters, openFromCrm, recallView, rememberView, takePendingScroll } from "@/features/customers/crmSession";
import { CustomerMatchedStrip } from "@/features/customers/CustomerSearchProof";
import { CustomerRelationshipsPanel } from "@/features/customers/CustomerRelationshipsPanel";
import { CustomerVerificationPanel } from "@/features/customers/CustomerVerificationPanel";
import { BackButton, EmptyState, ErrorPanel, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { channelLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { formatPhone, useServerRead } from "@/features/crm/CrmShared";
import { Client360Timeline } from "./Client360Timeline";
import { ContactTab, EnquiriesTab, FamilyTab, FollowUpsTab, PurchasesTab } from "./Client360Tabs";
import { FollowUpDrawer, RemarkDrawer, RemarksCard } from "./Client360Actions";
import { ConsentCard, ConsentDrawer, ConsentHistoryDrawer } from "./Client360Consent";
import { ClientOrdersTab } from "./ClientOrdersTab";
import { EditSpot, useClientEditing } from "./clientEdit";
import { ClientBriefCard } from "./ClientBriefCard";
import { ClientPersonaCard } from "./ClientPersonaCard";
import { OnRecord, ProductsLookedAt, RecordDetails, RecordMeta, RecordNotices, RecordRelations } from "./ClientRecord";
import { ClientFacts, ClientHead } from "./ClientHead";
import { WhatsAppMessage } from "@/features/calling/WhatsAppButtons";

// Opened by a press, so they stay out of the page until then.
const CustomerMergeDrawer = lazy(() => import("@/features/customers/CustomerMergeDrawer").then((module) => ({ default: module.CustomerMergeDrawer })));
const SavedFilterClientDialog = lazy(() => import("@/features/customers/CustomerSavedFilters").then((module) => ({ default: module.SavedFilterClientDialog })));
const RecordSources = lazy(() => import("./ClientRecordSources").then((module) => ({ default: module.RecordSources })));

type Tab = "overview" | "orders" | "timeline" | "visits" | "purchases" | "enquiries" | "forms_fms" | "follow_ups" | "family" | "sources";
type Open = "follow_up" | "remark" | "consent" | "consent_history" | "merge" | "saved" | null;

/** Puts the page back where it was once what was on screen is there again (its sections load on their own). */
function useScrollBack(ready: boolean) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !ready) return;
    done.current = true;
    const y = takePendingScroll(window.location.pathname);
    if (!y) return;
    const until = Date.now() + 4000;
    let frame = 0;
    const stop = () => window.cancelAnimationFrame(frame);
    const step = () => {
      const reached = document.documentElement.scrollHeight - window.innerHeight >= y;
      if (reached || Date.now() > until) window.scrollTo({ top: y });
      else frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    // A person who scrolls first decides for themselves.
    window.addEventListener("wheel", stop, { once: true, passive: true });
    window.addEventListener("touchstart", stop, { once: true, passive: true });
    return () => { stop(); window.removeEventListener("wheel", stop); window.removeEventListener("touchstart", stop); };
  }, [ready]);
}

/** Whole days between two instants, at least 0. */
export function journeyDays(first: string | null, latest: string | null): number | null {
  if (!first || !latest) return null;
  return Math.max(0, Math.round((new Date(latest).getTime() - new Date(first).getTime()) / 86_400_000));
}

/** The page before its first read, in the shape it will have. */
function ProfileSkeleton() {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[21rem_minmax(0,1fr)] 2xl:grid-cols-[21rem_minmax(0,1fr)_20rem]">
      <div className="space-y-4"><div className="ds-card min-h-[25rem] p-5"><SkeletonRows label="Loading the customer" rows={6} /></div><div aria-hidden className="ds-card hidden min-h-[18rem] lg:block" /></div>
      <div aria-hidden className="ds-card min-h-[44rem] p-5"><SkeletonRows label="" rows={8} /></div>
      <div aria-hidden className="ds-card hidden min-h-[18rem] 2xl:block" />
    </div>
  );
}

/**
 * The one client profile (owner 2026-12-26), at /crm/clients/<code> and /crm/master/c/<code>: who the client is on
 * the left, their journey and every field held about them in the middle, what matters next on the right. A CRM V1
 * client comes with their whole record (migration 0648); a CRM V2 client has the same page without the parts only the
 * main client database has.
 */
export function Client360({ clientCode, navigate }: { clientCode: string; navigate: (to: string) => void }) {
  const v1 = crmStoreOfClient(clientCode) === "v1";
  // The address the page is at decides where its own links stay.
  const [path] = useState(() => window.location.pathname);
  const pathOf = path.startsWith(`${CUSTOMER_MASTER_PATH}/`) ? customerProfilePath : crmCustomerPath;
  const access = useOptionalAuth()?.access ?? null;
  const read = useServerRead<Readonly<{ overview: CrmV2Client360; record: CustomerClientPage | null }> | Readonly<{ merged_into: string }>>(async () => {
    if (v1) return loadCustomerProfileRead(clientCode);
    const overview = await loadCrmV2Client360(clientCode);
    return isCrmV2Merged(overview) ? overview : { overview, record: null };
  }, [clientCode]);
  const [tab, setTabState] = useState<Tab>(() => (v1 ? recallView<Tab>(`profile-tab:${clientCode}`) : null) ?? "overview");
  const setTab = (next: Tab) => { if (v1) rememberView(`profile-tab:${clientCode}`, next); setTabState(next); };
  const [open, setOpen] = useState<Open>(null);
  // Bumped after a follow-up, remark, consent or correction is saved, so the tabs and cards read again.
  const [round, setRound] = useState(0);
  const changed = () => { setRound((value) => value + 1); read.reload(); };
  const merged = read.data && "merged_into" in read.data ? read.data.merged_into : null;
  useEffect(() => {
    if (!merged) return;
    // In place, so Back does not return to the merged client and be sent here again.
    if (v1) replaceUrl(pathOf(merged));
    navigate(pathOf(merged));
  }, [merged, navigate]);
  const loaded = read.data && "overview" in read.data ? read.data : null;
  const recordChanged = () => { invalidateSharedListFilters(); changed(); };
  const editing = useClientEditing({ code: loaded?.overview.client.client_code ?? clientCode, record: loaded?.record ?? null, onChanged: recordChanged });
  useScrollBack(loaded !== null);

  const from = v1 ? crmReturnFor(path) : null;
  const database = CRM_STORE_PATHS[crmStoreOfClient(clientCode)].database;
  const back = from
    ? <BackButton historyBack={false} label={`Back to ${from.label}`} onClick={() => goCrmBack(navigate, path, database)} />
    : <BackButton label="Client database" onClick={() => navigate(database)} />;
  if (read.error && !loaded) {
    const notFound = /not found/i.test(read.error);
    return <div>{back}{notFound
      ? <EmptyState title="Customer not found">No customer you can open has the ID {clientCode}.</EmptyState>
      : <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />}</div>;
  }
  if (!loaded) return <div>{back}<ProfileSkeleton /></div>;
  const { overview: data, record } = loaded;
  const code = data.client.client_code;
  const name = data.client.name ?? code;
  const go = (to: string) => openFromCrm(navigate, to, name);
  const openClient = v1 ? (other: string) => go(pathOf(other)) : undefined;
  const openInteraction = v1 ? (interaction: string) => go(customerInteractionPath(interaction)) : undefined;
  const canEdit = record !== null && hasPermission(access, "customers.edit");
  const more = record ? [
    ...(hasPermission(access, "customers.merge") && !record.archived ? [{ label: "Merge", icon: GitMerge, onSelect: () => setOpen("merge") }] : []),
    // A person's word about a saved filter that keeps clients out of All clients (0653).
    ...(hasPermission(access, "customers.manage_saved_filters") ? [{ label: "Saved filters", icon: EyeOff, onSelect: () => setOpen("saved") }] : []),
  ] : [];
  const canSeeHistory = hasPermission(access, "customers.view_edit_history") || hasPermission(access, "customers.edit");

  return editing.provide(
    <div className={editing.active ? "pb-20" : undefined}>
      {back}
      {read.error ? <div className="mb-3"><ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /></div> : null}
      <div className="grid items-start gap-4 lg:grid-cols-[21rem_minmax(0,1fr)] 2xl:grid-cols-[21rem_minmax(0,1fr)_20rem]">
        <aside aria-label="Customer identity" className="contents lg:block lg:space-y-4">
          <section aria-label="Client" className="ds-card client-glow relative min-w-0 p-5">
            <div className="absolute right-3 top-3 z-10 flex items-center">
              {canEdit ? <button aria-pressed={editing.active} className={cn("inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", editing.active ? "bg-gold/20 text-task-text" : "text-task-text-muted hover:bg-task-muted hover:text-task-text")} onClick={() => editing.active ? editing.stop() : editing.start()} type="button"><Pencil aria-hidden className="h-4 w-4" />Edit</button> : null}
              {more.length ? <ActionMenu items={more} label="More" /> : null}
            </div>
            <ClientHead data={data} meta={record ? <RecordMeta record={record} /> : undefined} navigate={navigate} onFollowUp={() => setOpen("follow_up")} onRemark={() => setOpen("remark")} title={(
              <div className="relative mx-auto w-fit max-w-full px-7">
                <h1 className="break-words text-[1.625rem] font-extrabold leading-8 tracking-[-0.02em] text-task-text">{data.client.name ?? "Name not given"}</h1>
                <EditSpot label="Name" target={{ kind: "name" }} />
                {canEdit && !editing.active && hasPermission(access, "customers.edit_identity") ? <button aria-label="Correct the name" className="absolute right-0 top-0.5 grid size-7 place-items-center rounded-lg text-task-text-muted opacity-60 hover:bg-task-muted hover:opacity-100 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={(event) => editing.start({ kind: "name" }, "Name", event.currentTarget.parentElement!)} type="button"><Pencil aria-hidden className="h-3.5 w-3.5" /></button> : null}
              </div>
            )} />
            <ClientFacts className="mt-5 border-t border-task-border pt-4" data={data} />
          </section>
          <div className="max-lg:order-4">{record ? <OnRecord message={<MessageClient data={data} />} record={record} source={data.client.original_source} /> : <Identity data={data} />}</div>
        </aside>
        <main aria-label="Customer workspace" className="ds-card min-w-0 p-4 sm:p-5">
          {record ? <><RecordNotices onChanged={recordChanged} record={record} /><CustomerMatchedStrip clientCode={code} /></> : null}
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
            ...(record ? [{ value: "sources" as const, label: "Sources & history" }] : []),
          ]} value={tab} />
          <div className="mt-4">
            {tab === "overview" ? <Overview data={data} onTimeline={() => setTab("timeline")} persona={record ? <Persona clientCode={code} /> : null} record={record ? <RecordDetails record={record} /> : null} />
              : tab === "orders" ? <ClientOrdersTab clientCode={code} key={code} navigate={navigate} />
              : tab === "timeline" ? <Client360Timeline branches={data.branches} clientCode={code} onOpen={openInteraction} />
              : tab === "visits" || tab === "forms_fms" ? <ContactTab clientCode={code} key={tab} onOpen={openInteraction} tab={tab} />
              : tab === "purchases" ? <PurchasesTab clientCode={code} onOpen={openInteraction} />
              : tab === "enquiries" ? <><EnquiriesTab clientCode={code} />{record && openInteraction ? <ProductsLookedAt onOpen={openInteraction} record={record} /> : null}</>
              : tab === "follow_ups" ? <FollowUpsTab clientCode={code} onChanged={changed} onCreate={() => setOpen("follow_up")} onOpen={openInteraction} record={record} round={round} />
              : tab === "sources" && record ? <Suspense fallback={<SkeletonRows label="Loading" rows={5} />}><RecordSources canSeeHistory={canSeeHistory} canEdit={canEdit} onChanged={recordChanged} record={record} refresh={round} /></Suspense>
              : <>
                <FamilyTab clientCode={code} navigate={navigate} onOpenClient={openClient} />
                {record && openClient ? <div className="mt-6"><CustomerRelationshipsPanel clientCode={code} extra={<RecordRelations onOpenClient={openClient} record={record} />} onChanged={recordChanged} onOpenClient={openClient} refresh={round} /></div> : null}
              </>}
          </div>
        </main>
        <Related consent={<ConsentCard clientCode={code} onHistory={() => setOpen("consent_history")} onRecord={() => setOpen("consent")} round={round} />}
          data={data} onOpen={openInteraction ?? (() => setTab("timeline"))} remarks={<RemarksCard clientCode={code} onAdd={() => setOpen("remark")} onChanged={changed} round={round} />}
          verification={record?.verification ? <CustomerVerificationPanel clientId={String(record.client.id)} onChange={recordChanged} phones={record.phones} value={record.verification} /> : null} />
      </div>
      {open === "follow_up" ? <FollowUpDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} onDone={changed} /> : null}
      {open === "remark" ? <RemarkDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} onDone={changed} /> : null}
      {open === "consent" ? <ConsentDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} onDone={changed} /> : null}
      {open === "consent_history" ? <ConsentHistoryDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} /> : null}
      <Suspense fallback={null}>
        {open === "saved" ? <SavedFilterClientDialog code={code} name={data.client.name ?? code} onClose={() => { setOpen(null); invalidateSharedListFilters(); }} /> : null}
        {open === "merge" ? <CustomerMergeDrawer clientCode={code} onClose={() => setOpen(null)} onMerged={(kept) => { setOpen(null); invalidateSharedListFilters(); if (kept === code) changed(); else navigate(pathOf(kept)); }} /> : null}
      </Suspense>
      {editing.node}
    </div>,
  );
}

/** Who the client is, on the Overview. Its journey strip is left out: the tiles under it say the same. */
function Persona({ clientCode }: { clientCode: string }) {
  const read = useServerRead(() => loadCrmClientPersona(clientCode), [clientCode]);
  if (read.data) return <ClientPersonaCard journey={false} persona={read.data} />;
  if (read.error) return <ErrorPanel message={`The client persona could not be read. ${read.error}`} onRetry={read.reload} />;
  return read.loading ? <SkeletonRows label="Loading the client persona" rows={3} /> : null;
}

function MessageClient({ data: { client } }: { data: CrmV2Client360 }) {
  const access = useOptionalAuth()?.access ?? null;
  const can = hasPermission(access, "crm.make_calls") && hasPermission(access, "calls.view") && crmStoreOfClient(client.client_code) === "v1" && !client.do_not_call && client.phones.length > 0;
  return can ? <WhatsAppMessage className="mt-3" clientCode={client.client_code} clientName={client.name} /> : null;
}

/** Who a CRM V2 client is on record: numbers, place, where they came from. */
function Identity({ data }: { data: CrmV2Client360 }) {
  const { client } = data;
  const phones = client.phones;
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
    </section>
  );
}

function Overview({ data, onTimeline, persona, record }: { data: CrmV2Client360; onTimeline: () => void; persona: ReactNode; record: ReactNode }) {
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
      {persona}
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
      {record}
    </div>
  );
}

/** `onOpen` opens the contact; a CRM V2 visit has no page of its own (migration 0535), so there it opens the Timeline. */
function Related({ data, onOpen, remarks, consent, verification }: { data: CrmV2Client360; onOpen: (code: string) => void; remarks: ReactNode; consent: ReactNode; verification: ReactNode }) {
  return (
    <aside aria-label="Related information" className={cn("grid min-w-0 gap-4", verification && "items-start", "sm:max-2xl:grid-cols-2 lg:max-2xl:col-start-2 [&>*]:min-w-0")}>
      {remarks}
      {verification}
      {consent}
      <Card icon={<Store />} title="Recent visit">
        {data.recent_visit ? <MiniEvent at={data.recent_visit.occurred_at} branch={data.recent_visit.branch} onOpen={() => onOpen(data.recent_visit!.interaction_code)} outcome={data.recent_visit.outcome} /> : <Muted>No store visit yet.</Muted>}
      </Card>
      <Card icon={<ShoppingBag />} title="Latest purchase">
        {data.latest_purchase ? <MiniEvent at={data.latest_purchase.occurred_at} branch={data.latest_purchase.branch} onOpen={() => onOpen(data.latest_purchase!.interaction_code)} outcome={data.latest_purchase.outcome} /> : <Muted>No purchase recorded.</Muted>}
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
