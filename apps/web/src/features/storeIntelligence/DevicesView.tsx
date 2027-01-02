import { useState } from "react";
import { formatRecordedTotal, istDateKey, RECORDER_EVENT, RECORDING_STATES_LABEL, relativeTime, type DeviceRecording, type DeviceRow } from "@jewelos/core";
import { siAddDays, siPeriodRange } from "@jewelos/core/salesScore/analytics";
import { fetchDeviceOverview, nameRecordingDevice, WorkspaceError } from "@jewelos/data";
import { fetchSiOptions } from "@jewelos/data/recordingAnalytics";
import { fetchDeviceEvents } from "@jewelos/data/recordingLive";
import { History, Pencil, Smartphone, Zap } from "@/components/icons";
import { Chip, Dot, IconTile, Pills, type Tone } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { Button, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { siPath } from "./routes";
import { Drawer, EmptyState, ErrorState, Pager, PillSelect, SkeletonRows, StatStrip } from "./ui";
import { useLoad } from "./useLoad";

const STATE_TONE: Readonly<Record<DeviceRecording, Tone>> = { recording: "green", paused: "amber", saving: "gold", interrupted: "rose", idle: "slate" };
type When = "today" | "yesterday" | "week" | "custom";
const LIMIT = 20;

/** Every recorder: who has it, whether it is in contact, how long it recorded, and its battery. */
export function DevicesView({ navigate }: { navigate: (path: string) => void }) {
  const today = istDateKey(new Date());
  const [when, setWhen] = useState<When>("today");
  const [custom, setCustom] = useState(today);
  const [state, setState] = useState<"all" | "online" | "offline">("all");
  const [store, setStore] = useState(""); const [offset, setOffset] = useState(0);
  const [naming, setNaming] = useState<DeviceRow | null>(null); const [log, setLog] = useState<DeviceRow | null>(null);
  const range = when === "today" ? { from: today, to: today } : when === "yesterday" ? { from: siAddDays(today, -1), to: siAddDays(today, -1) } : when === "week" ? siPeriodRange("week") : { from: custom, to: custom };
  const page = useLoad(() => fetchDeviceOverview({ ...range, ...(store ? { branch_ids: [store] } : {}) }, state === "all" ? null : state, offset, LIMIT), [range.from, range.to, store, state, offset], 30_000);
  const options = useLoad(fetchSiOptions, []);
  const d = page.data; const s = d?.summary; const longest = Math.max(1, ...(d?.rows ?? []).map((row) => row.recorded_ms));
  return <div className="space-y-4">
    <PageTitle>Device tracking</PageTitle>
    {s ? <StatStrip items={[
      { label: "Devices", value: s.devices }, { label: "Online now", value: s.online, dot: "bg-success" }, { label: "Recorded 1 h or more", value: s.active, dot: "bg-success" },
      { label: "Under 1 h", value: s.moderate, dot: "bg-warning" }, { label: "Nothing recorded", value: s.none, dot: "bg-danger" }, { label: "Average recorded", value: formatRecordedTotal(s.average_recorded_ms) },
      ...(s.top ? [{ label: "Most recorded", value: <span className="text-base">{s.top}</span> }] : []),
    ]} label="Devices" /> : null}
    <div className="flex flex-wrap items-center gap-2">
      <Pills label="Day" onChange={(value) => { setWhen(value); setOffset(0); }} options={[{ value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" }, { value: "week", label: "This week" }, { value: "custom", label: "Other day" }]} value={when} />
      {when === "custom" ? <input aria-label="Day" className="field w-auto" max={today} onChange={(event) => { if (event.target.value) { setCustom(event.target.value); setOffset(0); } }} type="date" value={custom} /> : null}
      <PillSelect label="Contact" onChange={(value) => { setState(value || "all"); setOffset(0); }} options={[{ value: "all", label: "All devices" }, { value: "online", label: "Online" }, { value: "offline", label: "Offline" }]} value={state} />
      {(options.data?.branches.length ?? 0) > 1 ? <PillSelect all="All stores" label="Store" onChange={(value) => { setStore(value); setOffset(0); }} options={options.data!.branches.map(({ id, name }) => ({ value: id, label: name }))} value={store} /> : null}
    </div>
    {page.error && !d ? <ErrorState message={page.error} onRetry={page.reload} /> : !d ? <SkeletonRows label="Loading devices" rows={5} />
      : !d.rows.length ? <EmptyState title={state === "all" ? "No devices yet" : `No devices ${state}`} />
      : <><ul className="ds-card divide-y divide-task-border px-4">{d.rows.map((row) => <li className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_23rem]" key={row.device_id}>
        <span className="flex min-w-0 flex-[1_1_14rem] items-center gap-3"><span className="relative"><IconTile icon={Smartphone} size={40} tone={row.online ? "green" : "slate"} /><Dot className={cn("absolute -bottom-0.5 -right-0.5 size-3 ring-2 ring-task-bg", row.online ? "bg-success" : "bg-task-text-muted")} /></span>
          <span className="min-w-0"><span className="block truncate text-[15px] font-bold text-task-text">{row.employee_name}</span><span className="block truncate text-[13px] text-task-text-muted">{row.name ?? `Device ${row.code}`} · {row.branch_name}</span></span></span>
        <span className="flex-[1_1_9rem]"><span className="flex justify-between text-[13px] text-task-text-muted">Recorded<b className="tabular-nums text-task-text">{formatRecordedTotal(row.recorded_ms)}</b></span>
          <span aria-hidden className="mt-1 block h-2 rounded-full bg-tint-slate"><span className="block h-2 rounded-full bg-gold" style={{ width: `${(row.recorded_ms / longest) * 100}%` }} /></span>
          <span className="mt-1 block text-xs text-task-text-muted">In contact {formatRecordedTotal(row.online_ms)} · {row.sessions} {row.sessions === 1 ? "chat" : "chats"}</span></span>
        <span className="flex w-full flex-wrap items-center gap-2">
          {row.open_session_id ? <button className="min-h-11 md:min-h-0" onClick={() => navigate(siPath.conversation(row.open_session_id!))} type="button"><Chip tone={STATE_TONE[row.recording]}>{RECORDING_STATES_LABEL[row.recording]}</Chip></button> : <Chip tone={STATE_TONE[row.recording]}>{RECORDING_STATES_LABEL[row.recording]}</Chip>}
          {row.battery_percent === null ? null : <Chip tone={row.battery_percent <= 20 && !row.battery_charging ? "rose" : "slate"} {...(row.battery_charging ? { icon: Zap } : {})}><span title={row.battery_at ? `Battery, ${relativeTime(row.battery_at)}` : "Battery"}><span className="sr-only">Battery </span>{row.battery_percent}%</span></Chip>}
          <span className="text-xs text-task-text-muted">{row.online ? "Online" : `Seen ${relativeTime(row.last_seen_at)}`}</span>
          {row.can_manage ? <Button aria-label={`Name ${row.employee_name}'s device`} className="ml-auto size-11 p-0" onClick={() => setNaming(row)} type="button" variant="ghost"><Pencil aria-hidden className="size-4" /></Button> : null}
          {row.can_manage ? <Button aria-label={`What ${row.employee_name}'s recorder did`} className="size-11 p-0" onClick={() => setLog(row)} type="button" variant="ghost"><History aria-hidden className="size-4" /></Button> : null}
        </span>
      </li>)}</ul><Pager busy={page.loading} limit={LIMIT} offset={offset} onOffset={setOffset} total={d.total} /></>}
    {log ? <LogDrawer device={log} onClose={() => setLog(null)} /> : null}
    {naming ? <NameDrawer device={naming} onClose={() => setNaming(null)} onSaved={() => { setNaming(null); page.reload(); }} /> : null}
  </div>;
}

/** The last 50 things the recorder on this phone did, newest first. */
function LogDrawer({ device, onClose }: { device: DeviceRow; onClose: () => void }) {
  const { data, error, reload } = useLoad(() => fetchDeviceEvents(device.device_id), [device.device_id]);
  return <Drawer onClose={onClose} title={`${device.employee_name}'s recorder`}>
    {error && !data ? <ErrorState message={error} onRetry={reload} /> : !data ? <SkeletonRows label="Loading" rows={5} /> : !data.length ? <EmptyState title="Nothing reported yet" />
      : <ol className="divide-y divide-task-border">{[...data].reverse().map((event, i) => <li className="flex items-baseline gap-3 py-2 text-[15px]" key={`${event.at}-${i}`}>
        <time className="shrink-0 tabular-nums text-task-text-muted">{new Date(event.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "Asia/Kolkata" })}</time><span className="text-task-text">{RECORDER_EVENT[event.code] ?? event.code}</span></li>)}</ol>}
  </Drawer>;
}

function NameDrawer({ device, onClose, onSaved }: { device: DeviceRow; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(device.name ?? "");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const save = async () => { setBusy(true); try { await nameRecordingDevice(device.device_id, name.trim()); onSaved(); } catch (cause) { setError(cause instanceof WorkspaceError ? cause.message : "Not saved."); setBusy(false); } };
  return <Drawer footer={<Button className="flex-1" disabled={busy} form="si-device" type="submit">Save</Button>} onClose={onClose} title={`${device.employee_name}'s device`}>
    <form className="space-y-3" id="si-device" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <label className="block"><span className="label">Name</span><input className="field" data-autofocus maxLength={40} onChange={(event) => setName(event.target.value)} placeholder="Counter 2 phone" value={name} /></label>
    </form>
  </Drawer>;
}
