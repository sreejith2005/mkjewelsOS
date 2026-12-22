import { Suspense, lazy, useState, type ReactNode } from "react";
import { ChevronRight, RefreshCw } from "@/components/icons";
import {
  CALL_PERIODS, callsTabOf, callsTabPath, percentOf, talkTimeLabel,
  type CallHome, type CallOptions, type CallPeriod, type CallsTab,
} from "@jewelos/core";
import { linkInteractionForm, loadCallHome, loadCallOptions } from "@jewelos/data/customers/calling";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { useServerRead } from "@/features/crm/CrmShared";
import { refreshCalls, syncCalls, useCallSession } from "./callSession";
// One chunk for the section's everyday screens: smaller in all than a chunk each.
import { CallAllocationsView, CallFollowUpsView, CallLogView, Filter, ListHeading, Toolbar } from "./CallWorkViews";
import { CallTeamView } from "./CallTeamView";

const CallListsView = lazy(() => import("./CallListsView").then((module) => ({ default: module.CallListsView })));
// Lists and Insights are for a few people: one chunk for both.
const CallInsightsView = lazy(() => import("./CallListsView").then((module) => ({ default: module.CallInsightsView })));

/** In this order (owner 2026-12-21: Home, then Call log). */
const TABS: readonly Readonly<{ value: CallsTab; label: string }>[] = [
  { value: "home", label: "Home" }, { value: "log", label: "Call log" }, { value: "allocations", label: "To call" },
  { value: "follow_ups", label: "Follow-ups" }, { value: "team", label: "Team" }, { value: "lists", label: "Lists" }, { value: "insights", label: "Insights" },
  { value: "settings", label: "Settings" },
];

/**
 * Calls (migration 0591; redesign 2026-12-22, owner: clean and clear, no cards, nothing that is not needed, simple for
 * people new to software, the same layout in Classic and Focus). A title with Refresh, a row of page tabs, then the
 * page: Home, Call log, the clients to call and follow-ups for everyone; Team, Lists, Insights and Settings for the
 * people allowed them.
 */
export function CallsSection({ navigate, search }: { navigate: (to: string) => void; search: string }) {
  const options = useServerRead(() => loadCallOptions(), []);
  const data = options.data as CallOptions | null;
  if (options.error && !data) return <div className="p-4"><ErrorPanel message={options.error} onRetry={options.reload} retrying={options.loading} /></div>;
  if (!data) return <div className="p-4"><SkeletonRows label="Loading Calls" rows={6} /></div>;
  const allowed = (tab: CallsTab) => tab === "team" ? data.can_review : tab === "lists" ? data.can_manage || !!data.can_upload
    : tab === "insights" ? !!data.can_insights : tab === "settings" ? !!data.can_link_form : true;
  const requested = callsTabOf(search);
  const tab = allowed(requested) ? requested : "home";
  const go = (next: CallsTab) => navigate(callsTabPath(next));
  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-28 pt-4 sm:px-6 sm:pt-6 lg:pb-10" data-testid="calls-section">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold tracking-[-0.02em]  text-task-text">Calls</h1>
        <RefreshButton me={data.me} />
      </header>
      <nav aria-label="Calls pages" className="mt-3 flex flex-wrap gap-x-5 border-b border-task-border" data-testid="calls-tabs">
        {TABS.filter((item) => allowed(item.value)).map((item) => (
          <button aria-current={item.value === tab ? "page" : undefined} className={cn(
            "-mb-px border-b-2 py-2.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold motion-reduce:transition-none",
            item.value === tab ? "border-gold text-task-text" : "border-transparent text-task-text-muted hover:text-task-text",
          )} key={item.value} onClick={() => go(item.value)} type="button">{item.label}</button>
        ))}
      </nav>
      <div className="mt-4">
        <Suspense fallback={<SkeletonRows label="Loading" rows={6} />}>
          {tab === "home" ? <CallsHome go={go} navigate={navigate} options={data} />
            : tab === "allocations" ? <CallAllocationsView navigate={navigate} options={data} />
            : tab === "log" ? <CallLogView navigate={navigate} options={data} search={search} />
            : tab === "follow_ups" ? <CallFollowUpsView />
            : tab === "team" ? <CallTeamView options={data} />
            : tab === "lists" ? <CallListsView navigate={navigate} />
            : tab === "settings" ? <CallSettings options={data} />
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
    <button className="flex h-10 items-center gap-2 rounded-full border border-task-border px-3.5 text-sm font-medium text-task-text hover:bg-task-muted disabled:opacity-60 sm:h-9"
      data-testid="calls-refresh" disabled={busy} onClick={() => { setBusy(true); void refreshCalls(me).finally(() => setBusy(false)); }} type="button">
      <RefreshCw aria-hidden className={cn("size-4", busy && "animate-spin motion-reduce:animate-none")} />{busy ? "Refreshing" : "Refresh"}
    </button>
  );
}

/** One figure in the numbers strip. */
function Figure({ label, value, note, onClick, className: extra }: { label: string; value: ReactNode; note?: string | null; onClick?: () => void; className?: string }) {
  const body = (
    <>
      <span className="block text-xs text-task-text-muted">{label}</span>
      <span className="mt-0.5 block text-xl font-semibold tabular-nums leading-tight text-task-text">{value}</span>
      {note ? <span className="block truncate text-xs text-task-text-muted">{note}</span> : null}
    </>
  );
  const className = cn("min-w-0 bg-task-bg px-3 py-3 text-left", extra);
  return onClick ? <button className={cn(className, "hover:bg-task-muted")} onClick={onClick} type="button">{body}</button> : <div className={className}>{body}</div>;
}

