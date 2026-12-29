import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "@/components/icons";
import {
  CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_STAGE_LABELS, CUSTOMER_STATUSES, CUSTOMER_PHONE_KIND_LABELS, CUSTOMER_PLACE_FIELDS, customerPlaceText, customerTypeLabel, hasPermission,
  type CustomerEditChange, type CustomerEditField, type CustomerEditForm, type CustomerEditValue, type CustomerPhoneKind, type CustomerPlaceLevels, type CustomerLifecycleStage, type CustomerStatus,
} from "@jewelos/core";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useBackLayer } from "@/lib/backStack";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { formatPhone } from "@/features/crm/CrmShared";
import { loadCustomerEditValues, loadCustomerPlaceLevels, type CustomerClientPage } from "@/features/customers/api";
import { formatDate } from "@/features/customers/format";
import { ChangedMeanwhile } from "./clientEdit";
import { fieldChanges, finalText, nameChanges, nameLines, valueLines, type Choice, type EditTarget, type ValueLine } from "./clientEditModel";

type Save = (changes: readonly CustomerEditChange[], reason: string, label: string) => Promise<void>;
type PanelProps = Readonly<{ record: CustomerClientPage; form: CustomerEditForm; label: string; onSave: Save; onClose: () => void }>;

/** A small panel at the field on a computer, a sheet from the bottom on a phone; the rest of the page stays in view. */
export function ClientEditPanel({ target, anchor, ...props }: PanelProps & Readonly<{ target: EditTarget; anchor: HTMLElement }>) {
  const { label, onClose, form } = props;
  const wide = useMediaQuery("(min-width: 768px)");
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<React.CSSProperties>({ opacity: 0 });
  const title = useId();
  useBackLayer(onClose);

  useLayoutEffect(() => {
    const put = () => {
      const view = window.visualViewport;
      if (!wide) {
        // Above the keyboard, so Save is never under it.
        const height = view?.height ?? window.innerHeight;
        setPlace({ left: 0, right: 0, bottom: Math.max(0, window.innerHeight - height - (view?.offsetTop ?? 0)), maxHeight: Math.round(height * 0.88), position: "fixed" });
        return;
      }
      const at = anchor.getBoundingClientRect();
      const width = Math.min(416, window.innerWidth - 24);
      const below = window.innerHeight - at.bottom - 16; const above = at.top - 72;
      const up = below < 260 && above > below;
      setPlace({
        position: "absolute", width, left: Math.min(Math.max(12, at.left), window.innerWidth - width - 12) + window.scrollX, maxHeight: Math.min(560, Math.max(260, up ? above : below)),
        ...(up ? { bottom: document.documentElement.clientHeight - (at.top + window.scrollY) + 8 } : { top: at.bottom + window.scrollY + 8 }),
      });
    };
    put();
    window.addEventListener("resize", put); window.visualViewport?.addEventListener("resize", put); window.visualViewport?.addEventListener("scroll", put);
    return () => { window.removeEventListener("resize", put); window.visualViewport?.removeEventListener("resize", put); window.visualViewport?.removeEventListener("scroll", put); };
  }, [anchor, wide]);

  // Once it has its place, so that taking the focus never scrolls the page.
  const placed = place.opacity === undefined;
  useEffect(() => {
    const box = ref.current;
    if (placed && box && !box.contains(document.activeElement)) (box.querySelector<HTMLElement>("[data-first]") ?? box.querySelector<HTMLElement>("input, button"))?.focus({ preventScroll: true });
  }, [placed]);
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !ref.current?.contains(event.target)) onClose(); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [onClose]);

  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (event.key !== "Tab") return;
    const all = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select, textarea') ?? [])].filter((item) => item.offsetParent !== null || item === document.activeElement);
    const first = all[0]; const last = all.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  const field = target.kind === "field" ? form.fields.find((item) => item.key === target.key) : undefined;
  return createPortal(
    <div data-ui="sheet" aria-labelledby={title} aria-modal={!wide} className={cn("z-[60] flex flex-col overflow-hidden border border-task-border bg-task-bg text-task-text shadow-lift", wide ? "rounded-2xl" : "rounded-t-3xl pb-[env(safe-area-inset-bottom)]")} onKeyDown={onKey} ref={ref} role="dialog" style={place}>
      <header className="flex min-h-12 items-center gap-2 px-4 pt-1.5">
        <h2 className="min-w-0 flex-1 text-base font-extrabold tracking-[-0.02em]" id={title}>{label}</h2>
        <button aria-label="Close" className="grid size-10 place-items-center rounded-lg text-task-text-muted hover:bg-task-muted hover:text-task-text" onClick={onClose} type="button"><X aria-hidden className="h-4 w-4" /></button>
      </header>
      {target.kind === "why" ? <p className="px-4 pb-4 text-sm text-task-text-muted">{target.text}</p>
        : target.kind === "name" ? <NamePanel {...props} />
        : target.kind === "phones" ? <PhonesPanel {...props} />
        : target.kind === "segment" ? <SegmentPanel {...props} />
        : target.kind === "status" ? <StatusPanel {...props} />
        : target.kind === "stage" ? <StagePanel {...props} />
        : field ? <FieldPanel {...props} field={field} /> : null}
    </div>, document.body);
}

