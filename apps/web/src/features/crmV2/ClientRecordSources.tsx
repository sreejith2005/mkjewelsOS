import type { ReactNode } from "react";
import { titleCase } from "@/lib/format";
import { formatPhone } from "@/features/crm/CrmShared";
import type { CustomerClientPage } from "@/features/customers/api";
import { Panel } from "@/features/customers/crmUi";
import { CustomerEditHistoryPanel } from "@/features/customers/CustomerEditDrawer";
import { CustomerMergesPanel } from "@/features/customers/CustomerMergeDrawer";
import { CustomerSourcesPanel } from "@/features/customers/CustomerSourcesPanel";
import { formatDate, formatDateTime } from "@/features/customers/format";
import { clientText, everyValue, sourceName } from "@/features/customers/profileModel";
import { phoneKindLabel } from "./ClientRecord";

function SourceRows({ rows }: { rows: readonly Readonly<{ key: string; main: ReactNode; sub: string }>[] }) {
  return <ul className="divide-y divide-task-border/70">{rows.map((row) => <li className="py-2 text-sm" key={row.key}><span className="block whitespace-pre-wrap break-words font-medium text-task-text">{row.main}</span><span className="block text-xs text-task-text-muted">{row.sub}</span></li>)}</ul>;
}

const seen = (first: string | null | undefined, last?: string | null) => {
  const from = first ? formatDate(first) : null; const to = last ? formatDate(last) : null;
  return from && to && from !== to ? `${from} to ${to}` : to ?? from;
};

/** Where everything came from: the sheets, every value each source gave, merges and corrections with undo. */
export function RecordSources({ record, refresh, onChanged, canSeeHistory }: { record: CustomerClientPage; refresh: number; onChanged: () => void; canSeeHistory: boolean }) {
  const code = String(record.client.client_code);
  const fields = everyValue(record);
  return (
    <div className="space-y-6">
      <CustomerSourcesPanel clientCode={code} refresh={refresh} />
      {record.sheet_rows.length ? <Panel count={record.sheet_rows.length} title="Sheets"><SourceRows rows={record.sheet_rows.map((item) => ({ key: item.source, main: item.label, sub: `${item.rows} row${item.rows === 1 ? "" : "s"}` }))} /></Panel> : null}
      <Panel count={fields.length} title="Every value each source gave">
        {fields.length ? (
          <div className="gap-x-10 lg:columns-2">
            {fields.map((field) => (
              <section aria-label={field.label} className="break-inside-avoid border-b border-task-border/70 py-2.5" key={field.key}>
                <h3 className="text-[13px] text-task-text-muted">{field.label}</h3>
                <ul className="mt-1 space-y-1.5">
                  {field.values.map((item, index) => (
                    <li className="text-sm" key={`${item.value}:${index}`}>
                      <span className="whitespace-pre-wrap break-words font-medium text-task-text">{item.value}</span>{item.now ? <span className="ml-1.5 text-xs font-semibold text-gold-secondary">Shown now</span> : null}
                      <span className="block text-xs text-task-text-muted">{[item.source, item.date, item.note].filter(Boolean).join(" · ")}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : <p className="py-2 text-sm text-task-text-muted">No source gave a value for this client.</p>}
      </Panel>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Panel count={record.names.length} title="Names"><SourceRows rows={record.names.map((item) => ({ key: item.name, main: item.name, sub: [sourceName(record, item.source), seen(item.first_seen_at, item.last_seen_at)].filter(Boolean).join(" · ") }))} /></Panel>
        <Panel count={record.phones.length + record.identifiers.length} title="Numbers and IDs"><SourceRows rows={[
          ...record.phones.map((item) => ({ key: item.phone, main: formatPhone(item.phone), sub: [phoneKindLabel(item.kind), sourceName(record, item.source), seen(item.first_seen_at)].filter(Boolean).join(" · ") })),
          ...record.identifiers.map((item) => ({ key: `${item.type}:${item.value}`, main: item.value, sub: [titleCase(item.type), sourceName(record, item.source)].filter(Boolean).join(" · ") })),
        ]} /></Panel>
      </div>
      <CustomerMergesPanel clientCode={code} onChanged={onChanged} refresh={refresh} />
      {canSeeHistory ? <CustomerEditHistoryPanel clientCode={code} onChanged={onChanged} refresh={refresh} /> : null}
      <p className="text-xs text-task-text-muted">{[["Added", "created_at"], ["Last changed", "updated_at"]].map(([label, key]) => clientText(record, key!) ? `${label} ${formatDateTime(clientText(record, key!)!)}` : null).filter(Boolean).join(" · ")}</p>
    </div>
  );
}
