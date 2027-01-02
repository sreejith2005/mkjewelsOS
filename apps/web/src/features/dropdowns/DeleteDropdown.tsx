import { useState } from "react";
import { deleteMasterList, deleteMasterOption, type DropdownOptionUse } from "@/features/dropdowns/api";
import { Button, Modal, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { toast } from "sonner";
import type { DropdownMaster } from "@/types";

export const usageText = (use: DropdownOptionUse | undefined): string => use ? [...use.uses.map((item) => `${item.area}: ${item.count}`), ...use.settings].join(" · ") : "";

/** Deletes one option. People who have it get another one first; saved answers and history keep its name. */
export function DeleteOption({ item, options, use, onClose, onDone }: Readonly<{ item: DropdownMaster; options: readonly DropdownMaster[]; use: DropdownOptionUse | undefined; onClose: () => void; onDone: () => Promise<void> }>) {
  const people = use?.people ?? [];
  const blockers = use?.deleteBlockers ?? [];
  const [moveTo, setMoveTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setFailure(null);
    try { const moved = await deleteMasterOption(item.id, moveTo || undefined); toast.success(moved ? `Deleted. ${moved} ${moved === 1 ? "user" : "users"} moved.` : "Deleted"); await onDone(); onClose(); }
    catch (cause) { setFailure(errorMessage(cause)); setBusy(false); }
  };
  return <Modal onClose={onClose} title={`Delete ${item.label}?`} tone="light"><div className="space-y-4">
    <p className="text-sm text-task-text-muted">This option will disappear from new selections. Saved records keep it.</p>
    {blockers.length ? <Notice>Remove this designation from {blockers.join(", ")} before deleting it.</Notice> : null}
    {!blockers.length && people.length ? <>
      <label className="block"><span className="label">New designation for its {people.length} {people.length === 1 ? "user" : "users"}</span><select className="field" onChange={(event) => setMoveTo(event.target.value)} value={moveTo}><option value="">Choose one</option>{options.filter((option) => option.id !== item.id && option.is_active !== false).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
      <Notice>They get the access that comes with the new designation.</Notice></> : null}
    {failure ? <Notice tone="danger">{failure}</Notice> : null}
    <div className="flex justify-end gap-2"><Button onClick={onClose} variant="secondary">Cancel</Button><Button disabled={busy || blockers.length > 0 || (people.length > 0 && !moveTo)} onClick={() => void run()} variant="danger">{busy ? "Deleting…" : "Delete"}</Button></div>
  </div></Modal>;
}

export function DeleteList({ listKey, name, count, onClose, onDone }: Readonly<{ listKey: string; name: string; count: number; onClose: () => void; onDone: () => Promise<void> }>) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async () => { setBusy(true); setFailure(null); try { await deleteMasterList(listKey); toast.success("List deleted"); await onDone(); onClose(); } catch (cause) { setFailure(errorMessage(cause)); setBusy(false); } };
  return <Modal onClose={onClose} title={`Delete the list ${name}?`} tone="light"><div className="space-y-4"><p className="text-sm text-task-text-muted">Its {count} {count === 1 ? "option goes" : "options go"} with it.</p>
    {failure ? <Notice tone="danger">{failure}</Notice> : null}
    <div className="flex justify-end gap-2"><Button onClick={onClose} variant="secondary">Cancel</Button><Button disabled={busy} onClick={() => void run()} variant="danger">{busy ? "Deleting…" : "Delete list"}</Button></div></div></Modal>;
}
