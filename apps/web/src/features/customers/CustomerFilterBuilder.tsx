import { useEffect, useState } from "react";
import { Plus, X } from "@/components/icons";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CUSTOMER_FILTER_OPERATOR_LABELS, customerFilterOperators, customerFilterValueKind,
  type CustomerFilterCondition, type CustomerFilterGroup, type CustomerFilterOperator, type CustomerTableField,
} from "@jewelos/core";
import { loadCustomerTableValues, type CustomerTableValue } from "./api";
import { customerValueLabel, rememberValueLabel } from "./customerValueLabels";

const SEARCH_DEBOUNCE_MS = 350;

let nextId = 0;
const newId = () => `f${++nextId}`;

type Item = CustomerFilterCondition | CustomerFilterGroup;
const isGroup = (item: Item): item is CustomerFilterGroup => "items" in item;

/** Replace one node of the filter tree, by id. */
function updateTree(group: CustomerFilterGroup, id: string, change: (item: Item) => Item | null): CustomerFilterGroup {
  const items: Item[] = [];
  for (const item of group.items) {
    if (item.id === id) {
      const next = change(item);
      if (next) items.push(next);
    } else {
      items.push(isGroup(item) ? updateTree(item, id, change) : item);
    }
  }
  return { ...group, items };
}

