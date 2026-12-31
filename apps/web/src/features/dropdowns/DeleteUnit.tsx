import { useState } from "react";
import { deleteOrganizationUnit, type OrganizationData, type UnitKind } from "@jewelos/data/users/organization";
import { dropdownListName } from "@jewelos/core";
import { syncBranchLists } from "@jewelos/data/dropdowns/api";
import { Button, Modal, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { toast } from "sonner";

/** Deletes a branch or department (0676). It leaves every choice; records keep its name, and it can be put back. */
export function DeleteUnit({ data, kind, id, onClose, onDone }: Readonly<{ data: OrganizationData; kind: UnitKind; id: string; onClose: () => void; onDone: () => Promise<void> }>) {
  const units = kind === "branch" ? data.branches : data.departments;
  const unit = units.find((item) => item.id === id);
  const people = data.people.filter((person) => person.account_status !== "left" && (kind === "branch" ? person.branch_id : person.department_id) === id);
  const stores = new Set(people.map((person) => person.branch_id));
  // A department of one store takes only people of that store.
  const others = data.departments.filter((item) => item.id !== id && item.is_active && (!item.branch_id || (stores.size === 1 && stores.has(item.branch_id))));
  const [moveTo, setMoveTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (!unit) return null;
  const blocked = kind === "branch" && people.length > 0;
  const run = async () => {
    setBusy(true); setFailure(null);
    try {
      const moved = await deleteOrganizationUnit(kind, id, moveTo || null);
      toast.success(moved ? `${unit.name} deleted. ${moved} ${moved === 1 ? "user" : "users"} moved.` : `${unit.name} deleted`);
      if (kind === "branch") {
        try { const lists = await syncBranchLists(unit, { name: unit.name, code: unit.code, is_active: false }); if (lists.length) toast.success(`Also taken out of ${lists.map(dropdownListName).join(" and ")}`); }
        catch (cause) { toast.error(`The branch is deleted, but it is still in the branch lists of the CRM and forms: ${errorMessage(cause)}`); }
      }
      await onDone(); onClose();
    } catch (cause) { setFailure(errorMessage(cause)); setBusy(false); }
  };
  return <Modal onClose={onClose} title={`Delete ${unit.name}?`} tone="light"><div className="space-y-4">
    <p className="text-sm text-task-text-muted">It can no longer be chosen anywhere. Old records keep its name, and you can put it back.</p>
    {blocked ? <Notice tone="danger">{people.length} {people.length === 1 ? "user works" : "users work"} here: {people.slice(0, 6).map((person) => person.employee_name).join(", ")}{people.length > 6 ? ` and ${people.length - 6} more` : ""}. Give them another branch in Users first.</Notice> : null}
    {kind === "department" && people.length ? <>
      <label className="block"><span className="label">New department for its {people.length} {people.length === 1 ? "user" : "users"}</span><select className="field" onChange={(event) => setMoveTo(event.target.value)} value={moveTo}><option value="">Choose one</option>{others.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <Notice>They get the access that comes with the new department.</Notice></> : null}
    {failure ? <Notice tone="danger">{failure}</Notice> : null}
    <div className="flex justify-end gap-2"><Button onClick={onClose} type="button" variant="secondary">Cancel</Button><Button disabled={busy || blocked || (people.length > 0 && !moveTo)} onClick={() => void run()} type="button" variant="danger">{busy ? "Deleting…" : "Delete"}</Button></div>
  </div></Modal>;
}
