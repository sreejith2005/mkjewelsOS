import { useState } from "react";
import { Mic, PhoneIncoming, PhoneMissed, PhoneOutgoing } from "lucide-react";
import {
  CALL_OUTCOMES, callDurationLabel, callOutcomeLabel, connectRate, crmCustomerPath, talkTimeLabel,
  type CallDashboard, type CallFilters, type CallRecord,
} from "@jewelos/core";
import { callRecordingPlayUrl, loadCallDashboard, loadCallLog, loadCallOptions } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { EmptyState, ErrorPanel, KeyFact, Pager, Panel, Pill, SkeletonRows } from "@/features/customers/crmUi";
import { formatDateTime } from "@/features/customers/format";
import { indiaToday, useServerRead } from "@/features/crm/CrmShared";
import { CallReportPanel } from "./CallReportPanel";

// Insights share this chunk: they are made of the same parts and load together more cheaply.
export { CallInsightsView } from "./CallInsightsView";

const PAGE = 50;

/** A day in India, `days` before today. */
function daysAgo(days: number): string {
  const today = new Date(`${indiaToday()}T12:00:00+05:30`);
  return new Date(today.getTime() - days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** Calls, connect rate and talk time per person, outcomes, and the call log with recordings (migration 0588). */
export function CallDashboardView({ navigate }: { navigate: (to: string) => void }) {
  const [filters, setFilters] = useState<CallFilters>({ from: daysAgo(6), to: indiaToday() });
  const [page, setPage] = useState(0);
  const key = JSON.stringify(filters);
  const dashboard = useServerRead(() => loadCallDashboard(filters), [key]);
  const log = useServerRead(() => loadCallLog(filters, page * PAGE, PAGE), [key, page]);
  const options = useServerRead(() => loadCallOptions(), []);
  const setFilter = (change: Partial<CallFilters>) => { setFilters((current) => ({ ...current, ...change })); setPage(0); };
  const data = dashboard.data as CallDashboard | null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-2">
        <label className="block"><span className="label">From</span><input className="field" max={filters.to} onChange={(event) => setFilter({ from: event.target.value })} type="date" value={filters.from ?? ""} /></label>
        <label className="block"><span className="label">To</span><input className="field" max={indiaToday()} min={filters.from} onChange={(event) => setFilter({ to: event.target.value })} type="date" value={filters.to ?? ""} /></label>
        {data?.can_review ? (
          <label className="block"><span className="label">Person</span>
            <select className="field" onChange={(event) => setFilter({ staff: event.target.value })} value={filters.staff ?? ""}>
              <option value="">Everyone</option>
              {(options.data?.staff ?? []).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </label>
        ) : null}
        {options.data?.offers?.length ? (
          <label className="block"><span className="label">Offer</span>
            <select className="field" onChange={(event) => setFilter({ offer: event.target.value || undefined })} value={filters.offer ?? ""}>
              <option value="">Any</option>
              {options.data.offers.map((offer) => <option key={offer.id} value={offer.id}>{offer.name}</option>)}
            </select>
          </label>
        ) : null}
        <label className="block"><span className="label">Over</span>
          <select className="field" onChange={(event) => setFilter({ channel: (event.target.value || undefined) as CallFilters["channel"] })} value={filters.channel ?? ""}>
            <option value="">Phone and WhatsApp</option><option value="phone">Phone</option><option value="whatsapp">WhatsApp</option>
          </select>
        </label>
        <label className="block"><span className="label">Calls</span>
          <select className="field" onChange={(event) => setFilter({ direction: (event.target.value || undefined) as CallFilters["direction"] })} value={filters.direction ?? ""}>
            <option value="">All</option><option value="outbound">Outgoing</option><option value="inbound">Incoming</option><option value="missed">Missed</option>
          </select>
        </label>
        <label className="block"><span className="label">Outcome</span>
          <select className="field" onChange={(event) => setFilter({ outcome: (event.target.value || undefined) as CallFilters["outcome"] })} value={filters.outcome ?? ""}>
            <option value="">Any</option>
            {CALL_OUTCOMES.map((item) => <option key={item} value={item}>{callOutcomeLabel(item)}</option>)}
            <option value="unsaved">Not filled in</option>
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm text-task-text">
          <input checked={filters.recording === "yes"} className="h-4 w-4" onChange={(event) => setFilter({ recording: event.target.checked ? "yes" : undefined })} type="checkbox" />With recording
        </label>
      </div>

      {dashboard.error && !data ? <ErrorPanel message={dashboard.error} onRetry={dashboard.reload} /> : !data ? <SkeletonRows label="Loading the numbers" rows={3} /> : (
        <>
          <dl className="grid grid-cols-2 rounded-xl border border-task-border sm:grid-cols-4 lg:grid-cols-7" data-testid="call-totals">
            <KeyFact label="Calls" value={data.totals.calls.toLocaleString("en-IN")} hint={`${data.totals.outbound} out · ${data.totals.inbound} in`} />
            <KeyFact label="Connect rate" value={connectRate(data.totals.outbound, data.totals.outbound_connected) === null ? "—" : `${connectRate(data.totals.outbound, data.totals.outbound_connected)}%`} hint={`${data.totals.outbound_connected} of ${data.totals.outbound} outgoing`} />
            <KeyFact label="Talk time" value={talkTimeLabel(data.totals.talk_seconds)} />
            <KeyFact label="Missed" tone={data.totals.missed ? "danger" : undefined} value={data.totals.missed} />
            <KeyFact label="Interested" value={data.totals.interested} hint="Hot or warm" />
            <KeyFact label="Follow-ups" value={data.totals.follow_ups} />
            <KeyFact label="Recordings" value={data.totals.recordings} hint={data.totals.whatsapp ? `${data.totals.whatsapp} on WhatsApp` : undefined} />
          </dl>
          <CallReportPanel filters={filters} onOffer={(offer) => setFilter({ offer })} onPerson={(staff) => setFilter({ staff })} />
          {data.can_review && data.people.length ? (
            <Panel count={data.people.length} title="By person">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] text-sm">
                  <thead><tr className="text-left text-xs text-task-text-muted">
                    <th className="py-1 font-semibold">Person</th><th className="py-1 text-right font-semibold">Calls</th><th className="py-1 text-right font-semibold">Connect rate</th>
                    <th className="py-1 text-right font-semibold">Talk time</th><th className="py-1 text-right font-semibold">Filled in</th><th className="py-1 text-right font-semibold">Interested</th><th className="py-1 text-right font-semibold">Recordings</th>
                  </tr></thead>
                  <tbody className="divide-y divide-task-border">
                    {data.people.map((person) => {
                      const rate = connectRate(person.outbound, person.outbound_connected);
                      return (
                        <tr key={person.staff_id}>
                          <td className="py-1.5"><button className="font-semibold text-task-text hover:text-gold-secondary" onClick={() => setFilter({ staff: person.staff_id })} type="button">{person.name ?? "—"}</button></td>
                          <td className="py-1.5 text-right tabular-nums">{person.calls}</td>
                          <td className="py-1.5 text-right tabular-nums">{rate === null ? "—" : `${rate}%`}</td>
                          <td className="py-1.5 text-right tabular-nums">{talkTimeLabel(person.talk_seconds)}</td>
                          <td className="py-1.5 text-right tabular-nums">{person.saved}</td>
                          <td className="py-1.5 text-right tabular-nums">{person.interested}</td>
                          <td className="py-1.5 text-right tabular-nums">{person.recordings}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}
          {Object.keys(data.outcomes).length ? (
            <Panel title="Outcomes">
              <ul className="flex flex-wrap gap-1.5">
                {Object.entries(data.outcomes).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0)).map(([outcome, count]) => (
                  <li key={outcome}><button onClick={() => setFilter({ outcome: outcome as CallFilters["outcome"] })} type="button"><Pill tone={outcome === "unsaved" ? "warning" : "neutral"}>{outcome === "unsaved" ? "Not filled in" : callOutcomeLabel(outcome as CallRecord["outcome"])} · {count}</Pill></button></li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </>
      )}

      <Panel count={log.data?.total} title="Call log">
        {log.error && !log.data ? <ErrorPanel message={log.error} onRetry={log.reload} />
          : !log.data ? <SkeletonRows label="Loading calls" rows={5} />
          : !log.data.rows.length ? <EmptyState title="No calls in this view">Change the dates or filters.</EmptyState>
          : <ul className="divide-y divide-task-border">{log.data.rows.map((call) => <CallRow call={call} key={call.id} navigate={navigate} />)}</ul>}
        {log.data ? <Pager label="Call log pages" loading={log.loading} onPage={setPage} page={page} size={PAGE} total={log.data.total} /> : null}
      </Panel>
    </div>
  );
}

function CallRow({ call, navigate }: { call: CallRecord; navigate: (to: string) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const missed = call.direction === "inbound" && !call.answered;
  const Icon = missed ? PhoneMissed : call.direction === "inbound" ? PhoneIncoming : PhoneOutgoing;
  const play = async () => {
    if (!call.recording_path) return;
    setError(null);
    try { setUrl(await callRecordingPlayUrl(call.recording_path)); } catch (caught) { setError(errorMessage(caught)); }
  };
  return (
    <li className="py-2">
      <div className="flex items-start gap-2">
        <Icon aria-label={missed ? "Missed" : call.direction === "inbound" ? "Incoming" : "Outgoing"} className={missed ? "mt-0.5 h-4 w-4 shrink-0 text-danger" : "mt-0.5 h-4 w-4 shrink-0 text-task-text-muted"} />
        <div className="min-w-0 flex-1">
          <button className="block max-w-full truncate text-left font-semibold text-task-text hover:text-gold-secondary" onClick={() => navigate(crmCustomerPath(call.client.code))} type="button">{call.client.name ?? call.client.code}</button>
          <p className="truncate text-xs text-task-text-muted">
            {[formatDateTime(call.started_at ?? call.dialed_at), call.channel === "whatsapp" ? "WhatsApp" : null, call.staff, call.outcome_label ?? call.device_outcome, call.duration_seconds ? callDurationLabel(call.duration_seconds) : null, call.offer?.name, call.list?.name].filter(Boolean).join(" · ")}
          </p>
          {call.notes ? <p className="mt-0.5 line-clamp-2 text-sm text-task-text">{call.notes}</p> : null}
        </div>
        {call.recording_status === "uploaded" && !url ? <Button aria-label="Play recording" className="size-11 shrink-0 p-0 sm:size-9" onClick={() => void play()} type="button" variant="ghost"><Mic aria-hidden className="h-4 w-4" /></Button> : null}
      </div>
      {url ? <audio aria-label="Call recording" className="mt-1 w-full" controls preload="none" src={url} /> : null}
      {error ? <p className="text-xs text-danger" role="alert">{error}</p> : null}
    </li>
  );
}
