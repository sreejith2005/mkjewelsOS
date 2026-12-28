import { useCallback, useEffect, useMemo, useState } from "react";
import type { PersonFormAccess } from "@jewelos/core";
import { loadPersonFormAccess, savePersonFormAccess } from "@jewelos/data/forms/audience";
import { AssigneePicker, type AssigneePerson } from "@/components/assignees/AssigneePicker";
import { Button, Notice } from "@/components/ui";
import { FileText } from "@/components/icons";

const text = (error: unknown) => error instanceof Error ? error.message : "Something went wrong";
type Access = Awaited<ReturnType<typeof loadPersonFormAccess>>;

/** Users > Form access: the forms one person sees (migration 0653). The same setting as "Choose who sees it" on the form. */
export function FormAccessManager({ people, branchNames, departmentNames, onClose }: {
  people: readonly AssigneePerson[]; branchNames: ReadonlyMap<string, string>; departmentNames: ReadonlyMap<string, string>; onClose: () => void;
}) {
  const [person, setPerson] = useState<string | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  /** Changed forms only: seen or not, or null for "as the form says". */
  const [changes, setChanges] = useState<ReadonlyMap<string, boolean | null>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const load = useCallback(async (id: string, active: () => boolean = () => true) => {
    try { const next = await loadPersonFormAccess(id); if (active()) { setAccess(next); setChanges(new Map()); setError(null); } }
    catch (caught) { if (active()) setError(text(caught)); }
  }, []);
  useEffect(() => {
    setAccess(null); setChanges(new Map()); setError(null); setSaved(false);
    if (!person) return;
    let current = true;
    void load(person, () => current);
    return () => { current = false; };
  }, [load, person]);
  const change = (form: PersonFormAccess, own: boolean | null) => {
    setSaved(false);
    setChanges((current) => { const next = new Map(current); if (own === form.own) next.delete(form.id); else next.set(form.id, own); return next; });
  };
  const save = async () => {
    if (!person) return;
    setSaving(true); setError(null);
    try { await savePersonFormAccess(person, [...changes].map(([id, visible]) => ({ id, visible }))); await load(person); setSaved(true); }
    catch (caught) { setError(text(caught)); }
    finally { setSaving(false); }
  };
  const groups = useMemo(() => ([["Forms Library", false], ["FMS workflow forms", true]] as const).map(([label, fms]) => ({ label, forms: access?.forms.filter((form) => form.fms === fms) ?? [] })).filter((group) => group.forms.length), [access]);
  const name = people.find((item) => item.id === person)?.employee_name ?? "This person";
  return <section aria-label="Form access" className="ds-card mb-4 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="flex items-center gap-2 font-extrabold tracking-[-0.02em] text-task-text"><FileText aria-hidden="true" className="size-4" />Form access</h2><Button onClick={onClose} type="button" variant="secondary">Close</Button></div>
    <div className="mt-4 grid items-start gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <AssigneePicker branchNames={branchNames} departmentNames={departmentNames} label="Person" multiple={false} onChange={(ids) => setPerson(ids[0] ?? null)} people={people} selectedIds={person ? [person] : []} />
      <div className="min-w-0 space-y-4">
        {error ? <Notice tone="danger">{error} {person && !access ? <button className="font-semibold underline" onClick={() => void load(person)} type="button">Try again</button> : null}</Notice> : null}
        {!person ? <p className="py-6 text-sm text-task-text-muted">Choose a person to see their forms.</p> : null}
        {person && !access && !error ? <div aria-label="Loading forms" className="skeleton h-40 rounded-xl" role="status" /> : null}
        {access?.manages ? <Notice>{name} can manage forms, so they see every form.</Notice> : null}
        {access && !access.manages ? <>
          {groups.map((group) => <fieldset key={group.label}><legend className="mb-2 text-sm font-semibold text-task-text">{group.label}</legend><ul className="grid gap-1.5 xl:grid-cols-2">{group.forms.map((form) => {
            const own = changes.has(form.id) ? changes.get(form.id) ?? null : form.own;
            return <li className="flex items-center rounded-xl border border-task-border" key={form.id}>
              <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 text-sm text-task-text"><input checked={own ?? form.usual} className="size-5 shrink-0 accent-gold" disabled={saving} onChange={(event) => change(form, event.target.checked === form.usual ? null : event.target.checked)} type="checkbox" /><span className="min-w-0 break-words">{form.name}</span></label>
              {own !== null ? <button aria-label={`Use the form's setting for ${form.name}`} className="min-h-12 shrink-0 px-3 text-xs font-semibold text-gold-secondary" disabled={saving} onClick={() => change(form, null)} type="button">Use the form's setting</button> : null}
            </li>;
          })}</ul></fieldset>)}
          {groups.length === 0 ? <p className="text-sm text-task-text-muted">There are no forms yet.</p> : null}
          <div className="flex flex-wrap items-center gap-3"><Button className="min-h-11" disabled={saving || changes.size === 0} onClick={() => void save()} type="button">{saving ? "Saving…" : "Save"}</Button><span className="text-sm text-task-text-muted" role="status">{changes.size ? `${changes.size} ${changes.size === 1 ? "change" : "changes"} to save` : saved ? "Saved" : ""}</span></div>
        </> : null}
      </div>
    </div>
  </section>;
}
