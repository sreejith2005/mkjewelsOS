import { useState, type ReactNode } from "react";
import { PERMISSION_CATALOG, PERMISSION_CATEGORIES, isViewPermission, type PermissionCategory, type PermissionDefinition, type PermissionKey } from "@jewelos/core";
import { ChevronDown, Lock, RotateCcw, Save, Search } from "@/components/icons";
import { Switch } from "@/components/kit";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";

/** The CRM group is the CRM section (clients, walk-ins), not the CRM department. */
export const permissionCategoryTitle = (category: PermissionCategory) => category === "CRM" ? "CRM section (clients and walk-ins)" : category;

export type AccessItem = PermissionDefinition & { key: PermissionKey };
/** On, off, or null: this subject says nothing and the next rule decides (a department or designation). */
export type AccessValue = boolean | null;
export type AccessState = Readonly<{
  value: AccessValue;
  /** Where the answer comes from, or what decides when there is none. */ note?: string | undefined;
  /** Set for this subject itself, so it can go back to the default. */ own?: boolean | undefined;
  /** Why it cannot be changed here. */ locked?: string | undefined;
}>;
type Level = "default" | "none" | "view" | "full" | "custom";

const ITEMS: readonly AccessItem[] = PERMISSION_CATALOG;
/** "View only" is about other people's work: somebody who only looks still checks in for themselves. */
const seesOnly = (key: PermissionKey) => isViewPermission(key) || key === "attendance.check_in";

/**
 * What one person, role, department or designation may do (owner 2026-12-31): a card for every section with one choice for the
 * whole section, and each right behind it as a switch. It only shows and reports; the panel around it keeps the draft and saves.
 */
export function AccessSections({ name, stateOf, onChange, items = ITEMS, defaultLabel, extra, disabled = false }: Readonly<{
  name: string;
  stateOf: (key: PermissionKey) => AccessState;
  onChange: (next: Partial<Record<PermissionKey, AccessValue>>) => void;
  items?: readonly AccessItem[];
  /** Offered where saying nothing is a choice ("Role decides"); otherwise every right is on or off. */ defaultLabel?: string | undefined;
  /** More about a section, inside its card. */ extra?: Partial<Record<PermissionCategory, ReactNode>> | undefined;
  disabled?: boolean;
}>) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const needle = query.trim().toLowerCase();
  const groups = PERMISSION_CATEGORIES.map((category) => {
    const all = items.filter((item) => item.category === category);
    return { category, all, shown: needle ? all.filter((item) => `${item.label} ${item.description} ${permissionCategoryTitle(category)}`.toLowerCase().includes(needle)) : all };
  }).filter((group) => group.shown.length);
  const toggle = (category: string) => setOpen((current) => { const next = new Set(current); if (!next.delete(category)) next.add(category); return next; });
  return <div className="space-y-4">
    <label className="relative block"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label="Find a right" className="field rounded-full pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Find a section or right, for example salary" type="search" value={query} /></label>
    {!groups.length ? <p className="ds-card p-6 text-center text-sm text-task-text-muted">Nothing matches “{query.trim()}”.</p> : null}
    <div className="grid items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">{groups.map((group) => <SectionCard defaultLabel={defaultLabel} disabled={disabled} extra={extra?.[group.category]} key={group.category} name={name} onChange={onChange}
      onToggle={() => toggle(group.category)} open={needle !== "" || open.has(group.category)} settable={group.all.filter((item) => !stateOf(item.key).locked)} shown={group.shown} stateOf={stateOf} title={permissionCategoryTitle(group.category)} />)}</div>
  </div>;
}

