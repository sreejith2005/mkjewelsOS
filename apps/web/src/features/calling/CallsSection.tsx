import { Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import { BellRing, ClipboardPen, ListChecks, Phone, PhoneCall, PhoneMissed } from "lucide-react";
import {
  CALL_PERIODS, callsTabOf, callsTabPath, percentOf, talkTimeLabel,
  type CallHome, type CallOptions, type CallPeriod, type CallsTab,
} from "@jewelos/core";
import { loadCallHome, loadCallOptions } from "@jewelos/data/customers/calling";
import { PageHeader } from "@/components/ds";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorPanel, Panel, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { useServerRead } from "@/features/crm/CrmShared";
import { nativeCallsAvailable, nativeCallsVersion, sendNativeCalls, type NativeCallsStatus } from "./nativeCalls";
import { syncCalls, useCallSession } from "./callSession";
// One chunk for the section's everyday screens: smaller in all than a chunk each.
import { CallAllocationsView, CallFollowUpsView, CallLogView } from "./CallWorkViews";
import { CallTeamView } from "./CallTeamView";
import { DialPad } from "./DialPad";

const CallListsView = lazy(() => import("./CallListsView").then((module) => ({ default: module.CallListsView })));
// Lists and Insights are for a few people: one chunk for both.
const CallInsightsView = lazy(() => import("./CallListsView").then((module) => ({ default: module.CallInsightsView })));

const TAB_LABELS: Readonly<Record<CallsTab, string>> = {
  home: "Home", allocations: "Allocations", log: "Call log", follow_ups: "Follow-ups", team: "Team", lists: "Lists", insights: "Insights",
};

/**
 * Calls (migration 0591, owner brief 2026-12-21): a section of its own in the main menu, on the CRM V1 client
 * database, laid out like Runo: Home numbers, the clients given to the person to call, their call log and
 * follow-ups, and the dial pad on every tab. Team, Lists and Insights only for the people allowed them.
 */
export function CallsSection({ navigate, search }: { navigate: (to: string) => void; search: string }) {
  const options = useServerRead(() => loadCallOptions(), []);
  const [dialing, setDialing] = useState(false);
  const data = options.data as CallOptions | null;
  if (options.error && !data) {
    const message = /could not find the function|needs the database update/i.test(options.error)
      ? "Calls needs the database update 0591. Ask the person who runs JewelOS updates to apply it." : options.error;
    return <div className="p-4"><ErrorPanel message={message} onRetry={options.reload} retrying={options.loading} /></div>;
  }
  if (!data) return <div className="p-4"><SkeletonRows label="Loading Calls" rows={6} /></div>;
  const allowed = (tab: CallsTab) => tab === "team" ? data.can_review : tab === "lists" ? data.can_manage || !!data.can_upload
    : tab === "insights" ? !!data.can_insights : true;
  const requested = callsTabOf(search);
  const tab = allowed(requested) ? requested : "home";
  const go = (next: CallsTab) => navigate(callsTabPath(next));
  const tabs = (Object.keys(TAB_LABELS) as CallsTab[]).filter(allowed).map((value) => ({ value, label: TAB_LABELS[value] }));
  return (
    <div className="mx-auto w-full max-w-7xl px-3 pb-28 pt-3 sm:px-6 sm:py-6 lg:pb-6">
      <PageHeader eyebrow="Customers" icon={PhoneCall} title="Calls" />
      <Segmented className="mb-3 w-full sm:mb-4 sm:w-auto" label="Calls pages" onChange={go} options={tabs} value={tab} />
      <Suspense fallback={<SkeletonRows label="Loading" rows={6} />}>
        {tab === "home" ? <CallsHome go={go} options={data} />
          : tab === "allocations" ? <CallAllocationsView navigate={navigate} options={data} />
          : tab === "log" ? <CallLogView navigate={navigate} options={data} search={search} />
          : tab === "follow_ups" ? <CallFollowUpsView />
          : tab === "team" ? <CallTeamView options={data} />
          : tab === "lists" ? <CallListsView navigate={navigate} />
          : <CallInsightsView navigate={navigate} />}
      </Suspense>
      {data.can_make ? (
        <button aria-label="Dial pad" className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 z-30 flex size-14 items-center justify-center rounded-full bg-gold-sheen text-on-gold shadow-gold transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold lg:bottom-6 lg:right-6"
          data-testid="calls-dial" onClick={() => setDialing(true)} type="button">
          <Phone aria-hidden className="size-6" />
        </button>
      ) : null}
      {dialing ? <DialPad onClose={() => setDialing(false)} /> : null}
    </div>
  );
}

/** One number of Home, Runo style: the figure, its label and a share. */
function Stat({ label, value, share, tone, onClick }: { label: string; value: ReactNode; share?: number | null; tone?: "good" | "bad" | "gold"; onClick?: () => void }) {
  const body = (
    <>
      <span className={cn("absolute inset-y-2 left-0 w-1 rounded-r", tone === "good" ? "bg-success" : tone === "bad" ? "bg-danger" : tone === "gold" ? "bg-gold" : "bg-task-border")} />
      <span className="flex items-baseline justify-between gap-1">
        <span className="text-xl font-semibold tabular-nums text-task-text">{value}</span>
        {share !== undefined && share !== null ? <span className="text-xs tabular-nums text-task-text-muted">{share}%</span> : null}
      </span>
      <span className="block truncate text-xs text-task-text-muted">{label}</span>
    </>
  );
  const className = "relative min-w-0 rounded-xl border border-task-border bg-task-bg py-2 pl-4 pr-3 text-left";
  return onClick ? <button className={cn(className, "hover:border-gold/50")} onClick={onClick} type="button">{body}</button> : <div className={className}>{body}</div>;
}

function CallsHome({ options, go }: { options: CallOptions; go: (tab: CallsTab) => void }) {
  const session = useCallSession();
  const [period, setPeriod] = useState<CallPeriod>("today");
  const [team, setTeam] = useState(false);
  const [person, setPerson] = useState("");
  const read = useServerRead(() => loadCallHome({ period, team: team && !person, staff: person || undefined }),
    [period, team, person, session.round, session.sheet?.callId ?? null]);
  const home = read.data as CallHome | null;
  const totals = home?.totals;
  const customers = home?.customers;
  return (
    <div className="space-y-4" data-testid="calls-home">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Segmented fill label="Period" onChange={setPeriod} options={CALL_PERIODS} value={period} className="sm:w-auto sm:min-w-[26rem]" />
        {options.can_review ? (
          <div className="flex gap-2">
            <Segmented label="Whose calls" onChange={(value) => { setTeam(value === "team"); if (value === "me") setPerson(""); }}
              options={[{ value: "me", label: "Me" }, { value: "team", label: "Team" }]} value={team ? "team" : "me"} />
            {team ? (
              <select aria-label="Person" className="field min-h-9 min-w-0 flex-1 py-1 sm:w-56" onChange={(event) => setPerson(event.target.value)} value={person}>
                <option value="">Everyone</option>
                {options.staff.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
              </select>
            ) : null}
          </div>
        ) : null}
      </div>
      {session.syncError ? <ErrorPanel message={session.syncError} onRetry={() => void syncCalls()} /> : null}
      {read.error && !home ? <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />
        : !home || !totals || !customers ? <SkeletonRows label="Loading your numbers" rows={5} /> : (
        <>
          <div className="grid grid-cols-4 overflow-hidden rounded-xl border border-task-border bg-task-bg text-center" data-testid="calls-directions">
            {[["Overall", totals.calls], ["Outgoing", totals.outbound], ["Incoming", totals.inbound], ["WhatsApp", totals.whatsapp]].map(([label, value], index) => (
              <div className={cn("min-w-0 px-1 py-2", index > 0 && "border-l border-task-border")} key={label}>
                <span className="block text-lg font-semibold tabular-nums text-task-text">{value}</span>
                <span className="block truncate text-[11px] text-task-text-muted sm:text-xs">{label}</span>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Connected" share={percentOf(totals.connected, totals.calls)} tone="good" value={totals.connected} />
            <Stat label="Not connected" share={percentOf(totals.not_connected, totals.calls)} tone="bad" value={totals.not_connected} />
            <Stat label="Missed" onClick={() => go("log")} value={totals.missed} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Avg talk time" value={talkTimeLabel(totals.avg_talk_seconds)} />
            <Stat label="Total talk time" value={talkTimeLabel(totals.talk_seconds)} />
          </div>

          <Panel count={customers.total} title="Customers">
            {customers.total ? (
              <ul className="space-y-2" data-testid="calls-customers">
                {([["Interested", customers.interested, "bg-success"], ["In progress", customers.in_progress, "bg-gold"], ["Visited or bought", customers.won, "bg-success"],
                   ["Not interested", customers.lost, "bg-danger"], ["Not reached", customers.not_reached, "bg-task-text-muted"]] as const).map(([label, value, bar]) => (
                  <li className="grid grid-cols-[7.5rem_1fr_2.5rem_2rem] items-center gap-2 text-sm" key={label}>
                    <span className="truncate text-task-text-muted">{label}</span>
                    <span className="h-2 overflow-hidden rounded-full bg-task-muted"><span className={cn("block h-full rounded-full", bar)} style={{ width: `${percentOf(value, customers.total) ?? 0}%` }} /></span>
                    <span className="text-right text-xs tabular-nums text-task-text-muted">{percentOf(value, customers.total) ?? 0}%</span>
                    <span className="text-right font-semibold tabular-nums text-task-text">{value}</span>
                  </li>
                ))}
              </ul>
            ) : <EmptyState title="No clients called yet">The clients you call show here by where the call left them.</EmptyState>}
          </Panel>

          <Panel title="Open actions">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="calls-open">
              <OpenAction icon={ListChecks} label="Allocations" onClick={() => go("allocations")} value={home.open.allocations} />
              <OpenAction icon={BellRing} label="Follow-ups due" onClick={() => go("follow_ups")} value={home.open.follow_ups} />
              <OpenAction icon={PhoneMissed} label="Missed calls" onClick={() => go("log")} value={home.open.missed} />
              <OpenAction icon={ClipboardPen} label="To fill in" onClick={() => go("allocations")} value={home.open.unsaved} />
            </div>
          </Panel>

          {home.offers.length ? (
            <Panel count={home.offers.length} title="By offer">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[26rem] text-sm" data-testid="calls-offers">
                  <thead><tr className="text-left text-xs text-task-text-muted">
                    <th className="py-1 font-semibold">Offer</th><th className="py-1 text-right font-semibold">Calls</th><th className="py-1 text-right font-semibold">Connected</th>
                    <th className="py-1 text-right font-semibold">Interested</th><th className="py-1 text-right font-semibold">Still to call</th>
                  </tr></thead>
                  <tbody className="divide-y divide-task-border">
                    {home.offers.map((offer) => (
                      <tr key={offer.offer_id}>
                        <td className="py-1.5 font-semibold text-task-text">{offer.name}</td>
                        <td className="py-1.5 text-right tabular-nums">{offer.calls}</td>
                        <td className="py-1.5 text-right tabular-nums">{offer.connected}</td>
                        <td className="py-1.5 text-right tabular-nums">{offer.interested}</td>
                        <td className="py-1.5 text-right tabular-nums">{offer.pending}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}
        </>
      )}
      {nativeCallsAvailable() ? <PhoneSetup /> : <p className="text-xs text-task-text-muted">On an iPhone or a computer, the phone button opens your phone app and the call sheet waits for you. Use the dial pad's &quot;Log a received call&quot; for calls JewelOS cannot see.</p>}
    </div>
  );
}

function OpenAction({ icon: Icon, label, value, onClick }: { icon: typeof Phone; label: string; value: number; onClick: () => void }) {
  return (
    <button className="flex min-h-14 items-center gap-2 rounded-xl border border-task-border bg-task-bg px-3 py-2 text-left hover:border-gold/50" onClick={onClick} type="button">
      <Icon aria-hidden className="size-5 shrink-0 text-gold-secondary" />
      <span className="min-w-0">
        <span className="block text-lg font-semibold leading-tight tabular-nums text-task-text">{value}</span>
        <span className="block truncate text-xs text-task-text-muted">{label}</span>
      </span>
    </button>
  );
}

/** In the Android app: calls from clients, WhatsApp calls and the popup when a call ends, and what Android allows. */
function PhoneSetup() {
  const [status, setStatus] = useState<NativeCallsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const version = nativeCallsVersion();
  useEffect(() => {
    const read = () => void sendNativeCalls<NativeCallsStatus>("calls.status").then(setStatus).catch(() => setStatus(null));
    read();
    // Coming back from Android settings.
    const onVisible = () => { if (document.visibilityState === "visible") read(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  const change = async (body: Readonly<Record<string, boolean>>) => {
    setError(null);
    try { setStatus(await sendNativeCalls<NativeCallsStatus>("calls.settings", body)); }
    catch (caught) { setError(errorMessage(caught)); }
  };
  const allow = async (what: "notifications" | "overlay") => {
    setError(null);
    try { setStatus(await sendNativeCalls<NativeCallsStatus>("calls.access", { what })); }
    catch (caught) { setError(errorMessage(caught)); }
  };
  if (!status) return null;
  const missing = [!status.permissions.call_log ? "call log" : null, !status.permissions.recordings ? "audio files (recordings)" : null].filter(Boolean);
  return (
    <Panel title="Phone setup">
      <div className="space-y-1 text-sm" data-testid="calls-phone-setup">
        <label className="flex min-h-11 items-center gap-2 text-task-text">
          <input checked={status.incoming} className="h-4 w-4" onChange={(event) => void change({ incoming: event.target.checked })} type="checkbox" />Log calls from clients
        </label>
        {version >= 2 ? (
          <>
            <label className="flex min-h-11 items-center gap-2 text-task-text">
              <input checked={!!status.whatsapp} className="h-4 w-4" onChange={(event) => void change({ whatsapp: event.target.checked })} type="checkbox" />Log WhatsApp calls
            </label>
            {status.whatsapp && status.access && !status.access.notifications ? (
              <p className="flex flex-wrap items-center gap-2 text-xs text-warning">Allow notification access for JewelOS so it can see WhatsApp calls.
                <button className="font-semibold underline" onClick={() => void allow("notifications")} type="button">Allow</button></p>
            ) : null}
            <label className="flex min-h-11 items-center gap-2 text-task-text">
              <input checked={!!status.popup} className="h-4 w-4" onChange={(event) => void change({ popup: event.target.checked })} type="checkbox" />Open JewelOS when a call ends
            </label>
            {status.popup && status.access && !status.access.overlay ? (
              <p className="flex flex-wrap items-center gap-2 text-xs text-warning">Allow &quot;Display over other apps&quot; so the call sheet opens over the dialler.
                <button className="font-semibold underline" onClick={() => void allow("overlay")} type="button">Allow</button></p>
            ) : null}
          </>
        ) : <p className="text-xs text-task-text-muted">Update the JewelOS app to log WhatsApp calls and to open the call sheet the moment a call ends.</p>}
        {missing.length ? <p className="text-xs text-warning">Android has not allowed JewelOS the {missing.join(" and ")}. Calls are saved without {missing.length > 1 ? "them" : "it"} until you allow {missing.length > 1 ? "them" : "it"} in Android settings &gt; Apps &gt; JewelOS &gt; Permissions.</p> : null}
        {status.pending ? <p className="text-xs text-task-text-muted">{status.pending} call{status.pending === 1 ? "" : "s"} waiting on the phone to be saved.</p> : null}
        {error ? <p className="text-xs text-danger" role="alert">{error}</p> : null}
      </div>
    </Panel>
  );
}
