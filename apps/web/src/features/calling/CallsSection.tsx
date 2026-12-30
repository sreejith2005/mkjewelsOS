import { Suspense, lazy, useState, type ReactNode } from "react";
import { BellRinging, ChartLine, ChevronRight, History, ListTodo, NotePencil, Phone, PhoneMissed, PhoneOutgoing, RefreshCw, Settings, SquaresFour, UsersThree, Wrench, type IconType } from "@/components/icons";
import { Avatar, BarChart, Card, IconTile, LinkButton } from "@/components/kit";
import { PageTitle, useSectionTabs } from "@/components/shell/sectionChrome";
import {
  CALL_PERIODS, MY_PHONE_PROBLEMS, callDurationLabel, callPartyName, callsTabOf, crmCustomerPath, callsTabPath, hasPermission, percentOf, talkTimeLabel,
  type CallAllocations, type CallHome, type CallOptions, type CallPeriod, type CallsTab,
} from "@jewelos/core";
import { linkInteractionForm, loadCallAllocations, loadCallHome, loadCallLog, loadCallOptions, loadMyCallPhone, skipCallListItem } from "@jewelos/data/customers/calling";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useOptionalAuth } from "@/auth/AuthContext";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { formatDateTime } from "@/features/customers/format";
import { indiaDaysAgo, indiaToday, useServerRead } from "@/features/crm/CrmShared";
import { CallsByHour, talkShort, whenShort } from "./CallDay";
import { placeCall, refreshCalls, syncCalls, useCallSession } from "./callSession";
// One chunk for the section's everyday screens: smaller in all than a chunk each.
import { CallAllocationsView, CallFollowUpsView, CallLogView, Filter, NextCall, Toolbar } from "./CallWorkViews";
import { PartUnavailable, useFeatureOpen } from "@/lib/features";
import { CallTeamView } from "./CallTeamView";
const CallFormAutofill = lazy(() => import("./callSettings").then((module) => ({ default: module.CallFormAutofill })));

const CallLogRuleCard = lazy(() => import("./callSettings").then((module) => ({ default: module.CallLogRuleCard })));
const CallListsView = lazy(() => import("./CallListsView").then((module) => ({ default: module.CallListsView })));
// Lists, Insights and Diagnostics are for a few people: one chunk for them.
const CallDiagnosticsView = lazy(() => import("./CallListsView").then((module) => ({ default: module.CallDiagnosticsView })));
const CallInsightsView = lazy(() => import("./CallListsView").then((module) => ({ default: module.CallInsightsView })));

/** In this order (owner 2026-12-21). "Home" names only the app's own Home (owner 2026-12-30). */
const TABS: readonly Readonly<{ value: CallsTab; label: string; Icon: IconType }>[] = [
  { value: "home", label: "Overview", Icon: SquaresFour }, { value: "log", label: "Call log", Icon: History }, { value: "allocations", label: "To call", Icon: PhoneOutgoing },
  { value: "follow_ups", label: "Follow-ups", Icon: BellRinging }, { value: "team", label: "Team", Icon: UsersThree }, { value: "diagnostics", label: "Diagnostics", Icon: Wrench }, { value: "lists", label: "Lists", Icon: ListTodo }, { value: "insights", label: "Insights", Icon: ChartLine },
  { value: "settings", label: "Settings", Icon: Settings },
];

/**
 * Calls (migration 0591; premium design 2026-12-22, docs/design/premium). In Classic its pages are the section's tabs
 * in the frame; elsewhere a title and a row of page tabs. The pages: Home, Call log, the clients to call and follow-ups for everyone; Team, Lists, Insights and Settings for the
 * people allowed them.
 */
export function CallsSection(props: { navigate: (to: string) => void; search: string }) {
  const access = useOptionalAuth()?.access;
  return access && !hasPermission(access, "crm.make_calls") ? <CallsWithoutCalling /> : <CallPages {...props} />;
}

/**
 * Open Calls without Make calls (a salesperson whose office phone is logged): the pages are for people who call, so they are
 * told what is and is not switched on for them, and that their phone's calls are saved. Only an admin changes that.
 */
