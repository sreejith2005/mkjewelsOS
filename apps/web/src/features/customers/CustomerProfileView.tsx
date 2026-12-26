import { PageTitle } from "@/components/shell/sectionChrome";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarClock, GitMerge, MessageCircle, Orbit, Pencil, Phone, SlidersHorizontal } from "@/components/icons";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Button, Notice } from "@/components/ui";
import { errorMessage, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_FOLLOW_UP_GROUP_LABELS, CUSTOMER_STAGE_LABELS, customerBusinessDay, daysAgoLabel, formatPhone, groupCustomerFollowUps, hasPermission, isMaskedPhone,
  customerPageLayout, type CustomerDataProblem, type CustomerFollowUpGroup, type CustomerLifecycleStage, type CustomerTimelineSort,
} from "@jewelos/core";
import { loadCustomerClientPage, setCustomerDataReview, type CustomerAppointment, type CustomerClientPage, type CustomerFollowUp } from "./api";
import { invalidateSharedListFilters, rememberView, recallView, takePendingScroll } from "./crmSession";
import { CustomerMatchedStrip } from "./CustomerSearchProof";
import { BackButton, Disclosure, ErrorPanel, KeyFact, Panel, Pill, SkeletonRows, type PillTone } from "./crmUi";
import { CustomerEditDrawer, CustomerEditHistoryPanel } from "./CustomerEditDrawer";
import { CustomerMergeDrawer, CustomerMergesPanel } from "./CustomerMergeDrawer";
import { CustomerRelationshipsPanel } from "./CustomerRelationshipsPanel";
import { CustomerSourcesPanel, CustomizeViewDrawer, useCustomerViewPrefs } from "./CustomerViewPrefs";
import { CustomerTimeline, RecentActivity, useCustomerTimeline } from "./CustomerTimeline";
import { CustomerVerificationPanel, VerificationBadge } from "./CustomerVerificationPanel";
import { appointmentLabel, followUpLabel, formatDate, formatDateTime } from "./format";
import { InfoRow, splitTags, Tags } from "./parts";
import { clientCount, clientText, fieldOf, firstSourceLabel, otherFacts, PROFILE_GROUPS, profileFact, type ProfileFact } from "./profileModel";
import { useBackTab } from "@/lib/backStack";

export { TimelineEntry } from "./CustomerTimeline";

type Tab = "overview" | "activity";

/**
 * A customer set aside from the main list for bad data (migration 0451), and
 * the button that moves them back in or sets them aside again (0452).
 */
function DataProblemNotice({ page, onChanged }: { page: CustomerClientPage; onChanged: (main: boolean) => void }) {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const problems = page.data_problems ?? [];
  if (!problems.length) return null;
  const labels = problems.map((key) => CUSTOMER_DATA_PROBLEM_LABELS[key as CustomerDataProblem] ?? key.replace(/_/g, " ")).join(", ");
  const inMain = page.data_review === "main";
  const decide = async (main: boolean) => {
    if (saving) return;
    setSaving(true); setFailure(null);
    try { await setCustomerDataReview(String(page.client.client_code), main); invalidateSharedListFilters(); onChanged(main); }
    catch (reason) { setFailure(errorMessage(reason)); } finally { setSaving(false); }
  };
  return (
    <Notice tone={inMain ? "neutral" : "task"}>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-0 flex-1">
          Data problem: {labels}.{" "}
          {inMain
            ? `Moved into the main customer list${page.data_reviewed_by ? ` by ${page.data_reviewed_by}` : ""}${page.data_reviewed_at ? ` on ${formatDate(page.data_reviewed_at)}` : ""}.`
            : "Set aside: not in the main customer list (find it under Filters, Data problems)."}
        </span>
        {page.can_review_data ? <Button className="min-h-9" disabled={saving} onClick={() => void decide(!inMain)} variant="secondary">{inMain ? "Set aside again" : "Move to main list"}</Button> : null}
      </span>
      {failure ? <span className="mt-1 block text-danger">{failure}</span> : null}
    </Notice>
  );
}

/** Old name kept for the interaction page: a titled card. */
export function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return <Panel count={count} title={title}>{children}</Panel>;
}