function SectionCard({ title, name, shown, settable, stateOf, onChange, open, onToggle, defaultLabel, extra, disabled }: Readonly<{
  title: string; name: string; shown: readonly AccessItem[]; settable: readonly AccessItem[]; stateOf: (key: PermissionKey) => AccessState; onChange: (next: Partial<Record<PermissionKey, AccessValue>>) => void;
  open: boolean; onToggle: () => void; defaultLabel: string | undefined; extra: ReactNode; disabled: boolean;
}>) {
  const values = settable.map((item) => [item.key, stateOf(item.key).value] as const);
  const on = values.filter(([, value]) => value === true).length;
  // Where the rules below decide the rest, only what is set here is counted.
  const decided = values.filter(([, value]) => value !== null).length;
  const summary = !settable.length || (defaultLabel && !decided) ? null : defaultLabel ? `${decided} set, ${on} on` : `${on} of ${settable.length} on`;
  const mixed = settable.some((item) => seesOnly(item.key)) && settable.some((item) => !seesOnly(item.key));
  const level: Level = values.every(([, value]) => value === null) && defaultLabel ? "default" : values.every(([, value]) => value === true) ? "full" : values.every(([, value]) => value === false) ? "none"
    : mixed && values.every(([key, value]) => value === seesOnly(key)) ? "view" : "custom";
  const set = (next: Level) => onChange(Object.fromEntries(settable.map((item) => [item.key, next === "default" ? null : next === "full" || (next === "view" && seesOnly(item.key))])));
  const levels: readonly (readonly [Level, string])[] = [...(defaultLabel ? [["default", defaultLabel] as const] : []), ["none", "No access"], ...(mixed ? [["view", "View only"] as const] : []), ["full", "Full access"]];
  return <section aria-label={title} className={cn("ds-card overflow-hidden", level === "full" || level === "view" || level === "custom" ? "ring-1 ring-inset ring-gold/40" : "")}>
    <div className="p-4">
      <div className="flex items-start justify-between gap-3"><h3 className="min-w-0 break-words text-[15px] font-bold text-task-text">{title}</h3>{summary ? <span className="shrink-0 text-xs tabular-nums text-task-text-muted">{summary}</span> : null}</div>
      {settable.length ? <div aria-label={`${title} for ${name}`} className="mt-3 flex flex-wrap gap-1.5" role="group">{levels.map(([id, label]) => <button aria-pressed={level === id} className={cn("min-h-11 rounded-full border px-3.5 text-sm font-semibold disabled:opacity-50 md:min-h-9", level === id ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border text-task-text-muted hover:text-task-text")} disabled={disabled} key={id} onClick={() => set(id)} type="button">{label}</button>)}
        {level === "custom" ? <span className="inline-flex min-h-11 items-center rounded-full bg-tint-gold px-3.5 text-sm font-semibold text-tint-gold-ink md:min-h-9">Chosen one by one</span> : null}</div> : null}
    </div>
    {extra ? <div className="border-t border-task-border px-4 py-3">{extra}</div> : null}
    <button aria-expanded={open} aria-label={`Rights in ${title}`} className="flex min-h-11 w-full items-center justify-between gap-2 border-t border-task-border px-4 text-sm font-semibold text-gold-secondary hover:bg-task-muted" onClick={onToggle} type="button">{open ? "Hide the rights" : `Choose one by one (${shown.length})`}<ChevronDown aria-hidden className={cn("size-4 transition-transform", open && "rotate-180")} /></button>
    {open ? <ul className="divide-y divide-task-border border-t border-task-border">{shown.map((item) => <Right defaultLabel={defaultLabel} disabled={disabled} item={item} key={item.key} name={name} onChange={(value) => onChange({ [item.key]: value })} state={stateOf(item.key)} />)}</ul> : null}
  </section>;
}

function Right({ item, name, state, onChange, defaultLabel, disabled }: Readonly<{ item: AccessItem; name: string; state: AccessState; onChange: (value: AccessValue) => void; defaultLabel: string | undefined; disabled: boolean }>) {
  const label = `${item.label} for ${name}`;
  return <li className="px-4 py-3">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0"><p className="break-words text-sm font-semibold text-task-text">{item.label}</p><p className="mt-0.5 break-words text-xs text-task-text-muted">{item.description}</p></div>
      {state.locked ? <span className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-task-text-muted"><Lock aria-hidden className="size-3.5" />{state.value ? "On" : "Off"}</span>
        : defaultLabel ? null : <Switch checked={state.value === true} disabled={disabled} label={label} onChange={onChange} />}
    </div>
    {!state.locked && defaultLabel ? <div aria-label={label} className="mt-2 inline-flex flex-wrap gap-1 rounded-full bg-task-muted p-1" role="group">{([[null, defaultLabel], [true, "On"], [false, "Off"]] as const).map(([value, text]) => <button aria-pressed={state.value === value} className={cn("min-h-9 rounded-full px-3 text-xs font-semibold disabled:opacity-50", state.value === value ? "bg-task-bg text-task-text shadow-sm" : "text-task-text-muted")} disabled={disabled} key={text} onClick={() => onChange(value)} type="button">{text}</button>)}</div> : null}
    {state.locked || state.note || state.own ? <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-task-text-muted">{state.locked ?? state.note}
      {state.own && !defaultLabel && !state.locked ? <button aria-label={`Use the default: ${label}`} className="inline-flex min-h-9 items-center gap-1 font-semibold text-gold-secondary" disabled={disabled} onClick={() => onChange(null)} type="button"><RotateCcw className="size-3" />Use the default</button> : null}</p> : null}
  </li>;
}

export function SaveBar({ count, saving, onSave, onDiscard, label }: Readonly<{ count: number; saving: boolean; onSave: () => void; onDiscard: () => void; label?: string | undefined }>) {
  if (!count) return null;
  return <div className="sticky bottom-20 z-30 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-gold/50 bg-task-bg p-3 shadow-lift md:bottom-4">
    {!label ? <Button disabled={saving} onClick={onDiscard} type="button" variant="secondary">Discard</Button> : null}
    <Button disabled={saving} onClick={onSave} type="button"><Save />{saving ? "Saving…" : label ?? `Save ${count} change${count === 1 ? "" : "s"}`}</Button>
  </div>;
}
