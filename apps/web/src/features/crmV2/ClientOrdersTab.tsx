import { useEffect, useState } from "react";
import { fmsAssignedWorkPath } from "@jewelos/core";
import { loadCrmClientOrders, type CrmClientOrder, type CrmClientOrders } from "@jewelos/data/customers/crmV2";
import { Button } from "@/components/ui";
import { errorMessage, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorPanel, Pill, SkeletonRows } from "@/features/customers/crmUi";
import { formatDate } from "@/features/customers/format";
import { ImportedFields } from "@/features/fms/FmsImportedFields";

const OPEN = ["active", "overdue", "on_hold"];

/** The client's orders in FMS, found by their numbers (migration 0636): where each one is now, and what it is. */
export function ClientOrdersTab({ clientCode, navigate }: { clientCode: string; navigate: (to: string) => void }) {
  const [data, setData] = useState<CrmClientOrders | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    loadCrmClientOrders(clientCode).then((value) => { if (live) setData(value); }, (caught: unknown) => { if (live) setError(errorMessage(caught)); });
    return () => { live = false; };
  }, [clientCode, attempt]);
  const more = async () => {
    if (!data) return;
    setBusy(true); setError(null);
    try { const next = await loadCrmClientOrders(clientCode, data.rows.length); setData({ ...next, rows: [...data.rows, ...next.rows] }); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  if (!data) return error ? <ErrorPanel message={error} onRetry={() => setAttempt((value) => value + 1)} /> : <SkeletonRows label="Loading orders" rows={4} />;
  if (!data.rows.length) return <EmptyState title="No orders" />;
  return (
    <section className="space-y-3">
      <p className="text-sm text-task-text-muted">{data.total} {data.total === 1 ? "order" : "orders"}, {data.open} open</p>
      <ul className="space-y-3" data-testid="client-orders">{data.rows.map((order) => <OrderRow key={order.id} navigate={navigate} order={order} />)}</ul>
      {error ? <ErrorPanel message={error} /> : null}
      {data.rows.length < data.total ? <Button disabled={busy} onClick={() => void more()} type="button" variant="secondary">{busy ? "Loading…" : "Show more"}</Button> : null}
    </section>
  );
}

function OrderRow({ order, navigate }: { order: CrmClientOrder; navigate: (to: string) => void }) {
  const open = OPEN.includes(order.status);
  return (
    <li className="space-y-2 rounded-2xl border border-task-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-[15px] font-bold text-task-text"><span className="break-words">{order.title}</span><Pill tone={open ? "gold" : order.status === "completed" ? "success" : "muted"}>{open ? "Open" : titleCase(order.status)}</Pill></p>
          <p className="text-[13px] text-task-text-muted">{[order.workflow, order.branch, `Added ${formatDate(order.imported_at)}`, order.completed_at ? `Closed ${formatDate(order.completed_at)}` : null].filter(Boolean).join(" · ")}</p>
        </div>
        {order.can_open ? <Button className="min-h-10" onClick={() => navigate(fmsAssignedWorkPath({ kind: "stage", instanceId: order.id, instanceStageId: null }))} type="button" variant="secondary">View order</Button> : null}
      </div>
      {open && order.stage ? <p className="text-sm text-task-text"><span className="font-semibold">{order.stage}</span>{order.assignee ? ` · ${order.assignee}` : ""}{order.due_at ? <span className={cn(order.late && "font-semibold text-danger")}> · {order.late ? "Late since" : "Due"} {formatDate(order.due_at)}</span> : null}</p> : null}
      <ImportedFields fields={order.values} />
    </li>
  );
}
