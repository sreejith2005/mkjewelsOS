import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { ArrowDown, ArrowUp, Check, Pencil, Save, Search, Trash2, X } from "@/components/icons";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CustomerListFilters, CustomerTableField } from "@jewelos/core";
import {
  customerColumnChoices, customerColumnRange, customerColumns, CUSTOMER_MAX_CHOSEN_COLUMNS, customerGroupTick, DEFAULT_CLIENT_COLUMNS, moveCustomerColumn, sameCustomerColumns,
  saveCustomerColumnSet, setCustomerColumns, type CustomerColumnSet, type CustomerFieldCounts,
} from "@jewelos/core/customerColumns";
import { loadCustomerFieldCounts, loadCustomerViewPrefs, saveCustomerColumnSets } from "./api";
import { LIST_COLUMN_LABELS } from "./clientColumns";
import { recallView, rememberView } from "./crmSession";
import { Drawer } from "./crmUi";

const n = (value: number) => value.toLocaleString("en-IN");
const LINK = "min-h-9 rounded-md px-1 text-[13px] font-semibold text-gold-secondary underline underline-offset-2 disabled:opacity-50";
const CHIP = "inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50";
const chipTone = (on: boolean) => on ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border bg-task-bg text-task-text hover:border-gold/60";

/** Which columns the list shows: applied when the panel is closed, so a long choice does not reload the list each time. */
export function CustomerColumnsDrawer({ fields, columns, filters, onApply, onClose }: {
  fields: readonly CustomerTableField[]; columns: readonly string[]; filters: CustomerListFilters; onApply: (columns: readonly string[]) => void; onClose: () => void;
}) {
  const [draft, setDraft] = useState<readonly string[]>(columns);
  const close = () => { if (!sameCustomerColumns(draft, columns)) onApply(draft); onClose(); };
  return (
    <Drawer footer={<><Button onClick={() => setDraft(DEFAULT_CLIENT_COLUMNS)} variant="ghost">Default columns</Button><Button onClick={close}>Show {n(draft.length + 2)} columns</Button></>}
      onClose={close} title="Columns" width="xl">
      <CustomerColumnPicker columns={draft} fields={fields} filters={filters} onChange={setDraft} />
    </Drawer>
  );
}

function TriState({ state, label, onChange }: { state: "all" | "some" | "none"; label: string; onChange: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = state === "some"; }, [state]);
  return <input aria-label={label} checked={state === "all"} className="h-5 w-5 shrink-0" onChange={onChange} ref={ref} type="checkbox" />;
}

