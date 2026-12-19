import { Suspense, lazy, useEffect, useState } from "react";
import { ExternalLink, Phone, PhoneMissed, SkipForward } from "lucide-react";
import { callOutcomeLabel, crmCustomerPath, crmStoreOfClient, hasPermission, talkTimeLabel, type CallListItem, type CallQueue } from "@jewelos/core";
import { loadCallQueue, skipCallListItem } from "@jewelos/data/customers/calling";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { CrmPageHeader, EmptyState, ErrorPanel, KeyFact, Panel, Pill, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { useServerRead } from "@/features/crm/CrmShared";
import { nativeCallsAvailable, sendNativeCalls, type NativeCallsStatus } from "./nativeCalls";
import { openCallSheet, placeCall, syncCalls, useCallSession } from "./callSession";

const CallListsView = lazy(() => import("./CallListsView").then((module) => ({ default: module.CallListsView })));
const CallDashboardView = lazy(() => import("./CallDashboardView").then((module) => ({ default: module.CallDashboardView })));

type Tab = "mine" | "lists" | "dashboard";

/** CRM > Calls (migration 0588): the person's calls to make, calling lists and the call dashboard. */
export function CallsPage({ navigate, search, store }: { navigate: (to: string) => void; search: string; store: "v1" | "v2" }) {
  const access = useOptionalAuth()?.access;
  const canReview = !!access && hasPermission(access, "crm.review_calls");
  const tabFromSearch = new URLSearchParams(search).get("tab");
  const [tab, setTab] = useState<Tab>(tabFromSearch === "lists" || tabFromSearch === "dashboard" ? tabFromSearch : "mine");
  useEffect(() => { setTab(tabFromSearch === "lists" || tabFromSearch === "dashboard" ? tabFromSearch : "mine"); }, [tabFromSearch]);
  return (
    <div className="pt-4 sm:pt-6">
      <CrmPageHeader meta={store === "v1" ? "CRM V1" : "CRM V2"} title="Calls" />
      <Segmented label="Calls" onChange={setTab} options={[
        { value: "mine", label: "My calls" }, { value: "lists", label: "Lists" }, { value: "dashboard", label: canReview ? "Dashboard" : "My numbers" },
      ]} value={tab} />
      <div className="mt-4">
        <Suspense fallback={<SkeletonRows label="Loading" rows={6} />}>
          {tab === "mine" ? <MyCalls navigate={navigate} /> : tab === "lists" ? <CallListsView navigate={navigate} /> : <CallDashboardView navigate={navigate} />}
        </Suspense>
      </div>
    </div>
  );
}

function MyCalls({ navigate }: { navigate: (to: string) => void }) {
  const session = useCallSession();
  const [listId, setListId] = useState<string>("");
  const read = useServerRead(() => loadCallQueue(listId || null), [listId, session.round, session.sheet?.callId ?? null]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const inApp = nativeCallsAvailable();
  const queue = read.data as CallQueue | null;

  const call = async (item: CallListItem) => {
    setBusy(item.id); setError(null);
    try { await placeCall({ clientCode: item.client.code, clientName: item.client.name, listItemId: item.id, fromQueue: true }); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(null); }
  };
  const skip = async (item: CallListItem) => {
    setBusy(item.id); setError(null);
    try { await skipCallListItem(item.id); read.reload(); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(null); }
  };

  if (read.error && !queue) return <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />;
  if (!queue) return <SkeletonRows label="Loading your calls" rows={6} />;
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 rounded-xl border border-task-border sm:grid-cols-4" data-testid="calls-today">
        <KeyFact label="Calls today" value={queue.today.calls} />
        <KeyFact label="Connected" value={queue.today.connected} />
        <KeyFact label="Talk time" value={talkTimeLabel(queue.today.talk_seconds)} />
        <KeyFact label="To fill in" tone={queue.today.unsaved ? "gold" : undefined} value={queue.today.unsaved} />
      </dl>
      {inApp ? <PhoneSettings /> : null}
      {session.syncError ? <ErrorPanel message={session.syncError} onRetry={() => void syncCalls()} /> : null}
      {error ? <ErrorPanel message={error} /> : null}

      {queue.unsaved.length ? (
        <Panel count={queue.unsaved.length} title="Fill in">
          <ul className="divide-y divide-task-border">
            {queue.unsaved.map((item) => (
              <li className="flex items-center gap-2 py-2" key={item.id}>
                {item.direction === "inbound" && !item.answered ? <PhoneMissed aria-hidden className="h-4 w-4 shrink-0 text-danger" /> : <Phone aria-hidden className="h-4 w-4 shrink-0 text-task-text-muted" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-task-text">{item.client.name ?? item.client.code}</span>
                  <span className="block truncate text-xs text-task-text-muted">{formatDateTime(item.started_at ?? item.dialed_at)} · {item.device_outcome}</span>
                </span>
                <Button className="min-h-11 px-3 text-xs sm:min-h-9" onClick={() => openCallSheet({ callId: item.id, store: crmStoreOfClient(item.client.code), clientCode: item.client.code, clientName: item.client.name, fromQueue: false })} type="button" variant="secondary">Fill in</Button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {queue.lists.length > 1 ? (
        <label className="block max-w-sm"><span className="label">Calling list</span>
          <select className="field" onChange={(event) => setListId(event.target.value)} value={listId}>
            <option value="">All my lists</option>
            {queue.lists.map((list) => <option key={list.id} value={list.id}>{list.name} ({list.due} due)</option>)}
          </select>
        </label>
      ) : null}

      {queue.next ? (
        <section aria-label="Next client" className="rounded-xl border border-gold/40 bg-task-bg p-4 shadow-gold" data-testid="calls-next">
          <p className="text-xs font-semibold uppercase tracking-wide text-task-text-muted">Next</p>
          <h2 className="mt-1 break-words text-lg font-semibold text-task-text">{queue.next.client.name ?? "Name not given"}</h2>
          <p className="text-sm text-task-text-muted">{[queue.next.client.code, queue.next.client.city, queue.next.client.last_contacted_at ? `Last contact ${formatDate(queue.next.client.last_contacted_at)}` : null].filter(Boolean).join(" · ")}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {queue.next.attempts ? <Pill tone="warning">Try {queue.next.attempts + 1} · last: {callOutcomeLabel(queue.next.last_outcome)}</Pill> : null}
            {queue.next.open_follow_up ? <Pill tone="gold">{followUpLabel(queue.next.open_follow_up.kind)} due {formatDate(queue.next.open_follow_up.due_at)}</Pill> : null}
          </div>
          {queue.next.open_follow_up?.reason ? <p className="mt-2 text-sm text-task-text">{queue.next.open_follow_up.reason}</p> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button className="min-h-11" disabled={busy === queue.next.id || !!session.dialing} onClick={() => void call(queue.next!)} type="button"><Phone aria-hidden className="h-4 w-4" />{inApp ? "Call" : "Log a call"}</Button>
            <Button className="min-h-11" disabled={busy === queue.next.id} onClick={() => void skip(queue.next!)} type="button" variant="ghost"><SkipForward aria-hidden className="h-4 w-4" />Skip</Button>
            <Button className="min-h-11" onClick={() => navigate(crmCustomerPath(queue.next!.client.code))} type="button" variant="ghost"><ExternalLink aria-hidden className="h-4 w-4" />Open 360</Button>
          </div>
        </section>
      ) : <EmptyState title="No calls waiting">{queue.upcoming.length ? "The rest are waiting to be tried again later." : "Clients put on a calling list for you show here."}</EmptyState>}

      {queue.upcoming.length ? (
        <Panel count={queue.upcoming.length} title="Up next">
          <ul className="divide-y divide-task-border">
            {queue.upcoming.map((item) => {
              const later = item.next_attempt_at && new Date(item.next_attempt_at) > new Date();
              return (
                <li className="flex items-center gap-2 py-2" key={item.id}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-task-text">{item.client.name ?? item.client.code}</span>
                    <span className="block truncate text-xs text-task-text-muted">
                      {[item.client.code, later ? `Try again ${formatDateTime(item.next_attempt_at)}` : null, item.attempts ? `${item.attempts} tried` : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <Button className="min-h-11 px-3 text-xs sm:min-h-9" disabled={busy === item.id || !!session.dialing} onClick={() => void call(item)} type="button" variant="ghost">
                    <Phone aria-hidden className="h-4 w-4" />{inApp ? "Call" : "Log"}
                  </Button>
                </li>
              );
            })}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

/** In the app: incoming calls from clients, and what Android allows. */
function PhoneSettings() {
  const [status, setStatus] = useState<NativeCallsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void sendNativeCalls<NativeCallsStatus>("calls.status").then(setStatus).catch(() => setStatus(null)); }, []);
  const toggle = async (on: boolean) => {
    setError(null);
    try { setStatus(await sendNativeCalls<NativeCallsStatus>("calls.settings", { incoming: on })); }
    catch (caught) { setError(errorMessage(caught)); }
  };
  if (!status) return null;
  const missing = [!status.permissions.call_log ? "call log" : null, !status.permissions.recordings ? "audio files (recordings)" : null].filter(Boolean);
  return (
    <div className="space-y-1 rounded-xl border border-task-border p-3 text-sm">
      <label className="flex min-h-11 items-center gap-2 font-semibold text-task-text">
        <input checked={status.incoming} className="h-4 w-4" onChange={(event) => void toggle(event.target.checked)} type="checkbox" />Log calls from clients
      </label>
      {missing.length ? <p className="text-xs text-warning">Android has not allowed JewelOS the {missing.join(" and ")}. Calls are saved without {missing.length > 1 ? "them" : "it"} until you allow {missing.length > 1 ? "them" : "it"} in Android settings &gt; Apps &gt; JewelOS &gt; Permissions.</p> : null}
      {status.pending ? <p className="text-xs text-task-text-muted">{status.pending} call{status.pending === 1 ? "" : "s"} waiting on the phone to be saved.</p> : null}
      {error ? <p className="text-xs text-danger" role="alert">{error}</p> : null}
    </div>
  );
}
