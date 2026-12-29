import { useCallback, useEffect, useState } from "react";
import { isStaleSaveError } from "@jewelos/core";
import { Button, Modal, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { deleteCustomers, loadCustomerDeletions, previewCustomerDelete, restoreCustomers, type CustomerDeletePreview, type CustomerDeletion } from "./api";
import { ErrorPanel, SkeletonRows } from "./crmUi";
import { formatDateTime } from "./format";

const n = (value: number) => value.toLocaleString("en-IN");
const people = (value: number) => `${n(value)} client${value === 1 ? "" : "s"}`;
/** Above this many, the number is typed as well, so a wrong list is not deleted with one press. */
const TYPE_ABOVE = 50;

/** Says who would go before anything does; those who bought stay unless the person says otherwise (migration 0661). */
export function DeleteClientsDialog({ request, onClose, onDeleted }: Readonly<{ request: Parameters<typeof previewCustomerDelete>[0]; onClose: () => void; onDeleted: (result: { id: string; deleted: number }) => void }>) {
  const [preview, setPreview] = useState<CustomerDeletePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keepBuyers, setKeepBuyers] = useState(true);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => previewCustomerDelete(request).then(setPreview).catch((reason: unknown) => setError(errorMessage(reason))), [request]);
  useEffect(() => { void load(); }, []);
  // One buyer alone was chosen on purpose, so the question is only asked, not answered for them.
  const single = preview?.clients === 1;
  const keep = keepBuyers && !single;
  const count = preview ? preview.clients - (keep ? preview.buyers : 0) : 0;
  const sure = count <= TYPE_ABOVE || typed.replace(/\D/g, "") === String(count);
  const remove = async () => {
    if (busy || !preview || !count || !sure) return;
    setBusy(true); setError(null);
    try { onDeleted(await deleteCustomers(request, count, keep, reason)); }
    catch (caught) { setError(errorMessage(caught)); setBusy(false); if (isStaleSaveError(caught)) { setTyped(""); void load(); } }
  };
  return (
    <Modal onClose={onClose} title={preview && count ? `Delete ${single ? preview.names[0] : people(count)}?` : "Delete clients"}>
      <form className="space-y-3 text-sm text-task-text" onSubmit={(event) => { event.preventDefault(); void remove(); }}>
        {error ? <Notice tone="danger"><span role="alert">{error}</span></Notice> : null}
        {!preview ? error ? null : <SkeletonRows label="Counting the clients" rows={3} />
          : preview.too_many ? <Notice tone="danger">More than {n(preview.limit)} clients match. Narrow the list and delete them in parts.</Notice> : <>
            {single ? null : <p className="break-words text-task-text-muted">{preview.names.slice(0, count).join(", ")}{count > preview.names.length ? ` and ${n(count - preview.names.length)} more` : ""}</p>}
            {preview.buyers ? single ? <Notice tone="danger">This client has bought from us.</Notice> : (
              <label className="flex min-h-11 items-center gap-3 rounded-xl bg-tint-gold px-3 font-semibold text-tint-gold-ink"><input checked={keepBuyers} className="h-5 w-5" onChange={(event) => { setKeepBuyers(event.target.checked); setTyped(""); }} type="checkbox" />{preview.buyers === 1 ? "Keep the one" : `Keep the ${n(preview.buyers)}`} who bought from us</label>
            ) : null}
            {preview.visited || preview.follow_ups ? <p>{[preview.visited ? `${n(preview.visited)} visited a store without buying` : null, preview.follow_ups ? `${n(preview.follow_ups)} ${preview.follow_ups === 1 ? "has" : "have"} an open follow-up` : null].filter(Boolean).join("; ")}.</p> : null}
            <p>They leave every list, search and export, and the sheets do not bring them back. You can put them back from Deleted.</p>
            <label className="block">Why (optional)<input className="field mt-1" maxLength={500} onChange={(event) => setReason(event.target.value)} value={reason} /></label>
            {count > TYPE_ABOVE ? <label className="block">Type {n(count)} to confirm<input autoComplete="off" className="field mt-1" inputMode="numeric" onChange={(event) => setTyped(event.target.value)} value={typed} /></label> : null}
          </>}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button onClick={onClose} type="button" variant="ghost">Cancel</Button>
          <Button disabled={busy || !preview || preview.too_many || !count || !sure} type="submit" variant="danger">{busy ? "Deleting…" : preview && count ? `Delete ${people(count)}` : "Delete"}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Who was deleted, when and by whom, and the way back. */
export function DeletedClientsDialog({ onClose, onRestored }: Readonly<{ onClose: () => void; onRestored: () => void }>) {
  const [items, setItems] = useState<readonly CustomerDeletion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const load = () => { setError(null); return loadCustomerDeletions().then(setItems).catch((reason: unknown) => setError(errorMessage(reason))); };
  useEffect(() => { void load(); }, []);
  const back = async (id: string, codes: readonly string[] | null) => {
    setBusy(true); setError(null);
    try { await restoreCustomers(id, codes); onRestored(); await load(); } catch (reason) { setError(errorMessage(reason)); } finally { setBusy(false); }
  };
  return (
    <Modal onClose={onClose} title="Deleted clients" wide>
      {error ? <ErrorPanel message={error} onRetry={() => void load()} /> : null}
      {!items ? error ? null : <SkeletonRows label="Loading the deleted clients" rows={3} /> : items.length === 0 ? <p className="text-sm text-task-text">Nobody is deleted.</p> : (
        <ul className="divide-y divide-task-border text-sm text-task-text">{items.map((item) => (
          <li className="py-3" key={item.id}>
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 basis-52"><span className="font-semibold">{people(item.still_deleted)}</span><span className="block text-[13px] text-task-text-muted">{[formatDateTime(item.at), item.by, item.reason].filter(Boolean).join(" · ")}</span></p>
              <Button aria-expanded={open === item.id} onClick={() => setOpen(open === item.id ? null : item.id)} variant="ghost">{open === item.id ? "Hide" : "Show"}</Button>
              <Button disabled={busy} onClick={() => void back(item.id, null)} variant="secondary">{item.still_deleted === 1 ? "Put back" : "Put all back"}</Button>
            </div>
            {open === item.id ? <ul className="mt-2 max-h-72 overflow-y-auto rounded-xl bg-task-muted px-3">{item.people.map((person) => (
              <li className="flex min-h-11 items-center gap-2" key={person.code}><span className="min-w-0 flex-1 truncate">{person.name ?? "No name"} <span className="text-task-text-muted">{person.code}</span></span>
                <Button disabled={busy} onClick={() => void back(item.id, [person.code])} variant="ghost">Put back</Button></li>
            ))}{item.still_deleted > item.people.length ? <li className="py-2 text-task-text-muted">and {n(item.still_deleted - item.people.length)} more</li> : null}</ul> : null}
          </li>
        ))}</ul>
      )}
    </Modal>
  );
}