/** The scrolling part, then Save and "Confirm as final", which stay in view. */
function Body({ children, onSave, onFinal, finalNote, canSave = true, canFinal = true, label, state }: {
  children: ReactNode; label: string; onSave: () => readonly CustomerEditChange[] | Promise<readonly CustomerEditChange[]>; onFinal?: (() => readonly CustomerEditChange[] | Promise<readonly CustomerEditChange[]>) | undefined;
  finalNote?: string | undefined; canSave?: boolean; canFinal?: boolean; state: ReturnType<typeof useSaving>;
}) {
  const [why, setWhy] = useState(false);
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); if (canSave) void state.run(onSave, label); }}>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-2">
        {state.error ? <Notice tone="danger"><span role="alert">{state.error}</span></Notice> : null}
        {state.changed ? <Notice><span role="alert">{state.changed}</span></Notice> : null}
        {children}
        {why ? (
          <label className="block text-[13px] text-task-text-muted">Why (optional, kept with the change)
            <textarea className="field mt-1 min-h-16" maxLength={500} onChange={(event) => state.setReason(event.target.value)} value={state.reason} />
          </label>
        ) : <button className="min-h-8 text-xs font-semibold text-task-text-muted hover:text-task-text" onClick={() => setWhy(true)} type="button">Add a reason</button>}
      </div>
      <footer className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-task-border px-4 py-3">
        <Button className="min-h-11" disabled={!canSave || state.saving} type="submit">{state.saving ? "Saving…" : "Save"}</Button>
        {onFinal ? <Button className="min-h-11" disabled={!canFinal || state.saving} onClick={() => void state.run(onFinal, label)} type="button" variant="secondary">Confirm as final{finalNote && / Removes /.test(finalNote) ? " and remove the others" : ""}</Button> : null}
        {onFinal && finalNote ? <p className="w-full text-xs text-task-text-muted">{finalNote}</p> : null}
      </footer>
    </form>
  );
}

function useSaving(onSave: Save) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const alive = useRef(true); const running = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = async (build: () => readonly CustomerEditChange[] | Promise<readonly CustomerEditChange[]>, label: string) => {
    if (running.current) return;
    running.current = true; setSaving(true); setError(null); setChanged(null);
    try {
      const changes = await build();
      if (changes.length) await onSave(changes, reason, label);
    } catch (caught) {
      if (!alive.current) return;
      if (caught instanceof ChangedMeanwhile) setChanged(caught.message); else setError(errorMessage(caught));
    } finally { running.current = false; if (alive.current) setSaving(false); }
  };
  return { saving, error, changed, reason, setReason, run };
}

