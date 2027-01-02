import { useState } from "react";
import { istDateKey, type PastAlert, type SiMe } from "@jewelos/core";
import { siAddDays } from "@jewelos/core/salesScore/analytics";
import { fetchPastAlerts, saveMyAlerts } from "@jewelos/data/recordingLive";
import { Chip } from "@/components/kit";
import { siPath } from "./routes";
import { ErrorState, OutcomeChip, Pager, Panel, PillSelect, StatStrip, whenText } from "./ui";
import { useLoad } from "./useLoad";

/** A person's own alerts: silent for a while, or asked for when no rule sends them. */
export function MyAlerts({ me, onSaved }: { me: SiMe; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const state = me.muted_until ? "muted" : me.told ? "on" : "off";
  const pick = async (value: string) => {
    const until = value === "hour" ? new Date(Date.now() + 3_600_000).toISOString() : value === "day" ? `${siAddDays(istDateKey(new Date(Date.now() - 9 * 3_600_000)), 1)}T09:00:00+05:30` : null;
    setError(null); try { await saveMyAlerts(value === "off" ? false : me.asked || (value === "on" && !me.told), until); } catch (cause) { setError((cause as Error).message); } onSaved();
  };
  return <div><PillSelect label="My alerts" onChange={(value) => void pick(value)} options={[{ value: "on", label: "My alerts: on" }, ...(me.told ? [{ value: "hour", label: "Silent for 1 hour" }, { value: "day", label: "Silent until 9 am" }] : []), ...(me.muted_until ? [{ value: "muted", label: `Silent until ${whenText(me.muted_until)}` }] : []), ...(me.asked || !me.told ? [{ value: "off", label: "My alerts: off" }] : [])]} value={state} />
    {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}</div>;
}

const took = (seconds: number) => (seconds < 90 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`);
const became = (alert: PastAlert) => (alert.answer === "taken" ? `${alert.answered_by ?? "Somebody"} went${alert.seconds === null ? "" : ` after ${took(alert.seconds)}`}` : alert.answer ? "Not useful" : "Nobody went");
const LIMIT = 20;
/** What was sent in the last days, who went, how fast, and how the chat ended. */
export function PastAlertsPanel({ navigate }: { navigate: (path: string) => void }) {
  const [offset, setOffset] = useState(0); const { data, error, loading, reload } = useLoad(() => fetchPastAlerts(offset), [offset]);
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data?.total) return null;
  return <Panel title={`Past alerts, ${data.days} days`}>
    <StatStrip items={[{ label: "Alerts", value: data.total }, { label: "Somebody went", value: data.answered }, { label: "Usual time to react", value: data.middle_seconds === null ? <span className="text-base">Too few</span> : took(data.middle_seconds) }, { label: "Not useful", value: data.not_useful }]} label="Past alerts" plain />
    <ul className="mt-2 divide-y divide-task-border">{data.rows.map((alert) => <li key={alert.id}><button className="block w-full rounded-xl px-1 py-2.5 text-left hover:bg-task-muted" onClick={() => navigate(siPath.conversation(alert.session_id))} type="button">
      <span className="mb-1 flex items-center justify-between gap-2"><Chip tone={alert.serious ? "rose" : "amber"}>{alert.title}</Chip><OutcomeChip outcome={alert.outcome} /></span><span className="block text-[15px] font-bold text-task-text">{alert.employee_name}</span><span className="block text-[13px] text-task-text-muted">{alert.branch_name}, {whenText(alert.created_at)}. {became(alert)}</span>
    </button></li>)}</ul>
    <Pager busy={loading} limit={LIMIT} offset={offset} onOffset={setOffset} total={data.total} />
  </Panel>;
}
