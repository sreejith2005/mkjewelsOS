import { useState } from "react";
import type { SalaryAccess, SalaryAccessKind } from "@jewelos/core/attendance";
import { loadAttendanceHome } from "@jewelos/data/attendance/api";
import { loadSalaryAccess, removeSalaryAccess, saveSalaryAccess, saveSalaryDirectors } from "@jewelos/data/attendance/salary";
import { toast } from "sonner";
import { Plus, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { Chip } from "@/components/kit";
import { ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { useAttendanceLoad } from "./parts";

const KIND: Readonly<Record<SalaryAccessKind, string>> = { person: "Person", department: "Department", designation: "Designation" };

/** Who sees and changes salary amounts. Only a salary master opens it; the Super Admins until there is one. */
export function SalaryAccessList({ onChanged }: Readonly<{ /** `gone`: the viewer took their own access away. */ onChanged: (gone: boolean) => void }>) {
  const state = useAttendanceLoad(() => loadSalaryAccess(), "access");
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.reload()} />;
  if (!state.data) return <SkeletonRows rows={4} />;
  const after = async () => {
    const home = await loadAttendanceHome().catch(() => null);
    if (home && (home.can.salary ?? 0) < 3) { onChanged(true); return; }
    await state.reload();
  };
  return <AccessEditor data={state.data} onSaved={after} />;
}

function AccessEditor({ data, onSaved }: Readonly<{ data: SalaryAccess; onSaved: () => Promise<void> }>) {
  const [who, setWho] = useState(""); const [store, setStore] = useState(""); const [change, setChange] = useState(true); const [master, setMaster] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>, done: string) => { setBusy(true); try { await work(); toast.success(done); await onSaved(); } catch (cause) { toast.error(errorMessage(cause)); } finally { setBusy(false); } };
  const add = () => { const [kind, id] = who.split(":"); if (id && (kind === "person" || kind === "department" || kind === "designation")) void run(() => saveSalaryAccess({ kind, id, branch_id: store || null, can_change: change }), "Added").then(() => setWho("")); };
  const masters = data.rules.filter((rule) => rule.is_master); const others = data.rules.filter((rule) => !rule.is_master);
  const choose = () => {
    const person = data.people.find((item) => item.id === master);
    if (person && window.confirm(`Make ${person.name} a salary master? From then on only salary masters decide who sees salary${data.has_master ? "." : ", and Super Admins who are not on this list see no salary but their own."}`)) void run(() => saveSalaryAccess({ kind: "person", id: person.id, can_change: true, is_master: true }), `${person.name} is a salary master`).then(() => setMaster(""));
  };
  const bin = (id: string, name: string) => <Button aria-label={`Remove ${name}`} className="min-h-11 px-3" disabled={busy} onClick={() => { if (window.confirm(`Remove ${name} from the salary list?`)) void run(() => removeSalaryAccess(id), "Removed"); }} variant="ghost"><Trash2 className="size-4" /></Button>;
  const toggle = (label: string, on: boolean, disabled: boolean, go: () => void) => <label className="flex min-h-11 items-center gap-3 text-sm"><input checked={on} className="size-4 accent-gold" disabled={busy || disabled} onChange={go} type="checkbox" />{label}</label>;
  return <div className="space-y-3">
    <SectionCard title="Salary master">
      <p className="mb-3 text-sm text-task-text-muted">{data.has_master ? "Salary masters see and change every salary and decide who else does. A Super Admin who is not listed below sees only their own slips." : "No salary master yet: the Super Admins see every salary and look after this list."}</p>
      {masters.length ? <ul className="mb-3 divide-y divide-task-border rounded-xl border border-task-border">{masters.map((rule) => <li className="flex items-center gap-3 px-3 py-1.5 text-sm" key={rule.id}><span className="min-w-0 flex-1 break-words font-semibold text-task-text">{rule.name}</span><Chip tone="gold">Master</Chip>{bin(rule.id, rule.name)}</li>)}</ul> : null}
      <div className="flex flex-wrap items-end gap-2"><select aria-label="Salary master" className="field min-w-0 flex-1 sm:max-w-sm" onChange={(event) => setMaster(event.target.value)} value={master}><option value="">Choose a person</option>{data.people.filter((person) => !masters.some((rule) => rule.name === person.name)).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select><Button disabled={!master || busy} onClick={choose} variant="secondary">Make salary master</Button></div>
    </SectionCard>
    <SectionCard title="Directors">
      {toggle("All Directors see salary", data.directors, false, () => void run(() => saveSalaryDirectors(!data.directors, !data.directors), "Saved"))}
      {toggle("Directors also change salary", data.directors && data.directors_change, !data.directors, () => void run(() => saveSalaryDirectors(true, !data.directors_change), "Saved"))}
      <p className="text-sm text-task-text-muted">{data.director_names.length ? data.director_names.join(", ") : "Nobody is a Director in Users yet."}</p>
    </SectionCard>
    <SectionCard title="Others who see salary">
      <div className="mb-3 grid gap-2 rounded-xl border border-task-border p-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto_auto] md:items-end">
        <label className="block"><span className="label">Who</span><select className="field" onChange={(event) => setWho(event.target.value)} value={who}><option value="">Choose</option><optgroup label="Departments">{data.departments.map((item) => <option key={item.id} value={`department:${item.id}`}>{item.name}</option>)}</optgroup><optgroup label="Designations">{data.designations.map((item) => <option key={item.id} value={`designation:${item.id}`}>{item.name}</option>)}</optgroup><optgroup label="People">{data.people.map((item) => <option key={item.id} value={`person:${item.id}`}>{item.name}</option>)}</optgroup></select></label>
        <label className="block"><span className="label">Salaries of</span><select className="field" onChange={(event) => setStore(event.target.value)} value={store}><option value="">Every store</option>{data.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        {toggle("Can change", change, false, () => setChange(!change))}
        <Button disabled={!who || busy} onClick={add}><Plus className="size-4" />Add</Button>
      </div>
      {others.length ? <ul className="divide-y divide-task-border rounded-xl border border-task-border">{others.map((rule) => <li className="flex items-center gap-3 px-3 py-1.5 text-sm" key={rule.id}><span className="min-w-0 flex-1"><span className="block break-words font-semibold text-task-text">{rule.name}{rule.of ? ` · ${rule.of}` : ""}</span><span className="block text-xs text-task-text-muted">{KIND[rule.kind]}{rule.people === null ? "" : ` · ${rule.people} ${rule.people === 1 ? "person" : "people"}`} · {rule.branch ?? "every store"}</span></span><Chip tone={rule.can_change ? "gold" : "slate"}>{rule.can_change ? "Sees and changes" : "Only sees"}</Chip>{bin(rule.id, rule.name)}</li>)}</ul> : <p className="text-sm text-task-text-muted">Nobody else.</p>}
      <p className="mt-3 text-sm text-task-text-muted">Everyone sees their own published slips. Nobody but a salary master changes their own salary.</p>
    </SectionCard>
  </div>;
}