/** Old name kept for the interaction page: one label and value. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <InfoRow label={label}>{children}</InfoRow>;
}

export function CodeLink({ code, onOpen, label }: { code: string; onOpen: (code: string) => void; label?: string }) {
  return <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={() => onOpen(code)} type="button">{label ?? code}</button>;
}

function FactRow({ fact }: { fact: ProfileFact }) {
  return <InfoRow current={fact.current} earlier={fact.earlier} empty={fact.value === null} label={fact.label}>{fact.value}</InfoRow>;
}

/** "Show empty fields" for the whole page (owner 2026-12-12: every filled section open, empty fields hidden until asked). */
const ShowEmptyContext = createContext(false);

/** A group of facts: filled ones first; empty ones behind one labelled control (or all shown with the page's "Show empty fields"). */
function FactGroup({ title, facts, defaultOpen, extra }: { title: string; facts: readonly ProfileFact[]; defaultOpen: boolean; extra?: ReactNode }) {
  const showAllEmpty = useContext(ShowEmptyContext);
  const [ownShowEmpty, setShowEmpty] = useState(false);
  const showEmpty = showAllEmpty || ownShowEmpty;
  const filled = facts.filter((fact) => fact.value !== null || fact.earlier.length);
  const empty = facts.filter((fact) => fact.value === null && !fact.earlier.length);
  return (
    <div className="border-b border-task-border px-3 last:border-b-0">
      <Disclosure count={filled.length} defaultOpen={defaultOpen && (filled.length > 0 || Boolean(extra))} title={title}>
        <dl className="pb-1">
          {extra}
          {filled.map((fact) => <FactRow fact={fact} key={fact.key} />)}
          {showEmpty ? empty.map((fact) => <FactRow fact={fact} key={fact.key} />) : null}
        </dl>
        {empty.length && !showAllEmpty ? (
          <button className="mb-2 min-h-8 text-xs font-semibold text-task-text-muted hover:text-task-text" onClick={() => setShowEmpty((value) => !value)} type="button">
            {showEmpty ? "Hide empty fields" : `Show ${empty.length} empty field${empty.length === 1 ? "" : "s"}`}
          </button>
        ) : null}
      </Disclosure>
    </div>
  );
}

const FOLLOW_UP_TONE: Record<CustomerFollowUpGroup, PillTone> = { overdue: "danger", today: "warning", upcoming: "gold", done: "success", cancelled: "muted", other: "neutral" };

function FollowUpRow({ item, group, onOpenInteraction }: { item: CustomerFollowUp; group: CustomerFollowUpGroup; onOpenInteraction: (code: string) => void }) {
  return (
    <li className="border-b border-task-border/70 py-2 last:border-b-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-sm font-semibold text-task-text">{followUpLabel(item.kind)}</span>
        <span className={cn("text-[13px] tabular-nums", group === "overdue" ? "font-semibold text-danger" : "text-task-text")}>{formatDate(item.due_at)}</span>
      </div>
      <p className="text-xs text-task-text-muted">
        <Pill className="mr-1.5 h-5" tone={FOLLOW_UP_TONE[group]}>{group === "overdue" || group === "today" || group === "upcoming" ? `Pending · ${CUSTOMER_FOLLOW_UP_GROUP_LABELS[group]}` : titleCase(item.status)}</Pill>
        {[item.assigned_to ? `For ${item.assigned_to}` : null, item.reason].filter(Boolean).join(" · ")}
      </p>
      {item.origin_interaction_code || item.closed_by_interaction_code ? (
        <p className="mt-0.5 text-xs text-task-text-muted">
          {item.origin_interaction_code ? <>From <CodeLink code={item.origin_interaction_code} onOpen={onOpenInteraction} /></> : null}
          {item.closed_by_interaction_code ? <> · Closed by <CodeLink code={item.closed_by_interaction_code} onOpen={onOpenInteraction} /></> : null}
        </p>
      ) : null}
    </li>
  );
}

