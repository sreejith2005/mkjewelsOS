import { useState } from "react";
import { CALL_PERIODS, percentOf, talkTimeLabel, type CallFilters, type CallOptions, type CallPeriod, type CallTeam } from "@jewelos/core";
import { loadCallTeam } from "@jewelos/data/customers/calling";
import { EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { formatDateTime } from "@/features/customers/format";
import { useServerRead } from "@/features/crm/CrmShared";
import { CallPhones } from "./CallPhones";
import { CallReportPanel } from "./CallReportPanel";
import { Filter, ListHeading, Toolbar } from "./CallWorkViews";

const COLUMNS = [
  ["assigned", "Assigned"], ["called", "Called"], ["pending", "Pending"], ["calls", "Calls"], ["connected", "Connected"], ["not_connected", "Not connected"],
  ["interested", "Interested"], ["whatsapp", "WhatsApp"], ["missed", "Missed"], ["unsaved", "To fill in"], ["follow_ups_due", "Follow-ups due"],
] as const;

/**
 * Team (migration 0591, "Review calls"): whose phone sends its calls (0633); per person the clients assigned, called and still pending, calls, connected,
 * not connected, interested, talk time, WhatsApp, missed, not filled in and follow-ups due; then the calling report by
 * person and offer. The CSV only for "Download call reports".
 */
export function CallTeamView({ options }: { options: CallOptions }) {
  const [period, setPeriod] = useState<CallPeriod>("7d");
  const [offer, setOffer] = useState("");
  const read = useServerRead(() => loadCallTeam({ period, offer: offer || undefined }), [period, offer]);
  const team = read.data as CallTeam | null;
  const reportFilters: CallFilters = team ? { from: team.period.from, to: team.period.to, offer: offer || undefined } : {};
  return (
    <div className="space-y-4" data-testid="calls-team">
      <CallPhones />
      <Toolbar>
        <Filter label="Period" onChange={setPeriod} options={CALL_PERIODS} value={period} />
        {options.offers?.length ? <Filter label="Offer" onChange={setOffer} options={[{ value: "", label: "All offers" }, ...options.offers.map((item) => ({ value: item.id, label: item.name }))]} value={offer} /> : null}
      </Toolbar>
      {read.error && !team ? <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />
        : !team ? <SkeletonRows label="Loading the team" rows={6} /> : (
        <section>
          <ListHeading count={team.rows.length}>People</ListHeading>
          {!team.rows.length ? <EmptyState title="No calls in these dates" /> : (
            <div className="ds-card overflow-x-auto px-4 py-2">
              <table className="w-full min-w-[60rem] text-sm" data-testid="calls-team-table">
                <thead><tr className="border-b border-task-border text-left text-xs text-task-text-muted">
                  <th className="sticky left-0 bg-task-bg py-2 pr-2 font-medium">Person</th>
                  {COLUMNS.map(([, label]) => <th className="px-1 py-2 text-right font-medium" key={label}>{label}</th>)}
                  <th className="px-1 py-2 text-right font-medium">Talk time</th><th className="py-1 pl-1 text-right font-semibold">Last call</th>
                </tr></thead>
                <tbody className="divide-y divide-task-border">
                  {team.rows.map((row) => (
                    <tr key={row.id}>
                      <td className="sticky left-0 max-w-[10rem] truncate bg-task-bg py-1.5 pr-2 font-semibold text-task-text">{row.name}</td>
                      {COLUMNS.map(([key]) => (
                        <td className="px-1 py-1.5 text-right tabular-nums" key={key}>
                          {row[key]}{key === "connected" || key === "not_connected" ? <span className="block text-xs text-task-text-muted">{percentOf(row[key], row.calls) ?? 0}%</span> : null}
                        </td>
                      ))}
                      <td className="px-1 py-1.5 text-right tabular-nums">{talkTimeLabel(row.talk_seconds)}</td>
                      <td className="py-1.5 pl-1 text-right text-xs text-task-text-muted">{row.last_call_at ? formatDateTime(row.last_call_at) : "—"}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="sticky left-0 bg-task-bg py-1.5 pr-2 text-task-text">Total</td>
                    {COLUMNS.map(([key]) => <td className="px-1 py-1.5 text-right tabular-nums" key={key}>{team.totals[key]}</td>)}
                    <td className="px-1 py-1.5 text-right tabular-nums">{talkTimeLabel(team.totals.talk_seconds)}</td><td />
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {team ? <CallReportPanel canExport={!!options.can_export} filters={reportFilters} onOffer={setOffer} onPerson={() => undefined} /> : null}
    </div>
  );
}
