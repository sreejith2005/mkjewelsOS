import { useState } from "react";
import { Download } from "@/components/icons";
import { callPerformanceCsv, connectRate, type CallFilters, type CallPerformance, type CallPerformanceRow } from "@jewelos/core";
import { loadCallPerformance } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { EmptyState, ErrorPanel, Panel, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { useServerRead } from "@/features/crm/CrmShared";

type View = "people" | "offers" | "rows";

/** A share of a total as a whole percentage, or a dash. */
function share(part: number, total: number): string {
  const rate = connectRate(total, part);
  return rate === null ? "—" : `${rate}%`;
}

/**
 * The calling report (migration 0590): per person, per offer, and per person and offer: clients given, still to call,
 * calls (and how many came from the list), connected, positive, and clients who visited or bought within 30 days
 * after a call. Counts only, so the CSV holds no customer details.
 */
export function CallReportPanel({ filters, onPerson, onOffer, canExport }: {
  filters: CallFilters; onPerson: (id: string) => void; onOffer: (id: string) => void;
  /** "Download call reports" (migration 0591); without it the report is on screen only. */
  canExport: boolean;
}) {
  const report = useServerRead(() => loadCallPerformance(filters), [JSON.stringify(filters)]);
  const [view, setView] = useState<View>("people");
  const data = report.data as CallPerformance | null;
  const rows: readonly CallPerformanceRow[] = !data ? [] : view === "people" ? data.people : view === "offers" ? data.offers : data.rows;
  const download = () => {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([`\uFEFF${callPerformanceCsv(data)}`], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = `calling-report-${filters.from ?? ""}-to-${filters.to ?? ""}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Panel action={canExport && data?.rows.length ? <Button className="min-h-11 px-2 text-xs sm:min-h-9" onClick={download} type="button" variant="ghost"><Download aria-hidden className="h-4 w-4" />CSV</Button> : undefined}
      title="Calling report">
      {report.error && !data ? <ErrorPanel message={report.error} onRetry={report.reload} /> : !data ? <SkeletonRows label="Loading the report" rows={4} /> : (
        <>
          <Segmented label="Report by" onChange={setView} options={[
            ...(data.can_review ? [{ value: "people" as const, label: "By person" }] : [{ value: "people" as const, label: "Mine" }]),
            { value: "offers", label: "By offer" }, { value: "rows", label: "Person and offer" },
          ]} value={view} />
          {!rows.length ? <div className="mt-2"><EmptyState title="Nothing in these dates">Clients given and calls made show here.</EmptyState></div> : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[44rem] text-sm" data-testid="call-report">
                <thead><tr className="text-left text-xs text-task-text-muted">
                  {view !== "offers" ? <th className="py-1 font-semibold">Person</th> : null}
                  {view !== "people" ? <th className="py-1 font-semibold">Offer</th> : null}
                  <th className="py-1 text-right font-semibold">Given</th><th className="py-1 text-right font-semibold">To call</th>
                  <th className="py-1 text-right font-semibold">Calls</th><th className="py-1 text-right font-semibold">Connected</th>
                  <th className="py-1 text-right font-semibold">Positive</th><th className="py-1 text-right font-semibold">Visited</th><th className="py-1 text-right font-semibold">Bought</th>
                </tr></thead>
                <tbody className="divide-y divide-task-border">
                  {rows.map((row, index) => (
                    <tr key={`${row.staff_id ?? "-"}-${row.offer_id ?? "-"}-${index}`}>
                      {view !== "offers" ? <td className="py-1.5">{row.staff_id && data.can_review
                        ? <button className="font-semibold text-task-text hover:text-gold-secondary" onClick={() => onPerson(row.staff_id!)} type="button">{row.name ?? "—"}</button>
                        : <span className="font-semibold text-task-text">{row.name ?? "Nobody"}</span>}</td> : null}
                      {view !== "people" ? <td className="py-1.5">{row.offer_id
                        ? <button className="text-task-text hover:text-gold-secondary" onClick={() => onOffer(row.offer_id!)} type="button">{row.offer}</button>
                        : <span className="text-task-text-muted">No offer</span>}</td> : null}
                      <td className="py-1.5 text-right tabular-nums">{row.given}</td>
                      <td className="py-1.5 text-right tabular-nums">{row.pending}</td>
                      <td className="py-1.5 text-right tabular-nums">{row.calls}{row.list_calls ? <span className="text-xs text-task-text-muted"> ({row.list_calls} list)</span> : null}</td>
                      <td className="py-1.5 text-right tabular-nums">{row.connected} <span className="text-xs text-task-text-muted">{share(row.connected, row.calls)}</span></td>
                      <td className="py-1.5 text-right tabular-nums">{row.positive}</td>
                      <td className="py-1.5 text-right tabular-nums">{row.visited}</td>
                      <td className="py-1.5 text-right tabular-nums">{row.bought}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-xs text-task-text-muted">Positive: hot or warm. Visited and bought: within 30 days after a call.</p>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
