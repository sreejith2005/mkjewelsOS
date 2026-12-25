import { useState } from "react";
import type { SalaryGroup, SalaryPerson } from "@jewelos/core/attendance";
import { loadSalaryGroups, loadSalaryPeople, removeSalaryGroup, saveSalaryGroup } from "@jewelos/data/attendance/salary";
import { toast } from "sonner";
import { Pencil, Plus } from "@/components/icons";
import { Button, Modal, Notice } from "@/components/ui";
import { SectionCard } from "@/components/ds";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { errorMessage } from "@/lib/format";
import { rupees, useAttendanceLoad } from "./parts";

// PF 12% up to the wage ceiling in force since 17 September 2026; PT as in Maharashtra. A start: every figure can be changed.
const NEW: SalaryGroup = { id: null, name: "", basic_percent: 50, pf_percent: 12, pf_cap: 25000, pt_amount: 200, pt_february: 300, esic_percent: 0, esic_limit: 21000, members: [] };
const rules = (group: SalaryGroup) => [
  group.pf_percent ? `PF ${group.pf_percent}% of basic (Basic is ${group.basic_percent}% of the salary${group.pf_cap ? `; PF on at most ${rupees(group.pf_cap)}` : ""})` : "No PF",
  group.pt_amount || group.pt_february ? `PT ${rupees(group.pt_amount)}${group.pt_february !== group.pt_amount ? `, ${rupees(group.pt_february)} in February` : ""}` : "No PT",
  group.esic_percent ? `ESIC ${group.esic_percent}%${group.esic_limit ? ` up to ${rupees(group.esic_limit)} a month` : ""}` : "No ESIC",
].join(" · ");

/** Who has how much PF, PT and ESIC cut: one group of rules, many people, each person in one group. */
export function SalaryGroups() {
  const state = useAttendanceLoad(() => Promise.all([loadSalaryGroups(), loadSalaryPeople()]), "groups");
  const [open, setOpen] = useState<SalaryGroup | null>(null);
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.reload()} />;
  if (!state.data) return <SkeletonRows rows={4} />;
  const [groups, { people }] = state.data;
  const without = people.filter((person) => !person.group_id).length;
  return <SectionCard action={<Button onClick={() => setOpen(NEW)}><Plus className="size-4" />Add group</Button>} title="PF and PT groups">
    {!groups.length ? <EmptyState title="No groups yet">Example: PF and PT for salaries up to ₹25,000, and PT only above it.</EmptyState> : <ul className="grid gap-2 lg:grid-cols-2">{groups.map((group) => <li key={group.id}><button className="flex w-full items-start gap-3 rounded-2xl border border-task-border p-4 text-left hover:border-gold/50" onClick={() => setOpen(group)} type="button"><span className="min-w-0 flex-1"><span className="block break-words font-bold text-task-text">{group.name}</span><span className="mt-0.5 block text-sm text-task-text-muted">{rules(group)}</span><span className="mt-1 block text-sm font-semibold text-task-text">{group.members.length} {group.members.length === 1 ? "person" : "people"}</span></span><Pencil aria-hidden className="size-4 shrink-0 text-gold-secondary" /></button></li>)}</ul>}
    {without ? <p className="mt-3 text-sm text-task-text-muted">{without} {without === 1 ? "person is" : "people are"} in no group: nothing is cut.</p> : null}
    {open ? <GroupDialog group={open} groups={groups} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void state.reload(); }} people={people} /> : null}
  </SectionCard>;
}

type Text = Readonly<Record<"name" | "basic_percent" | "pf_percent" | "pf_cap" | "pt_amount" | "pt_february" | "esic_percent" | "esic_limit", string>>;
const textOf = (group: SalaryGroup): Text => ({ name: group.name, basic_percent: String(group.basic_percent), pf_percent: String(group.pf_percent || 12), pf_cap: group.pf_cap === null ? "" : String(group.pf_cap), pt_amount: String(group.pt_amount || 200), pt_february: String(group.pt_february || 300), esic_percent: String(group.esic_percent || 0.75), esic_limit: group.esic_limit === null ? "" : String(group.esic_limit) });

