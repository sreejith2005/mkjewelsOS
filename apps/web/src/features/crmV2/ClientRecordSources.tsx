import { useState, type ReactNode } from "react";
import type { CustomerHiddenValue } from "@jewelos/core";
import { Button, Notice } from "@/components/ui";
import { errorMessage, titleCase } from "@/lib/format";
import { formatPhone } from "@/features/crm/CrmShared";
import { saveCustomerEdits, type CustomerClientPage } from "@/features/customers/api";
import { Panel } from "@/features/customers/crmUi";
import { CustomerEditHistoryPanel } from "@/features/customers/CustomerEditHistoryPanel";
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

/** What people removed or confirmed, and what sheets sent since: kept, not shown elsewhere. */
function Decided({ record, canEdit, onChanged }: { record: CustomerClientPage; canEdit: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { final = [], hidden = [], version = 0 } = record.decisions ?? {};
  if (!final.length && !hidden.length) return null;
  const back = async (item: CustomerHiddenValue) => {
    setBusy(item.decision); setError(null);
    try { await saveCustomerEdits(String(record.client.client_code), version, [{ type: "restore", decision: item.decision }], ""); onChanged(); }
    catch (reason) { setError(errorMessage(reason)); } finally { setBusy(null); }
  };
  const label = (key: string) => key === "name" ? "Name" : key === "phone" ? "Number" : record.answers.find((answer) => answer.field_key === key)?.label ?? titleCase(key);
  const shown = new Set<string>();
  return (
    <Panel count={hidden.length} title="Removed and confirmed">
      {error ? <div className="py-2"><Notice tone="danger">{error}</Notice></div> : null}
      <ul className="divide-y divide-task-border/70">
        {final.map((item) => <li className="py-2 text-sm" key={item.id}><span className="block break-words font-medium text-task-text">{label(item.field_key)}: {item.value ?? "nothing recorded"}</span><span className="block text-xs text-task-text-muted">{[`Confirmed as final${item.by ? ` by ${item.by}` : ""} on ${formatDate(item.at)}`, item.reason].filter(Boolean).join(" · ")}</span></li>)}
        {hidden.map((item, index) => {
          const first = !shown.has(item.decision); shown.add(item.decision);
          return (
            <li className="flex flex-wrap items-start gap-x-3 py-2 text-sm" key={`${item.decision}:${index}`}>
              <span className="min-w-0 flex-1 basis-48">
                <span className="block break-words text-task-text">{item.label}: <span className="font-medium">{item.kind === "phone" ? formatPhone(item.value) : item.value}</span></span>
                <span className="block text-xs text-task-text-muted">{[item.source_label, item.observed_at ? formatDate(item.observed_at) : null].filter(Boolean).join(", ")}</span>
                <span className="block text-xs text-task-text-muted">{[item.how === "removed" ? `Hidden by ${item.by ?? "someone"} on ${formatDate(item.at)}` : `Hidden since another value was confirmed by ${item.by ?? "someone"} on ${formatDate(item.at)}`, item.arrived_later ? "Came from a sheet later" : null, item.reason].filter(Boolean).join(" · ")}</span>
              </span>
              {canEdit && first && item.how === "removed" ? <Button aria-label={`Bring back ${item.value}`} className="min-h-8 px-2 text-xs" disabled={busy !== null} onClick={() => void back(item)} variant="ghost">{busy === item.decision ? "Bringing back…" : "Bring back"}</Button> : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** Where everything came from: the sheets, every value each source gave, merges and corrections with undo. */
export function RecordSources({ record, refresh, onChanged, canSeeHistory, canEdit, sheets, sheetCount = 0 }: { /** Every sheet with its rows (0681). */ sheets?: ReactNode; sheetCount?: number; canEdit: boolean; record: CustomerClientPage; refresh: number; onChanged: () => void; canSeeHistory: boolean }) {
  const code = String(record.client.client_code);
  const fields = everyValue(record);
  return (
    <div className="space-y-6">
      {sheets ? <Panel count={sheetCount} title="Sheets">{sheets}</Panel> : null}
      <CustomerSourcesPanel clientCode={code} refresh={refresh} />
      {!sheets && record.sheet_rows.length ? <Panel count={record.sheet_rows.length} title="Sheets"><SourceRows rows={record.sheet_rows.map((item) => ({ key: item.source, main: item.label, sub: `${item.rows} row${item.rows === 1 ? "" : "s"}` }))} /></Panel> : null}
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
      <Decided canEdit={canEdit} onChanged={onChanged} record={record} />
      <CustomerMergesPanel clientCode={code} onChanged={onChanged} refresh={refresh} />
      {canSeeHistory ? <CustomerEditHistoryPanel clientCode={code} onChanged={onChanged} refresh={refresh} /> : null}
      <p className="text-xs text-task-text-muted">{[["Added", "created_at"], ["Last changed", "updated_at"]].map(([label, key]) => clientText(record, key!) ? `${label} ${formatDateTime(clientText(record, key!)!)}` : null).filter(Boolean).join(" · ")}</p>
    </div>
  );
}
