import { useEffect, useRef, useState } from "react";
import { Loader2, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { loadHomeLayout, saveHomeLayout } from "@jewelos/data/home/layout";
import { loadQuickDelegationAccess, type QuickDelegationAccessRow } from "@jewelos/data/tasks/delegation";

/**
 * Home sections a person may hide (migration 0519 validates the same keys).
 * The greeting and the week calendar always show.
 */
export type HomeSection = "quick_delegation" | "my_tasks" | "attention" | "follow_ups" | "delegated" | "work" | "reports";
export const HOME_SECTIONS: ReadonlyArray<Readonly<{ id: HomeSection; label: string; hint: string }>> = [
  { id: "quick_delegation", label: "Quick delegation", hint: "Only for people given it" },
  { id: "my_tasks", label: "My tasks", hint: "Today's card and the four figures" },
  { id: "attention", label: "Needs attention now", hint: "Overdue and high-priority work" },
  { id: "follow_ups", label: "Follow-ups for you", hint: "Process Coordinators only" },
  { id: "delegated", label: "Delegated by you", hint: "Work you gave other people" },
  { id: "work", label: "Your work", hint: "Tasks, FMS steps and forms by type" },
  { id: "reports", label: "Reports", hint: "Employee performance, Management insights, Supervision" },
];
const VALID = new Set<string>(HOME_SECTIONS.map((section) => section.id));
const clean = (values: readonly string[]) => values.filter((value): value is HomeSection => VALID.has(value));

/**
 * The signed-in person's hidden sections, saved on the server so they follow
 * them to every device. Until it loads, nothing is hidden.
 */
export function useHomeLayout(profileId: string | undefined): readonly [readonly HomeSection[], (next: readonly HomeSection[]) => Promise<void>] {
  const [hidden, setHidden] = useState<readonly HomeSection[]>([]);
  useEffect(() => {
    if (!profileId) return;
    const controller = new AbortController();
    loadHomeLayout(null, controller.signal).then((values) => { if (!controller.signal.aborted) setHidden(clean(values)); }).catch(() => undefined);
    return () => controller.abort();
  }, [profileId]);
  const save = async (next: readonly HomeSection[]) => {
    const previous = hidden;
    setHidden(next);
    try { await saveHomeLayout(null, next); }
    catch { setHidden(previous); toast.error("Your Home layout could not be saved."); }
  };
  return [hidden, save] as const;
}

/**
 * "Customise": tick the sections to show. Permission managers can also choose
 * a person and set that person's Home; the server checks it again.
 */
export function HomeCustomise({ canManageOthers, hidden, onChange, options, selfId }: Readonly<{
  canManageOthers: boolean;
  hidden: readonly HomeSection[];
  onChange: (hidden: readonly HomeSection[]) => Promise<void>;
  options: ReadonlyArray<Readonly<{ id: HomeSection; label: string; hint: string }>>;
  selfId: string;
}>) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(selfId);
  const [people, setPeople] = useState<readonly QuickDelegationAccessRow[] | null>(null);
  const [otherHidden, setOtherHidden] = useState<readonly HomeSection[] | null>(null);
  const [saving, setSaving] = useState(false);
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
  useEffect(() => {
    if (!open || !canManageOthers || people) return;
    loadQuickDelegationAccess().then(setPeople).catch(() => setPeople([]));
  }, [open, canManageOthers, people]);
  useEffect(() => {
    if (target === selfId) { setOtherHidden(null); return; }
    let active = true;
    setOtherHidden(null);
    loadHomeLayout(target).then((values) => { if (active) setOtherHidden(clean(values)); }).catch(() => { if (active) setOtherHidden([]); });
    return () => { active = false; };
  }, [target, selfId]);

  const forSelf = target === selfId;
  const current = forSelf ? hidden : otherHidden;
  const toggle = async (id: HomeSection) => {
    if (!current) return;
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    if (forSelf) { await onChange(next); return; }
    setSaving(true);
    const previous = current;
    setOtherHidden(next);
    try {
      await saveHomeLayout(target, next);
      toast.success(`Home updated for ${people?.find((person) => person.id === target)?.name ?? "that person"}.`);
    } catch {
      setOtherHidden(previous);
      toast.error("That Home layout could not be saved.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="relative" ref={ref}>
      <button aria-expanded={open} aria-haspopup="dialog" className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-task-border bg-task-bg/80 px-3 font-semibold text-task-text hover:border-gold/40 hover:bg-gold/5" onClick={() => setOpen((value) => !value)} type="button">
        <SlidersHorizontal aria-hidden className="size-3.5" />Customise
      </button>
      {open ? (
        <div aria-label="Customise Home" className="absolute right-0 z-30 mt-2 w-80 rounded-2xl border border-task-border bg-task-bg p-3 text-sm shadow-lift" role="dialog">
          <p className="font-semibold">Show on Home</p>
          {canManageOthers ? (
            <label className="mt-2 block">
              <span className="mb-1 block text-xs text-task-text-muted">Home of</span>
              <select className="task-field min-h-9 w-full text-sm" onChange={(event) => setTarget(event.target.value)} value={target}>
                <option value={selfId}>Me</option>
                {(people ?? []).filter((person) => person.id !== selfId).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
            </label>
          ) : null}
          <p className="mt-1 text-xs text-task-text-muted">{forSelf ? "Saved for you on every device." : "Saved for that person; they see it next time Home opens."}</p>
          {current === null ? (
            <p className="mt-3 flex items-center gap-2 text-xs text-task-text-muted" role="status"><Loader2 aria-hidden className="size-4 animate-spin" />Loading…</p>
          ) : (
            <ul className="mt-2 space-y-1">
              {(forSelf ? options : HOME_SECTIONS).map((option) => (
                <li key={option.id}>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-task-muted">
                    <input checked={!current.includes(option.id)} className="mt-0.5" disabled={saving} onChange={() => void toggle(option.id)} type="checkbox" />
                    <span><span className="block font-medium">{option.label}</span><span className="block text-xs text-task-text-muted">{option.hint}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
