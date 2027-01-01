import { useEffect, useState, type ReactNode } from "react";
import type { CustomerListFilters, CustomerSourceChoices } from "@jewelos/core";
import { cn } from "@/lib/utils";
import { loadCustomerSourceChoices } from "./api";
import { Segmented, SkeletonRows } from "./crmUi";

const count = (value: number) => value.toLocaleString("en-IN");
const without = (list: readonly string[], value: string) => list.filter((item) => item !== value);

function Choice({ label, n, on, onChange }: { label: string; n: number; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-1.5 text-sm", on ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border text-task-text hover:border-gold/60")}>
      <input checked={on} className="size-5 shrink-0" onChange={(event) => onChange(event.target.checked)} type="checkbox" />
      <span className="min-w-0 flex-1 break-words font-medium">{label}</span>
      <span className="shrink-0 tabular-nums opacity-80">{count(n)}</span>
    </label>
  );
}

/** The Source part of Filters (migration 0682): the standard sources, then every sheet by its file. */
export function CustomerSourceFilter({ filters, onChange, onLoaded, fallback }: {
  filters: CustomerListFilters; onChange: (patch: Partial<CustomerListFilters>) => void; onLoaded: (choices: CustomerSourceChoices) => void;
  /** What to show when the choices cannot be read. */
  fallback: ReactNode;
}) {
  const [choices, setChoices] = useState<CustomerSourceChoices | null>(null);
  const [failed, setFailed] = useState(false);
  // A file with something ticked starts open; after that the person decides.
  const [files, setFiles] = useState<Readonly<Record<string, boolean>>>({});
  const [any, setAny] = useState(() => Boolean(filters.anySources?.length) && !filters.sources?.length);
  useEffect(() => {
    let current = true;
    setFailed(false);
    loadCustomerSourceChoices(filters.franchise, Boolean(filters.showKeptOut))
      .then((value) => { if (current) { setChoices(value); onLoaded(value); } }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [filters.franchise, filters.showKeptOut]);
  if (failed) return <>{fallback}</>;
  const sources = (any ? filters.anySources : filters.sources) ?? [];
  const choose = (next: readonly string[]) => onChange(any ? { anySources: next } : { sources: next });
  // What is ticked goes with the switch.
  const turn = (to: "first" | "any") => {
    if ((to === "any") === any) return;
    setAny(to === "any");
    if (sources.length) onChange(to === "any" ? { sources: [], anySources: sources } : { sources, anySources: [] });
  };
  const sheets = filters.sheets ?? [];
  // What is ticked stays in sight, also when nobody in this franchise has it.
  const shown = (choices?.sources ?? []).filter((item) => (any ? item.any : item.first) > 0 || sources.includes(item.value))
    .sort((a, b) => any ? b.any - a.any : b.first - a.first);
  const byFile = new Map<string, CustomerSourceChoices["sheets"][number][]>();
  for (const sheet of choices?.sheets ?? []) { const file = sheet.file ?? "Entered in JewelOS"; byFile.set(file, [...byFile.get(file) ?? [], sheet]); }
  return (
    <section aria-label="Source" className="mb-5 border-b border-task-border pb-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-extrabold tracking-[-0.02em] text-task-text">Source</h3>
        <Segmented label="Which source counts" onChange={turn} options={[{ value: "first", label: "First source" }, { value: "any", label: "Any source" }]} value={any ? "any" : "first"} />
      </div>
      {!choices ? <SkeletonRows label="Loading the sources" rows={4} /> : (
        <>
          {choices.waiting > 0 ? <p className="mb-2 text-xs text-task-text-muted" role="status">Sources are still being worked out for {count(choices.waiting)} clients. The counts grow until then.</p> : null}
          <div className="grid gap-2 sm:grid-cols-2">
            {shown.map((item) => <Choice key={item.value} label={item.label} n={any ? item.any : item.first} on={sources.includes(item.value)} onChange={(on) => choose(on ? [...sources, item.value] : without(sources, item.value))} />)}
          </div>
          <h4 className="mb-2 mt-4 text-sm font-bold text-task-text">Sheets</h4>
          <div className="space-y-2">
            {[...byFile].map(([file, tabs]) => {
              const ticked = tabs.filter((tab) => sheets.includes(tab.value)).length;
              return (
                <details className="rounded-lg border border-task-border" key={file} onToggle={(event) => { const { open } = event.currentTarget; setFiles((value) => value[file] === open ? value : { ...value, [file]: open }); }} open={files[file] ?? ticked > 0}>
                  <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 py-1.5 text-sm font-semibold text-task-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold">
                    <span className="min-w-0 flex-1 break-words">{file}</span><span className="shrink-0 font-normal text-task-text-muted">{ticked ? `${ticked} of ${tabs.length}` : tabs.length}</span>
                  </summary>
                  <div className="grid gap-2 border-t border-task-border p-2 sm:grid-cols-2">
                    {tabs.map((tab) => <Choice key={tab.value} label={tab.label} n={tab.count} on={sheets.includes(tab.value)} onChange={(on) => onChange({ sheets: on ? [...sheets, tab.value] : without(sheets, tab.value) })} />)}
                  </div>
                </details>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