/** A stored value: the circle makes it the main one; Remove strikes it through until saved. */
function Line({ line, group, chosen, removed, onChoose, onRemove, extra }: { line: ValueLine; group: string; chosen: boolean; removed: boolean; onChoose: () => void; onRemove: () => void; extra?: ReactNode }) {
  return (
    <li className="flex items-start gap-2 py-1.5">
      <label className={cn("flex min-h-9 min-w-0 flex-1 cursor-pointer items-start gap-2.5", removed && "cursor-default")}>
        <input checked={chosen} className="mt-1 h-4 w-4 shrink-0 accent-gold" data-first={chosen ? "" : undefined} disabled={removed} name={group} onChange={onChoose} type="radio" />
        <span className="min-w-0">
          <span className={cn("block break-words text-[15px] font-medium leading-6", removed && "text-task-text-muted line-through")}>{line.label}</span>
          {line.notes.filter(Boolean).map((note) => <span className="block break-words text-xs text-task-text-muted" key={note}>{note}</span>)}
          {removed ? null : extra}
        </span>
      </label>
      <button aria-label={`${removed ? "Undo removing" : "Remove"} ${line.label}`} className="min-h-9 shrink-0 rounded-lg px-2 text-xs font-semibold text-task-text-muted hover:bg-task-muted hover:text-task-text" onClick={onRemove} type="button">{removed ? "Undo" : "Remove"}</button>
    </li>
  );
}

