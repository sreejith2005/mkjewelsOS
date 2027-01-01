import { useState } from "react";
import type { ClientProvenance, ClientSheet } from "@jewelos/data/customers/crmV2";
import { formatDate } from "@/features/customers/format";
import { CUSTOMER_SOURCE_BASIS } from "@/features/customers/sourceWords";

const SHOWN = 3;

const days = (sheet: ClientSheet) => {
  const first = sheet.first_at ? formatDate(sheet.first_at) : null; const last = sheet.last_at ? formatDate(sheet.last_at) : null;
  return first && last && first !== last ? `${first} to ${last}` : first;
};
const many = (n: number, word: string) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;
function rowText(sheet: ClientSheet): string | null {
  const more = sheet.rows - sheet.row_numbers.length;
  const now = !sheet.rows ? null : sheet.row_numbers.length ? `Row${sheet.rows === 1 ? "" : "s"} ${sheet.row_numbers.join(", ")}${more > 0 ? ` and ${more} more` : ""}` : many(sheet.rows, "row");
  return [now, sheet.rows_gone ? `${many(sheet.rows_gone, "row")} no longer in the sheet` : null].filter(Boolean).join(", ") || null;
}

/** Every sheet that holds the client, the first one on top: file, tab, rows, days and the source as written there. */
export function ClientSheets({ sheets, all = false }: { sheets: readonly ClientSheet[]; all?: boolean }) {
  const [open, setOpen] = useState(false);
  const shown = all || open ? sheets : sheets.slice(0, SHOWN);
  return (
    <>
      <ul className="divide-y divide-task-border/70">
        {shown.map((sheet) => (
          <li className="py-2.5" key={sheet.source}>
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className="min-w-0 break-words text-[15px] font-semibold text-task-text">{sheet.tab ?? sheet.label}</span>
              {sheet.first ? <span className="text-xs font-semibold text-gold-secondary">First</span> : null}
            </span>
            <span className="block break-words text-sm text-task-text-muted">{sheet.file ?? "Entered in JewelOS"}</span>
            <span className="block break-words text-sm text-task-text-muted">{[rowText(sheet), days(sheet), sheet.contacts ? many(sheet.contacts, "contact") : null, sheet.read_at ? `Read ${formatDate(sheet.read_at)}` : null].filter(Boolean).join(" · ")}</span>
            {sheet.written.length ? <span className="block break-words text-sm text-task-text">Source written there: {sheet.written.join(", ")}</span> : null}
          </li>
        ))}
      </ul>
      {!all && sheets.length > SHOWN ? <button aria-expanded={open} className="mt-1 min-h-9 text-sm font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setOpen(!open)} type="button">{open ? "Show fewer" : `Show all ${sheets.length}`}</button> : null}
    </>
  );
}

/** Where the client came from, how that is known, and where to check it (migration 0681). */
export function ClientSourceCard({ provenance }: { provenance: ClientProvenance | null | undefined }) {
  if (!provenance) return null;
  const { label, basis, written, said_by, others, sheets } = provenance;
  const differs = written && written.toLowerCase() !== label.toLowerCase();
  return (
    <section aria-label="Source" className="ds-card min-w-0 p-5" id="client-source">
      <h2 className="read-title">Source</h2>
      <p className="mt-3 break-words text-xl font-extrabold leading-7 tracking-[-0.02em] text-task-text">{label}</p>
      <p className="break-words text-sm text-task-text-muted">{CUSTOMER_SOURCE_BASIS[basis]}{said_by ? ` (${said_by})` : ""}{differs ? `, as \u201c${written}\u201d` : ""}</p>
      {others.length ? <p className="mt-2 break-words text-sm text-task-text"><span className="text-task-text-muted">Also seen in: </span>{others.join(", ")}</p> : null}
      <h3 className="mt-4 text-[13px] text-task-text-muted">{sheets.length === 1 ? "Found in 1 place" : `Found in ${sheets.length} places`}</h3>
      <ClientSheets sheets={sheets} />
    </section>
  );
}
