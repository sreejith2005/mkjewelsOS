import { useCallback, useEffect, useState } from "react";
import { loadOfficialNumbers, numbersOf, removeOfficialNumber, saveOfficialNumber, type OfficialNumber, type OfficialNumberDraft, type OfficialNumberOwner } from "@jewelos/data/users/officialNumbers";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { Phone, Plus, Search, X } from "@/components/icons";
import { Button, Field, Modal, Notice } from "@/components/ui";
import { errorMessage, PHONE_PATTERN } from "@/lib/format";
import type { Department, DropdownMaster, UserProfile } from "@/types";

type Lists = Readonly<{ people: readonly UserProfile[]; departments: readonly Department[]; designations: readonly DropdownMaster[]; branches: readonly Readonly<{ id: string; name: string }>[] }>;
const OWNERS: readonly Readonly<{ id: OfficialNumberOwner; label: string }>[] = [
  { id: "department", label: "Department" }, { id: "designation", label: "Designation" }, { id: "person", label: "Person" }, { id: "team", label: "Other team" },
];
const NEW: OfficialNumberDraft = { id: null, phone: "", belongs_to: "department", user_id: "", department_id: "", designation_id: "", label: "", moves: false, note: "", users: [] };
const draftOf = (number: OfficialNumber): OfficialNumberDraft => ({
  id: number.id, phone: number.phone, belongs_to: number.belongs_to, user_id: number.user_id ?? "", department_id: number.department_id ?? "", designation_id: number.designation_id ?? "",
  label: number.label ?? "", moves: number.moves, note: number.note ?? "", users: number.users.map((user) => user.id),
});
const day = (value: string) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const ownerLabel = (number: OfficialNumber) => OWNERS.find((item) => item.id === number.belongs_to)?.label ?? "";

function useNumbers() {
  const [numbers, setNumbers] = useState<readonly OfficialNumber[] | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => { try { setNumbers(await loadOfficialNumbers()); setError(null); } catch (cause) { setError(errorMessage(cause)); } }, []);
  useEffect(() => { void load(); }, [load]);
  return { numbers, error, load };
}

