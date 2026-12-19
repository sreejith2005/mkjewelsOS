import { useState } from "react";
import { saveOnDuty } from "@jewelos/data/attendance/api";
import { shiftDays } from "@jewelos/core/attendance";
import { toast } from "sonner";
import { Button, Modal, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { indiaToday } from "./parts";

/** Tour / On duty: work away from the store for one or more days; approved days count as On duty without a check-in. */
export function OnDutyDialog({ onClose, onSaved }: Readonly<{ onClose: () => void; onSaved: () => void }>) {
  const today = indiaToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [place, setPlace] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <Modal onClose={onClose} title="Tour / On duty" tone="light">
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault(); setBusy(true); setFailure(null);
        saveOnDuty(from, to < from ? from : to, place, reason).then(() => { toast.success("Sent for approval"); onSaved(); })
          .catch((cause: unknown) => setFailure(errorMessage(cause))).finally(() => setBusy(false));
      }}>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="label">From</span><input className="field" min={shiftDays(today, -31)} onChange={(event) => { setFrom(event.target.value); if (to < event.target.value) setTo(event.target.value); }} required type="date" value={from} /></label>
          <label className="block"><span className="label">To</span><input className="field" max={shiftDays(from, 31)} min={from} onChange={(event) => setTo(event.target.value)} required type="date" value={to} /></label>
        </div>
        <label className="block"><span className="label">Where</span><input className="field" maxLength={120} onChange={(event) => setPlace(event.target.value)} placeholder="e.g. Zaveri Bazaar, Surat exhibition" required value={place} /></label>
        <label className="block"><span className="label">Purpose</span><textarea className="field min-h-20" maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Gold pickup from supplier" required value={reason} /></label>
        {failure ? <Notice tone="danger">{failure}</Notice> : null}
        <div className="flex justify-end gap-2"><Button onClick={onClose} type="button" variant="ghost">Cancel</Button><Button disabled={busy || place.trim().length < 2 || reason.trim().length < 3} type="submit">{busy ? "Sending…" : "Send"}</Button></div>
      </form>
    </Modal>
  );
}
