import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { EyeOff, GitMerge, ListChecks, Pencil, Trash2 } from "@/components/icons";
import { clientPageLabel, CRM_STORE_PATHS, crmCustomerPath, crmStoreOfClient, CUSTOMER_MASTER_PATH, CUSTOMER_VERIFY_STATUS_LABELS, customerInteractionPath, customerProfilePath, hasPermission } from "@jewelos/core";
import type { SummaryProof } from "@jewelos/core/clientSummary";
import type { CustomerTimelineFilter } from "@jewelos/data/customers/api";
import { isCrmV2Merged, loadCrmV2Client360, type CrmV2Client360 } from "@jewelos/data/customers/crmV2";
import { useOptionalAuth } from "@/auth/AuthContext";
import { ActionMenu } from "@/components/ActionMenu";
import { Button } from "@/components/ui";
import { replaceUrl } from "@/lib/backStack";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { customerDeleteRequest, loadCustomerProfileRead, type CustomerClientPage } from "@/features/customers/api";
import { crmReturnFor, goCrmBack, invalidateSharedListFilters, openFromCrm, recallView, rememberView, takePendingScroll } from "@/features/customers/crmSession";
import { CustomerMatchedStrip } from "@/features/customers/CustomerSearchProof";
import { CustomerRelationshipsPanel } from "@/features/customers/CustomerRelationshipsPanel";
import { CustomerVerificationPanel } from "@/features/customers/CustomerVerificationPanel";
import { clientText } from "@/features/customers/profileModel";
import { BackButton, backLabel, EmptyState, ErrorPanel, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { channelLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { useServerRead } from "@/features/crm/CrmShared";
import { Client360Timeline } from "./Client360Timeline";
import { ContactTab, EnquiriesTab, FamilyTab, FollowUpsTab, PurchasesTab } from "./Client360Tabs";
import { FollowUpDrawer, RemarkDrawer, RemarksCard } from "./Client360Actions";
import { ConsentCard, ConsentDrawer, ConsentHistoryDrawer, useConsent } from "./Client360Consent";
import { ClientAttention, attentionLines } from "./ClientAttention";
import { ClientOrdersTab } from "./ClientOrdersTab";
import { ContactCard, Fact, habitCards, LastRemark, LIFTED_KEYS, LikesCard, NextCard, ProductsCard, ProfileFold, PurchaseCard, VisitCard, WhoCard } from "./ClientProfileCards";
import { ClientSheets, ClientSourceCard } from "./ClientSourceCard";
import { ClientSummary, ClientTiles } from "./ClientSummary";
import { EditSpot, useClientEditing } from "./clientEdit";
import { useClientFacts } from "./clientFacts";
import { ProfileLanes, type LaneCard } from "./ProfileLanes";
import { DetailsGroup, recordDetailCards, RecordChannels, RecordMeta, RecordNotices, RecordOrigin, RecordReach, RecordRelations, ShowEmpty } from "./ClientRecord";
import { ClientHead } from "./ClientHead";
import { WhatsAppMessage } from "@/features/calling/WhatsAppButtons";

// Opened by a press, so they stay out of the page until then.
const CustomerMergeDrawer = lazy(() => import("@/features/customers/clientRecords").then((module) => ({ default: module.CustomerMergeDrawer })));
const ClientQuickEdit = lazy(() => import("@/features/customers/clientScreens").then((module) => ({ default: module.ClientQuickEdit })));
const DeleteClientsDialog = lazy(() => import("@/features/customers/clientScreens").then((module) => ({ default: module.DeleteClientsDialog })));
const SavedFilterClientDialog = lazy(() => import("@/features/customers/clientFilters").then((module) => ({ default: module.SavedFilterClientDialog })));
const RecordSources = lazy(() => import("@/features/customers/clientRecords").then((module) => ({ default: module.RecordSources })));

type Tab = "overview" | "orders" | "timeline" | "visits" | "purchases" | "enquiries" | "forms_fms" | "follow_ups" | "family" | "sources";
type Fold = "consent" | "verification" | "channels" | "origin";
type Open = "follow_up" | "remark" | "consent" | "consent_history" | "merge" | "saved" | "details" | "delete" | null;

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
 * the left, the summary and the tabs in the middle, what they like and what happened last on the right, every other field under it. A CRM V1
 * client comes with their whole record (migration 0648); a CRM V2 client has the same page without the parts only the
 * main client database has.
 */
export function Client360({ clientCode, navigate }: { clientCode: string; navigate: (to: string) => void }) {
  const v1 = crmStoreOfClient(clientCode) === "v1";
  // The address the page is at decides where its own links stay.
  const [path] = useState(() => window.location.pathname);
  const pathOf = path.startsWith(`${CUSTOMER_MASTER_PATH}/`) ? customerProfilePath : crmCustomerPath;
  const read = useServerRead<Readonly<{ overview: CrmV2Client360; record: CustomerClientPage | null }> | Readonly<{ merged_into: string }>>(async () => {
    if (v1) return loadCustomerProfileRead(clientCode);
    const overview = await loadCrmV2Client360(clientCode);
    return isCrmV2Merged(overview) ? overview : { overview, record: null };
  }, [clientCode]);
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
    : <BackButton label={backLabel(v1 ? clientPageLabel("list") : "Client Database")} onClick={() => navigate(database)} />;
  if (read.error && !loaded) {
    const notFound = /not found/i.test(read.error);
    return <div>{back}{notFound
      ? <EmptyState title="Customer not found">No customer you can open has the ID {clientCode}.</EmptyState>
      : <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />}</div>;
  }
  if (!loaded) return <div>{back}<ProfileSkeleton /></div>;
  return <Profile back={back} changed={changed} editing={editing} loaded={loaded} navigate={navigate} pathOf={pathOf} read={read} recordChanged={recordChanged} round={round} v1={v1} />;
}

type Loaded = Readonly<{ overview: CrmV2Client360; record: CustomerClientPage | null }>;
const PLACED: ReadonlySet<string> = LIFTED_KEYS;

function Profile({ loaded, navigate, v1, pathOf, back, read, editing, round, changed, recordChanged }: {
  loaded: Loaded; navigate: (to: string) => void; v1: boolean; pathOf: (code: string) => string; back: ReactNode; read: Readonly<{ error: string | null; loading: boolean; reload: () => void }>;
  editing: ReturnType<typeof useClientEditing>; round: number; changed: () => void; recordChanged: () => void;
}) {
  const access = useOptionalAuth()?.access ?? null;
  const { overview: data, record } = loaded;
  const code = data.client.client_code;
  const name = data.client.name ?? code;
  const [tab, setTabState] = useState<Tab>(() => (v1 ? recallView<Tab>(`profile-tab:${code}`) : null) ?? "overview");
  const [timelineKind, setTimelineKind] = useState<CustomerTimelineFilter>("all");
  const setTab = (next: Tab, kind: CustomerTimelineFilter = "all") => { if (v1) rememberView(`profile-tab:${code}`, next); setTimelineKind(kind); setTabState(next); };
  const [open, setOpen] = useState<Open>(null);
  const [showEmpty, setShowEmpty] = useState(false);
  const [folds, setFolds] = useState<ReadonlySet<Fold>>(new Set());
  const toggle = (fold: Fold) => setFolds((now) => { const next = new Set(now); if (!next.delete(fold)) next.add(fold); return next; });
  const facts = useClientFacts(code, data.journey.total, round);
  const consent = useConsent(code, round);
  const go = (to: string) => openFromCrm(navigate, to, name);
  const openClient = v1 ? (other: string) => go(pathOf(other)) : undefined;
  const openInteraction = v1 ? (interaction: string) => go(customerInteractionPath(interaction)) : undefined;
  /** What a press leads to comes into view, and takes the focus. */
  const reveal = (find: () => Element | null) => window.requestAnimationFrame(() => {
    const target = find();
    if (!(target instanceof HTMLElement)) return;
    target.scrollIntoView?.({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    if (target.tabIndex < 0) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  });
  const showTab = (next: Tab, kind?: CustomerTimelineFilter) => { setTab(next, kind); reveal(() => document.getElementById("client-tabs")); };
  // A CRM V2 contact has no page of its own (migration 0535), so there it opens the Timeline.
  const openContact = openInteraction ?? (() => showTab("timeline"));
  const showProof = (proof: SummaryProof) => {
    if (proof.kind === "tab") showTab(proof.tab);
    else if (proof.kind === "contact") openContact(proof.code);
    else if (proof.kind === "likes") reveal(() => document.getElementById("client-likes"));
    else { if (record) setTab("overview"); reveal(() => document.querySelector(`[data-field="${proof.key}"]`) ?? document.getElementById("client-likes")); }
  };
  const canEdit = record !== null && hasPermission(access, "customers.edit");
  const more = record ? [
    ...(hasPermission(access, "customers.merge") && !record.archived ? [{ label: "Merge", icon: GitMerge, onSelect: () => setOpen("merge") }] : []),
    // A person's word about a saved filter that keeps clients out of All clients (0653).
    ...(hasPermission(access, "customers.manage_saved_filters") ? [{ label: "Saved filters", icon: EyeOff, onSelect: () => setOpen("saved") }] : []),
    ...(canEdit ? [{ label: "All details", icon: ListChecks, onSelect: () => { editing.stop(); setOpen("details"); } }] : []),
    ...(hasPermission(access, "customers.delete") && !record.archived ? [{ label: "Delete", icon: Trash2, onSelect: () => setOpen("delete") }] : []),
  ] : [];
  const canSeeHistory = hasPermission(access, "customers.view_edit_history") || hasPermission(access, "customers.edit");

  const verification = record?.verification ?? null;
  const { journey, sources } = data;
  const { provenance } = data;
  // The standard source (0682); the source as recorded from a server before it.
  const origin = provenance ? provenance.basis === "none" ? null : provenance.label
    : (record ? clientText(record, "first_origin") : null) ?? sources.original_source ?? data.client.original_source;
  const lines = attentionLines({ data, consent: consent.data, consentError: consent.error, onRetryConsent: consent.reload, record, verification });
  const showFold = (fold: Fold) => { setFolds((now) => new Set([...now, fold])); reveal(() => document.getElementById(`client-${fold}`)); };
  const days = journeyDays(journey.first_interaction_at, journey.latest_interaction_at);

  const head = (
    <section aria-label="Client" className="ds-card client-glow relative min-w-0 p-5">
      <div className="absolute right-3 top-3 z-10 flex items-center">
        {canEdit ? <button aria-pressed={editing.active} className={cn("inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", editing.active ? "bg-gold/20 text-task-text" : "text-task-text-muted hover:bg-task-muted hover:text-task-text")} onClick={() => editing.active ? editing.stop() : editing.start()} type="button"><Pencil aria-hidden className="h-4 w-4" />Edit</button> : null}
        {more.length ? <ActionMenu className="reading-keep" items={more} label="More" /> : null}
      </div>
      <ClientHead data={data} type={record ? { client: data.client.segment === "buyer" || (Array.isArray(record.client.buyer_marks) && record.client.buyer_marks.length > 0), edit: <EditSpot label="Client or lead" target={{ kind: "segment" }} /> } : undefined} meta={record ? <RecordMeta record={record} /> : undefined} navigate={navigate} onFollowUp={() => setOpen("follow_up")} onRemark={() => setOpen("remark")} title={(
        <div className="relative mx-auto w-fit max-w-full px-7">
          <h1 className="break-words text-2xl font-extrabold leading-8 tracking-[-0.02em] text-task-text">{data.client.name ?? "Name not given"}</h1>
          <EditSpot label="Name" target={{ kind: "name" }} />
          {canEdit && !editing.active && hasPermission(access, "customers.edit_identity") ? <button aria-label="Correct the name" className="absolute right-0 top-0.5 grid size-7 place-items-center rounded-lg text-task-text-muted opacity-60 hover:bg-task-muted hover:opacity-100 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={(event) => editing.start({ kind: "name" }, "Name", event.currentTarget.parentElement!)} type="button"><Pencil aria-hidden className="h-3.5 w-3.5" /></button> : null}
        </div>
      )} />
    </section>
  );
  const contact = <ContactCard data={data} facts={facts} message={record ? <MessageClient data={data} /> : null} onFamily={() => showTab("family")} phones={record ? <RecordReach record={record} /> : null} record={record} />;
  const summary = (
    <div className="space-y-4">
      {record ? <RecordNotices onChanged={recordChanged} record={record} /> : null}
      <ClientAttention lines={lines} onShow={showFold} />
      {record ? <CustomerMatchedStrip clientCode={code} /> : null}
      <ClientSummary data={data} facts={facts} onProof={showProof} source={origin} />
      <ClientTiles data={data} facts={facts} onOpen={(next) => showTab(next, next === "timeline" ? "call" : "all")} />
    </div>
  );
  const workspace = (
    <section aria-label="Client views" className="ds-card min-w-0 scroll-mt-24 p-4 outline-none sm:p-5" id="client-tabs" tabIndex={-1}>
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
        {tab === "overview" ? (
          <div className="space-y-5">
            {journey.total === 0 ? <EmptyState title="No contacts yet">This customer has no recorded contacts. A walk-in or a call adds the first one.</EmptyState> : null}
            <WhoCard empty={journey.total ? <EmptyState title="Little is known about them yet.">Press Remark to write down what you learn when you talk to them.</EmptyState> : null} facts={facts} record={record} source={origin} />
            <LastRemark facts={facts} names={[data.client.name, ...(facts.persona?.staff ?? []).map((item) => item.name), ...data.branches]} onOpen={openContact} />
          </div>
        ) : tab === "orders" ? <ClientOrdersTab clientCode={code} key={code} navigate={navigate} />
          : tab === "timeline" ? <Client360Timeline branches={data.branches} clientCode={code} key={timelineKind} onOpen={openInteraction} persona={facts.personaRead} startKind={timelineKind} />
          : tab === "visits" || tab === "forms_fms" ? <ContactTab clientCode={code} key={tab} onOpen={openInteraction} tab={tab} />
          : tab === "purchases" ? <PurchasesTab clientCode={code} onOpen={openInteraction} />
          : tab === "enquiries" ? <EnquiriesTab clientCode={code} />
          : tab === "follow_ups" ? <FollowUpsTab clientCode={code} onChanged={changed} onCreate={() => setOpen("follow_up")} onOpen={openInteraction} record={record} round={round} />
          : tab === "sources" && record ? <Suspense fallback={<SkeletonRows label="Loading" rows={5} />}><RecordSources canEdit={canEdit} canSeeHistory={canSeeHistory} sheets={provenance ? <ClientSheets all sheets={provenance.sheets} /> : null} sheetCount={provenance?.sheets.length ?? 0} onChanged={recordChanged} record={record} refresh={round} /></Suspense>
          : <>
            <FamilyTab clientCode={code} navigate={navigate} onOpenClient={openClient} />
            {record && openClient ? <div className="mt-6"><CustomerRelationshipsPanel clientCode={code} extra={<RecordRelations onOpenClient={openClient} record={record} />} onChanged={recordChanged} onOpenClient={openClient} refresh={round} /></div> : null}
          </>}
      </div>
    </section>
  );
  const details = recordDetailCards(record, PLACED);
  // In the order of a phone; `at` is the column on 2, 3 and 4 columns.
  const cards: readonly LaneCard[] = [
    { key: "head", node: head, at: { 2: 0, 3: 0, 4: 0 } },
    { key: "summary", node: summary, at: { 2: 1, 3: 1, 4: [1, 2] } },
    { key: "likes", node: <LikesCard data={data} facts={facts} record={record} />, at: { 3: 2, 4: 3 } },
    { key: "views", node: workspace, at: { 2: 1, 3: 1, 4: [1, 2] } },
    { key: "contact", node: contact, at: { 2: 0, 3: 0, 4: 0 } },
    { key: "source", node: <ClientSourceCard provenance={provenance} />, at: { 2: 0, 3: 0, 4: 0 } },
    { key: "visit", node: <VisitCard data={data} onOpen={openContact} />, at: { 3: 2, 4: 3 } },
    { key: "purchase", node: <PurchaseCard data={data} facts={facts} onOpen={openContact} /> },
    { key: "next", node: <NextCard data={data} /> },
    { key: "remarks", node: <RemarksCard clientCode={code} onAdd={() => setOpen("remark")} onChanged={changed} round={round} /> },
    { key: "products", node: <ProductsCard onOpen={openContact} record={record} /> },
    { key: "history", node: (
      <DetailsGroup title="History with us">
        <Fact label="First contact">{journey.first_interaction_at ? formatDate(journey.first_interaction_at) : "None"}</Fact>
        <Fact label="Latest contact">{journey.latest_interaction_at ? formatDate(journey.latest_interaction_at) : "None"}</Fact>
        {days !== null ? <Fact label="Knows us for">{days === 0 ? "One day" : `${days.toLocaleString("en-IN")} day${days === 1 ? "" : "s"}`}</Fact> : null}
        <Fact label="All contacts">{journey.total.toLocaleString("en-IN")}</Fact>
        <Fact label="Branches visited">{journey.branches_visited}</Fact>
        <Fact label="Follow-ups">{journey.open_follow_ups ? `${journey.follow_ups} (${journey.open_follow_ups} open)` : journey.follow_ups}</Fact>
        {record ? null : <>
          <Fact label="Customer type">{data.client.customer_type ? titleCase(data.client.customer_type) : "Not recorded"}</Fact>
          <Fact label="First seen">{data.client.first_seen_at ? formatDate(data.client.first_seen_at) : "Not recorded"}</Fact>
        </>}
      </DetailsGroup>
    ) },
    ...habitCards(facts, record), ...details.cards,
  ];

  return editing.provide(
    <div className={editing.active ? "pb-20" : undefined}>
      {back}
      {read.error ? <div className="mb-3"><ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /></div> : null}
      <ShowEmpty.Provider value={showEmpty}><ProfileLanes cards={cards} moment={`${tab}|${showEmpty}|${facts.ready}`} /></ShowEmpty.Provider>
      {details.empty ? <Button aria-pressed={showEmpty} className="mt-4 min-h-10 w-full" onClick={() => setShowEmpty((value) => !value)} type="button" variant="ghost">{showEmpty ? "Hide all empty fields" : `Show all ${details.empty} empty fields`}</Button> : null}
      <div className="mt-4 grid items-start gap-3 lg:grid-cols-2">
        <ProfileFold id="client-consent" note={consent.data?.statuses.some((row) => row.status === "opted_out") ? "Something is refused" : null} onToggle={() => toggle("consent")} open={folds.has("consent")} title="Marketing consent"><ConsentCard onHistory={() => setOpen("consent_history")} onRecord={() => setOpen("consent")} read={consent} /></ProfileFold>
        {verification && record ? <ProfileFold id="client-verification" note={verification.status ? CUSTOMER_VERIFY_STATUS_LABELS[verification.status] : "Not checked yet"} onToggle={() => toggle("verification")} open={folds.has("verification")} title="Verification">
          <div className="[&>.ds-card]:rounded-none [&>.ds-card]:border-0 [&>.ds-card]:p-0 [&>.ds-card]:shadow-none"><CustomerVerificationPanel clientId={String(record.client.id)} onChange={recordChanged} phones={record.phones} value={verification} /></div>
        </ProfileFold> : null}
        <ProfileFold id="client-channels" onToggle={() => toggle("channels")} open={folds.has("channels") || editing.active} title="Channels and preferences">
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            {record ? <RecordChannels record={record} /> : null}
            <Fact label="Preferred channel">{data.client.communication_preference ? channelLabel(data.client.communication_preference) : "Not asked"}</Fact>
            <Fact label="Birthday on file">{data.client.has_birthday ? "Yes" : "No"}</Fact>
            <Fact label="Anniversary on file">{data.client.has_anniversary ? "Yes" : "No"}</Fact>
          </dl>
        </ProfileFold>
        <ProfileFold id="client-origin" onToggle={() => toggle("origin")} open={folds.has("origin") || editing.active} title="Where the data came from">
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            {record ? <RecordOrigin record={record} source={provenance?.label ?? data.client.original_source} standard={Boolean(provenance)} /> : null}
            <Fact label={provenance ? "First record in" : "Original source"}>{sources.original_source ?? "Not recorded"}</Fact>
            <Fact label="First captured">{sources.first_capture_at ? formatDateTime(sources.first_capture_at) : "Not recorded"}</Fact>
            <Fact label="Latest channel">{sources.latest_channel ? channelLabel(sources.latest_channel) : "None"}</Fact>
            <Fact label="Latest source">{sources.latest_source ?? "None"}</Fact>
            {sources.conversion_branch ? <Fact label="Store of the first purchase">{sources.conversion_branch}</Fact> : null}
          </dl>
        </ProfileFold>
      </div>
      {open === "follow_up" ? <FollowUpDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} onDone={changed} /> : null}
      {open === "remark" ? <RemarkDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} onDone={changed} /> : null}
      {open === "consent" ? <ConsentDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} onDone={changed} /> : null}
      {open === "consent_history" ? <ConsentHistoryDrawer clientCode={code} clientName={name} onClose={() => setOpen(null)} /> : null}
      <Suspense fallback={null}>
        {open === "saved" ? <SavedFilterClientDialog code={code} name={name} onClose={() => { setOpen(null); invalidateSharedListFilters(); }} /> : null}
        {open === "details" ? <ClientQuickEdit code={code} name={name} onChanged={recordChanged} onClose={() => setOpen(null)} /> : null}
        {open === "delete" ? <DeleteClientsDialog onClose={() => setOpen(null)} onDeleted={() => { setOpen(null); invalidateSharedListFilters(); changed(); }} request={customerDeleteRequest(null, [code])} /> : null}
        {open === "merge" ? <CustomerMergeDrawer clientCode={code} onClose={() => setOpen(null)} onMerged={(kept) => { setOpen(null); invalidateSharedListFilters(); if (kept === code) changed(); else navigate(pathOf(kept)); }} /> : null}
      </Suspense>
      {editing.node}
    </div>,
  );
}

function MessageClient({ data: { client } }: { data: CrmV2Client360 }) {
  const access = useOptionalAuth()?.access ?? null;
  const can = hasPermission(access, "crm.make_calls") && hasPermission(access, "calls.view") && crmStoreOfClient(client.client_code) === "v1" && !client.do_not_call && client.phones.length > 0;
  return can ? <WhatsAppMessage className="mt-3" clientCode={client.client_code} clientName={client.name} /> : null;
}
