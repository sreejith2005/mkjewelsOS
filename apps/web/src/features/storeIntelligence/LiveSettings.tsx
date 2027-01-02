import { useState } from "react";
import type { LiveSettings } from "@jewelos/core";
import { fetchLiveSettings, saveLivePhone, saveLiveSettings, sendLiveTest } from "@jewelos/data/recordingLive";
import { Button, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { Drawer, Panel, Tick, TickList } from "./ui";
import { useLoad } from "./useLoad";

const PART = { text: "Words to text", alert: "Text to alert", phone: "Alert to phone", all: "Words to phone" } as const;
const seconds = (ms: number | null) => (ms === null ? "Too few" : `${(ms / 1000).toFixed(1)} s`);

/** Live text and alerts: whether they are on, and who is told about each store. */
export function LiveSettingsPanel({ onSaved }: { onSaved: (message: string) => void }) {
  const { data: s, reload } = useLoad(fetchLiveSettings, []);
  const [editing, setEditing] = useState(false); const [error, setError] = useState<string | null>(null);
  if (!s) return null;
  const test = async () => { setError(null); try { await sendLiveTest(); onSaved("Test alert sent. It should reach your phone in a few seconds."); } catch (cause) { setError((cause as Error).message); } };
  const row = (label: string, value: string, wrong = false) => <div key={label}><dt className="text-[13px] text-task-text-muted">{label}</dt><dd className={cn("font-semibold", wrong ? "text-danger" : "text-task-text")}>{value}</dd></div>;
  return <Panel action={s.can_configure ? <Button onClick={() => setEditing(true)} type="button" variant="secondary">Change</Button> : null} title="Live">
    <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
      {row("Live text", s.live_enabled ? "On" : "Off")}{row("Live alerts", s.live_enabled && s.live_alerts ? "On" : "Off")}{row("Finished transcript", s.live_final ? "The live text" : "Listened to again")}
      {s.stores.map((store) => row(`Told about ${store.name}`, store.people.join(", ") || "Nobody", !store.people.length))}
      {s.speed?.map((part) => row(PART[part.part], part.middle_ms === null ? "Too few" : `${seconds(part.middle_ms)}, slowest ${seconds(part.slow_ms)}`))}
    </dl>
    <Button className="mt-3" onClick={() => void test()} type="button" variant="ghost">Send me a test alert</Button>
    {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
    {editing ? <LiveDrawer onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onSaved("Live settings saved."); reload(); }} settings={s} /> : null}
  </Panel>;
}

function LiveDrawer({ settings: s, onClose, onSaved }: { settings: LiveSettings; onClose: () => void; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(s.live_enabled); const [alerts, setAlerts] = useState(s.live_alerts); const [final, setFinal] = useState(s.live_final);
  const [toStore, setToStore] = useState(s.live_to_store); const [people, setPeople] = useState<readonly string[]>(s.people.map((p) => p.id));
  const [kinds, setKinds] = useState<readonly string[]>(s.kinds.flatMap((k) => (k.on ? [k.kind] : [])));
  const [names, setNames] = useState(s.lock_names ?? false); const [leftOut, setLeftOut] = useState(s.left_out_on_phone ?? false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const save = async () => { setBusy(true); setError(null); try { await saveLiveSettings({ enabled, alerts, kinds, toStore, people, final }); if (s.speed) await saveLivePhone(names, leftOut); onSaved(); } catch (cause) { setError((cause as Error).message); } finally { setBusy(false); } };
  return <Drawer footer={<><Button className="flex-1" onClick={onClose} type="button" variant="ghost">Cancel</Button><Button className="flex-1" disabled={busy} onClick={() => void save()} type="button">{busy ? "Saving…" : "Save"}</Button></>} onClose={onClose} title="Live">
    <div className="space-y-5">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Tick checked={enabled} onChange={setEnabled}>Live text while a chat goes on</Tick>
      <Tick checked={alerts} onChange={setAlerts}>Live alerts</Tick>
      <TickList chosen={kinds} items={s.kinds.map((k) => ({ id: k.kind, name: k.title }))} label="Alert when" onChange={setKinds} />
      {s.speed ? <fieldset><legend className="label">On the phone</legend><Tick checked={names} onChange={setNames}>Client’s name and words also on a locked phone</Tick><Tick checked={leftOut} onChange={setLeftOut}>Also Decision maker left out</Tick></fieldset> : null}
      <fieldset><legend className="label">Who is told</legend><Tick checked={toStore} onChange={setToStore}>The manager and the Directors of the store</Tick></fieldset>
      <TickList chosen={people} find items={s.choices ?? []} label="Also tell" onChange={setPeople} />
      <fieldset><legend className="label">Finished transcript</legend>
        {([[false, "Listen again after the chat", "Most accurate. Paid for a second time."], [true, "Use the live text", "Cheapest. With a gap in it, the chat is listened to again."]] as const).map(([value, name, note]) => <label className="flex min-h-14 items-center gap-3 text-sm text-task-text" key={name}>
          <input checked={final === value} className="size-5 shrink-0 accent-gold" name="final" onChange={() => setFinal(value)} type="radio" /><span><b>{name}</b><span className="block text-task-text-muted">{note}</span></span></label>)}
      </fieldset>
    </div>
  </Drawer>;
}