/** Follow-ups by urgency: overdue, today and upcoming open; completed and cancelled folded. */
function FollowUpsPanel({ items, today, onOpenInteraction }: { items: readonly CustomerFollowUp[]; today: string; onOpenInteraction: (code: string) => void }) {
  const grouped = groupCustomerFollowUps(items, today);
  const countOf = (group: CustomerFollowUpGroup) => grouped.find((item) => item.group === group)?.items.length ?? 0;
  const summary: { group: CustomerFollowUpGroup; tone: PillTone }[] = [
    { group: "overdue", tone: "danger" }, { group: "today", tone: "warning" }, { group: "upcoming", tone: "gold" }, { group: "done", tone: "success" },
  ];
  return (
    <Panel count={items.length} id="customer-follow-ups" title="Follow-ups">
      {items.length === 0 ? <p className="py-3 text-sm text-task-text-muted">No follow-ups.</p> : (
        <>
          <ul aria-label="Follow-ups by status" className="flex flex-wrap gap-1.5 py-2">
            {summary.map(({ group, tone }) => <li key={group}><Pill tone={countOf(group) ? tone : "muted"}>{CUSTOMER_FOLLOW_UP_GROUP_LABELS[group]} {countOf(group)}</Pill></li>)}
          </ul>
          {grouped.map(({ group, items: list }) => {
            const active = group === "overdue" || group === "today" || group === "upcoming";
            const body = <ul>{list.map((item) => <FollowUpRow group={group} item={item} key={item.code} onOpenInteraction={onOpenInteraction} />)}</ul>;
            return active ? (
              <section aria-label={CUSTOMER_FOLLOW_UP_GROUP_LABELS[group]} className="border-t border-task-border pt-1" key={group}>
                <h3 className={cn("pt-1 text-xs font-semibold", group === "overdue" ? "text-danger" : "text-task-text-muted")}>{CUSTOMER_FOLLOW_UP_GROUP_LABELS[group]} ({list.length})</h3>
                {body}
              </section>
            ) : (
              <div className="border-t border-task-border" key={group}>
                <Disclosure count={list.length} title={CUSTOMER_FOLLOW_UP_GROUP_LABELS[group]}>{body}</Disclosure>
              </div>
            );
          })}
        </>
      )}
    </Panel>
  );
}

const APPOINTMENT_TONE: Record<string, PillTone> = { booked: "gold", visited: "success", no_show: "danger", cancelled: "muted" };

function AppointmentsPanel({ items, onOpenInteraction }: { items: readonly CustomerAppointment[]; onOpenInteraction: (code: string) => void }) {
  const now = new Date().toISOString();
  const upcoming = items.filter((item) => item.status === "booked" && item.scheduled_at >= now).sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
  const next = upcoming[0] ?? null;
  const rest = items.filter((item) => item !== next).sort((a, b) => b.scheduled_at.localeCompare(a.scheduled_at));
  const row = (item: CustomerAppointment, highlight = false) => (
    <li className={cn("py-2", highlight ? "rounded-lg border border-gold/40 bg-gold/5 px-2" : "border-b border-task-border/70 last:border-b-0")} key={item.code}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-sm font-semibold text-task-text">{highlight ? "Next: " : ""}{appointmentLabel(item.type)}</span>
        <span className="text-[13px] text-task-text">{formatDateTime(item.scheduled_at)}</span>
      </div>
      <p className="text-xs text-task-text-muted">
        <Pill className="mr-1.5 h-5" tone={APPOINTMENT_TONE[item.status] ?? "neutral"}>{titleCase(item.status)}</Pill>
        {item.branch ?? ""}
        {item.origin_interaction_code ? <> · Booked in <CodeLink code={item.origin_interaction_code} onOpen={onOpenInteraction} /></> : null}
        {item.visit_interaction_code ? <> · Visit <CodeLink code={item.visit_interaction_code} onOpen={onOpenInteraction} /></> : null}
      </p>
    </li>
  );
  return (
    <Panel count={items.length} title="Appointments">
      {items.length === 0 ? <p className="py-3 text-sm text-task-text-muted">No appointments.</p> : (
        <ul className="space-y-1 py-1">{next ? row(next, true) : null}{rest.map((item) => row(item))}</ul>
      )}
    </Panel>
  );
}