function CallsWithoutCalling() {
  const mine = useServerRead(loadMyCallPhone, []).data;
  return (
    <div className="p-4">
      <PageTitle>Calls</PageTitle>
      <EmptyState title="Making calls is not switched on for you">
        <span className="block">An admin can give you “Make calls” in Permission management.</span>
        {mine?.history === "ok" ? <span className="mt-2 block">{mine.problem ? MY_PHONE_PROBLEMS[mine.problem] : mine.synced_at ? `The calls on your office phone are saved. Last checked ${formatDateTime(mine.synced_at)}.` : "The calls on your office phone are saved once it has sent them."}</span> : null}
      </EmptyState>
    </div>
  );
}

function CallPages({ navigate, search }: { navigate: (to: string) => void; search: string }) {
  const options = useServerRead(() => loadCallOptions(), []);
  const data = options.data as CallOptions | null;
  const featureOpen = useFeatureOpen();
  const allowed = (tab: CallsTab) => !data || !featureOpen(`calls.${tab}`) ? false : tab === "team" || tab === "diagnostics" ? data.can_review : tab === "lists" ? data.can_manage || !!data.can_upload
    : tab === "insights" ? !!data.can_insights : tab === "settings" ? !!data.can_link_form : true;
  const requested = callsTabOf(search);
  const pages = TABS.filter((item) => allowed(item.value));
  // A tab switched off in Developer Mode (or not allowed) opens the first open one.
  const tab = allowed(requested) ? requested : pages[0]?.value ?? "home";
  const go = (next: CallsTab) => navigate(callsTabPath(next));
  const inFrame = useSectionTabs(pages.map((item) => ({ key: item.value, label: item.label, Icon: item.Icon, selected: item.value === tab, onSelect: () => go(item.value) })));
  if (options.error && !data) return <div className="p-4"><ErrorPanel message={options.error} onRetry={options.reload} retrying={options.loading} /></div>;
  if (!data) return <div className="p-4"><SkeletonRows label="Loading Calls" rows={6} /></div>;
  if (!pages.length) return <PartUnavailable part={`calls.${requested}`} />;
  return (
    <div className={cn("w-full", !inFrame && "px-4 pb-28 pt-4 sm:px-6 sm:pt-5 lg:pb-10")} data-testid="calls-section">
      <PageTitle>Calls</PageTitle>
      {inFrame ? null : <nav aria-label="Calls pages" className="mt-3 flex flex-wrap gap-x-5 border-b border-task-border" data-testid="calls-tabs">
        {pages.map((item) => (
          <button aria-current={item.value === tab ? "page" : undefined} className={cn(
            "-mb-px border-b-2 py-2.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold motion-reduce:transition-none",
            item.value === tab ? "border-gold text-task-text" : "border-transparent text-task-text-muted hover:text-task-text",
          )} key={item.value} onClick={() => go(item.value)} type="button">{item.label}</button>
        ))}
      </nav>}
      <div className={inFrame ? undefined : "mt-4"}>
        <Suspense fallback={<SkeletonRows label="Loading" rows={6} />}>
          {tab === "home" ? <CallsHome go={go} navigate={navigate} options={data} />
            : tab === "allocations" ? <CallAllocationsView navigate={navigate} options={data} />
            : tab === "log" ? <CallLogView navigate={navigate} options={data} search={search} />
            : tab === "follow_ups" ? <CallFollowUpsView />
            : tab === "team" ? <CallTeamView options={data} />
            : tab === "diagnostics" ? <CallDiagnosticsView me={data.me} />
            : tab === "lists" ? <CallListsView navigate={navigate} />
            : tab === "settings" ? <CallSettings navigate={navigate} options={data} />
            : <CallInsightsView navigate={navigate} />}
        </Suspense>
      </div>
    </div>
  );
}

