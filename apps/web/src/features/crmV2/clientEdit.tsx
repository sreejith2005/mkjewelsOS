import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pencil } from "@/components/icons";
import { isStaleSaveError, type CustomerEditChange, type CustomerEditForm } from "@jewelos/core";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadCustomerEditForm, saveCustomerEdits, undoCustomerSave, type CustomerClientPage } from "@/features/customers/api";
import type { EditTarget } from "./clientEditModel";
import { whyText } from "./clientEditModel";

// Opened by a press, so it stays out of the page until then.
const ClientEditPanel = lazy(() => import("./ClientEditPanel").then((module) => ({ default: module.ClientEditPanel })));

/** What someone else saved meanwhile: the panel keeps what was typed and shows the difference. */
export class ChangedMeanwhile extends Error {}

type Editing = Readonly<{ form: CustomerEditForm; open: (target: EditTarget, label: string, at: HTMLElement) => void; openAt: HTMLElement | null }>;
const EditingContext = createContext<Editing | null>(null);

/** Whether this value can be corrected here; otherwise why not. */
function resolve(form: CustomerEditForm, target: EditTarget): EditTarget {
  if (target.kind === "field" && !form.fields.some((field) => field.key === target.key)) return { kind: "why", text: whyText(target.key) };
  if ((target.kind === "name" || target.kind === "phones") && !form.can_edit_identity) return { kind: "why", text: "Correcting names and numbers is not allowed for you." };
  if ((target.kind === "status" && !form.problems) || (target.kind === "stage" && !form.stage)) return { kind: "why", text: LEAVE_MESSAGE };
  return target;
}

/** True while the page is being edited and this value can be corrected: an empty one then says "+ Add …". */
export function useEditable(target: EditTarget | undefined): boolean {
  const editing = useContext(EditingContext);
  return Boolean(editing && target && resolve(editing.form, target).kind !== "why");
}

/**
 * Makes a value pressable while the page is edited. It lies over the value and takes no room, so nothing on the
 * page moves when editing starts. The parent is `relative`.
 */
export function EditSpot({ target, label }: { target: EditTarget; label: string }) {
  const editing = useContext(EditingContext);
  if (!editing) return null;
  const to = resolve(editing.form, target);
  const fixed = to.kind === "why";
  return (
    <button aria-haspopup="dialog" aria-label={fixed ? `About ${label}` : `Edit ${label}`}
      className={cn("group absolute -inset-x-1.5 -inset-y-1 z-[1] rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", !fixed && "bg-gold/10 hover:bg-gold/20")}
      onClick={(event) => editing.open(to, label, event.currentTarget)} type="button">
      {fixed ? null : <Pencil aria-hidden className="absolute right-1 top-1 h-3.5 w-3.5 text-gold-secondary opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-60" />}
    </button>
  );
}

const LEAVE_MESSAGE = "This needs the latest database update. Ask the owner to apply it, then try again.";

