import type { ReactNode } from "react";
import { FmsWorkContext } from "./FmsWorkContext";

/**
 * Every employee execution surface shows the same persisted context with the work (owner 2026-12-25): the work and what
 * happened before are on the screen together, so nothing has to be read first and remembered. The work appears once the
 * earlier details are read, as before.
 */
export function FmsContextFirst({ instanceId, instanceStageId, children, reviewRequired = true, onRecordName }: {
  instanceId: string; instanceStageId: string; children: ReactNode; reviewRequired?: boolean; onRecordName?: ((name: string | null) => void) | undefined;
}) {
  // Someone looking at another person's step reads it from the top; their view has no work of its own to stand beside.
  if (!reviewRequired) return <><FmsWorkContext instanceId={instanceId} instanceStageId={instanceStageId} onRecordName={onRecordName} />{children}</>;
  return <FmsWorkContext instanceId={instanceId} instanceStageId={instanceStageId} onRecordName={onRecordName}>{children}</FmsWorkContext>;
}
