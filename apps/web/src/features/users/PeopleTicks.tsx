import { useMemo, useState } from "react";
import type { PcAssignment } from "@jewelos/core/processCoordinators";
import { ChevronRight } from "@/components/icons";
import { cn } from "@/lib/utils";
import { CoordinatorTicks, type CoordinatorTick } from "./CoordinatorTicks";

export type GroupedPerson = CoordinatorTick & Readonly<{ department?: string | undefined; designation?: string | undefined }>;
type By = "department" | "designation";
export const NOT_ACTIVE = "Not active";
/** People without a group come after the named ones, somebody who left last. */
const last = (name: string) => (name === NOT_ACTIVE ? 2 : name.startsWith("No ") ? 1 : 0);

export function ChoiceButtons<T extends string>({ onChange, options, value }: Readonly<{ onChange: (value: T) => void; options: ReadonlyArray<readonly [T, string]>; value: T }>) {
  return <div className="flex flex-wrap gap-2">{options.map(([key, label]) => <button aria-pressed={value === key} className={`min-h-11 rounded-lg px-3 text-sm ${value === key ? "bg-gold/15 font-semibold text-champagne ring-1 ring-gold/40" : "text-soft-grey hover:text-champagne"}`} key={key} onClick={() => onChange(key)} type="button">{label}</button>)}</div>;
}

/**
 * People to tick by department or by designation. Ticking a group ticks everybody shown in it and opens it, so each person
 * can still be ticked or unticked; people already ticked keep how they are held. Only people are saved, never the group.
 */
export function PeopleTicks({ disabled, items, label, onChange, searching, value }: Readonly<{
  disabled: boolean; items: readonly GroupedPerson[]; label: string; onChange: (value: PcAssignment[]) => void; searching: boolean; value: readonly PcAssignment[];
}>) {
  const [by, setBy] = useState<By>("department");
  const [opened, setOpened] = useState<readonly string[]>([]);
  const groups = useMemo(() => {
    const found = new Map<string, GroupedPerson[]>();
    for (const item of items) { const name = item[by] ?? `No ${by}`; const list = found.get(name); if (list) list.push(item); else found.set(name, [item]); }
    return [...found].sort(([a], [b]) => last(a) - last(b) || a.localeCompare(b));
  }, [by, items]);
  const chosen = new Set(value.map((row) => row.id));
  const tick = (name: string, people: readonly GroupedPerson[], on: boolean) => {
    const ids = new Set(people.map((person) => person.id));
    onChange(on ? [...value, ...people.filter((person) => !chosen.has(person.id)).map((person): PcAssignment => ({ id: person.id, responsibility: "primary", backup_rank: null }))] : value.filter((row) => !ids.has(row.id)));
    if (on) setOpened((names) => [...names, name]);
  };
  return (
    <div className="space-y-3">
      <ChoiceButtons<By> onChange={(next) => { setBy(next); setOpened([]); }} options={[["department", "By department"], ["designation", "By designation"]]} value={by} />
      <ul aria-label={by === "department" ? "Departments" : "Designations"} className="space-y-1.5">
        {groups.map(([name, people]) => {
          const count = people.filter((person) => chosen.has(person.id)).length;
          const all = count === people.length;
          const shown = searching || opened.includes(name);
          return (
            <li className="rounded-xl border border-gold/15" key={name}>
              <div className="flex items-center">
                <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 text-sm">
                  <input aria-label={`Everyone in ${name}`} checked={all} className="size-5 shrink-0 accent-gold" disabled={disabled} onChange={(event) => tick(name, people, event.target.checked)} ref={(box) => { if (box) box.indeterminate = count > 0 && !all; }} type="checkbox" />
                  <span className="min-w-0 flex-1 break-words font-semibold text-white">{name}</span>
                </label>
                <button aria-expanded={shown} aria-label={`People in ${name}`} className="flex min-h-12 shrink-0 items-center gap-1.5 px-3 text-xs text-soft-grey" disabled={searching} onClick={() => setOpened(shown ? opened.filter((open) => open !== name) : [...opened, name])} type="button">
                  <span className="tabular-nums">{count} of {people.length}</span><ChevronRight aria-hidden="true" className={cn("size-4 transition-transform", shown && "rotate-90")} />
                </button>
              </div>
              {shown ? <div className="border-t border-gold/15 p-2"><CoordinatorTicks disabled={disabled} items={people} label={`${label}: ${name}`} onChange={onChange} value={value} /></div> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