/** What was removed earlier, and the confirmation in force: both can be taken back here. */
function Earlier({ record, fieldKey, onSave, label }: { record: CustomerClientPage; fieldKey: string; onSave: Save; label: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const final = record.decisions?.final.find((item) => item.field_key === fieldKey);
  const removed = [...new Map((record.decisions?.hidden ?? []).filter((item) => item.field_key === fieldKey && item.how === "removed").map((item) => [item.decision, item])).values()];
  if (!final && !removed.length) return null;
  const send = async (change: CustomerEditChange) => { setBusy(true); setError(null); try { await onSave([change], "", label); } catch (caught) { setError(errorMessage(caught)); setBusy(false); } };
  const link = "min-h-8 font-semibold text-gold-secondary hover:underline disabled:opacity-50";
  return (
    <div className="space-y-1 border-t border-task-border/70 pt-2 text-xs text-task-text-muted">
      {final ? <p>{confirmedText(final)}. <button className={link} disabled={busy} onClick={() => void send(fieldKey === "name" ? { type: "release_name" } : { type: "release", key: fieldKey })} type="button">Take back the confirmation</button></p> : null}
      {removed.map((item) => <p className="break-words" key={item.decision}>Removed: {fieldKey === "phone" ? formatPhone(item.value) : item.value}{item.by ? `, by ${item.by}` : ""} on {formatDate(item.at)}. <button aria-label={`Bring back ${item.value}`} className={link} disabled={busy} onClick={() => void send({ type: "restore", decision: item.decision })} type="button">Bring back</button></p>)}
      {error ? <p className="text-danger" role="alert">{error}</p> : null}
    </div>
  );
}
export const confirmedText = (final: Readonly<{ by: string | null; at: string }>) => `Confirmed${final.by ? ` by ${final.by}` : ""}, ${formatDate(final.at)}`;

function FieldPanel({ record, field, label, onSave }: PanelProps & Readonly<{ field: CustomerEditField }>) {
  const lines = valueLines(record, field);
  const now = lines.find((line) => line.current) ?? null;
  const [id, setId] = useState<string | null>(now?.id ?? lines[0]?.id ?? null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  // One value or none: straight to typing. Several: choose first.
  const single = lines.length <= 1 && !field.multi;
  const [text, setText] = useState(single && now && field.type !== "date" ? now.send : "");
  const [picked, setPicked] = useState<CustomerEditValue | null>(null);
  const [touched, setTouched] = useState(false);
  const [levels, setLevels] = useState<CustomerPlaceLevels | null>(null);
  const [withPlace, setWithPlace] = useState(false);
  const state = useSaving(onSave);
  const group = useId();
  const isPlace = CUSTOMER_PLACE_FIELDS.includes(field.key);
  const typed = touched && text.trim() ? { value: picked?.label ?? text.trim(), code: picked?.code ?? null } : null;
  const cleared = single && touched && !text.trim() && now !== null;
  const choice: Choice = { id: single && touched ? null : id, typed, removed };
  const shown = typed?.value ?? (cleared ? null : lines.find((line) => line.id === choice.id && !removed.has(line.id))?.label ?? null);

  // A place is one thing: what it lies in is shown before saving. A PIN code offers its place the same way.
  const code = picked?.code ?? null;
  const pin = field.key === "pincode" && /^\s*[1-9]\d{2}\s?\d{3}\s*$/.test(text) && touched ? text.replace(/\D/g, "") : null;
  useEffect(() => {
    setLevels(null);
    if (!(isPlace && code) && !pin) return;
    let live = true;
    loadCustomerPlaceLevels(isPlace ? code : null, pin).then((value) => { if (live) { setLevels(value); setWithPlace(Boolean(pin) && !record.client.city); } }).catch(() => undefined);
    return () => { live = false; };
  }, [isPlace, code, pin]);

  /** A stored place chosen by its circle is looked up in the list, so that its area, city and state go together. */
  const build = async (final: boolean): Promise<readonly CustomerEditChange[]> => {
    if (cleared) return [{ type: "field", key: field.key, value: null }, ...(final ? [{ type: "final" as const, key: field.key }] : [])];
    let use = lines;
    const chosen = lines.find((line) => line.id === choice.id);
    if (!typed && isPlace && chosen && (!chosen.current || removed.size || final)) {
      const found = (await loadCustomerEditValues(field.key, chosen.send)).find((value) => value.label.toLowerCase() === chosen.send.toLowerCase());
      if (found) use = lines.map((line) => line === chosen ? { ...line, code: found.code, current: line.current && !final } : line);
    }
    const changes = fieldChanges(field, use, choice, final);
    const area = levels && pin && withPlace ? levels.locality ?? levels.city ?? levels.district ?? levels.state : null;
    return area ? [{ type: "place", code: area.code }, ...changes] : changes;
  };
  const changedNow = Boolean(typed || cleared || removed.size || (id !== (now?.id ?? null) && lines.length > 0 && !field.multi));
  const others = lines.filter((line) => line.label !== shown);
  const place = levels ? customerPlaceText(levels) : "";
  return (
    <Body canFinal={shown !== null || cleared} canSave={changedNow} finalNote={finalText(shown, others.map((line) => line.label))} label={label} onFinal={() => build(true)} onSave={() => build(false)} state={state}>
      {state.changed ? <p className="text-sm text-task-text">Now it says <strong>{field.value ?? "nothing"}</strong>. Yours: <strong>{shown ?? "nothing"}</strong>. Save again to use yours.</p> : null}
      {!single && lines.length ? (
        <ul className="divide-y divide-task-border/60">
          {lines.map((line) => <Line chosen={!typed && id === line.id && !removed.has(line.id)} group={group} key={line.id} line={line} onChoose={() => { setId(line.id); setText(""); setPicked(null); setTouched(false); }}
            onRemove={() => setRemoved((set) => { const next = new Set(set); if (next.has(line.id)) next.delete(line.id); else { next.add(line.id); if (id === line.id) setId(lines.find((item) => !next.has(item.id))?.id ?? null); } return next; })} removed={removed.has(line.id)} />)}
        </ul>
      ) : null}
      {field.multi && lines.length > 1 ? <p className="text-xs text-task-text-muted">Save keeps every value that is not removed.</p> : null}
      <Typing autoFocus={single} field={field} onChange={(value, option) => { setText(value); setPicked(option); setTouched(true); }} placeholder={single ? "" : "Type another value"} text={text} />
      {single && now ? now.notes.filter(Boolean).map((note) => <p className="text-xs text-task-text-muted" key={note}>Now from {note}</p>) : null}
      {place && isPlace ? <p className="text-[13px] font-medium text-task-text">{place}</p> : null}
      {place && pin ? <label className="flex min-h-9 items-center gap-2 text-[13px] text-task-text"><input checked={withPlace} className="h-4 w-4 accent-gold" onChange={(event) => setWithPlace(event.target.checked)} type="checkbox" />Also {place}</label> : null}
      {typed && field.choose && !typed.code ? <p className="text-xs text-task-text-muted">“{typed.value}” is not in the list. It is kept as written for this client and goes to Clean up data.</p> : null}
      <Earlier fieldKey={field.key} label={label} onSave={onSave} record={record} />
    </Body>
  );
}

/** The right input for the field; a cleaned one suggests its list first and never refuses what is typed. */
function Typing({ field, text, onChange, placeholder, autoFocus }: { field: CustomerEditField; text: string; onChange: (value: string, option: CustomerEditValue | null) => void; placeholder: string; autoFocus: boolean }) {
  const [values, setValues] = useState<readonly CustomerEditValue[]>([]);
  const [open, setOpen] = useState(false);
  const [noYear, setNoYear] = useState(false);
  const request = useRef(0);
  const listId = useId();
  const lists = field.choose || field.key === "locality";
  useEffect(() => {
    if (!lists || !open || !text.trim()) { setValues([]); return; }
    const mine = ++request.current;
    const timer = window.setTimeout(() => { loadCustomerEditValues(field.key, text.trim()).then((value) => { if (mine === request.current) setValues(value.slice(0, 8)); }).catch(() => { if (mine === request.current) setValues([]); }); }, 180);
    return () => window.clearTimeout(timer);
  }, [field.key, lists, open, text]);
  const first = autoFocus ? { "data-first": "" } : {};
  if (field.type === "date") {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : /^--\d{2}-\d{2}$/.test(text) ? `1904${text.slice(1)}` : "";
    const say = (value: string, without: boolean) => onChange(value && without ? `--${value.slice(5)}` : value, null);
    return (
      <div className="space-y-1.5">
        <input {...first} aria-label={`New ${field.label}`} className="field" onChange={(event) => say(event.target.value, noYear)} type="date" value={day} />
        <label className="flex min-h-8 items-center gap-2 text-[13px] text-task-text"><input checked={noYear} className="h-4 w-4 accent-gold" onChange={(event) => { setNoYear(event.target.checked); if (day) say(day, event.target.checked); }} type="checkbox" />The year is not known</label>
      </div>
    );
  }
  const long = ["address", "feedback", "testimonial", "not_bought_reasons"].includes(field.key);
  if (long) return <textarea {...first} aria-label={`New ${field.label}`} className="field min-h-20" maxLength={2000} onChange={(event) => onChange(event.target.value, null)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} placeholder={placeholder} value={text} />;
  return (
    <div>
      <input {...first} aria-autocomplete={lists ? "list" : undefined} aria-controls={lists ? listId : undefined} aria-expanded={lists ? values.length > 0 : undefined} aria-label={`New ${field.label}`} autoComplete="off" className="field"
        inputMode={field.key === "pincode" ? "numeric" : field.key === "email" ? "email" : undefined} maxLength={2000} onChange={(event) => {
          const value = event.target.value; setOpen(true);
          onChange(value, values.find((option) => option.label.toLowerCase() === value.trim().toLowerCase()) ?? null);
        }} onKeyDown={(event) => { if (event.key === "ArrowDown" && values.length) { event.preventDefault(); document.getElementById(listId)?.querySelector("button")?.focus(); } }} placeholder={placeholder} role={lists ? "combobox" : undefined} value={text} />
      {lists && open && text.trim() ? (
        <ul aria-label={`Values for ${field.label}`} className="mt-1.5 overflow-hidden rounded-xl border border-task-border empty:hidden" id={listId}>
          {values.map((option) => <li key={option.code}><button className="flex min-h-10 w-full items-center gap-2 px-3 text-left text-sm hover:bg-gold/10 focus-visible:bg-gold/10 focus-visible:outline-none" onClick={() => { onChange(option.label, option); setOpen(false); }} type="button"><span className="font-medium">{option.label}</span>{option.parent ? <span className="text-xs text-task-text-muted">{option.parent}</span> : null}</button></li>)}
          {values.some((option) => option.label.toLowerCase() === text.trim().toLowerCase()) ? null : <li><button className="min-h-10 w-full px-3 text-left text-sm text-gold-secondary hover:bg-gold/10 focus-visible:bg-gold/10 focus-visible:outline-none" onClick={() => { onChange(text.trim(), null); setOpen(false); }} type="button">Use “{text.trim()}” as written</button></li>}
        </ul>
      ) : null}
    </div>
  );
}

function NamePanel({ record, label, onSave }: PanelProps) {
  const access = useOptionalAuth()?.access ?? null;
  const canFamily = hasPermission(access, "customers.edit_relationships");
  const lines = nameLines(record);
  const now = lines.find((line) => line.current) ?? null;
  const [id, setId] = useState<string | null>(now?.id ?? null);
  const [text, setText] = useState("");
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [family, setFamily] = useState<ReadonlySet<string>>(new Set());
  const state = useSaving(onSave);
  const group = useId();
  const typed = text.trim() ? { value: text.trim(), code: null } : null;
  const gone = new Set([...removed, ...family]);
  const choice: Choice = { id, typed, removed };
  const shown = typed?.value ?? lines.find((line) => line.id === id && !gone.has(line.id))?.label ?? null;
  const change = (line: ValueLine, to: "removed" | "family" | null) => {
    const move = (set: ReadonlySet<string>, on: boolean) => { const next = new Set(set); if (on) next.add(line.id); else next.delete(line.id); return next; };
    setRemoved((set) => move(set, to === "removed")); setFamily((set) => move(set, to === "family"));
    if (to && id === line.id) setId(lines.find((item) => item.id !== line.id && !gone.has(item.id))?.id ?? null);
  };
  return (
    <Body canFinal={shown !== null} canSave={shown !== null && Boolean(typed || gone.size || id !== now?.id)} finalNote={finalText(shown, lines.filter((line) => line.label !== shown && !family.has(line.id)).map((line) => line.label))} label={label}
      onFinal={() => nameChanges(lines, choice, family, true)} onSave={() => nameChanges(lines, choice, family, false)} state={state}>
      {state.changed ? <p className="text-sm">Now the name is <strong>{now?.label ?? "not given"}</strong>. Yours: <strong>{shown ?? "nothing"}</strong>. Save again to use yours.</p> : null}
      <ul className="divide-y divide-task-border/60">
        {lines.map((line) => <Line chosen={!typed && id === line.id && !gone.has(line.id)} group={group} key={line.id} line={family.has(line.id) ? { ...line, notes: ["Becomes a family member, with their own page"] } : line} onChoose={() => { setId(line.id); setText(""); }}
          extra={canFamily && lines.length > 1 && line.id !== id ? <button className="min-h-7 text-xs font-semibold text-gold-secondary hover:underline" onClick={(event) => { event.preventDefault(); change(line, "family"); }} type="button">This is a family member</button> : null}
          onRemove={() => change(line, gone.has(line.id) ? null : "removed")} removed={gone.has(line.id)} />)}
      </ul>
      <input aria-label="Another name" autoComplete="off" className="field" data-first={lines.length ? undefined : ""} maxLength={120} onChange={(event) => setText(event.target.value)} placeholder="Type another name" value={text} />
      <Earlier fieldKey="name" label={label} onSave={onSave} record={record} />
    </Body>
  );
}

type OtherKind = Exclude<CustomerPhoneKind, "primary">;
const OTHER_KINDS: readonly OtherKind[] = ["secondary", "billing", "other"];

function PhonesPanel({ record, form, label, onSave }: PanelProps) {
  const [main, setMain] = useState<string | null>(null);
  const [kinds, setKinds] = useState<Readonly<Record<string, OtherKind>>>({});
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [text, setText] = useState(""); const [kind, setKind] = useState<OtherKind>("secondary");
  const state = useSaving(onSave);
  const now = form.phones.find((item) => item.kind === "primary")?.phone ?? null;
  const primary = main ?? now;
  const adding = text.replace(/\D/g, "").length >= 10;
  const changes = (): CustomerEditChange[] => [
    ...(adding ? [{ type: "add_phone" as const, phone: text.trim(), kind }] : []),
    ...(main && main !== now ? [{ type: "primary_phone" as const, phone: main }] : []),
    ...Object.entries(kinds).filter(([phone, value]) => phone !== primary && !removed.has(phone) && form.phones.find((item) => item.phone === phone)?.kind !== value).map(([phone, value]) => ({ type: "phone_kind" as const, phone, kind: value })),
    ...[...removed].map((phone) => ({ type: "remove_phone" as const, phone })),
  ];
  const select = "min-h-9 rounded-lg border border-task-border bg-task-bg px-2 text-xs text-task-text";
  return (
    <Body canSave={changes().length > 0} label={label} onSave={changes} state={state}>
      <ul className="divide-y divide-task-border/60">
        {form.phones.map((item) => {
          const gone = removed.has(item.phone); const isMain = item.phone === primary;
          return (
            <li className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2" key={item.phone}>
              <span className={cn("min-w-0 flex-1 basis-36 text-[15px] font-medium tabular-nums", gone && "text-task-text-muted line-through")}>{formatPhone(item.phone)}</span>
              {isMain ? <span className="text-xs font-semibold text-gold-secondary">Main number</span> : gone ? null : <>
                <select aria-label={`Kind of ${formatPhone(item.phone)}`} className={select} onChange={(event) => setKinds((all) => ({ ...all, [item.phone]: event.target.value as OtherKind }))} value={kinds[item.phone] ?? (item.kind === "primary" ? "secondary" : item.kind)}>
                  {OTHER_KINDS.map((value) => <option key={value} value={value}>{CUSTOMER_PHONE_KIND_LABELS[value]}</option>)}
                </select>
                <button aria-label={`Make ${formatPhone(item.phone)} the main number`} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-task-text hover:bg-task-muted" onClick={() => setMain(item.phone)} type="button">Make main</button>
              </>}
              {isMain ? null : <button aria-label={`${gone ? "Undo removing" : "Remove"} ${formatPhone(item.phone)}`} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-task-text-muted hover:bg-task-muted hover:text-task-text" onClick={() => setRemoved((set) => { const next = new Set(set); if (gone) next.delete(item.phone); else next.add(item.phone); return next; })} type="button">{gone ? "Undo" : "Remove"}</button>}
            </li>
          );
        })}
      </ul>
      {removed.size ? <p className="text-xs text-task-text-muted">A removed number is recorded as wrong for this client: it is not shown, called or exported, and a sheet does not make a new client for it.</p> : null}
      <div className="flex gap-2">
        <input aria-label="Add a number" className="field min-w-0 flex-1" data-first="" inputMode="tel" onChange={(event) => setText(event.target.value)} placeholder="Add a number" value={text} />
        <select aria-label="Kind of the new number" className={select} onChange={(event) => setKind(event.target.value as OtherKind)} value={kind}>{OTHER_KINDS.map((value) => <option key={value} value={value}>{CUSTOMER_PHONE_KIND_LABELS[value]}</option>)}</select>
      </div>
      <Earlier fieldKey="phone" label={label} onSave={onSave} record={record} />
    </Body>
  );
}

function SegmentPanel({ form, label, onSave }: PanelProps) {
  const [value, setValue] = useState<string>(form.segment === "buyer" ? "buyer" : "lead");
  const state = useSaving(onSave);
  const group = useId();
  const options: readonly (readonly [string, string])[] = [["buyer", "Client"], ["lead", "Lead"], ...(form.segment_correction ? [["billing", "As the billing data says"] as const] : [])];
  return (
    <Body canSave={value !== (form.segment === "buyer" ? "buyer" : "lead")} label={label} onSave={() => [{ type: "segment", value: value === "billing" ? null : value === "buyer" ? "buyer" : "lead" }]} state={state}>
      <p className="text-xs text-task-text-muted">
        Now: {customerTypeLabel(form.segment, form.probable_buyer)} ({form.segment_correction ? "set by a person" : "from the billing data"}). The billing data shows {form.billing_purchase ? "a purchase" : "no purchase"}{form.buyer_marks?.length ? `; marked as buyer in ${form.buyer_marks.join(", ")}` : ""}.
      </p>
      {options.map(([key, text]) => <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-[15px] font-medium" key={key}><input checked={value === key} className="h-4 w-4 accent-gold" data-first={value === key ? "" : undefined} name={group} onChange={() => setValue(key)} type="radio" />{text}</label>)}
    </Body>
  );
}

export const statusLabel = (value: CustomerStatus): string => value === "ok" ? "Correct" : CUSTOMER_DATA_PROBLEM_LABELS[value];

/** One choice of a few, and the way back to what the records say. */
function ChoicePanel<T extends string>({ now, options, back, corrected, change, note, label, onSave }: Pick<PanelProps, "label" | "onSave"> & Readonly<{
  now: T; options: readonly (readonly [T, string])[]; back: string; corrected: boolean; change: (value: T | null) => CustomerEditChange; note: (value: T | null) => string;
}>) {
  const [value, setValue] = useState<T | null>(now);
  const state = useSaving(onSave);
  const group = useId();
  const all: readonly (readonly [T | null, string])[] = [...options, ...(corrected ? [[null, back] as const] : [])];
  return (
    <Body canSave={value !== now} label={label} onSave={() => [change(value)]} state={state}>
      <div>{all.map(([key, text]) => <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-[15px] font-medium" key={key ?? "back"}><input checked={value === key} className="h-4 w-4 accent-gold" data-first={value === key ? "" : undefined} name={group} onChange={() => setValue(key)} type="radio" />{text}</label>)}</div>
      <p className="text-xs text-task-text-muted">{note(value)}</p>
    </Body>
  );
}

function StatusPanel({ form, label, onSave }: PanelProps) {
  const found = form.problems_found?.map((key) => CUSTOMER_DATA_PROBLEM_LABELS[key]).join(", ") || "nothing wrong";
  // An employee's number is known from Users; a person can still say otherwise.
  const now = form.problems?.[0] === "employee" ? "staff" : form.problems?.[0] ?? "ok";
  return <ChoicePanel<CustomerStatus> back={`As the records say (${found})`} change={(value) => ({ type: "classify", key: "status", value })} corrected={Boolean(form.status_correction)} label={label}
    note={(value) => value === "ok" ? "In All clients and in searches." : value === null ? "The sheets and calls decide again." : "Leaves All clients and searches. Filters, Data problems still shows them."}
    now={now} onSave={onSave} options={CUSTOMER_STATUSES.map((key) => [key, statusLabel(key)] as const)} />;
}

const STAGES: readonly CustomerLifecycleStage[] = ["lead", "engaged", "visited"];
function StagePanel({ form, label, onSave }: PanelProps) {
  return <ChoicePanel<CustomerLifecycleStage> back="As the calls and visits say" change={(value) => ({ type: "classify", key: "lifecycle_stage", value })} corrected={Boolean(form.stage_correction)} label={label}
    note={(value) => value === null ? "Worked out from the contacts again." : "Stays as chosen, also after new calls or visits."} now={form.stage ?? "lead"} onSave={onSave} options={STAGES.map((key) => [key, CUSTOMER_STAGE_LABELS[key]] as const)} />;
}
