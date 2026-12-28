import { useEffect, useState } from "react";
import { Phone } from "@/components/icons";
import {
  crmStoreWalkinPath, currentCrmStore, hasPermission, isMaskedPhone,
} from "@jewelos/core";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Button } from "@/components/ui";
import { formatDate } from "@/features/customers/format";
import { CrmPageHeader, EmptyState, Pager, Pill, Segmented } from "@/features/customers/crmUi";
import { CRM_PAGE_SIZE, loadCrmNotBought, loadCrmPurchaseShifted, type CrmNotBoughtFilters } from "./api";
import { LifecycleExtra, ReadState, useCrmWorkspace, useDebounced, useServerRead } from "./CrmShared";
import { VisitRows } from "./VisitRows";

/**
 * Purchase Shifted (owner brief 2026-12-07): visits where the client chose to
 * buy at another store, grouped by that store, with whether the client has
 * walked in there since. Registering the walk-in links it to this visit.
 */
export function CrmPurchaseShiftedView({ branchId, navigate, storePath }: {
  branchId: string | null; navigate: (to: string) => void;
  /** A destination store's list, in the CRM on screen. */
  storePath: (branchId: string | null) => string;
}) {
  const auth = useOptionalAuth();
  const canRegister = !!auth?.access && hasPermission(auth.access, "crm.walkin");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const q = useDebounced(text.trim());
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [branchId, from, to, q]);
  const read = useServerRead(() => loadCrmPurchaseShifted({ destination: branchId, ...(from ? { from } : {}), ...(to ? { to } : {}), ...(q ? { q } : {}) }, page), [branchId, from, to, q, page]);
  const data = read.data;
  const register = (row: { client_name: string | null; client_code?: string | null; phone: string | null; destination_branch_id: string; interaction_id: string }) => {
    // The walk-in box of the same CRM opens with the number, the store and the earlier visit.
    // A masked number (0557) cannot be looked up, so the box opens with the Client ID instead.
    const typed = row.phone && !isMaskedPhone(row.phone) ? row.phone : row.client_code ?? row.client_name;
    navigate(crmStoreWalkinPath(currentCrmStore(), typed, { branch: row.destination_branch_id, origin: row.interaction_id }));
  };
  return (
    <div>
      <CrmPageHeader title="Purchase shifted" meta={data ? `Visits from ${formatDate(data.from)}${data.to ? ` to ${formatDate(data.to)}` : ""}` : "Clients who will buy at another store"} />
      <div className="ds-card p-4 sm:p-5">
      {data && data.destinations.length ? (
        <nav aria-label="Destination stores" className="scroll-x no-scrollbar mb-3">
          <ul className="flex min-w-max gap-1.5">
            <li><Button className="min-h-11 md:min-h-9" onClick={() => navigate(storePath(null))} variant={branchId ? "secondary" : "primary"}>All stores</Button></li>
            {data.destinations.map((item) => (
              <li key={item.branch_id}><Button className="min-h-11 md:min-h-9" onClick={() => navigate(storePath(item.branch_id))} variant={branchId === item.branch_id ? "primary" : "secondary"}>{item.name} · {item.count}</Button></li>
            ))}
          </ul>
        </nav>
      ) : null}
      <div className="mb-3 grid grid-cols-2 items-end gap-2 sm:grid-cols-3">
        <input aria-label="Search name, number or code" className="field col-span-2 sm:col-span-1" onChange={(event) => setText(event.target.value)} placeholder="Search name, number or code" type="search" value={text} />
        <label className="block"><span className="label">From</span><input aria-label="From" className="field" onChange={(event) => setFrom(event.target.value)} type="date" value={from} /></label>
        <label className="block"><span className="label">To</span><input aria-label="To" className="field" min={from || undefined} onChange={(event) => setTo(event.target.value)} type="date" value={to} /></label>
      </div>
      <ReadState error={read.error} hasData={!!data} label="Loading" loading={read.loading} onRetry={read.reload}>
        {data && data.rows.length ? (
          <VisitRows empty="No shifted purchases" navigate={navigate} need={(row) => row.requirement || row.wanted} result={(row) => <>
            {row.visited_code ? <Pill tone="success">Came {row.visited_at ? formatDate(row.visited_at) : ""}</Pill>
              : row.queue_status === "pending" ? <Pill tone="warning">In today's queue</Pill>
              : <Pill tone="muted">Not yet</Pill>}
            {row.follow_up && !row.visited_code ? <Pill tone="gold">Follow-up {formatDate(row.follow_up.due_at)}{row.follow_up.assigned_to ? ` · ${row.follow_up.assigned_to}` : ""}</Pill> : null}
            {row.phone && !row.visited_code && !isMaskedPhone(row.phone) ? <a aria-label={`Call ${row.client_name || row.client_code}`} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-gold/40 bg-task-bg px-4 text-sm font-semibold text-task-text lg:hidden" href={`tel:+${row.phone.replace(/\D/g, "")}`}><Phone aria-hidden className="h-4 w-4" />Call</a> : null}
            {canRegister && !row.visited_code && row.queue_status !== "pending" ? <Button className="min-h-11 lg:min-h-9" onClick={() => register(row)} variant="secondary">Register walk-in</Button> : null}
          </>} rows={data.rows.map((row) => ({ ...row, branch: row.source_branch, status: null }))} store={(row) => <>{row.source_branch} → <span className="font-semibold">{row.destination_branch}</span></>} />
        ) : <EmptyState title="No shifted purchases">Nothing matches these choices.</EmptyState>}
        <Pager loading={read.loading} onPage={setPage} page={page} size={CRM_PAGE_SIZE} total={data?.total ?? 0} />
      </ReadState>
      </div>
    </div>
  );
}

