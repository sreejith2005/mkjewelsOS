import { useEffect, useState } from "react";
import { ChevronRight } from "@/components/icons";
import { crmCustomerPath, crmInteractionPath } from "@jewelos/core";
import { loadCrmAnalyticsOptions } from "@jewelos/data/customers/crmAnalytics";
import { cn } from "@/lib/utils";
import { CRM_PAGE_SIZE, loadCrmWalkinList, type CrmWalkinListRow, type CrmWalkinStatus } from "@/features/crm/api";
import { AppLink, ReadState, formatPhone, useDebounced, useServerRead } from "@/features/crm/CrmShared";
import { EmptyState, Pager, Pill } from "@/features/customers/crmUi";
import { formatDateTime } from "@/features/customers/format";
import { FilterCard, useCrmV2Filters } from "./CrmV2Filters";

const STATUSES: readonly Readonly<{ value: CrmWalkinStatus; label: string }>[] = [
  { value: "all", label: "All" },
  { value: "bought", label: "Bought" },
  { value: "not_bought", label: "Not Bought" },
  { value: "new", label: "New Clients" },
  { value: "repeat", label: "Repeat Clients" },
  { value: "follow_up", label: "Follow-up" },
];

function StatusPills({ row }: { row: CrmWalkinListRow }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {row.bought ? <Pill tone="success">Bought</Pill> : row.not_bought ? <Pill tone="danger">Not Bought</Pill> : <Pill tone="muted">{row.status ?? "No status"}</Pill>}
      <Pill tone={row.is_new ? "gold" : "neutral"}>{row.is_new ? "New" : "Repeat"}</Pill>
      {row.follow_up ? <Pill tone="warning">Follow-up</Pill> : null}
    </span>
  );
}

/**
 * Every walk-in of the period (migration 0577): search by name, mobile or ID, the dashboard's filters, and a
 * status. The counts are the dashboard's, as the list reads the same visits.
 */
export function CrmV2WalkinList({ navigate }: { navigate: (to: string) => void }) {
  const filters = useCrmV2Filters();
  const { server, ready } = filters;
  const [text, setText] = useState("");
  const search = useDebounced(text.trim());
  const [status, setStatus] = useState<CrmWalkinStatus>("all");
  const [page, setPage] = useState(0);
  const key = JSON.stringify(server);
  useEffect(() => { setPage(0); }, [key, search, status]);
  const list = useServerRead(
    () => ready ? loadCrmWalkinList({ ...server, status, ...(search ? { search } : {}) }, page) : Promise.resolve(null),
    [key, ready, search, status, page],
  );
  const choices = useServerRead(loadCrmAnalyticsOptions, []);
  const data = list.data;
  const visit = (row: CrmWalkinListRow) => crmInteractionPath(row.interaction_code, row.client_code);
  return (
    <section aria-label="All walk-ins" className="space-y-3">
      <h2 className="text-base font-extrabold tracking-[-0.02em] text-task-text">All Walk-ins</h2>
      <input aria-label="Search walk-ins" className="field" maxLength={100} onChange={(event) => setText(event.target.value)} placeholder="Search name, mobile or client ID" type="search" value={text} />
      <FilterCard filters={filters} many={!!choices.data} options={choices.data ?? {}} />
      <div aria-label="Walk-in status" className="scroll-x no-scrollbar flex gap-2" role="group">
        {STATUSES.map((item) => (
          <button aria-pressed={status === item.value} className={cn(
            "min-h-9 shrink-0 rounded-full border px-3 text-[13px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none",
            status === item.value ? "border-task-text bg-task-text text-task-bg" : "border-task-border bg-task-bg text-task-text hover:border-gold/45",
          )} key={item.value} onClick={() => setStatus(item.value)} type="button">
            {item.label}{data ? <span className="ml-1.5 tabular-nums opacity-70">{data.counts[item.value].toLocaleString("en-IN")}</span> : null}
          </button>
        ))}
      </div>
      <ReadState error={list.error} hasData={!!data} label="Loading walk-ins" loading={list.loading && !data} onRetry={list.reload}>
        {data && !data.rows.length ? <EmptyState title={search ? "No walk-in matches this search" : "No walk-ins in this period"} /> : null}
        {data && data.rows.length ? (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-task-border text-xs font-semibold text-task-text-muted">
                  <tr>
                    {["Walk-in ID", "Client Name", "Mobile", "Branch", "Salesperson", "Status", "Date & Time"].map((title) => <th className="px-2 py-2 font-semibold" key={title} scope="col">{title}</th>)}
                    <th className="px-2 py-2 text-right font-semibold" scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-task-border">
                  {data.rows.map((row) => (
                    <tr key={row.interaction_code}>
                      <td className="whitespace-nowrap px-2 py-2 tabular-nums text-task-text-muted">{row.interaction_code}</td>
                      <td className="max-w-[14rem] px-2 py-2">
                        <AppLink href={crmCustomerPath(row.client_code)} navigate={navigate}>{row.client_name || row.client_code}</AppLink>
                        <span className="block truncate text-xs text-task-text-muted">{row.client_code}</span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 tabular-nums">{row.phone ? formatPhone(row.phone) : "—"}</td>
                      <td className="max-w-[10rem] truncate px-2 py-2 text-task-text-muted">{row.branch}</td>
                      <td className="max-w-[10rem] truncate px-2 py-2 text-task-text-muted">{row.salesperson}</td>
                      <td className="px-2 py-2"><StatusPills row={row} /></td>
                      <td className="whitespace-nowrap px-2 py-2 text-task-text-muted">{formatDateTime(row.occurred_at)}</td>
                      <td className="px-2 py-2 text-right">
                        <AppLink className="font-semibold" href={visit(row)} navigate={navigate}>Open</AppLink>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="space-y-2 md:hidden">
              {data.rows.map((row) => (
                <li key={row.interaction_code}>
                  <button className="flex w-full items-start gap-2 rounded-xl border border-task-border bg-task-bg p-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => navigate(visit(row))} type="button">
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-semibold text-task-text">{row.client_name || row.client_code}</span>
                        <span className="shrink-0 text-xs text-task-text-muted">{formatDateTime(row.occurred_at)}</span>
                      </span>
                      <span className="block truncate text-xs text-task-text-muted">{row.phone ? formatPhone(row.phone) : row.client_code} · {row.branch} · {row.salesperson}</span>
                      <StatusPills row={row} />
                    </span>
                    <ChevronRight aria-hidden className="mt-1 h-4 w-4 shrink-0 text-task-text-muted" />
                  </button>
                </li>
              ))}
            </ul>
            <Pager label="Walk-in pages" loading={list.loading} onPage={setPage} page={page} size={CRM_PAGE_SIZE} total={data.total} />
          </>
        ) : null}
      </ReadState>
    </section>
  );
}