/** Editing a client on their own page (migration 0649): every save is its own, with "Undo last" for each. */
export function useClientEditing({ code, record, onChanged, inside = false }: { code: string; record: CustomerClientPage | null; onChanged: () => void; /** In a panel of its own, whose foot holds the bar. */ inside?: boolean }) {
  const [form, setForm] = useState<CustomerEditForm | null>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saves, setSaves] = useState<readonly number[]>([]);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<Readonly<{ target: EditTarget; label: string; at: HTMLElement }> | null>(null);
  const version = useRef(0);
  const barRef = useRef<HTMLDivElement>(null);
  const wanted = useRef<Readonly<{ target: EditTarget; label: string; at: HTMLElement }> | null>(null);

  const load = useCallback(async () => {
    const next = await loadCustomerEditForm(code);
    version.current = next.version;
    setForm(next);
    return next;
  }, [code]);

  const start = (first?: EditTarget, label = "", at?: HTMLElement) => {
    setActive(true); setError(record?.decisions ? null : LEAVE_MESSAGE);
    wanted.current = first && at ? { target: first, label, at } : null;
    if (!record?.decisions) return;
    load().then((next) => {
      const now = wanted.current; wanted.current = null;
      if (now) setPanel({ ...now, target: resolve(next, now.target) });
    }).catch((reason: unknown) => setError(errorMessage(reason)));
  };
  const stop = useCallback(() => { setActive(false); setPanel(null); setForm(null); setSaves([]); setSaid(""); setError(null); }, []);
  const closePanel = useCallback(() => {
    setPanel((now) => { if (now) window.requestAnimationFrame(() => (now.at.isConnected ? now.at : barRef.current?.querySelector("button"))?.focus({ preventScroll: true })); return null; });
  }, []);

  // Escape leaves editing once no panel is open; the panel closes itself first.
  const open = panel !== null;
  useEffect(() => {
    if (!active || open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="dialog"], [role="menu"]')) stop(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, open, stop]);

  const save = async (changes: readonly CustomerEditChange[], reason: string, label: string) => {
    try {
      const result = await saveCustomerEdits(code, version.current, changes, reason);
      version.current = result.version;
      setSaves((list) => [...list, result.version]); setSaid(`${label} saved`);
      closePanel(); onChanged();
      await load().catch((reason: unknown) => setError(errorMessage(reason)));
    } catch (reason) {
      if (!isStaleSaveError(reason)) throw reason;
      await load(); onChanged();
      throw new ChangedMeanwhile("Someone else changed this client meanwhile. What you chose is kept.");
    }
  };
  const undo = async () => {
    const last = saves.at(-1);
    if (last === undefined || busy) return;
    setBusy(true); setError(null);
    try {
      const result = await undoCustomerSave(code, last, version.current);
      version.current = result.version;
      setSaves((list) => list.slice(0, -1)); setSaid("Undone"); onChanged();
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
      if (isStaleSaveError(reason)) { await load().catch(() => undefined); onChanged(); }
    } finally { setBusy(false); }
  };

  const openSpot = useCallback((target: EditTarget, label: string, at: HTMLElement) => setPanel({ target, label, at }), []);
  const value = useMemo<Editing | null>(() => active && form ? { form, open: openSpot, openAt: panel?.at ?? null } : null, [active, form, openSpot, panel]);
  const count = saves.length;
  const node: ReactNode = active ? (
    <>
      <div className={inside ? "contents" : "pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-3 md:bottom-5"}>
        <div aria-label="Editing" className={cn("flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 text-sm text-task-text", !inside && "pointer-events-auto rounded-2xl border border-task-border bg-task-bg px-4 py-1.5 shadow-lift")} ref={barRef} role="region">
          <span aria-live="polite" className="min-w-0">
            {error ? <span className="text-danger">{error}</span> : !form ? "Opening…" : <>{inside ? said : <><span className="font-semibold">Editing</span>{said ? ` · ${said}` : ""}</>}{count > 1 ? ` · ${count} changes saved` : ""}</>}
          </span>
          {count ? <Button className="min-h-9 px-2" disabled={busy} onClick={() => void undo()} variant="ghost">{busy ? "Undoing…" : count > 1 ? "Undo last" : "Undo"}</Button> : null}
          <Button className="min-h-9 px-4" onClick={stop}>Done</Button>
        </div>
      </div>
      {panel && form && record ? <Suspense fallback={null}><ClientEditPanel anchor={panel.at} form={form} key={`${panel.target.kind}:${panel.target.kind === "field" ? panel.target.key : ""}`} label={panel.label} onClose={closePanel} onSave={save} record={record} target={panel.target} /></Suspense> : null}
    </>
  ) : null;
  return { active, start, stop, node, form, provide: (children: ReactNode) => <EditingContext.Provider value={value}>{children}</EditingContext.Provider> };
}