/** "Refresh": the phone's calls now, every list again, and the sheet of a call still waiting for it. */
function RefreshButton({ me }: { me: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button className="flex h-11 items-center gap-2 rounded-full bg-task-bg px-3.5 text-sm font-semibold text-task-text ring-1 ring-inset ring-task-border hover:bg-task-muted disabled:opacity-60 sm:h-10"
      data-testid="calls-refresh" disabled={busy} onClick={() => { setBusy(true); void refreshCalls(me).finally(() => setBusy(false)); }} type="button">
      <RefreshCw aria-hidden className={cn("size-4", busy && "animate-spin motion-reduce:animate-none")} /><span className="max-sm:sr-only">{busy ? "Refreshing" : "Refresh"}</span>
    </button>
  );
}

/** One figure in the numbers strip. */
function Figure({ label, value, note, onClick, className: extra }: { label: string; value: ReactNode; note?: string | null; onClick?: () => void; className?: string }) {
  const body = (
    <>
      <span className="block break-words text-[1.375rem] font-extrabold leading-7 tracking-[-0.02em] tabular-nums text-task-text sm:text-[1.625rem] sm:leading-8">{value}</span>
      <span className="block text-[13px] text-task-text-muted">{label}</span>
      {note ? <span className="hidden text-xs text-task-text-muted sm:block">{note}</span> : null}
    </>
  );
  const className = cn("min-w-0 px-1.5 py-1 text-center", extra);
  return onClick ? <button className={cn(className, "hover:text-gold-secondary")} onClick={onClick} type="button">{body}</button> : <div className={className}>{body}</div>;
}

const TODO_ICON = { allocations: PhoneOutgoing, follow_ups: BellRinging, unsaved: NotePencil, missed: PhoneMissed } as const;
const TODO_TONE = { allocations: "green", follow_ups: "gold", unsaved: "amber", missed: "rose" } as const;

