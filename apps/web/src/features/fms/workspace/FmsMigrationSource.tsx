import { useEffect, useState } from "react";
import { formatKolkataDateTime } from "@jewelos/core";
import { getFmsMigrationSource } from "@jewelos/data/fms/migration";

/** The old sheet's own rows behind a run that Data migration brought in. Nothing for any other run. */
export function FmsMigrationSource({ instanceId }: { instanceId: string }) {
  const [source, setSource] = useState<Awaited<ReturnType<typeof getFmsMigrationSource>>>(null);
  useEffect(() => {
    let active = true; setSource(null);
    // An extra beside the run: the page works without it, also before migration 0685 is applied.
    getFmsMigrationSource(instanceId).then((next) => { if (active) setSource(next); }, () => undefined);
    return () => { active = false; };
  }, [instanceId]);
  if (!source) return null;
  return <details className="rounded-2xl border border-gold/20 p-4"><summary className="min-h-11 cursor-pointer font-semibold text-white">Rows of the old sheet ({source.rows.length})</summary>
    <p className="mt-2 text-xs text-soft-grey">{source.fileName} · imported {formatKolkataDateTime(source.importedAt)}</p>
    <ul className="mt-3 space-y-3">{source.rows.map((row) => <li className="rounded-xl border border-gold/15 p-3" key={`${row.sheet}-${row.row}`}>
      <p className="text-xs text-soft-grey">{row.sheet}, row {row.row}</p>
      <dl className="mt-1 grid gap-x-4 gap-y-1 sm:grid-cols-2">{row.cells.map((cell, index) => <div className="min-w-0" key={index}><dt className="text-xs text-soft-grey">{cell.label}</dt><dd className="whitespace-pre-wrap break-words text-sm">{cell.value}</dd></div>)}</dl>
    </li>)}</ul>
  </details>;
}