/**
 * Not Bought (owner brief 2026-12-07): read-only. Visits that ended without a
 * purchase since the configured start date; a visit is converted once the
 * same client later buys in any store.
 */
export function CrmNotBoughtView({ navigate, statusLabel }: { navigate: (to: string) => void; statusLabel?: (status: string) => string | null }) {
  const workspace = useCrmWorkspace();
  const [status, setStatus] = useState<CrmNotBoughtFilters["status"]>("open");
  const [branch, setBranch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const q = useDebounced(text.trim());
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [status, branch, from, to, q]);
  const read = useServerRead(() => loadCrmNotBought({
    status, ...(q ? { q } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(branch ? { branches: [branch] } : {}),
  }, page), [status, branch, from, to, q, page]);
  const data = read.data;
  return (
    <div>
      <CrmPageHeader title="Not bought" meta={data ? `Visits since ${formatDate(data.from)} · ${data.counts.open_clients.toLocaleString("en-IN")} clients still open` : "Visits that ended without a purchase"} />
      <div className="ds-card p-4 sm:p-5">
      <div className="mb-3 grid grid-cols-2 items-end gap-2 lg:grid-cols-[auto_repeat(4,minmax(0,1fr))]">
        <Segmented className="col-span-2 lg:col-span-1" label="Lifecycle" onChange={setStatus} options={[
          { value: "open", label: "Open", count: data?.counts.open },
          { value: "converted", label: "Bought later", count: data?.counts.converted },
          { value: "all", label: "All", count: data?.counts.all },
        ]} value={status} />
        <input aria-label="Search name, number or code" className="field col-span-2 sm:col-span-1" onChange={(event) => setText(event.target.value)} placeholder="Search name, number or code" type="search" value={text} />
        <select aria-label="Store" className="field col-span-2 sm:col-span-1" onChange={(event) => setBranch(event.target.value)} value={branch}>
          <option value="">All stores</option>
          {(workspace.info?.branches ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <label className="block"><span className="label">From</span><input aria-label="From" className="field" onChange={(event) => setFrom(event.target.value)} type="date" value={from} /></label>
        <label className="block"><span className="label">To</span><input aria-label="To" className="field" min={from || undefined} onChange={(event) => setTo(event.target.value)} type="date" value={to} /></label>
      </div>
      <ReadState error={read.error} hasData={!!data} label="Loading" loading={read.loading} onRetry={read.reload}>
        <VisitRows empty="No Not Bought visits match." extra={(row) => <LifecycleExtra row={row} />} navigate={navigate} rows={data?.rows ?? []} statusLabel={statusLabel} />
        <Pager loading={read.loading} onPage={setPage} page={page} size={CRM_PAGE_SIZE} total={data?.total ?? 0} />
      </ReadState>
      </div>
    </div>
  );
}
