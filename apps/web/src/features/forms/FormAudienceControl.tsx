import { useCallback, useEffect, useState } from "react";
import { audienceSummary, departmentSees, peopleSeeing, personSees, sameAudience, setDepartment, setEveryone, setPerson, type FormAudience, type FormAudienceDepartment } from "@jewelos/core";
import { loadFormAudience, saveFormAudience } from "@jewelos/data/forms/audience";
import { Button, Modal, Notice } from "@/components/ui";
import { ChevronRight } from "@/components/icons";
import { cn } from "@/lib/utils";

const text = (error: unknown) => error instanceof Error ? error.message : "Something went wrong";
type Loaded = Readonly<{ audience: FormAudience; departments: FormAudienceDepartment[] }>;

/** Forms Library > Versions & actions: which departments, and which people in them, see this form (migration 0654). */
export function FormAudienceControl({ familyId, name, onSaved }: { familyId: string; name: string; onSaved: () => Promise<void> }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(async (active: () => boolean = () => true) => {
    try { const next = await loadFormAudience(familyId); if (active()) { setData(next); setError(null); } }
    catch (caught) { if (active()) setError(text(caught)); }
  }, [familyId]);
  useEffect(() => { let current = true; setData(null); setOpen(false); void load(() => current); return () => { current = false; }; }, [load]);
  return <div className="flex flex-wrap items-center gap-2 ds-card p-3 text-sm">
    <p className="min-w-0 flex-1 text-task-text-muted">Who can see it: <span className="font-semibold text-task-text">{data ? audienceSummary(data.audience, data.departments) : error ? <span className="text-danger">could not be read</span> : "…"}</span></p>
    {error && !data ? <Button className="min-h-10" onClick={() => void load()} type="button" variant="secondary">Try again</Button>
      : <Button className="min-h-10" disabled={!data} onClick={() => setOpen(true)} type="button" variant="secondary">Choose who sees it</Button>}
    {open && data ? <AudienceEditor data={data} familyId={familyId} name={name} onClose={() => setOpen(false)} onSaved={async (audience) => { setData({ ...data, audience }); setOpen(false); await onSaved(); }} /> : null}
  </div>;
}

function AudienceEditor({ data, familyId, name, onClose, onSaved }: { data: Loaded; familyId: string; name: string; onClose: () => void; onSaved: (audience: FormAudience) => Promise<void> }) {
  const [audience, setAudience] = useState(data.audience);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setSaving(true); setError(null);
    try { await onSaved(await saveFormAudience(familyId, audience)); }
    catch (caught) { setError(text(caught)); setSaving(false); }
  };
  const toggle = (id: string) => setExpanded((current) => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });
  return <Modal mobileFullscreen onClose={onClose} title={`Who can see ${name}`} wide><div className="space-y-4">
    <div aria-label="Who can see it" className="grid grid-cols-2 gap-1 rounded-full bg-tint-slate p-1" role="group">
      {([[true, "Everyone"], [false, "Only the ones I tick"]] as const).map(([everyone, label]) => <button aria-pressed={audience.everyone === everyone} className={cn("min-h-11 rounded-full px-3 text-sm font-semibold", audience.everyone === everyone ? "bg-task-bg text-task-text shadow-sm" : "text-task-text-muted")} key={label} onClick={() => { if (audience.everyone !== everyone) setAudience(setEveryone(everyone)); }} type="button">{label}</button>)}
    </div>
    <ul aria-label="Departments" className="space-y-1.5">{data.departments.map((department) => {
      const seeing = peopleSeeing(audience, department); const all = department.people.length; const shown = expanded.has(department.id);
      return <li className="rounded-xl border border-task-border" key={department.id}>
        <div className="flex items-center">
          <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 text-sm text-task-text">
            <input checked={departmentSees(audience, department.id)} className="size-5 shrink-0 accent-gold" onChange={(event) => setAudience(setDepartment(audience, department, event.target.checked))} type="checkbox" />
            <span className="min-w-0 flex-1 break-words font-semibold">{department.name}</span>
          </label>
          <button aria-expanded={shown} aria-label={`People in ${department.name}`} className="flex min-h-12 shrink-0 items-center gap-1.5 px-3 text-xs text-task-text-muted" onClick={() => toggle(department.id)} type="button">
            <span className="tabular-nums">{seeing === all ? `All ${all}` : seeing ? `${seeing} of ${all}` : "None"}</span><ChevronRight aria-hidden="true" className={cn("size-4 transition-transform", shown && "rotate-90")} />
          </button>
        </div>
        {shown ? <ul className="grid gap-x-3 border-t border-task-border px-3 py-1 sm:grid-cols-2">{department.people.map((person) => <li key={person.id}><label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-task-text">
          <input checked={personSees(audience, person.id, department.id)} className="size-4 shrink-0 accent-gold" onChange={(event) => setAudience(setPerson(audience, person.id, department.id, event.target.checked))} type="checkbox" />
          <span className="min-w-0 break-words">{person.name}</span></label></li>)}</ul> : null}
      </li>;
    })}</ul>
    {error ? <Notice tone="danger">{error}</Notice> : null}
    <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-task-border bg-task-bg py-3">
      <Button className="min-h-11" disabled={saving || sameAudience(audience, data.audience)} onClick={() => void save()} type="button">{saving ? "Saving…" : "Save"}</Button>
      <Button className="min-h-11" disabled={saving} onClick={onClose} type="button" variant="ghost">Cancel</Button>
      <span className="text-sm text-task-text-muted" role="status">{audienceSummary(audience, data.departments)}</span>
    </div>
  </div></Modal>;
}