/** How many clients of the list have each field; read once for the same filters, so the panel and the export share it. */
export function useCustomerFieldCounts(filters: CustomerListFilters): { counts: CustomerFieldCounts | null; state: "loading" | "ready" | "failed"; retry: () => void } {
  const [counts, setCounts] = useState<CustomerFieldCounts | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const key = `field-counts:${JSON.stringify({ ...filters, sort: "", columnSort: null })}`;
  useEffect(() => {
    const kept = recallView<Promise<CustomerFieldCounts>>(key);
    let current = true;
    setCounts(null); setState("loading");
    const read = kept ?? loadCustomerFieldCounts(filters);
    if (!kept) rememberView(key, read);
    read.then((value) => { if (current) { setCounts(value); setState("ready"); } })
      .catch(() => { rememberView(key, undefined); if (current) setState("failed"); });
    return () => { current = false; };
  // The key holds everything of the filters the counts depend on.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  return { counts, state, retry: () => setAttempt((value) => value + 1) };
}

/**
 * Choosing columns in bulk, the same for the list and for a file: ready sets, "My sets", whole groups, a search, and
 * the order. Name and phone are always there and always first.
 */
export function CustomerColumnPicker({ fields, columns, filters, onChange, idLast = false }: {
  fields: readonly CustomerTableField[]; columns: readonly string[]; filters: CustomerListFilters; onChange: (columns: string[]) => void;
  /** In a file the Client ID is always the last column, so it is not offered. */
  idLast?: boolean;
}) {
  const [query, setQuery] = useState("");
  const { counts, state: countsState, retry: readCounts } = useCustomerFieldCounts(filters);
  const [sets, setSets] = useState<readonly CustomerColumnSet[]>([]);
  const [setsError, setSetsError] = useState<string | null>(null);
  const [naming, setNaming] = useState<{ was: string | null; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const lastPressed = useRef<string | null>(null);
  useEffect(() => {
    let current = true;
    loadCustomerViewPrefs().then((prefs) => { if (current) setSets(prefs.column_sets ?? []); }).catch(() => undefined);
    return () => { current = false; };
  }, []);

  const offered = useMemo(() => fields.filter((field) => field.key !== "name" && field.key !== "phone" && !(idLast && field.key === "client_code")), [fields, idLast]);
  const byKey = useMemo(() => new Map(offered.map((field) => [field.key, field])), [offered]);
  const known = useMemo(() => new Set(byKey.keys()), [byKey]);
  const chosen = columns.filter((key) => known.has(key));
  const words = query.trim().toLowerCase();
  const shown = offered.filter((field) => !words || field.label.toLowerCase().includes(words) || field.card.toLowerCase().includes(words));
  const cards = [...new Set(shown.map((field) => field.card))];
  const listed = cards.flatMap((card) => shown.filter((field) => field.card === card).map((field) => field.key));
  const choices = customerColumnChoices(offered, counts);
  const labelOf = (key: string) => byKey.get(key)?.label ?? key;

  const press = (key: string, shift: boolean) => {
    const on = !chosen.includes(key);
    const keys = shift && lastPressed.current ? customerColumnRange(listed, lastPressed.current, key) : [key];
    lastPressed.current = key;
    onChange(setCustomerColumns(chosen, keys, on));
  };
  const save = (next: readonly CustomerColumnSet[]) => {
    setSaving(true); setSetsError(null);
    saveCustomerColumnSets(next).then((value) => { setSets(value); setNaming(null); }).catch((reason: unknown) => setSetsError(errorMessage(reason))).finally(() => setSaving(false));
  };
  const saveName = () => {
    if (!naming?.name.trim()) return;
    const renamed = naming.was === null ? null : sets.find((set) => set.name === naming.was);
    if (naming.was === null) save(saveCustomerColumnSet(sets, { name: naming.name, columns: chosen }));
    else if (renamed) save(sets.map((set) => set === renamed ? { ...set, name: naming.name.trim() } : set));
  };

  return (
    <div className="grid gap-4 text-sm text-task-text">
      <section aria-label="Sets" className="grid gap-2">
        <div className="flex flex-wrap gap-2">
          {choices.map((choice) => (
            <button aria-pressed={choice.columns !== null && choice.columns.length > 0 && sameCustomerColumns(choice.columns, chosen)} className={cn(CHIP, chipTone(choice.columns !== null && sameCustomerColumns(choice.columns, chosen)))}
              disabled={!choice.columns?.length} key={choice.id} onClick={() => { if (choice.columns) onChange([...choice.columns]); }} type="button">
              {choice.label}<span className="font-normal tabular-nums opacity-80">{choice.columns ? n(choice.columns.length + 2) : countsState === "loading" ? "…" : ""}</span>
            </button>
          ))}
        </div>
        {countsState === "failed" ? <p className="text-[13px]" role="alert">Could not count the fields with data. <button className={LINK} onClick={() => { readCounts(); }} type="button">Retry</button></p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-semibold text-task-text-muted">My sets</span>
          {sets.map((set) => {
            const usable = customerColumns(set.columns, known);
            const on = sameCustomerColumns(usable, chosen);
            return (
              <span className={cn("inline-flex items-center rounded-full border", on ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border")} key={set.name}>
                <button aria-pressed={on} className="min-h-10 rounded-full pl-3.5 pr-1 text-[13px] font-semibold" onClick={() => onChange(usable)} type="button">{set.name}</button>
                <button aria-label={`Rename ${set.name}`} className="grid min-h-10 w-9 place-items-center rounded-full hover:bg-gold/10" onClick={() => setNaming({ was: set.name, name: set.name })} type="button"><Pencil aria-hidden className="h-3.5 w-3.5" /></button>
                <button aria-label={`Delete ${set.name}`} className="grid min-h-10 w-9 place-items-center rounded-full hover:bg-gold/10" disabled={saving} onClick={() => save(sets.filter((item) => item !== set))} type="button"><Trash2 aria-hidden className="h-3.5 w-3.5" /></button>
              </span>
            );
          })}
          {naming ? (
            <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); saveName(); }}>
              <input aria-label="Name of the set" autoFocus className="field w-52" maxLength={60} onChange={(event) => setNaming({ ...naming, name: event.target.value })} value={naming.name} />
              <Button disabled={saving || !naming.name.trim()} type="submit"><Check aria-hidden className="h-4 w-4" />Save</Button>
              <Button onClick={() => setNaming(null)} type="button" variant="ghost">Cancel</Button>
            </form>
          ) : (
            <button className={cn(LINK, "inline-flex items-center gap-1")} disabled={!chosen.length} onClick={() => setNaming({ was: null, name: "" })} type="button"><Save aria-hidden className="h-3.5 w-3.5" />Save these columns</button>
          )}
        </div>
        {setsError ? <p className="text-[13px] text-danger" role="alert">{setsError}</p> : null}
      </section>

      <div className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-label="Fields" className="min-w-0">
          <label className="relative mb-2 block">
            <span className="sr-only">Find a field</span>
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-task-text-muted" />
            <input className="field pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Find a field" type="search" value={query} />
          </label>
          <div className="mb-1 flex flex-wrap gap-x-3">
            {words
              ? <button className={LINK} disabled={!listed.length} onClick={() => onChange(setCustomerColumns(chosen, listed, true))} type="button">Select these {n(listed.length)}</button>
              : <button className={LINK} onClick={() => onChange(setCustomerColumns(chosen, listed, true))} type="button">Select all</button>}
            <button className={LINK} disabled={!chosen.length} onClick={() => onChange([])} type="button">Clear all</button>
          </div>
          <div className="md:max-h-[56dvh] md:overflow-y-auto md:pr-1">
            {cards.map((card) => {
              const keys = shown.filter((field) => field.card === card).map((field) => field.key);
              const state = customerGroupTick(chosen, keys);
              return (
                <fieldset aria-label={card} className="mb-3 min-w-0" key={card}>
                  <label className="flex min-h-11 items-center gap-3 border-b border-task-border/70 font-bold">
                    <TriState label={`All of ${card}`} onChange={() => onChange(setCustomerColumns(chosen, keys, state !== "all"))} state={state} />
                    <span className="min-w-0 flex-1 truncate">{card}</span>
                    <span className="text-xs font-normal tabular-nums text-task-text-muted">{n(keys.filter((key) => chosen.includes(key)).length)} of {n(keys.length)}</span>
                  </label>
                  {keys.map((key) => (
                    <label className="flex min-h-11 select-none items-center gap-3 rounded-md px-1 hover:bg-task-muted sm:min-h-9" key={key}>
                      <input checked={chosen.includes(key)} className="h-5 w-5 shrink-0" onChange={() => undefined} onClick={(event: ReactMouseEvent) => press(key, event.shiftKey)} type="checkbox" />
                      <span className="min-w-0 flex-1 truncate">{labelOf(key)}{!idLast && LIST_COLUMN_LABELS[key] && LIST_COLUMN_LABELS[key] !== labelOf(key) ? <span className="text-task-text-muted"> ({LIST_COLUMN_LABELS[key]})</span> : null}</span>
                      {counts ? <span className="shrink-0 text-xs tabular-nums text-task-text-muted">{counts.counts[key] ? `${n(counts.counts[key])} of ${n(counts.total)}` : "no data"}</span> : null}
                    </label>
                  ))}
                </fieldset>
              );
            })}
            {!cards.length ? <p className="py-3 text-task-text-muted">No field is called that.</p> : null}
          </div>
        </section>

        <section aria-label="Order" className="min-w-0">
          <p className="mb-2 font-bold">In this order ({n(chosen.length + 2)})</p>
          <ol className="md:max-h-[62dvh] md:overflow-y-auto">
            {["Name", "Phone"].map((label) => (
              <li className="flex min-h-10 items-center gap-2 border-b border-task-border/60 text-task-text-muted" key={label}><span className="flex-1 pl-2">{label}</span><span className="pr-2 text-xs">Always first</span></li>
            ))}
            {chosen.map((key, index) => (
              <li className={cn("flex min-h-10 cursor-grab items-center gap-1 border-b border-task-border/60", dragged === key && "opacity-50")} draggable key={key}
                onDragEnd={() => setDragged(null)} onDragOver={(event) => { if (dragged) event.preventDefault(); }} onDragStart={(event) => { setDragged(key); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", key); }}
                onDrop={(event) => { event.preventDefault(); if (dragged && dragged !== key) onChange(moveCustomerColumn(chosen, dragged, index)); setDragged(null); }}>
                <span className="min-w-0 flex-1 truncate pl-2" title={labelOf(key)}>{labelOf(key)}</span>
                <button aria-label={`Move ${labelOf(key)} up`} className="grid h-10 w-9 place-items-center rounded hover:bg-gold/10 disabled:opacity-40" disabled={index === 0} onClick={() => onChange(moveCustomerColumn(chosen, key, index - 1))} type="button"><ArrowUp aria-hidden className="h-4 w-4" /></button>
                <button aria-label={`Move ${labelOf(key)} down`} className="grid h-10 w-9 place-items-center rounded hover:bg-gold/10 disabled:opacity-40" disabled={index === chosen.length - 1} onClick={() => onChange(moveCustomerColumn(chosen, key, index + 1))} type="button"><ArrowDown aria-hidden className="h-4 w-4" /></button>
                <button aria-label={`Remove ${labelOf(key)}`} className="grid h-10 w-9 place-items-center rounded hover:bg-gold/10" onClick={() => onChange(setCustomerColumns(chosen, [key], false))} type="button"><X aria-hidden className="h-4 w-4" /></button>
              </li>
            ))}
            {idLast ? <li className="flex min-h-10 items-center gap-2 text-task-text-muted"><span className="flex-1 pl-2">Client ID</span><span className="pr-2 text-xs">Always last</span></li> : null}
          </ol>
          {chosen.length >= CUSTOMER_MAX_CHOSEN_COLUMNS ? <p className="mt-2 text-[13px]" role="status">That is the most a table or a file can hold.</p> : null}
        </section>
      </div>
    </div>
  );
}
