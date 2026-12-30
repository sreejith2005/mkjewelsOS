import { X } from "@/components/icons";

type Person = Readonly<{ id: string; employee_name: string }>;

/** Who a person reports to: the first is the main one, the others count as managers as well (0672). */
export function ManagersPicker({ people, value, onChange }: Readonly<{ people: readonly Person[]; value: readonly string[]; onChange: (value: string[]) => void }>) {
  return <div className="min-w-0"><label className="block"><span className="label">Reports to</span>
    <select className="field" disabled={value.length > 5} onChange={(event) => { if (event.target.value) onChange([...value, event.target.value]); }} value="">
      <option value="">{value.length ? "Add another person" : "No manager"}</option>
      {people.filter((person) => !value.includes(person.id)).map((person) => <option key={person.id} value={person.id}>{person.employee_name}</option>)}
    </select></label>
    {value.length ? <ul aria-label="Reports to" className="mt-1.5 space-y-1">{value.map((id, index) => {
      const name = people.find((person) => person.id === id)?.employee_name ?? "Not active";
      return <li className="flex min-h-11 items-center gap-2 rounded-xl bg-task-muted pl-3 text-sm text-task-text" key={id}><span className="min-w-0 flex-1 break-words font-semibold">{name}</span>
        {value.length < 2 ? null : index === 0 ? <span className="shrink-0 text-xs text-task-text-muted">Main</span> : <button className="min-h-11 shrink-0 px-1 text-xs font-semibold text-gold-secondary hover:underline" onClick={() => onChange([id, ...value.filter((item) => item !== id)])} type="button">Make main</button>}
        <button aria-label={`Remove ${name}`} className="grid size-11 shrink-0 place-items-center text-task-text-muted hover:text-danger" onClick={() => onChange(value.filter((item) => item !== id))} type="button"><X className="size-4" /></button></li>;
    })}</ul> : null}
  </div>;
}