function GroupDialog({ group, groups, people, onClose, onSaved }: Readonly<{ group: SalaryGroup; groups: readonly SalaryGroup[]; people: readonly SalaryPerson[]; onClose: () => void; onSaved: () => void }>) {
  const [text, setText] = useState(() => textOf(group));
  const [pf, setPf] = useState(group.pf_percent > 0);
  const [pt, setPt] = useState(group.pt_amount > 0 || group.pt_february > 0);
  const [esic, setEsic] = useState(group.esic_percent > 0);
  const [members, setMembers] = useState<ReadonlySet<string>>(new Set(group.members));
  const [query, setQuery] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const number = (key: keyof Text, label: string, placeholder?: string) => <label className="block"><span className="label">{label}</span><input className="field" inputMode="decimal" min={0} onChange={(event) => setText((current) => ({ ...current, [key]: event.target.value }))} placeholder={placeholder} step="0.01" type="number" value={text[key]} /></label>;
  const shown = people.filter((person) => person.name.toLowerCase().includes(query.trim().toLowerCase()) && (from === "" || (person.gross !== null && person.gross >= Number(from))) && (to === "" || (person.gross !== null && person.gross <= Number(to))));
  const all = shown.length > 0 && shown.every((person) => members.has(person.id));
  const toggle = (ids: readonly string[], on: boolean) => setMembers((current) => { const next = new Set(current); ids.forEach((id) => { if (on) next.add(id); else next.delete(id); }); return next; });
  const run = (work: () => Promise<unknown>, done: string) => { setBusy(true); setFailure(null); work().then(() => { toast.success(done); onSaved(); }).catch((cause: unknown) => { setFailure(errorMessage(cause)); setBusy(false); }); };
  const save = () => run(() => saveSalaryGroup({
    id: group.id, name: text.name.trim(), basic_percent: Number(text.basic_percent) || 0, pf_percent: pf ? Number(text.pf_percent) || 0 : 0, pf_cap: text.pf_cap === "" ? null : Number(text.pf_cap),
    pt_amount: pt ? Number(text.pt_amount) || 0 : 0, pt_february: pt ? Number(text.pt_february) || 0 : 0, esic_percent: esic ? Number(text.esic_percent) || 0 : 0, esic_limit: text.esic_limit === "" ? null : Number(text.esic_limit), members: [...members],
  }), "Group saved");
  const check = (label: string, on: boolean, set: (value: boolean) => void) => <label className="flex min-h-11 items-center gap-3 font-semibold text-task-text"><input checked={on} className="size-4 accent-gold" onChange={(event) => set(event.target.checked)} type="checkbox" />{label}</label>;
  return <Modal onClose={onClose} title={group.id ? "Change group" : "Add group"} tone="light" wide>
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]"><label className="block"><span className="label">Group name</span><input className="field" maxLength={80} onChange={(event) => setText((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. Salary up to ₹25,000" value={text.name} /></label>{number("basic_percent", "Basic (% of salary)")}</div>
      <section className="grid gap-3 lg:grid-cols-3">
        <div className="space-y-2 rounded-xl border border-task-border p-3">{check("Cut PF", pf, setPf)}{pf ? <>{number("pf_percent", "PF (% of basic)")}{number("pf_cap", "PF on at most (₹ a month)", "No limit")}</> : null}</div>
        <div className="space-y-2 rounded-xl border border-task-border p-3">{check("Cut PT", pt, setPt)}{pt ? <>{number("pt_amount", "PT a month (₹)")}{number("pt_february", "PT in February (₹)")}</> : null}</div>
        <div className="space-y-2 rounded-xl border border-task-border p-3">{check("Cut ESIC", esic, setEsic)}{esic ? <>{number("esic_percent", "ESIC (% of salary)")}{number("esic_limit", "Only up to a gross of (₹)", "No limit")}</> : null}</div>
      </section>
      <section aria-label="People in this group">
        <h3 className="text-sm font-semibold text-task-text">People in this group ({members.size})</h3>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_9rem]"><input aria-label="Find a person" className="field col-span-2 sm:col-span-1" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" type="search" value={query} /><input aria-label="Salary from" className="field" inputMode="decimal" onChange={(event) => setFrom(event.target.value)} placeholder="Salary from ₹" type="number" value={from} /><input aria-label="Salary to" className="field" inputMode="decimal" onChange={(event) => setTo(event.target.value)} placeholder="Salary to ₹" type="number" value={to} /></div>
        <label className="mt-2 flex min-h-10 items-center gap-3 text-sm font-semibold"><input checked={all} className="size-4 accent-gold" disabled={!shown.length} onChange={(event) => toggle(shown.map((person) => person.id), event.target.checked)} type="checkbox" />Everyone shown ({shown.length})</label>
        <ul className="max-h-72 divide-y divide-task-border/70 overflow-y-auto rounded-xl border border-task-border">{shown.map((person) => { const other = person.group_id && person.group_id !== group.id ? groups.find((item) => item.id === person.group_id)?.name : null; return <li key={person.id}><label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-1.5 text-sm hover:bg-task-muted"><input aria-label={person.name} checked={members.has(person.id)} className="size-4 accent-gold" onChange={(event) => toggle([person.id], event.target.checked)} type="checkbox" /><PersonAvatar id={person.id} name={person.name} size={30} /><span className="min-w-0 flex-1"><span className="block break-words font-medium text-task-text">{person.name}</span>{other ? <span className="block text-xs text-task-text-muted">Now in {other}</span> : null}</span><span className="tabular-nums text-task-text-muted">{person.gross === null ? "Not set" : rupees(person.gross)}</span></label></li>; })}</ul>
      </section>
      {failure ? <Notice tone="danger">{failure}</Notice> : null}
      <div className="flex flex-wrap justify-end gap-2">{group.id ? <Button className="mr-auto" disabled={busy} onClick={() => { if (group.id && window.confirm(`Remove ${group.name}? Its people will have nothing cut until they are put into another group.`)) { const id = group.id; run(() => removeSalaryGroup(id), "Group removed"); } }} variant="danger">Remove group</Button> : null}<Button onClick={onClose} variant="secondary">Cancel</Button><Button disabled={busy || text.name.trim().length < 2} onClick={save}>{busy ? "Saving…" : "Save group"}</Button></div>
    </div>
  </Modal>;
}
