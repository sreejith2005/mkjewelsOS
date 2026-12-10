import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Loader2, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { loadHomeLayoutV2, saveHomeLayoutV2 } from "@jewelos/data/home/layout";
import { loadQuickDelegationAccess, type QuickDelegationAccessRow } from "@jewelos/data/tasks/delegation";

/**
 * Home sections a person may hide and reorder (migrations 0519 and 0521
 * validate the same keys). The greeting always shows first; the week calendar
 * stays beside "Needs attention now".
 */
export type HomeSection = "quick_delegation" | "my_tasks" | "attention" | "follow_ups" | "work" | "reports";
export const HOME_SECTIONS: ReadonlyArray<Readonly<{ id: HomeSection; label: string; hint: string }>> = [
  { id: "quick_delegation", label: "Quick delegation", hint: "Only for people given it" },
  { id: "my_tasks", label: "My tasks", hint: "Today's card and the four figures" },
  { id: "attention", label: "Needs attention now", hint: "Overdue and high-priority work, with the week" },
  { id: "follow_ups", label: "Delegated and follow-ups", hint: "Work you gave others; Process Coordinator follow-ups" },
  { id: "work", label: "Your work", hint: "Tasks, FMS steps and forms by type" },
  { id: "reports", label: "Reports", hint: "Employee performance, Management insights, Supervision" },
];
export type HomeLayoutState = Readonly<{ hidden: readonly HomeSection[]; order: readonly HomeSection[] }>;
const VALID = new Set<string>(HOME_SECTIONS.map((section) => section.id));
const clean = (values: readonly string[]) => values.filter((value): value is HomeSection => VALID.has(value));
const EMPTY: HomeLayoutState = { hidden: [], order: [] };
const ORDER_PENDING = "Shown and hidden sections are saved. The new order will be saved after the next server update; until then it lasts until you reload.";

/** The server's reason when it gave one a person can act on; otherwise a plain sentence with the code for support. */
function saveFailure(caught: unknown): string {
  const error = caught as { code?: unknown; message?: unknown } | null;
  const message = typeof error?.message === "string" ? error.message : "";
  if (error?.code === "42501" || error?.code === "22023") return `Your Home layout could not be saved: ${message}`;
  if (error?.code === "PGRST301" || /JWT|expired/i.test(message)) return "Your Home layout could not be saved because you are signed out. Sign in again and retry.";
  return `Your Home layout could not be saved. Check your connection and try again${typeof error?.code === "string" ? ` (code ${error.code})` : ""}.`;
}

/** Every section once, in the saved order first and then the default order for anything new. */
export function orderedHomeSections(order: readonly HomeSection[]): HomeSection[] {
  const seen = new Set<HomeSection>();
  return [...order, ...HOME_SECTIONS.map((section) => section.id)].filter((id) => !seen.has(id) && Boolean(seen.add(id)));
}

/** Moves one section up or down among the sections offered, keeping the others where they are. */
export function moveHomeSection(order: readonly HomeSection[], offered: readonly HomeSection[], id: HomeSection, step: -1 | 1): HomeSection[] {
  const full = orderedHomeSections(order);
  const visible = full.filter((item) => offered.includes(item));
  const index = visible.indexOf(id);
  const swap = visible[index + step];
  if (index < 0 || !swap) return full;
  const a = full.indexOf(id), b = full.indexOf(swap);
  const next = [...full];
  next[a] = swap; next[b] = id;
  return next;
}

/**
 * The signed-in person's Home layout, saved on the server so it follows them
 * to every device. Until it loads, nothing is hidden and the order is the default.
 */
export function useHomeLayout(profileId: string | undefined): readonly [HomeLayoutState, (next: HomeLayoutState) => Promise<void>] {
  const [layout, setLayout] = useState<HomeLayoutState>(EMPTY);
  // A change made before the saved layout arrives wins over it.
  const touched = useRef(false);
  useEffect(() => {
    if (!profileId) return;
    touched.current = false;
    const controller = new AbortController();
    loadHomeLayoutV2(null, controller.signal).then((value) => { if (!controller.signal.aborted && !touched.current) setLayout({ hidden: clean(value.hidden), order: clean(value.order) }); }).catch(() => undefined);
    return () => controller.abort();
  }, [profileId]);
  const save = async (next: HomeLayoutState) => {
    const previous = layout;
    touched.current = true;
    setLayout(next);
    try {
      const result = await saveHomeLayoutV2(null, next);
      if (!result.orderSaved && next.order.join() !== previous.order.join()) toast.info(ORDER_PENDING);
    } catch (caught) { setLayout(previous); toast.error(saveFailure(caught)); }
  };
  return [layout, save] as const;
}

/**
 * "Customise": tick the sections to show and move them up or down. Permission
 * managers can also choose a person and set that person's Home; the server
 * checks it again.
 */
