import { useState, type FormEvent } from "react";
import { ADDED_CALL_LIMIT, addedCallsMessage, dialableNumber, type AddedCall, type AddedCallKind } from "@jewelos/core";
import { addCalls } from "@jewelos/data/customers/calling";
import { Plus, X } from "@/components/icons";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { Drawer, ErrorPanel, Segmented } from "@/features/customers/crmUi";
import { indiaDaysAgo, indiaToday } from "@/features/crm/CrmShared";
import { indiaMoment, indiaParts } from "./AfterCallSheet";

type Row = Readonly<{ key: number; phone: string; name: string; kind: AddedCallKind; channel: "phone" | "whatsapp"; day: string; time: string; minutes: string }>;
const KINDS: readonly Readonly<{ value: AddedCallKind; label: string }>[] = [
  { value: "outgoing", label: "I called" }, { value: "incoming", label: "They called" }, { value: "missed", label: "I missed it" }, { value: "no_answer", label: "They did not answer" },
];
let nextKey = 1;
const emptyRow = (before?: Row): Row => {
  const now = indiaParts(new Date());
  return { key: nextKey++, phone: "", name: "", kind: "outgoing", channel: before?.channel ?? "phone", day: before?.day ?? now.day, time: before?.time ?? now.time, minutes: "" };
};
const answered = (kind: AddedCallKind) => kind === "outgoing" || kind === "incoming";

/** Minutes as typed ("4", "4.5", "4:30"), in seconds; null when unreadable. */
export function typedMinutes(text: string): number | null {
  const value = text.trim();
  if (!value) return 0;
  const clock = /^(\d{1,3}):([0-5]\d)$/.exec(value);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  return /^\d{1,3}([.,]\d{1,2})?$/.test(value) ? Math.round(Number(value.replace(",", ".")) * 60) : null;
}

/**
 * Several calls added by hand (migration 0633), phone and WhatsApp, with their time and length: for an iPhone or a
 * browser, whose call history no website or app can read.
 */
export function AddCallsDrawer({ onClose, onAdded }: { onClose: () => void; onAdded: (message: string) => void }) {
  const [rows, setRows] = useState<readonly Row[]>(() => [emptyRow()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (key: number, part: Partial<Row>) => setRows((current) => current.map((row) => row.key === key ? { ...row, ...part } : row));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const calls: AddedCall[] = [];
    for (const [index, row] of rows.entries()) {
      const at = rows.length > 1 ? `Call ${index + 1}: ` : "";
      const phone = dialableNumber(row.phone);
      const seconds = answered(row.kind) ? typedMinutes(row.minutes) : 0;
      if (!phone) { setError(`${at}type the number.`); return; }
      if (!row.day || !row.time) { setError(`${at}choose the date and time.`); return; }
      if (seconds === null) { setError(`${at}type the minutes, for example 4 or 4:30.`); return; }
      calls.push({ phone, name: row.name.trim() || null, kind: row.kind, channel: row.channel, started_at: indiaMoment(row.day, row.time), duration_seconds: seconds });
    }
    setBusy(true); setError(null);
    try { onAdded(addedCallsMessage(await addCalls(calls))); }
    catch (caught) { setError(errorMessage(caught)); setBusy(false); }
  };
  return (
    <Drawer footer={<Button className="min-h-12 w-full" disabled={busy} form="add-calls" type="submit">{busy ? "Saving…" : `Add ${rows.length === 1 ? "call" : `${rows.length} calls`}`}</Button>} onClose={onClose} title="Add calls">
      <form className="space-y-4" data-testid="add-calls" id="add-calls" onSubmit={(event) => void save(event)}>
        {rows.map((row, index) => (
          <fieldset className="space-y-3 rounded-2xl border border-task-border p-3" key={row.key}>
            <legend className="sr-only">Call {index + 1}</legend>
            <div className="flex items-end gap-2">
              <label className="block min-w-0 flex-1"><span className="label">Number</span>
                <input autoComplete="off" autoFocus={index > 0 || rows.length === 1} className="field" inputMode="tel" maxLength={20} onChange={(event) => change(row.key, { phone: event.target.value.replace(/[^\d+ ]/g, "") })} value={row.phone} />
              </label>
              {rows.length > 1 ? <Button aria-label={`Remove call ${index + 1}`} className="size-11 shrink-0 p-0" onClick={() => setRows(rows.filter((item) => item.key !== row.key))} type="button" variant="ghost"><X aria-hidden className="h-4 w-4" /></Button> : null}
            </div>
            <Segmented fill label="Call on" onChange={(channel) => change(row.key, { channel })} options={[{ value: "phone", label: "Phone" }, { value: "whatsapp", label: "WhatsApp" }]} value={row.channel} />
            <div className="grid grid-cols-2 gap-2">
              <label className="block"><span className="label">Who called</span>
                <select className="field" onChange={(event) => change(row.key, { kind: event.target.value as AddedCallKind })} value={row.kind}>
                  {KINDS.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
                </select>
              </label>
              <label className="block"><span className="label">Minutes</span>
                <input className="field" disabled={!answered(row.kind)} inputMode="text" maxLength={6} onChange={(event) => change(row.key, { minutes: event.target.value })} placeholder="4:30" value={answered(row.kind) ? row.minutes : ""} />
              </label>
              <label className="block"><span className="label">Date</span><input className="field" max={indiaToday()} min={indiaDaysAgo(29)} onChange={(event) => change(row.key, { day: event.target.value })} type="date" value={row.day} /></label>
              <label className="block"><span className="label">Time</span><input className="field" onChange={(event) => change(row.key, { time: event.target.value })} type="time" value={row.time} /></label>
            </div>
            <label className="block"><span className="label">Client name</span>
              <input autoComplete="off" className="field" maxLength={120} onChange={(event) => change(row.key, { name: event.target.value })} placeholder="Only for a new client" value={row.name} />
            </label>
          </fieldset>
        ))}
        {rows.length < ADDED_CALL_LIMIT ? <Button className="min-h-11 w-full" onClick={() => setRows([...rows, emptyRow(rows[rows.length - 1])])} type="button" variant="secondary"><Plus aria-hidden className="h-4 w-4" />Another call</Button> : null}
        {error ? <ErrorPanel message={error} /> : null}
      </form>
    </Drawer>
  );
}