function CallsHome({ options, go, navigate }: { options: CallOptions; go: (tab: CallsTab) => void; navigate: (to: string) => void }) {
  const session = useCallSession();
  const [period, setPeriod] = useState<CallPeriod>("today");
  // Me, everyone, or one person (people who review calls).
  const [whose, setWhose] = useState("me");
  const read = useServerRead(() => loadCallHome({ period, team: whose === "team", staff: whose !== "me" && whose !== "team" ? whose : undefined }),
    [period, whose, session.round, session.sheet?.callId ?? null]);
  const home = read.data as CallHome | null;
  const totals = home?.totals;
  const todo = home ? ([
    ["Clients to call", home.open.allocations, () => go("allocations")],
    ["Follow-ups due", home.open.follow_ups, () => go("follow_ups")],
    ["Calls to fill in", home.open.unsaved, () => navigate(`${callsTabPath("log")}&kind=unsaved`)],
    ["Missed calls", home.open.missed, () => navigate(`${callsTabPath("log")}&kind=missed`)],
  ] as const).filter(([, count]) => count > 0) : [];
  return (
    <div data-testid="calls-home">
      <Toolbar>
        <Filter label="Period" onChange={setPeriod} options={CALL_PERIODS} value={period} />
        {options.can_review ? (
          <Filter label="Whose calls" onChange={setWhose} options={[{ value: "me", label: "My calls" }, { value: "team", label: "Everyone" },
            ...options.staff.map((member) => ({ value: member.id, label: member.name }))]} value={whose} />
        ) : null}
      </Toolbar>
      {session.syncError ? <div className="mt-3"><ErrorPanel message={session.syncError} onRetry={() => void syncCalls()} /></div> : null}
      {read.error && !home ? <div className="mt-3"><ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /></div>
        : !home || !totals ? <div className="mt-3"><SkeletonRows label="Loading your numbers" rows={5} /></div> : (
        <>
          <ListHeading>To do</ListHeading>
          {todo.length ? (
            <ul className="divide-y divide-task-border border-y border-task-border" data-testid="calls-open">
              {todo.map(([label, count, open]) => (
                <li key={label}>
                  <button className="flex w-full items-center gap-3 py-3 text-left hover:bg-task-muted/50" onClick={open} type="button">
                    <span className="flex-1 text-sm font-medium text-task-text">{label}</span>
                    <span className="min-w-7 rounded-full bg-gold/15 px-2 text-center text-sm font-semibold tabular-nums text-gold-secondary">{count}</span>
                    <ChevronRight aria-hidden className="size-4 text-task-text-muted" />
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="border-y border-task-border py-3 text-sm text-task-text-muted">Nothing waiting.</p>}

          <ListHeading>Numbers</ListHeading>
          {/* Hairlines between the figures: the gaps show the border colour behind them. */}
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-task-border bg-task-border sm:grid-cols-5" data-testid="calls-directions">
            <Figure label="Calls" note={`${totals.outbound} out · ${totals.inbound} in${totals.whatsapp ? ` · ${totals.whatsapp} WhatsApp` : ""}`} value={totals.calls} />
            <Figure label="Connected" note={`${percentOf(totals.connected, totals.calls) ?? 0}%`} value={totals.connected} />
            <Figure label="Not connected" note={`${percentOf(totals.not_connected, totals.calls) ?? 0}%`} value={totals.not_connected} />
            <Figure label="Missed" onClick={() => navigate(`${callsTabPath("log")}&kind=missed`)} value={totals.missed} />
            <Figure className="col-span-2 sm:col-span-1" label="Talk time" note={totals.calls ? `${talkTimeLabel(totals.avg_talk_seconds)} a call` : null} value={talkTimeLabel(totals.talk_seconds)} />
          </div>

          {home.offers.length ? (
            <>
              <ListHeading count={home.offers.length}>By offer</ListHeading>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[28rem] text-sm" data-testid="calls-offers">
                  <thead><tr className="border-b border-task-border text-left text-xs text-task-text-muted">
                    <th className="py-2 font-medium">Offer</th><th className="py-2 text-right font-medium">Calls</th><th className="py-2 text-right font-medium">Connected</th>
                    <th className="py-2 text-right font-medium">Interested</th><th className="py-2 text-right font-medium">Still to call</th>
                  </tr></thead>
                  <tbody className="divide-y divide-task-border">
                    {home.offers.map((offer) => (
                      <tr key={offer.offer_id}>
                        <td className="py-2 font-medium text-task-text">{offer.name}</td>
                        <td className="py-2 text-right tabular-nums">{offer.calls}</td>
                        <td className="py-2 text-right tabular-nums">{offer.connected}</td>
                        <td className="py-2 text-right tabular-nums">{offer.interested}</td>
                        <td className="py-2 text-right tabular-nums">{offer.pending}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * Settings (migration 0595 / 0596, "Link the interaction form"): the Forms Library form that opens in every call's
 * after-call sheet. A calling list's own form still comes first for its calls.
 */
function CallSettings({ options }: { options: CallOptions }) {
  const [value, setValue] = useState(options.interaction_form?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const save = async (id: string) => {
    const before = value;
    setValue(id); setBusy(true); setNote(null);
    try { await linkInteractionForm(id || null); setNote("Saved"); }
    catch (caught) { setValue(before); setNote(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  return (
    <div className="max-w-xl" data-testid="calls-settings">
      <ListHeading>Interaction form</ListHeading>
      <div className="border-y border-task-border py-3" data-testid="calls-interaction-form">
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
      </div>
    </div>
  );
}