export function HomeCustomise({ canManageOthers, layout, onChange, options, selfId }: Readonly<{
  canManageOthers: boolean;
  layout: HomeLayoutState;
  onChange: (layout: HomeLayoutState) => Promise<void>;
  options: ReadonlyArray<Readonly<{ id: HomeSection; label: string; hint: string }>>;
  selfId: string;
}>) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(selfId);
  const [people, setPeople] = useState<readonly QuickDelegationAccessRow[] | null>(null);
  const [otherLayout, setOtherLayout] = useState<HomeLayoutState | null>(null);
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
    if (target === selfId) { setOtherLayout(null); return; }
    let active = true;
    setOtherLayout(null);
    loadHomeLayoutV2(target).then((value) => { if (active) setOtherLayout({ hidden: clean(value.hidden), order: clean(value.order) }); }).catch(() => { if (active) setOtherLayout(EMPTY); });
    return () => { active = false; };
  }, [target, selfId]);

  const forSelf = target === selfId;
  const current = forSelf ? layout : otherLayout;
  const offered = (forSelf ? options : HOME_SECTIONS).map((option) => option.id);
  const apply = async (next: HomeLayoutState) => {
    if (forSelf) { await onChange(next); return; }
    if (!current) return;
    setSaving(true);
    const previous = current;
    setOtherLayout(next);
    try {
      const result = await saveHomeLayoutV2(target, next);
      if (!result.orderSaved && next.order.join() !== current.order.join()) toast.info(ORDER_PENDING);
      else toast.success(`Home updated for ${people?.find((person) => person.id === target)?.name ?? "that person"}.`);
    } catch (caught) {
      setOtherLayout(previous);
      toast.error(saveFailure(caught));
    } finally {
      setSaving(false);
    }
  };
  const toggle = (id: HomeSection) => {
    if (!current) return;
    void apply({ ...current, hidden: current.hidden.includes(id) ? current.hidden.filter((item) => item !== id) : [...current.hidden, id] });
  };
  const move = (id: HomeSection, step: -1 | 1) => {
    if (!current) return;
    void apply({ ...current, order: moveHomeSection(current.order, offered, id, step) });
  };
  const byId = new Map((forSelf ? options : HOME_SECTIONS).map((option) => [option.id, option] as const));
  const rows = current ? orderedHomeSections(current.order).filter((id) => byId.has(id)) : [];
  return (
    <div className="relative" ref={ref}>
      <button aria-expanded={open} aria-haspopup="dialog" className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-task-border bg-task-bg/80 px-3 font-semibold text-task-text hover:border-gold/40 hover:bg-gold/5" onClick={() => setOpen((value) => !value)} type="button">
        <SlidersHorizontal aria-hidden className="size-3.5" />Customise
      </button>
      {open ? (
        // Phones and tablets: a sheet near the bottom of the screen, above the phone's bottom navigation, so it
        // is never cut off wherever the button sits (a panel anchored to the button ran off the screen). From lg
        // the button is at the right of Home's header: a panel under it, lined up on the right.
        <div aria-label="Customise Home" className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 mx-auto max-h-[min(75dvh,36rem)] max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-task-border bg-task-bg p-3 text-sm shadow-lift lg:absolute lg:inset-x-auto lg:bottom-auto lg:right-0 lg:top-full lg:mx-0 lg:mt-2 lg:max-h-[min(36rem,calc(100dvh-10rem))] lg:w-[22rem] lg:max-w-none" role="dialog">
          <p className="font-semibold">Show and order Home</p>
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
            <ul aria-label="Home sections" className="mt-2 space-y-1">
              {rows.map((id, index) => {
                const option = byId.get(id);
                if (!option) return null;
                return (
                  <li className="flex items-start gap-1 rounded-lg px-2 py-1.5 hover:bg-task-muted" key={id}>
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                      <input checked={!current.hidden.includes(id)} className="mt-0.5 size-4 shrink-0" disabled={saving} onChange={() => toggle(id)} type="checkbox" />
                      <span className="min-w-0"><span className="block font-medium">{option.label}</span><span className="block text-xs text-task-text-muted">{option.hint}</span></span>
                    </label>
                    <button aria-label={`Move ${option.label} up`} className="grid size-10 shrink-0 place-items-center rounded-md text-task-text-muted sm:size-8 hover:bg-task-bg hover:text-task-text disabled:opacity-30" disabled={saving || index === 0} onClick={() => move(id, -1)} type="button"><ArrowUp aria-hidden className="size-4" /></button>
                    <button aria-label={`Move ${option.label} down`} className="grid size-10 shrink-0 place-items-center rounded-md text-task-text-muted sm:size-8 hover:bg-task-bg hover:text-task-text disabled:opacity-30" disabled={saving || index === rows.length - 1} onClick={() => move(id, 1)} type="button"><ArrowDown aria-hidden className="size-4" /></button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
