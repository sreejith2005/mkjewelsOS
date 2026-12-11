import { useEffect, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { crmV2ClientPath, crmV2SourceLabel } from "@jewelos/core";
import { loadCrmV2Clients, type CrmV2ClientRow } from "@jewelos/data/customers/crmV2";
import { Button } from "@/components/ui";
import { EmptyState, ErrorPanel } from "@/features/customers/crmUi";
import { formatDate } from "@/features/customers/format";
import { formatPhone, useServerRead } from "@/features/crm/CrmShared";
import { MainDatabaseNote } from "./MainDatabaseNote";

const PAGE = 50;

/**
 * CRM V2's own customers (migration 0539): only the store CRM V2 keeps, never the main client database. Newest
 * activity first; search by name, part of a number, or Client ID.
 */
export function CrmV2ClientList({ navigate }: { navigate: (to: string) => void }) {
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(typed.trim()); setShown(PAGE); }, 300);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const read = useServerRead(() => loadCrmV2Clients({ search, limit: shown }), [search, shown]);
  const rows = read.data?.rows ?? [];
  const total = read.data?.total ?? 0;
  const digits = search.replace(/\D/g, "");

  return (
    <section aria-labelledby="crm-v2-clients" className="mt-6" data-testid="crm-v2-client-list">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-task-text" id="crm-v2-clients">
            CRM V2 customers{read.data ? <span className="ml-1.5 font-normal text-task-text-muted">({total.toLocaleString("en-IN")})</span> : null}
          </h2>
          <p className="text-sm text-task-text-muted">Only customers captured in the app. The main client database is not shown here.</p>
        </div>
        <label className="relative block sm:w-72">
          <span className="sr-only">Search CRM V2 customers</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-task-text-muted" />
          <input className="field pl-9" onChange={(event) => setTyped(event.target.value)} placeholder="Name, number or Client ID" type="search" value={typed} />
        </label>
      </div>

      {read.error && !read.data ? <div className="mt-3"><ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /></div> : null}
      {!read.data && !read.error ? <p className="mt-3 text-sm text-task-text-muted">Loading…</p> : null}

      {read.data && !rows.length ? (
        <div className="mt-3 space-y-3">
          {search ? (
            <EmptyState title={`No CRM V2 customer matches “${search}”.`} />
          ) : (
            <EmptyState title="No CRM V2 customers yet.">
              They appear here when a walk-in form, a referral, a gift entry, or any form with a customer mobile number is submitted.
            </EmptyState>
          )}
          {digits.length >= 10 ? <MainDatabaseNote navigate={navigate} phone={digits} /> : null}
        </div>
      ) : null}

      {rows.length ? (
        <>
          <ul className="mt-3 divide-y divide-task-border overflow-hidden rounded-xl border border-task-border bg-task-bg" aria-label="CRM V2 customers">
            {rows.map((row) => <ClientRow key={row.client_code} navigate={navigate} row={row} />)}
          </ul>
          {total > rows.length ? (
            <div className="mt-3 flex items-center justify-between gap-2 text-sm text-task-text-muted">
              <span>Showing {rows.length.toLocaleString("en-IN")} of {total.toLocaleString("en-IN")}</span>
              <Button disabled={read.loading} onClick={() => setShown((count) => count + PAGE)} type="button" variant="secondary">
                {read.loading ? "Loading…" : "Show more"}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function ClientRow({ row, navigate }: { row: CrmV2ClientRow; navigate: (to: string) => void }) {
  const last = row.last_activity_at ? `Last activity ${formatDate(row.last_activity_at)}` : `Added ${formatDate(row.added_at)}`;
  return (
    <li>
      <button className="flex w-full min-h-14 items-center gap-3 px-3 py-2.5 text-left hover:bg-task-muted sm:px-4"
        onClick={() => navigate(crmV2ClientPath(row.client_code))} type="button">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="truncate font-semibold text-task-text">{row.name || "No name"}</span>
            <span className="text-xs text-task-text-muted">{row.client_code}</span>
          </span>
          <span className="mt-0.5 block text-xs text-task-text-muted">
            {[row.phone ? formatPhone(row.phone) : null, crmV2SourceLabel(row.first_source), row.branch ?? row.franchise, last].filter(Boolean).join(" · ")}
          </span>
        </span>
        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-task-text-muted" />
      </button>
    </li>
  );
}