/** One customer on a full page (/crm/master/c/MKC-...): what matters first, every detail held about them below, and the Timeline. */
export function CustomerProfileView({ clientCode, onBack, backLabel = "Client database", onOpenClient, onOpen360, onOpenInteraction }: {
  /** Client 360: the journey, follow-ups, remarks and consent (CRM V1 since migration 0566). */
  onOpen360?: (() => void) | undefined;
  clientCode: string; onBack: () => void; backLabel?: string; onOpenClient: (code: string) => void; onOpenInteraction: (code: string) => void;
}) {
  const [data, setData] = useState<CustomerClientPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [showEmptyFields, setShowEmptyFields] = useState(false);
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState(0);
  const [merging, setMerging] = useState(false);
  const auth = useOptionalAuth();
  const canEdit = Boolean(auth?.access && hasPermission(auth.access, "customers.edit"));
  const canMerge = Boolean(auth?.access && hasPermission(auth.access, "customers.merge"));
  const canSeeHistory = Boolean(auth?.access && (hasPermission(auth.access, "customers.view_edit_history") || hasPermission(auth.access, "customers.edit")));
  // After a save or an undo the page reads the customer again in place (no blank page, the scroll stays).
  useEffect(() => {
    if (edits === 0) return;
    let current = true;
    loadCustomerClientPage(clientCode).then((value) => { if (current) setData(value); }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    invalidateSharedListFilters();
    return () => { current = false; };
  }, [clientCode, edits]);
  const view = useCustomerViewPrefs();
  const [customizing, setCustomizing] = useState(false);
  const [tab, setTabState] = useState<Tab | null>(() => recallView<Tab>(`profile-tab:${clientCode}`) ?? null);
  const setTab = (next: Tab) => { rememberView(`profile-tab:${clientCode}`, next); setTabState(next); };
  // The tab last used for this customer, else the person's chosen opening tab.
  const shownTab: Tab = tab ?? view.prefs.default_tab ?? "overview";
  // Each tab switch is one step: Back shows the previous tab (lib/backStack).
  const selectTab = useBackTab<Tab>("customer-profile", shownTab, setTab, ["overview", "activity"]);
  const saveView = view.save;
  const timeline = useCustomerTimeline(data ? String(data.client.id) : null, data !== null, view.prefs.timeline_sort ?? "latest",
    useCallback((sort: CustomerTimelineSort) => { void saveView({ ...view.prefs, timeline_sort: sort }).catch(() => undefined); }, [saveView, view.prefs]));
  const restored = useRef(false);

  useEffect(() => {
    let current = true;
    setData(null); setError(null);
    loadCustomerClientPage(clientCode).then((value) => {
      if (current) setData(value);
    }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [clientCode, attempt]);

  // Back from an interaction: the page returns to where it was, once what was on screen is there again.
  useEffect(() => {
    if (restored.current || !data || (shownTab === "activity" && !timeline.data)) return;
    restored.current = true;
    const y = takePendingScroll(window.location.pathname);
    if (y) window.requestAnimationFrame(() => window.scrollTo({ top: y }));
  }, [data, tab, timeline.data]);

  const back = <BackButton historyBack={false} label={`Back to ${backLabel}`} onClick={onBack} />;
  if (error && !data) return <section className="w-full">{back}<div className="mt-2"><ErrorPanel message={error} onRetry={() => setAttempt((value) => value + 1)} /></div></section>;
  if (!data) return <section className="w-full">{back}<div className="mt-2"><SkeletonRows label="Loading customer" rows={6} /></div></section>;

  const client = data.client;
  const name = clientText(data, "primary_name") ?? "Unnamed customer";
  const primaryPhone = data.phones.find((item) => item.kind === "primary")?.phone ?? null;
  const otherPhones = data.phones.filter((item) => item.kind !== "primary");
  const canContact = primaryPhone !== null && !isMaskedPhone(primaryPhone);
  const buyerMarks = Array.isArray(client.buyer_marks) ? client.buyer_marks.filter((item): item is string => typeof item === "string") : [];
  const otherNames = data.names.filter((item) => item.name !== clientText(data, "primary_name"));
  const today = customerBusinessDay(Date.now());
  const pendingFollowUps = data.follow_ups.filter((item) => item.status === "pending").sort((a, b) => a.due_at.localeCompare(b.due_at));
  const overdue = pendingFollowUps.filter((item) => customerBusinessDay(item.due_at) < today).length;
  const nextFollowUp = pendingFollowUps[0] ?? null;
  const now = new Date().toISOString();
  const nextAppointment = data.appointments.filter((item) => item.status === "booked" && item.scheduled_at >= now).sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))[0] ?? null;
  // The database constrains this column to exactly these values (migration 0405 check constraint).
  const stage = clientText(data, "lifecycle_stage") as CustomerLifecycleStage | null;
  const lastReached = clientText(data, "last_contacted_at");
  const lastTried = clientText(data, "last_attempt_at");
  const email = fieldOf(data.answers, "email");
  const { stores } = splitTags(data.tags);
  const doNotContact = data.archive_reason === "do_not_contact";
  const doNotCall = client.do_not_call === true && !doNotContact;
  // Contact buttons stay, as before; the restriction is said right above them.
  const digits = primaryPhone?.replace(/\D/g, "") ?? "";
  const others = otherFacts(data);

  const contactPanel = (
    <Panel title="Contact">
      <dl>
        <InfoRow empty={!primaryPhone} label="Mobile">{primaryPhone ? formatPhone(primaryPhone) : null}</InfoRow>
        {otherPhones.map((item) => <InfoRow key={item.phone} label={item.kind === "billing" ? "Billing phone" : item.kind === "whatsapp" ? "WhatsApp" : "Other phone"}>{formatPhone(item.phone)}</InfoRow>)}
        <InfoRow current={email.current ? `${email.current.source_label}, ${formatDate(email.current.observed_at)}` : null} earlier={email.earlier} empty={!email.current} label="Email">{email.current?.value}</InfoRow>
        <FactRow fact={profileFact(data, { key: "communication_preference", label: "Prefers" })} />
        <FactRow fact={profileFact(data, { key: "marketing_message", label: "Marketing messages" })} />
        {otherNames.length ? <InfoRow label="Also known as">{otherNames.map((item) => item.name).join(", ")}</InfoRow> : null}
      </dl>
    </Panel>
  );

  const detailsPanel = (
    <section aria-label="Customer details" className="min-w-0">
      <header className="flex min-h-11 items-center justify-between gap-2 border-b-2 border-task-border">
        <h2 className="text-base font-extrabold tracking-[-0.02em] text-task-text">Details</h2>
        <button aria-pressed={showEmptyFields} className="min-h-9 rounded-md px-2 text-xs font-semibold text-task-text-muted hover:text-task-text" onClick={() => setShowEmptyFields((value) => !value)} type="button">
          {showEmptyFields ? "Hide empty fields" : "Show empty fields"}
        </button>
      </header>
      <ShowEmptyContext.Provider value={showEmptyFields}>
      {PROFILE_GROUPS.map((group) => (
        <FactGroup defaultOpen facts={group.fields.map((field) => profileFact(data, field))} key={group.id} title={group.title} />
      ))}
      <FactGroup defaultOpen extra={<>
        <InfoRow label="Referral ID">{clientText(data, "referral_code")}</InfoRow>
        {data.identifiers.filter((item) => item.type !== "email").map((item) => <InfoRow key={`${item.type}:${item.value}`} label={titleCase(item.type)}>{item.value}</InfoRow>)}
      </>} facts={[]} title="Identifiers" />
      {others.length ? <FactGroup defaultOpen facts={others} title="Other details" /> : null}
      </ShowEmptyContext.Provider>
      <div className="px-3">
        <Disclosure count={data.sheet_rows.length} defaultOpen={data.sheet_rows.length > 0} title="Where this comes from">
          {data.sheet_rows.length === 0 ? <p className="pb-2 text-sm text-task-text-muted">No sheet rows are linked to this customer.</p> : (
            <dl className="pb-1">{data.sheet_rows.map((item) => <InfoRow key={item.source} label={item.label}>{`${item.rows} row${item.rows === 1 ? "" : "s"}`}</InfoRow>)}</dl>
          )}
        </Disclosure>
      </div>
    </section>
  );

  const visitsPanel = (
    <Panel title="Visits and purchases">
      <dl>
        <InfoRow empty={!clientText(data, "first_seen_at")} label="First seen">{formatDate(clientText(data, "first_seen_at"))}</InfoRow>
        <InfoRow empty={!firstSourceLabel(data)} label="First source">{firstSourceLabel(data)}</InfoRow>
        {/* A buyer is someone in the billing data; other marks are shown, second (owner 2026-12-03, migration 0501). */}
        <InfoRow empty={!clientText(data, "first_purchase_at")} label="First purchase (billing)">{formatDate(clientText(data, "first_purchase_at"))}</InfoRow>
        <InfoRow empty={!clientText(data, "last_purchase_at")} label="Last purchase (billing)">{formatDate(clientText(data, "last_purchase_at"))}</InfoRow>
        {buyerMarks.length ? <InfoRow label="Marked as buyer in">{buyerMarks.join(", ")}</InfoRow> : null}
        <InfoRow label="Contacts">{`${clientCount(data, "interaction_count")} (${clientCount(data, "successful_interaction_count")} reached)`}</InfoRow>
        <InfoRow empty={!stage} label="Stage">{stage ? CUSTOMER_STAGE_LABELS[stage] : null}</InfoRow>
      </dl>
    </Panel>
  );

  const familyPanel = (
    <CustomerRelationshipsPanel clientCode={clientCode} onChanged={() => setEdits((value) => value + 1)} onOpenClient={onOpenClient} refresh={edits}
      extra={data.possibly_same_as?.length ? (
        <dl className="border-t border-task-border/70 pt-1">
          <InfoRow label="Possibly same person" stacked>
            {data.possibly_same_as.map((other) => <span className="block" key={other.client_code}>{other.name ?? "Unnamed"} <CodeLink code={other.client_code} onOpen={onOpenClient} /></span>)}
          </InfoRow>
        </dl>
      ) : null} />
  );

  const productsPanel = data.products.length ? (
    <Panel count={data.products.length} title="Products looked at">
      <Disclosure count={data.products.length} defaultOpen title="All products">
        <dl>{data.products.map((product, index) => (
          <InfoRow key={`${product.interaction_code}:${index}`} label={formatDate(product.occurred_at)}>
            {[product.code, product.category].filter(Boolean).join(", ")} ({titleCase(product.interest)})
          </InfoRow>
        ))}</dl>
      </Disclosure>
    </Panel>
  ) : null;

  const sectionNodes: Record<string, ReactNode> = {
    verification: data.verification ? <CustomerVerificationPanel clientId={String(client.id)} onChange={(verification) => setData({ ...data, verification })} phones={data.phones} value={data.verification} /> : null,
    follow_ups: <FollowUpsPanel items={data.follow_ups} onOpenInteraction={onOpenInteraction} today={today} />,
    appointments: <AppointmentsPanel items={data.appointments} onOpenInteraction={onOpenInteraction} />,
    family: familyPanel,
    visits: visitsPanel,
    activity: (
      <Panel count={timeline.data ? timeline.data.counts.all : undefined} title="Recent activity">
        <RecentActivity onOpen={onOpenInteraction} onShowAll={() => { selectTab("activity"); window.scrollTo?.({ top: 0 }); }} state={timeline} />
      </Panel>
    ),
    products: productsPanel,
    contact: contactPanel,
    details: detailsPanel,
    sources: <CustomerSourcesPanel clientCode={clientCode} refresh={edits} />,
    merges: <CustomerMergesPanel clientCode={clientCode} onChanged={() => setEdits((value) => value + 1)} refresh={edits} />,
    history: canSeeHistory ? <CustomerEditHistoryPanel clientCode={clientCode} onChanged={() => setEdits((value) => value + 1)} refresh={edits} /> : null,
  };
  // Hidden sections are not built into the page at all, so they read nothing.
  const overviewSections = customerPageLayout(view.prefs).filter((section) => section.shown);
  for (const section of customerPageLayout(view.prefs)) if (!section.shown) sectionNodes[section.key] = null;

  const tabs: { key: Tab; label: string }[] = [
    { key: "overview", label: "Overview" },
    { key: "activity", label: `Activity (${clientCount(data, "interaction_count").toLocaleString("en-IN")})` },
  ];

  return (
    <section className="w-full">
      {back}
      <CustomerMatchedStrip clientCode={clientCode} />
      <header className="mb-2">
        <div className="flex flex-col gap-3 py-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <PageTitle>{name}</PageTitle>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <VerificationBadge status={data.verification?.status} />
              <Tags keys={(data.tags ?? []).filter((key) => !key.startsWith("store:"))} segment={clientText(data, "segment")} />
            </div>
            <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] text-task-text-muted">
              <span>Client ID <span className="font-semibold text-task-text">{clientText(data, "client_code")}</span></span>
              {data.family ? <span>Family ID <span className="font-semibold text-task-text">{data.family.household_code}</span></span> : null}
              {stage ? <span>Stage <span className="font-semibold text-task-text">{CUSTOMER_STAGE_LABELS[stage]}</span></span> : null}
              {stores.length ? <span>Store <span className="font-semibold text-task-text">{stores.join(", ")}</span></span> : null}
              {data.franchise ? <span>{data.franchise}</span> : null}
              {primaryPhone ? <span className="tabular-nums">{formatPhone(primaryPhone)}</span> : null}
            </p>
          </div>
          {primaryPhone || canEdit || canMerge || onOpen360 ? (
            <div className="grid grid-cols-6 gap-2 max-sm:w-full sm:flex sm:shrink-0 sm:flex-wrap sm:justify-end">
              {canContact ? <>
              <a className="col-span-3 inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-gold px-4 text-sm font-semibold text-on-gold sm:min-h-10" href={`tel:+${digits}`}>
                <Phone aria-hidden className="h-4 w-4" />Call
              </a>
              <a className="col-span-3 inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-task-border bg-task-bg px-4 text-sm font-semibold text-task-text hover:border-gold/60 sm:min-h-10" href={`https://wa.me/${digits}`} rel="noreferrer" target="_blank">
                <MessageCircle aria-hidden className="h-4 w-4" />WhatsApp
              </a>
              </> : null}
              {onOpen360 ? (
                <Button className="col-span-2 min-h-11 whitespace-nowrap max-sm:px-2 max-sm:text-[13px] sm:min-h-10" onClick={onOpen360} variant="secondary">
                  <Orbit aria-hidden className="h-4 w-4" />Client 360
                </Button>
              ) : null}
              {canEdit ? (
                <Button className="col-span-2 min-h-11 whitespace-nowrap max-sm:px-2 max-sm:text-[13px] sm:min-h-10" onClick={() => setEditing(true)} variant="secondary">
                  <Pencil aria-hidden className="h-4 w-4" />Edit profile
                </Button>
              ) : null}
              {canMerge && !data.archived ? (
                <Button className="col-span-2 min-h-11 whitespace-nowrap max-sm:px-2 max-sm:text-[13px] sm:min-h-10" onClick={() => setMerging(true)} variant="secondary">
                  <GitMerge aria-hidden className="h-4 w-4" />Merge
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        {doNotContact || data.archived || doNotCall || data.data_problems?.length ? (
          <div className="space-y-2 border-t border-task-border px-3 py-2 sm:px-4">
            {doNotContact
              ? <Notice tone="danger">Do not contact this customer. They asked not to be contacted, so they are hidden from the list and from calling.</Notice>
              : data.archived ? <Notice>This customer is archived{data.archive_reason ? ` (${titleCase(data.archive_reason)})` : ""}.</Notice> : null}
            {doNotCall ? <Notice tone="danger">Do not call this customer.</Notice> : null}
            <DataProblemNotice onChanged={(main) => setData({ ...data, data_review: main ? "main" : null, data_reviewed_at: new Date().toISOString(), data_reviewed_by: null })} page={data} />
          </div>
        ) : null}
        <dl className="grid grid-cols-2 border-t border-task-border sm:grid-cols-3 xl:grid-cols-6">
          <KeyFact hint={lastReached ? formatDate(lastReached) : undefined} label="Last reached" value={lastReached ? daysAgoLabel(lastReached) : "Never"} />
          <KeyFact hint={lastTried && lastTried !== lastReached ? formatDate(lastTried) : undefined} label="Last tried" value={lastTried ? daysAgoLabel(lastTried) : "Never"} />
          <KeyFact hint={clientText(data, "first_purchase_at") ? `First ${formatDate(clientText(data, "first_purchase_at"))}` : buyerMarks.length ? "Marked as buyer elsewhere" : undefined} label="Last purchase (billing)" value={formatDate(clientText(data, "last_purchase_at")) || "None"} />
          <KeyFact hint={`${clientCount(data, "successful_interaction_count")} reached`} label="Contacts" value={clientCount(data, "interaction_count").toLocaleString("en-IN")} />
          <KeyFact hint={overdue ? `${overdue} overdue` : pendingFollowUps.length > 1 ? `${pendingFollowUps.length} pending` : undefined} label="Next follow-up" tone={overdue ? "danger" : undefined}
            value={nextFollowUp ? <span className="inline-flex items-center gap-1"><CalendarClock aria-hidden className="h-3.5 w-3.5" />{formatDate(nextFollowUp.due_at)}</span> : "None"} />
          <KeyFact hint={nextAppointment?.branch ?? undefined} label="Next appointment" value={nextAppointment ? formatDateTime(nextAppointment.scheduled_at) : "None"} />
        </dl>
      </header>
      {error ? <div className="mb-3"><Notice tone="danger">{error}</Notice></div> : null}

      <div aria-label="Customer sections" className="mb-4 grid auto-cols-fr grid-flow-col rounded-[1.375rem] bg-task-muted p-1 ring-1 ring-inset ring-task-border" role="tablist">
        {tabs.map((item) => (
          <button aria-controls={`customer-${item.key}`} aria-selected={shownTab === item.key} className={cn("flex min-h-11 min-w-0 items-center justify-center rounded-full px-2 text-center text-sm font-semibold leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold", shownTab === item.key ? "bg-task-bg text-task-text shadow-card" : "text-task-text-muted hover:text-task-text")} id={`customer-tab-${item.key}`} key={item.key} onClick={() => selectTab(item.key)} role="tab" type="button">
            {item.label}
          </button>
        ))}
      </div>

      {customizing ? <CustomizeViewDrawer onClose={() => setCustomizing(false)} onSave={view.save} prefs={view.prefs} /> : null}
      {editing ? <CustomerEditDrawer clientCode={clientCode} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setEdits((value) => value + 1); }} /> : null}
      {merging ? <CustomerMergeDrawer clientCode={clientCode} onClose={() => setMerging(false)}
        onMerged={(kept) => { setMerging(false); invalidateSharedListFilters(); if (kept === clientCode) setEdits((value) => value + 1); else onOpenClient(kept); }} /> : null}
      {shownTab === "overview" ? (
        <>
          <nav aria-label="Sections of this page" className="sticky top-[calc(3.5rem_+_env(safe-area-inset-top))] z-10 -mx-1 mb-3 flex items-center gap-1.5 overflow-x-auto bg-obsidian/95 px-1 py-2 backdrop-blur md:top-16">
            {overviewSections.filter((section) => sectionNodes[section.key] && section.key !== "merges" && section.key !== "history").map((section) => (
              <button className="min-h-9 shrink-0 rounded-md border border-task-border bg-task-bg px-3 text-[13px] font-medium text-task-text-muted hover:border-gold/50 hover:text-task-text"
                key={section.key} onClick={() => document.getElementById(`section-${section.key}`)?.scrollIntoView?.({ behavior: "smooth", block: "start" })} type="button">
                {section.label}
              </button>
            ))}
            <span className="flex-1" />
            <Button className="min-h-9 shrink-0 px-3 text-[13px]" onClick={() => setCustomizing(true)} variant="ghost">
              <SlidersHorizontal aria-hidden className="h-4 w-4" />Customize view
            </Button>
          </nav>
          <div aria-labelledby="customer-tab-overview" className="grid items-start gap-x-10 gap-y-6 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1fr)]" id="customer-overview" role="tabpanel">
            {/* What needs doing first (right on a wide screen, first on a phone), then activity, then every detail. */}
            {([1, 2, 3] as const).map((column) => (
              <div className={cn("space-y-6", column === 1 ? "order-1 xl:order-3" : column === 2 ? "order-2" : "order-3 lg:col-span-2 xl:order-1 xl:col-span-1")} key={column}>
                {overviewSections.filter((section) => section.column === column && sectionNodes[section.key]).map((section) => (
                  <div className="scroll-mt-32" id={`section-${section.key}`} key={section.key}>{sectionNodes[section.key]}</div>
                ))}
              </div>
            ))}
          </div>
        </>
      ) : (
        <div aria-labelledby="customer-tab-activity" id="customer-activity" role="tabpanel">
          <CustomerTimeline onOpen={onOpenInteraction} state={timeline} />
        </div>
      )}
    </section>
  );
}