/** A group of conditions joined by all/any; groups nest one level. */
export function GroupEditor({ group, fields, franchise, depth, onChange }: {
  group: CustomerFilterGroup; fields: readonly CustomerTableField[]; franchise: string; depth: number; onChange: (group: CustomerFilterGroup) => void;
}) {
  const filterable = fields.filter((field) => field.filterable);
  const addCondition = () => {
    const field = filterable[0];
    if (!field) return;
    onChange({ ...group, items: [...group.items, { id: newId(), field: field.key, op: customerFilterOperators(field.type)[0] ?? "is_empty", value: null }] });
  };
  const addGroup = () => onChange({ ...group, items: [...group.items, { id: newId(), match: "any", items: [] }] });
  const replace = (id: string, next: Item | null) => onChange(updateTree(group, id, () => next));
  return (
    <div className={cn(depth > 0 && "rounded-xl border border-task-border p-2")}>
      <label className="mb-2 flex flex-wrap items-center gap-2 text-sm text-task-text">
        Show customers matching
        <select aria-label="Match" className="field w-auto" onChange={(event) => onChange({ ...group, match: event.target.value === "any" ? "any" : "all" })} value={group.match}>
          <option value="all">all of these</option>
          <option value="any">any of these</option>
        </select>
      </label>
      {group.items.length === 0 ? <p className="mb-2 text-sm text-task-text-muted">No conditions yet.</p> : null}
      <ul className="space-y-2">
        {group.items.map((item) => (
          <li key={item.id}>
            {isGroup(item)
              ? (
                <div className="flex items-start gap-1">
                  <div className="min-w-0 flex-1"><GroupEditor depth={depth + 1} fields={fields} franchise={franchise} group={item} onChange={(next) => replace(item.id, next)} /></div>
                  <Button aria-label="Remove group" onClick={() => replace(item.id, null)} variant="ghost"><X className="h-4 w-4" /></Button>
                </div>
              )
              : <ConditionEditor condition={item} fields={filterable} franchise={franchise} onChange={(next) => replace(item.id, next)} onRemove={() => replace(item.id, null)} />}
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button onClick={addCondition} variant="secondary"><Plus className="h-4 w-4" />Add condition</Button>
        {depth === 0 ? <Button onClick={addGroup} variant="ghost"><Plus className="h-4 w-4" />Add group</Button> : null}
      </div>
    </div>
  );
}

function ConditionEditor({ condition, fields, franchise, onChange, onRemove }: {
  condition: CustomerFilterCondition; fields: readonly CustomerTableField[]; franchise: string;
  onChange: (condition: CustomerFilterCondition) => void; onRemove: () => void;
}) {
  const field = fields.find((item) => item.key === condition.field);
  const operators = field ? customerFilterOperators(field.type) : [];
  const kind = customerFilterValueKind(condition.op);
  const cards = [...new Set(fields.map((item) => item.card))];
  const setField = (key: string) => {
    const next = fields.find((item) => item.key === key);
    if (next) onChange({ ...condition, field: key, op: customerFilterOperators(next.type)[0] ?? "is_empty", value: null });
  };
  const range = Array.isArray(condition.value) ? condition.value : ["", ""];
  const dateLike = field?.type === "date" || field?.type === "datetime";
  return (
    <div className="grid gap-2 sm:grid-cols-[minmax(10rem,14rem)_minmax(9rem,12rem)_1fr_auto] sm:items-start">
      <select aria-label="Field" className="field" onChange={(event) => setField(event.target.value)} value={condition.field}>
        {cards.map((card) => (
          <optgroup key={card} label={card}>
            {fields.filter((item) => item.card === card).map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </optgroup>
        ))}
      </select>
      <select aria-label="Condition" className="field" onChange={(event) => onChange({ ...condition, op: event.target.value as CustomerFilterOperator, value: null })} value={condition.op}>
        {/* The options are exactly the operators listed for this field type. */}
        {operators.map((op) => <option key={op} value={op}>{CUSTOMER_FILTER_OPERATOR_LABELS[op]}</option>)}
      </select>
      <div className="min-w-0">
        {kind === "values" && field ? <ValuesPicker field={field} franchise={franchise} onChange={(value) => onChange({ ...condition, value })} value={Array.isArray(condition.value) ? condition.value : []} /> : null}
        {kind === "text" ? <input aria-label="Text" className="field" onChange={(event) => onChange({ ...condition, value: event.target.value })} value={typeof condition.value === "string" ? condition.value : ""} /> : null}
        {kind === "number" || kind === "days" ? (
          <input aria-label={kind === "days" ? "Days" : "Number"} className="field" inputMode="numeric" min={0} onChange={(event) => onChange({ ...condition, value: event.target.value })} type="number" value={condition.value === null || Array.isArray(condition.value) ? "" : String(condition.value)} />
        ) : null}
        {kind === "date" ? <input aria-label="Date" className="field" onChange={(event) => onChange({ ...condition, value: event.target.value })} type="date" value={typeof condition.value === "string" ? condition.value : ""} /> : null}
        {kind === "range" ? (
          <div className="flex items-center gap-2">
            <input aria-label="From" className="field" onChange={(event) => onChange({ ...condition, value: [event.target.value, String(range[1] ?? "")] })} type={dateLike ? "date" : "number"} value={String(range[0] ?? "")} />
            <span className="text-sm text-task-text-muted">and</span>
            <input aria-label="To" className="field" onChange={(event) => onChange({ ...condition, value: [String(range[0] ?? ""), event.target.value] })} type={dateLike ? "date" : "number"} value={String(range[1] ?? "")} />
          </div>
        ) : null}
      </div>
      <Button aria-label="Remove condition" onClick={onRemove} variant="ghost"><X className="h-4 w-4" /></Button>
    </div>
  );
}

/**
 * Pick values of a text or list field from every value the data holds, most
 * common first (migration 0466): a standardized field offers its standard
 * values (a value includes the ones under it, Coffee includes Cold Coffee) and
 * then every answer not standardized yet, as written; any other field offers
 * every answer ever written. The code is what the filter keeps.
 */
function ValuesPicker({ field, franchise, value, onChange }: {
  field: CustomerTableField; franchise: string; value: readonly string[]; onChange: (value: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<CustomerTableValue[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      loadCustomerTableValues(field.key, query, franchise)
        .then((rows) => {
          if (!current) return;
          for (const row of rows) if (row.code) rememberValueLabel(row.code, row.written ? `${row.value} (as written)` : row.value);
          setOptions(rows); setFailure(null);
        })
        .catch((reason: unknown) => { if (current) setFailure(errorMessage(reason)); });
    }, SEARCH_DEBOUNCE_MS);
    return () => { current = false; window.clearTimeout(timer); };
  }, [field.key, query, franchise]);
  const chosen = new Set(value);
  const toggle = (item: string) => onChange(chosen.has(item) ? value.filter((other) => other !== item) : [...value, item]);
  const standard = (options ?? []).filter((option) => !option.written);
  const written = (options ?? []).filter((option) => option.written);
  const row = (option: CustomerTableValue) => {
    const key = option.code ?? option.value;
    return (
      <label className="flex min-h-8 items-center gap-2 text-sm text-task-text" key={key}>
        <input checked={chosen.has(key)} className="h-4 w-4" onChange={() => toggle(key)} type="checkbox" />
        <span className="flex-1 truncate">{option.value}{option.parent ? <span className="text-task-text-muted"> · {option.parent}</span> : null}</span>
        <span className="text-xs text-task-text-muted">{option.count.toLocaleString("en-IN")}</span>
      </label>
    );
  };
  return (
    <div className="rounded-lg border border-task-border p-2">
      {value.length ? (
        <div className="mb-2 flex flex-wrap gap-1">
          {value.map((item) => (
            <button aria-label={`Remove ${customerValueLabel(item)}`} className="inline-flex min-h-8 items-center gap-1 rounded-full border border-gold/50 bg-gold/10 pl-2 pr-1 text-xs font-medium text-task-text" key={item} onClick={() => toggle(item)} type="button">
              {customerValueLabel(item)}<X aria-hidden className="h-3.5 w-3.5" />
            </button>
          ))}
        </div>
      ) : null}
      <input aria-label={`Find a value of ${field.label}`} className="field mb-1" onChange={(event) => setQuery(event.target.value)} placeholder="Find a value" value={query} />
      {failure ? <p className="text-xs text-danger">{failure}</p> : null}
      <div className="max-h-64 overflow-y-auto">
        {standard.map(row)}
        {written.length ? (
          <>
            {field.standardized || standard.length ? <p className="mt-2 text-xs font-semibold text-task-text-muted">As written (not standardized yet)</p> : null}
            {written.map(row)}
          </>
        ) : null}
        {options && options.length === 0 ? <p className="text-xs text-task-text-muted">No values.</p> : null}
        {options && options.length >= 2000 ? <p className="mt-1 text-xs text-task-text-muted">The first 2,000 values; type to find others.</p> : null}
      </div>
    </div>
  );
}
