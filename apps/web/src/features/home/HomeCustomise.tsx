import { useEffect, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";

/** Home sections a person may hide. Welcome, Quick delegation, My tasks, Needs attention and the week always show. */
export type HomeOptionalSection = "follow_ups" | "delegated" | "work" | "team";
export const HOME_OPTIONAL_SECTIONS: ReadonlyArray<Readonly<{ id: HomeOptionalSection; label: string; hint: string }>> = [
  { id: "follow_ups", label: "Follow-ups for you", hint: "Process Coordinators only" },
  { id: "delegated", label: "Delegated by you", hint: "Work you gave other people" },
  { id: "work", label: "Your work", hint: "Tasks, FMS steps and forms by type" },
  { id: "team", label: "Team today", hint: "Leaders only" },
];

const KEY = "jewelos.home.hiddenSections";
const VALID = new Set<string>(HOME_OPTIONAL_SECTIONS.map((section) => section.id));

/** A layout choice on this device only: not sensitive, and Home works the same without it. */
export function readHiddenSections(): readonly HomeOptionalSection[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is HomeOptionalSection => typeof item === "string" && VALID.has(item)) : [];
  } catch { return []; }
}
export function storeHiddenSections(hidden: readonly HomeOptionalSection[]) {
  try { window.localStorage.setItem(KEY, JSON.stringify(hidden)); } catch { /* optional convenience */ }
}

export function HomeCustomise({ hidden, onChange, options }: Readonly<{
  hidden: readonly HomeOptionalSection[];
  onChange: (hidden: readonly HomeOptionalSection[]) => void;
  options: ReadonlyArray<Readonly<{ id: HomeOptionalSection; label: string; hint: string }>>;
}>) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  const toggle = (id: HomeOptionalSection) => onChange(hidden.includes(id) ? hidden.filter((item) => item !== id) : [...hidden, id]);
  return (
    <div className="relative" ref={ref}>
      <button aria-expanded={open} aria-haspopup="dialog" className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-task-border bg-task-bg/80 px-3 font-semibold text-task-text hover:border-gold/40 hover:bg-gold/5" onClick={() => setOpen((value) => !value)} type="button">
        <SlidersHorizontal aria-hidden className="size-3.5" />Customise
      </button>
      {open ? (
        <div aria-label="Customise Home" className="absolute right-0 z-30 mt-2 w-72 rounded-2xl border border-task-border bg-task-bg p-3 text-sm shadow-lift" role="dialog">
          <p className="font-semibold">Show on Home</p>
          <p className="mt-0.5 text-xs text-task-text-muted">Remembered on this device.</p>
          <ul className="mt-2 space-y-1">
            {options.map((option) => (
              <li key={option.id}>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-task-muted">
                  <input checked={!hidden.includes(option.id)} className="mt-0.5" onChange={() => toggle(option.id)} type="checkbox" />
                  <span><span className="block font-medium">{option.label}</span><span className="block text-xs text-task-text-muted">{option.hint}</span></span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
