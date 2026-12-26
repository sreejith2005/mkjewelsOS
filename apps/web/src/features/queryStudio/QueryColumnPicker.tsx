import { useState } from "react";
import { ArrowDown, ArrowUp, X } from "@/components/icons";
import { Button } from "@/components/ui";
import { CUSTOMER_MAX_COLUMNS, DEFAULT_CUSTOMER_TABLE_COLUMNS, type CustomerTableField } from "@jewelos/core";

/** Which fields a query returns, and their order (any field, name and phone included). */
export function ColumnPicker({ fields, columns, onChange, onClose }: {
  fields: readonly CustomerTableField[]; columns: readonly string[]; onChange: (columns: string[]) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const shown = fields.filter((field) => !query.trim() || field.label.toLowerCase().includes(query.trim().toLowerCase()));
  const cards = [...new Set(shown.map((field) => field.card))];
  const toggle = (key: string) => onChange(columns.includes(key) ? columns.filter((item) => item !== key) : [...columns, key].slice(0, CUSTOMER_MAX_COLUMNS));
  const move = (index: number, by: number) => {
    const next = [...columns];
    const [item] = next.splice(index, 1);
    if (item !== undefined) next.splice(Math.max(0, Math.min(next.length, index + by)), 0, item);
    onChange(next);
  };
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="min-w-0">
        <input aria-label="Find a field" className="field mb-2" onChange={(event) => setQuery(event.target.value)} placeholder="Find a field" value={query} />
        <div className="max-h-[60dvh] overflow-y-auto pr-1">
          {cards.map((card) => (
            <fieldset className="mb-2" key={card}>
              <legend className="text-xs font-semibold text-task-text-muted">{card}</legend>
              {shown.filter((field) => field.card === card).map((field) => (
                <label className="flex min-h-9 items-center gap-2 text-sm text-task-text" key={field.key}>
                  <input checked={columns.includes(field.key)} className="h-4 w-4" onChange={() => toggle(field.key)} type="checkbox" />{field.label}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      </div>
      <div className="min-w-0">
        <p className="mb-2 text-sm font-semibold text-task-text">Shown, in order ({columns.length})</p>
        <ol className="max-h-[60dvh] overflow-y-auto">
          {columns.map((key, index) => (
            <li className="flex min-h-9 items-center gap-1 text-sm text-task-text" key={key}>
              <span className="flex-1 truncate">{byKey.get(key)?.label ?? key}</span>
              <Button aria-label={`Move ${byKey.get(key)?.label ?? key} up`} disabled={index === 0} onClick={() => move(index, -1)} variant="ghost"><ArrowUp className="h-4 w-4" /></Button>
              <Button aria-label={`Move ${byKey.get(key)?.label ?? key} down`} disabled={index === columns.length - 1} onClick={() => move(index, 1)} variant="ghost"><ArrowDown className="h-4 w-4" /></Button>
              <Button aria-label={`Remove ${byKey.get(key)?.label ?? key}`} onClick={() => toggle(key)} variant="ghost"><X className="h-4 w-4" /></Button>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex justify-end gap-2">
          <Button onClick={() => onChange([...DEFAULT_CUSTOMER_TABLE_COLUMNS])} variant="ghost">Default columns</Button>
          <Button onClick={onClose} variant="secondary">Done</Button>
        </div>
      </div>
    </div>
  );
}
