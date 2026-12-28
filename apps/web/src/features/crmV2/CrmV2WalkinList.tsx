import { useEffect, useState } from "react";
import { calmText } from "@jewelos/core/plainWords";
import { loadCrmAnalyticsOptions } from "@jewelos/data/customers/crmAnalytics";
import { cn } from "@/lib/utils";
import { CRM_PAGE_SIZE, loadCrmWalkinList, type CrmWalkinListRow, type CrmWalkinStatus } from "@/features/crm/api";
import { ReadState, useDebounced, useServerRead } from "@/features/crm/CrmShared";
import { VisitRows } from "@/features/crm/VisitRows";
import { EmptyState, Pager, Pill } from "@/features/customers/crmUi";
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
      {row.bought ? <Pill tone="success">Bought</Pill> : row.not_bought ? <Pill tone="danger">Not Bought</Pill> : <Pill tone="muted">{row.status ? calmText(row.status) : "No status"}</Pill>}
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
  return (
    <section aria-label="All walk-ins" className="ds-card space-y-3 p-4 sm:p-5">
      <h2 className="text-[1.0625rem] font-extrabold tracking-[-0.02em] text-task-text">All Walk-ins</h2>
      <input aria-label="Search walk-ins" className="field" maxLength={100} onChange={(event) => setText(event.target.value)} placeholder="Search name, mobile or client ID" type="search" value={text} />
      <FilterCard bare filters={filters} many={!!choices.data} options={choices.data ?? {}} />
      <div aria-label="Walk-in status" className="scroll-x no-scrollbar flex gap-2" role="group">
        {STATUSES.map((item) => (
          <button aria-pressed={status === item.value} className={cn(
            "min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold md:min-h-9 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none",
            status === item.value ? "bg-hero text-hero-text dark:bg-gold dark:text-on-gold" : "bg-task-bg text-task-text ring-1 ring-inset ring-task-border hover:bg-task-muted",
          )} key={item.value} onClick={() => setStatus(item.value)} type="button">
            {item.label}{data ? <span className="ml-1.5 tabular-nums opacity-70">{data.counts[item.value].toLocaleString("en-IN")}</span> : null}
          </button>
        ))}
      </div>
      <ReadState error={list.error} hasData={!!data} label="Loading walk-ins" loading={list.loading && !data} onRetry={list.reload}>
        {data && !data.rows.length ? <EmptyState title={search ? "No walk-in matches this search" : "No walk-ins in this period"} /> : null}
        {data && data.rows.length ? (
          <>
            <VisitRows empty="No walk-ins in this period" navigate={navigate} result={(row) => <StatusPills row={row} />} rows={data.rows} />
            <Pager label="Walk-in pages" loading={list.loading} onPage={setPage} page={page} size={CRM_PAGE_SIZE} total={data.total} />
          </>
        ) : null}
      </ReadState>
    </section>
  );
}