/** Add or change one number. Not a form element: it also opens from inside the employee editor's form. */
function NumberDialog({ draft, number, lists, owned, onClose, onSaved }: Readonly<{ draft: OfficialNumberDraft; number: OfficialNumber | null; lists: Lists; /** Opened from this person's editor: whose number it is stays fixed. */ owned?: string | undefined; onClose: () => void; onSaved: () => Promise<void> }>) {
  const [value, setValue] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const set = (patch: Partial<OfficialNumberDraft>) => setValue((current) => ({ ...current, ...patch }));
  const people = lists.people.filter((person) => person.account_status === "active");
  const nameOf = (id: string) => lists.people.find((person) => person.id === id)?.employee_name ?? number?.users.find((user) => user.id === id)?.name ?? "Unknown";
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setFailure(null);
    try { await work(); await onSaved(); onClose(); } catch (cause) { setFailure(errorMessage(cause)); setBusy(false); }
  };
  const chosen = value.belongs_to === "person" ? value.user_id : value.belongs_to === "department" ? value.department_id : value.belongs_to === "designation" ? value.designation_id : value.label.trim();
  const save = () => {
    if (!PHONE_PATTERN.test(value.phone.trim())) { setFailure("Enter a valid phone number."); return; }
    if (!chosen) { setFailure("Choose who the number belongs to."); return; }
    void run(() => saveOfficialNumber(value));
  };
  return <Modal onClose={onClose} title={value.id ? "Change official number" : "Add official number"}>
    <div className="space-y-4">
      {failure ? <Notice tone="danger">{failure}</Notice> : null}
      <Field label="Phone number"><input className="field" inputMode="tel" onChange={(event) => set({ phone: event.target.value })} type="tel" value={value.phone} /></Field>
      {owned ? null : <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Belongs to"><select className="field" onChange={(event) => { const next = OWNERS.find((item) => item.id === event.target.value); if (next) set({ belongs_to: next.id }); }} value={value.belongs_to}>{OWNERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></Field>
        {value.belongs_to === "department" ? <Field label="Which department"><select className="field" onChange={(event) => set({ department_id: event.target.value })} value={value.department_id}><option value="">Choose</option>{lists.departments.map((item) => { const branch = lists.branches.find((entry) => entry.id === item.branch_id)?.name; return <option key={item.id} value={item.id}>{item.name}{branch ? ` · ${branch}` : ""}</option>; })}</select></Field>
          : value.belongs_to === "designation" ? <Field label="Which designation"><select className="field" onChange={(event) => set({ designation_id: event.target.value })} value={value.designation_id}><option value="">Choose</option>{lists.designations.filter((item) => item.is_active || item.id === value.designation_id).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></Field>
          : value.belongs_to === "person" ? <Field label="Which person"><select className="field" onChange={(event) => set({ user_id: event.target.value })} value={value.user_id}><option value="">Choose</option>{people.map((item) => <option key={item.id} value={item.id}>{item.employee_name}</option>)}</select></Field>
          : <Field label="Team name"><input className="field" maxLength={80} onChange={(event) => set({ label: event.target.value })} placeholder="e.g. Accounts team" value={value.label} /></Field>}
      </div>}
      <div>
        <Field label="Used now by"><select className="field" onChange={(event) => { if (event.target.value) set({ users: [...value.users, event.target.value] }); }} value=""><option value="">Add a person</option>{people.filter((item) => !value.users.includes(item.id)).map((item) => <option key={item.id} value={item.id}>{item.employee_name}</option>)}</select></Field>
        {value.users.length ? <ul aria-label="Used now by" className="mt-2 flex flex-wrap gap-1.5">{value.users.map((id) => <li key={id}><button aria-label={`Remove ${nameOf(id)}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-tint-gold px-3 text-xs font-semibold text-tint-gold-ink" onClick={() => set({ users: value.users.filter((item) => item !== id) })} type="button"><PersonAvatar id={id} name={nameOf(id)} size={22} />{nameOf(id)}<X aria-hidden className="size-3.5" /></button></li>)}</ul> : null}
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm text-task-text"><input checked={value.moves} className="size-4 accent-gold" onChange={(event) => set({ moves: event.target.checked })} type="checkbox" />Not fixed: the phone moves between people</label>
      <Field label="Note (optional)"><input className="field" maxLength={300} onChange={(event) => set({ note: event.target.value })} value={value.note} /></Field>
      {number?.before.length ? <div><p className="label">Used before by</p><ul className="space-y-1 text-sm text-task-text-muted">{number.before.map((item) => <li key={`${item.name}-${item.to}`}>{item.name} · {day(item.from)} to {day(item.to)}</li>)}</ul></div> : null}
      <div className="flex flex-wrap justify-end gap-2">
        {value.id ? <Button className="mr-auto" disabled={busy} onClick={() => { if (value.id && window.confirm(`Remove ${value.phone}?`)) { const id = value.id; void run(() => removeOfficialNumber(id)); } }} type="button" variant="danger">Remove</Button> : null}
        <Button onClick={onClose} type="button" variant="secondary">Cancel</Button><Button disabled={busy} onClick={save} type="button">{busy ? "Saving…" : "Save number"}</Button>
      </div>
    </div>
  </Modal>;
}

function NumberRow({ number, onOpen, tag }: Readonly<{ number: OfficialNumber; onOpen: (() => void) | null; tag: string }>) {
  const body = <><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-tint-gold text-tint-gold-ink"><Phone aria-hidden size={18} /></span>
    <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-x-2 gap-y-0.5"><span className="font-semibold tabular-nums text-task-text">{number.phone}</span><span className="text-xs text-task-text-muted">{tag}</span>{number.moves ? <span className="rounded-full bg-tint-slate px-2 py-0.5 text-xs font-semibold text-tint-slate-ink">Not fixed</span> : null}</span>
      <span className="block break-words text-xs text-task-text-muted">{number.users.length ? `Used by ${number.users.map((user) => user.name).join(", ")}` : number.belongs_to === "person" ? "" : "Nobody chosen as user"}{number.note ? `${number.users.length || number.belongs_to !== "person" ? " · " : ""}${number.note}` : ""}</span></span></>;
  return onOpen ? <button aria-label={`Change ${number.phone}`} className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-task-muted" onClick={onOpen} type="button">{body}</button> : <div className="flex min-h-14 items-center gap-3 px-3 py-2">{body}</div>;
}

/** Every shared and extra official number, opened from the Users header. */
export function OfficialNumbers({ lists, canAdd }: Readonly<{ lists: Lists; canAdd: boolean }>) {
  const { numbers, error, load } = useNumbers();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<OfficialNumber | "new" | null>(null);
  const wanted = query.trim().toLowerCase();
  const digits = wanted.replace(/\D/g, "");
  const shown = (numbers ?? []).filter((number) => !wanted || `${number.name} ${number.branch ?? ""} ${number.note ?? ""} ${number.users.map((user) => user.name).join(" ")}`.toLowerCase().includes(wanted) || (digits.length > 2 && number.phone.replace(/\D/g, "").includes(digits)));
  return <section aria-label="Official numbers" className="ds-card mb-4 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-extrabold tracking-[-0.02em] text-task-text">Official numbers</h2>
      {canAdd && numbers ? <Button onClick={() => setOpen("new")} type="button"><Plus className="size-4" />Add number</Button> : null}</div>
    {error ? <div className="mt-3"><Notice tone="danger">{error}</Notice></div> : numbers === undefined ? <div aria-label="Loading numbers" className="skeleton mt-3 h-14 rounded-xl" /> : numbers === null ? <p className="mt-3 text-sm text-task-text-muted">Available after the next database update.</p> : <>
      {numbers.length > 5 ? <label className="relative mt-3 block"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-soft-grey" /><input aria-label="Search official numbers" className="field rounded-full pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Search number, team or person" type="search" value={query} /></label> : null}
      {shown.length ? <ul className="mt-3 grid gap-2 lg:grid-cols-2">{shown.map((number) => <li className="overflow-hidden rounded-xl border border-task-border" key={number.id}><NumberRow number={number} onOpen={number.can_edit ? () => setOpen(number) : null} tag={`${number.name}${number.branch ? ` · ${number.branch}` : ""} · ${ownerLabel(number)}`} /></li>)}</ul> : <p className="mt-3 text-sm text-task-text-muted">{numbers.length ? "No number matches." : "No shared numbers yet."}</p>}
    </>}
    {open ? <NumberDialog draft={open === "new" ? NEW : draftOf(open)} lists={lists} number={open === "new" ? null : open} onClose={() => setOpen(null)} onSaved={load} /> : null}
  </section>;
}

/** In the employee editor: the person's extra official numbers, and the shared ones they are reached on. */
export function PersonNumbers({ person, lists, canAdd }: Readonly<{ person: UserProfile; lists: Lists; canAdd: boolean }>) {
  const { numbers, error, load } = useNumbers();
  const [open, setOpen] = useState<OfficialNumber | "new" | null>(null);
  if (error) return <Notice tone="danger">{error}</Notice>;
  if (!numbers) return null;
  const mine = numbersOf(numbers, person);
  return <section aria-label="More official numbers">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-task-text">More official numbers</h3>
      {canAdd ? <Button className="min-h-9 px-3" onClick={() => setOpen("new")} type="button" variant="secondary"><Plus className="size-4" />Add number</Button> : null}</div>
    {mine.length ? <ul className="mt-2 grid gap-2 lg:grid-cols-2">{mine.map((number) => <li className="overflow-hidden rounded-xl border border-task-border" key={number.id}><NumberRow number={number} onOpen={number.can_edit && canAdd ? () => setOpen(number) : null} tag={number.user_id === person.id ? "Own" : `${number.name} · ${ownerLabel(number)}`} /></li>)}</ul> : <p className="mt-1 text-sm text-task-text-muted">None</p>}
    {open ? <NumberDialog draft={open === "new" ? { ...NEW, belongs_to: "person", user_id: person.id } : draftOf(open)} lists={lists} number={open === "new" ? null : open} onClose={() => setOpen(null)} onSaved={load} owned={open === "new" ? person.id : undefined} /> : null}
  </section>;
}
