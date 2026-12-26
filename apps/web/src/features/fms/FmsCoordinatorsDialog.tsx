import { useEffect, useState } from "react";
import type { FlowCoordinators, PcAssignment } from "@jewelos/core/processCoordinators";
import { fetchFlowCoordinators, saveFlowCoordinators } from "@jewelos/data/users/processCoordinators";
import { Button, Modal, Notice } from "@/components/ui";
import { CoordinatorTicks, sameAssignments } from "@/features/users/CoordinatorTicks";

const chosen = (data: FlowCoordinators): PcAssignment[] => data.coordinators.flatMap((c) => (c.responsibility ? [{ id: c.id, responsibility: c.responsibility, backup_rank: c.backup_rank }] : []));

/**
 * Which Process Coordinators follow up one workflow (migration 0640), opened from the workflow's card and from the
 * builder. The same setting as Users > Process Coordinators > FMS workflows; it applies to every version and to runs
 * already going, at once, without publishing.
 */
export function FmsCoordinatorsDialog({ familyId, workflowName, onClose }: Readonly<{ familyId: string; workflowName: string; onClose: () => void }>) {
  const [data, setData] = useState<FlowCoordinators | null>(null);
  const [value, setValue] = useState<PcAssignment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetchFlowCoordinators(familyId, controller.signal)
      .then((next) => { if (!controller.signal.aborted) { setData(next); setValue(chosen(next)); setError(null); } })
      .catch((caught: unknown) => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Could not load Process Coordinators"); });
    return () => controller.abort();
  }, [familyId, attempt]);
  const save = async () => {
    setBusy(true); setError(null);
    try { await saveFlowCoordinators(familyId, value); onClose(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Could not save"); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} title={`Process Coordinators: ${workflowName}`} wide>
      <div className="space-y-4">
        {error ? <Notice tone="danger">{error}{data ? null : <> <button className="font-semibold underline" onClick={() => setAttempt((n) => n + 1)} type="button">Try again</button></>}</Notice> : null}
        {!data ? error ? null : <div aria-label="Loading Process Coordinators" className="skeleton h-32 rounded-xl" role="status" />
          : data.coordinators.length ? <CoordinatorTicks disabled={!data.canManage || busy} items={data.coordinators.map((c) => ({ id: c.id, name: c.name, hint: [c.branch_name, c.available_now ? "Available" : "Away"].filter(Boolean).join(" · ") }))} label="Process Coordinators" onChange={setValue} value={value} />
            : <Notice>No active employee has the Process Coordinator designation.</Notice>}
        {data && value.length === 0 ? <p className="text-sm text-soft-grey">None chosen: each step goes to the coordinator of the doer's department.</p> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} type="button" variant="ghost">{data?.canManage ? "Cancel" : "Close"}</Button>
          {data?.canManage ? <Button disabled={busy || sameAssignments(value, chosen(data))} onClick={() => void save()} type="button">{busy ? "Saving…" : "Save"}</Button> : null}
        </div>
      </div>
    </Modal>
  );
}