function CallsHome({ options, go, navigate }: { options: CallOptions; go: (tab: CallsTab) => void; navigate: (to: string) => void }) {
  const session = useCallSession();
  const [period, setPeriod] = useState<CallPeriod>("today");
  // Me, everyone, or one person (people who review calls).
  const [whose, setWhose] = useState("me");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sheetId = session.sheet?.callId ?? null;
  const read = useServerRead(() => loadCallHome({ period, team: whose === "team", staff: whose !== "me" && whose !== "team" ? whose : undefined }),
    [period, whose, session.round, sheetId]);
  // The first client in the person's own order, and their latest calls: both optional, so they never hold the page up.
  const queue = useServerRead(async () => loadCallAllocations({}, 0, 1), [session.round, sheetId]).data as CallAllocations | null;
  const recent = useServerRead(async () => loadCallLog({ from: indiaDaysAgo(6), to: indiaToday(), staff: options.me }, 0, 5), [session.round, sheetId]).data;
  const home = read.data as CallHome | null;
  const totals = home?.totals;
  const next = whose === "me" ? queue?.rows?.[0] ?? null : null;
  const todo = home ? ([
    ["allocations", "Clients to call", home.open.allocations, () => go("allocations")],
    ["follow_ups", "Follow-ups due", home.open.follow_ups, () => go("follow_ups")],
    ["unsaved", "Calls to fill in", home.open.unsaved, () => navigate(`${callsTabPath("log")}&kind=unsaved`)],
    ["missed", "Missed calls", home.open.missed, () => navigate(`${callsTabPath("log")}&kind=missed`)],
  ] as const).filter(([, , count]) => count > 0) : [];
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await work(); } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };
  const days = home?.days ?? [];
  return (
    <div data-testid="calls-home">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1"><Toolbar>
          <Filter label="Period" onChange={setPeriod} options={CALL_PERIODS} value={period} />
          {options.can_review ? (
            <Filter label="Whose calls" onChange={setWhose} options={[{ value: "me", label: "My calls" }, { value: "team", label: "Everyone" },
              ...options.staff.map((member) => ({ value: member.id, label: member.name }))]} value={whose} />
          ) : null}
        </Toolbar></div>
        <RefreshButton me={options.me} />
      </div>
      {session.syncError ? <div className="mt-3"><ErrorPanel message={session.syncError} onRetry={() => void syncCalls()} /></div> : null}
      {error ? <div className="mt-3"><ErrorPanel message={error} /></div> : null}
      {read.error && !home ? <div className="mt-3"><ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /></div>
        : !home || !totals ? <div className="mt-3"><SkeletonRows label="Loading your numbers" rows={5} /></div> : (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="min-w-0 space-y-4">
            {next ? <NextCall busy={busy} item={next} onCall={(channel) => void act(() => placeCall({ clientCode: next.client.code, clientName: next.client.name, listItemId: next.id, fromQueue: true, channel }))}
              onOpen={options.can_open_clients ? () => navigate(crmCustomerPath(next.client.code)) : undefined}
              onSkip={() => void act(async () => { await skipCallListItem(next.id); await refreshCalls(options.me); })} position={`Next to call, 1 of ${queue?.total ?? 1}`} /> : null}
            <section aria-label="Numbers" className="ds-card grid grid-cols-4 divide-x divide-task-border px-1.5 py-3.5 sm:grid-cols-5" data-testid="calls-directions">
              <Figure label="Calls" note={`${totals.outbound} out, ${totals.inbound} in${totals.whatsapp ? `, ${totals.whatsapp} WhatsApp` : ""}`} value={totals.calls} />
              <Figure label="Connected" note={`${percentOf(totals.connected, totals.calls) ?? 0}%`} value={totals.connected} />
              <Figure className="hidden sm:block" label="Not connected" note={`${percentOf(totals.not_connected, totals.calls) ?? 0}%`} value={totals.not_connected} />
              <Figure label="Talk time" note={totals.calls ? `${talkTimeLabel(totals.avg_talk_seconds)} a call` : null} value={talkShort(totals.talk_seconds)} />
              <Figure label="Missed" onClick={() => navigate(`${callsTabPath("log")}&kind=missed`)} value={totals.missed} />
            </section>
            {recent?.rows?.length ? (
              <Card action={<LinkButton onClick={() => go("log")}>Call log<ChevronRight aria-hidden size={16} /></LinkButton>} title="Recent">
                <ul className="divide-y divide-task-border/70">{recent.rows.map((call) => {
                  const client = call.client;
                  const missed = call.direction === "inbound" && call.answered !== true && call.status !== "dialing";
                  return <li className="flex items-center gap-3 py-2.5" key={call.id}>
                    <Avatar name={callPartyName(call)} size={44} />
                    <span className="min-w-0 flex-1"><span className={cn("block truncate text-[15px] font-bold", missed ? "text-danger" : "text-task-text")}>{callPartyName(call)}</span>
                      <span className="block truncate text-[13px] text-task-text-muted">{[call.rejected ? "Rejected" : missed ? "Missed" : call.channel === "whatsapp" ? "WhatsApp" : call.direction === "inbound" ? "Incoming" : "Outgoing", call.duration_seconds ? callDurationLabel(call.duration_seconds) : null].filter(Boolean).join(", ")}</span></span>
                    <span className="shrink-0 text-[13px] text-task-text-muted">{whenShort(call.started_at ?? call.dialed_at)}</span>
                    {client && !client.do_not_call ? <button aria-label={`Call ${callPartyName(call)}`} className="grid size-11 shrink-0 place-items-center rounded-full bg-tint-green text-tint-green-ink hover:brightness-95 disabled:opacity-50" disabled={busy} onClick={() => void act(() => placeCall({ clientCode: client.code, clientName: client.name }))} type="button"><Phone aria-hidden size={21} weight="fill" /></button> : null}
                  </li>;
                })}</ul>
              </Card>
            ) : null}
          </div>
          <div className="min-w-0 space-y-4">
            <Card title="To do">
              {todo.length ? (
                <ul className="-mx-2" data-testid="calls-open">
                  {todo.map(([key, label, count, open]) => (
                    <li key={label}>
                      <button className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-left hover:bg-task-muted" onClick={open} type="button">
                        <IconTile icon={TODO_ICON[key]} size={40} tone={TODO_TONE[key]} />
                        <span className="min-w-0 flex-1 text-[15px] font-semibold text-task-text">{label}</span>
                        <span className="text-lg font-extrabold tabular-nums text-task-text">{count}</span>
                        <ChevronRight aria-hidden className="size-4 text-task-text-muted" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-task-text-muted">Nothing waiting.</p>}
            </Card>
            {days.length > 1 ? <Card title="Calls by day"><BarChart label="Calls by day" points={days.slice(-7).map((day) => ({ label: new Date(`${day.day}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short" }), title: day.day, value: day.calls }))} tone="green" /></Card>
              : whose === "me" ? <CallsByHour me={options.me} round={session.round + (sheetId ? 1 : 0)} /> : null}
          </div>
          {home.offers.length ? (
            <Card className="lg:col-span-2" title="By offer">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[28rem] text-sm" data-testid="calls-offers">
                  <thead><tr className="border-b border-task-border text-left text-[13px] text-task-text-muted">
                    <th className="py-2 font-medium">Offer</th><th className="py-2 text-right font-medium">Calls</th><th className="py-2 text-right font-medium">Connected</th>
                    <th className="py-2 text-right font-medium">Interested</th><th className="py-2 text-right font-medium">Still to call</th>
                  </tr></thead>
                  <tbody className="divide-y divide-task-border/70">
                    {home.offers.map((offer) => (
                      <tr key={offer.offer_id}>
                        <td className="py-2.5 font-semibold text-task-text">{offer.name}</td>
                        <td className="py-2.5 text-right tabular-nums">{offer.calls}</td>
                        <td className="py-2.5 text-right tabular-nums">{offer.connected}</td>
                        <td className="py-2.5 text-right tabular-nums">{offer.interested}</td>
                        <td className="py-2.5 text-right tabular-nums">{offer.pending}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * Settings (migration 0595 / 0596, "Link the interaction form"): the Forms Library form that opens in every call's
 * after-call sheet. A calling list's own form still comes first for its calls.
 */
function CallSettings({ navigate, options }: { navigate: (to: string) => void; options: CallOptions }) {
  const [value, setValue] = useState(options.interaction_form?.id ?? "");
  // The choices saved for the linked form; another form starts with none (the server clears them on linking).
  const [autofill, setAutofill] = useState<unknown>(options.interaction_form?.autofill ?? {});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const save = async (id: string) => {
    const before = value;
    setValue(id); setBusy(true); setNote(null);
    try { const linked = await linkInteractionForm(id || null); setAutofill(linked?.autofill ?? {}); setNote("Saved"); }
    catch (caught) { setValue(before); setNote(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  return (
    <div className="max-w-2xl space-y-4" data-testid="calls-settings">
      <Suspense fallback={<SkeletonRows label="Loading whose calls are logged" rows={3} />}><CallLogRuleCard navigate={navigate} /></Suspense>
      <Card title="Interaction form"><div data-testid="calls-interaction-form">
        <p className="text-sm text-task-text-muted">Opens after every call, under how the call went. Build it in the Forms Library and publish it.</p>
        <label className="mt-2 block">
          <span className="sr-only">Interaction form</span>
          <select className="field h-10 py-0 text-sm" disabled={busy} onChange={(event) => void save(event.target.value)} value={value}>
            <option value="">No form</option>
            {options.forms.map((form) => <option key={form.id} value={form.id}>{form.name}</option>)}
          </select>
        </label>
        {note ? <p className={cn("mt-1.5 text-xs", note === "Saved" ? "text-success" : "text-danger")} role="status">{note}</p> : null}
        {!options.forms.length ? <p className="mt-1.5 text-xs text-task-text-muted">No published forms yet.</p> : null}
        {value && !busy ? <Suspense fallback={<SkeletonRows label="Loading the form" rows={2} />}><CallFormAutofill formId={value} saved={autofill} /></Suspense> : null}
      </div></Card>
    </div>
  );
}
