import { useEffect, useId, useState, type FocusEvent } from "react";
import { ChevronDown } from "@/components/icons";
import type { FormLocationKind } from "@jewelos/core";
import { listFormLocations } from "@jewelos/data/forms/api";

type Props = {
  kind: FormLocationKind;
  scope: { country?: string; state?: string } | null;
  value: string;
  onChange: (value: string) => void;
  labelledBy: string;
  describedBy: string | undefined;
  registerRef: (node: HTMLElement | null) => void;
  required: boolean;
  disabled: boolean;
  invalid: boolean;
};

const nouns = { country: "country", state: "state or province", city: "city", district: "district" };

export function FormLocationField({ scope, ...props }: Props) {
  if (!scope) return <button className="field text-left" type="button" disabled>{props.value || (props.kind === "state" ? "Choose a country first" : "Choose a state or province first")}</button>;
  return <LocationPicker key={JSON.stringify(scope)} {...props} scope={scope} />;
}

function LocationPicker({ kind, scope, value, onChange, labelledBy, describedBy, registerRef, required, disabled, invalid }: Omit<Props, "scope"> & { scope: NonNullable<Props["scope"]> }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; labels?: string[] } | null>(null);
  const [retry, setRetry] = useState(0);
  const id = useId();
  const { country, state } = scope;
  const term = query.trim();
  const current = result?.query === term ? result : null;
  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void listFormLocations(kind, { ...(country ? { country } : {}), ...(state ? { state } : {}) }, term)
        .then(labels => { if (active) setResult({ query: term, labels }); })
        .catch(() => { if (active) setResult({ query: term }); });
    }, term ? 200 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [country, kind, open, retry, state, term]);

  const close = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  };
  const pick = (label: string) => { onChange(label); setQuery(""); setOpen(false); };
  return <div className="relative" onBlur={close} onKeyDown={event => {
    if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); event.currentTarget.querySelector("button")?.focus(); }
  }}>
    <button className="field flex min-h-11 w-full items-center justify-between gap-2 text-left"
      aria-labelledby={labelledBy + " " + id + "-value"} aria-describedby={describedBy} aria-expanded={open} aria-invalid={invalid || undefined}
      aria-controls={open ? id : undefined} disabled={disabled} ref={registerRef} type="button"
      onClick={() => { setQuery(""); setResult(null); setOpen(!open); }}>
      <span id={id + "-value"} className="min-w-0 truncate">{value || "Choose a " + nouns[kind]}</span><ChevronDown aria-hidden className="size-4 shrink-0" />
    </button>
    {open ? <div id={id} className="mt-2 rounded-xl border border-task-border bg-task-bg p-2">
      <input aria-label={"Search " + nouns[kind]} autoFocus autoComplete="off" className="field" maxLength={100}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter") {
            event.preventDefault();
            const onlyMatch = current?.labels?.length === 1 ? current.labels[0] : undefined;
            if (onlyMatch) pick(onlyMatch);
          }
        }} placeholder={"Search " + nouns[kind]} value={query} />
      {current?.labels ? <ul className="mt-1 max-h-56 overflow-y-auto">
        {value && !required ? <li><button className="min-h-11 w-full px-3 text-left text-task-text-muted" type="button" onClick={() => pick("")}>Clear selection</button></li> : null}
        {current.labels.map(label => <li key={label}><button className="min-h-11 w-full rounded-lg px-3 text-left text-task-text hover:bg-task-muted focus-visible:ring-2 focus-visible:ring-gold"
          aria-pressed={value === label} type="button" onClick={() => pick(label)}>{label}</button></li>)}
        {!current.labels.length ? <li className="px-3 py-2 text-sm text-task-text-muted">No matches</li> : null}
      </ul> : current ? <button className="min-h-11 px-3 text-sm text-danger" type="button" onClick={() => { setResult(null); setRetry(retry + 1); }}>Could not load places. Retry</button>
        : <p role="status" className="px-3 py-2 text-sm text-task-text-muted">Loading places</p>}
    </div> : null}
  </div>;
}
