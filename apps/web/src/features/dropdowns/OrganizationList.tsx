import { useState } from "react";
import { ChevronDown, Pencil, Plus, RotateCcw, Trash2 } from "@/components/icons";
import { restoreOrganizationUnit, type DeletedUnit, type OrganizationData } from "@jewelos/data/users/organization";
import { toast } from "sonner";
import { errorMessage } from "@/lib/format";
import { DeleteUnit } from "./DeleteUnit";
import { Button } from "@/components/ui";
import { UnitEditor, type Editor } from "@/features/users/OrganizationManager";
import { cn } from "@/lib/utils";

/** Branches or departments inside Dropdown Master: the same records and the same form as Users > Branches & departments. */
export function OrganizationList({ data, kind, onChanged }: Readonly<{ data: OrganizationData; kind: "branch" | "department"; onChanged: () => Promise<void> }>) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const deleted = (data.deleted ?? []).filter((unit) => unit.kind === kind);
  const putBack = (unit: DeletedUnit) => { setBusy(true); restoreOrganizationUnit(kind, unit.id).then(async () => { toast.success(`${unit.name} is back`); await onChanged(); }).catch((cause: unknown) => { toast.error(errorMessage(cause)); }).finally(() => setBusy(false)); };
  const units = kind === "branch" ? data.branches : data.departments;
  return <>
    <div className="flex flex-wrap items-center gap-2 border-b border-task-border px-4 py-3">
      <h2 className="min-w-0 flex-1 text-lg font-extrabold tracking-[-0.02em] text-task-text">{kind === "branch" ? "Branches" : "Departments"}</h2>
      <Button onClick={() => setEditor({ kind, id: null })}><Plus className="size-4" />Add {kind}</Button>
    </div>
    <ul className="divide-y divide-task-border">{units.map((unit) => {
      const people = data.people.filter((person) => person.account_status !== "left" && (kind === "branch" ? person.branch_id : person.department_id) === unit.id);
      const place = "branch_id" in unit ? data.branches.find((branch) => branch.id === unit.branch_id)?.name ?? null : unit.city;
      return <li className={cn("px-4 py-2.5", !unit.is_active && "opacity-60")} key={unit.id}>
        <div className="flex items-center gap-2"><div className="min-w-0 flex-1"><h3 className="break-words text-sm font-semibold text-task-text">{unit.name}</h3><p className="text-xs text-task-text-muted">{[unit.code, place, unit.is_active ? null : "Inactive"].filter(Boolean).join(" · ")}</p></div>
          <PeopleButton count={people.length} name={unit.name} onClick={() => setOpen(open === unit.id ? null : unit.id)} open={open === unit.id} />
          <Button aria-label={`Edit ${unit.name}`} className="size-11 min-h-11 p-0" onClick={() => setEditor({ kind, id: unit.id })} variant="ghost"><Pencil className="size-4" /></Button>
          <Button aria-label={`Delete ${unit.name}`} className="size-11 min-h-11 p-0" onClick={() => setDeleting(unit.id)} title="Delete" variant="ghost"><Trash2 className="size-4 text-danger" /></Button></div>
        {open === unit.id ? <PeopleNames names={people.map((person) => ({ id: person.id, name: person.employee_name, place: person.account_status === "active" ? "" : "Not active" }))} /> : null}
      </li>;
    })}</ul>
    {deleted.length ? <details className="border-t border-task-border px-4 py-2"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-task-text">Deleted ({deleted.length})</summary>
      <ul className="divide-y divide-task-border">{deleted.map((unit) => <li className="flex items-center gap-2 py-1" key={unit.id}><span className="min-w-0 flex-1 break-words text-sm text-task-text-muted">{unit.name}</span><Button aria-label={`Put back ${unit.name}`} disabled={busy} onClick={() => putBack(unit)} variant="ghost"><RotateCcw className="size-4" />Put back</Button></li>)}</ul></details> : null}
    {editor ? <UnitEditor data={data} editor={editor} key={`${editor.kind}:${editor.id ?? "new"}`} onClose={() => setEditor(null)} onDelete={(id) => { setEditor(null); setDeleting(id); }} onSaved={onChanged} /> : null}
    {deleting ? <DeleteUnit data={data} id={deleting} key={deleting} kind={kind} onClose={() => setDeleting(null)} onDone={onChanged} /> : null}
  </>;
}

export function PeopleButton({ count, name, onClick, open }: Readonly<{ count: number; name: string; onClick: () => void; open: boolean }>) {
  return <button aria-expanded={open} aria-label={`${count} ${count === 1 ? "user" : "users"}: ${name}`} className={cn("inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-2 text-sm font-semibold", count ? "text-gold-secondary hover:bg-gold/10" : "text-task-text-muted")} disabled={!count} onClick={onClick} type="button">
    <span className="tabular-nums">{count}</span>{count === 1 ? "user" : "users"}<ChevronDown aria-hidden className={cn("size-4 transition-transform", open && "rotate-180", !count && "invisible")} /></button>;
}
export function PeopleNames({ names }: Readonly<{ names: readonly Readonly<{ id: string; name: string; place: string }>[] }>) {
  return <ul className="mb-1 mt-2 grid gap-x-4 gap-y-1 rounded-xl bg-task-muted p-3 text-sm sm:grid-cols-2 xl:grid-cols-3">{names.map((person) => <li className="min-w-0 break-words text-task-text" key={person.id}>{person.name}{person.place ? <span className="block text-xs text-task-text-muted">{person.place}</span> : null}</li>)}</ul>;
}
