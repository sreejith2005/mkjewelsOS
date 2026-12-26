import { useCallback, useEffect, useState } from "react";
import { describeDue, fmsAssignedWorkPath } from "@jewelos/core";
import { loadFmsHandedOver, type FmsHandedOverRecord } from "@jewelos/data/fms/handedOver";
import { Button, Field } from "@/components/ui";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { cn } from "@/lib/utils";
import { FmsReadState } from "./FmsTaskGroups";
import { useFmsRead } from "./useFmsRead";

const TOPICS = ["tasks", "fms", "forms", "organization"] as const;
const pathFor = (record: FmsHandedOverRecord) => fmsAssignedWorkPath(record.formTemplateId
  ? { kind: "stage_form", instanceId: record.instanceId, instanceStageId: record.instanceStageId, formTemplateId: record.formTemplateId }
  : { kind: "stage", instanceId: record.instanceId, instanceStageId: record.instanceStageId });

export function FmsHandedOver({ actorId, tenantId, onNavigate }: { actorId: string; tenantId: string; onNavigate: (path: string) => void }) {
  const [search, setSearch] = useState(""); const [query, setQuery] = useState(""); const [offset, setOffset] = useState(0);
  const [epoch, setEpoch] = useState(0);
  useEffect(() => { const timer = window.setTimeout(() => setQuery(search.trim()), 250); return () => window.clearTimeout(timer); }, [search]);
  useTenantRealtimeRefresh({ tenantId, topics: TOPICS, refresh: useCallback(() => setEpoch(value => value + 1), []) });
  const result = useFmsRead(true, `${actorId}|${query}|${offset}`, () => loadFmsHandedOver(query, offset), epoch);
  const data = result.data;
  // Completing the last record of a later page must not leave an empty page behind.
  useEffect(() => { if (data && offset > 0 && offset >= data.total) setOffset(Math.max(0, Math.floor((data.total - 1) / 50) * 50)); }, [data, offset]);
  return <div className="space-y-3 text-task-text">
    <Field label="Search handed over work"><input type="search" className="task-field" maxLength={200} placeholder="Search name, workflow or employee" value={search} onChange={event => { setSearch(event.target.value); setOffset(0); }} /></Field>
    <FmsReadState {...result} />
    {data && !data.records.length ? <p className="rounded-2xl border border-task-border px-5 py-12 text-center text-sm text-task-text-muted">{query ? "No handed over work matches this search." : "Nothing you handed over is still open."}</p> : null}
    {data?.records.length ? <ul aria-label="Handed over work" className="space-y-2">{data.records.map(record => <li key={record.instanceStageId} className={cn("flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center", record.overdue ? "border-danger" : "border-task-border")}>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-task-text-muted">{record.workflowName} · {record.stageName}</p>
        <p className="break-words font-semibold">{record.name}</p>
        <p className="text-sm text-task-text-muted">With {record.assignees.join(", ")}</p>
        <p className={cn("text-sm", record.overdue ? "text-danger" : "text-task-text-muted")}>{describeDue(record.dueAt ?? undefined, undefined, { completed: false }).label}</p>
      </div>
      <Button className="min-h-11" variant={record.canFill ? "primary" : "secondary"} onClick={() => onNavigate(pathFor(record))}>{record.canFill ? "Fill for them" : "View"}</Button>
    </li>)}</ul> : null}
    {data && data.total > 50 ? <nav aria-label="Handed over pages" className="flex items-center justify-center gap-3"><Button variant="secondary" disabled={result.loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Previous</Button><span className="text-xs">{offset + 1} - {Math.min(offset + 50, data.total)} of {data.total}</span><Button variant="secondary" disabled={result.loading || offset + 50 >= data.total} onClick={() => setOffset(offset + 50)}>Next</Button></nav> : null}
  </div>;
}
