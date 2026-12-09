import { useEffect, useState } from "react";
import { loadHomeMyWork, type HomeMyWork, type HomeMyWorkRange } from "@jewelos/data/home/myDay";

/**
 * The signed-in person's own tasks and FMS work for Home's dark card, Overall
 * or Today, with the Tasks page's own numbers. A failure leaves it null and
 * Home falls back to its open-task list; `refreshSignal` follows Home's
 * realtime refresh so a completion shows at once.
 */
export function useMyWork(profileId: string | undefined, range: HomeMyWorkRange, refreshSignal: number): HomeMyWork | null {
  const [state, setState] = useState<{ key: string; work: HomeMyWork } | null>(null);
  const key = `${profileId}|${range}`;
  useEffect(() => {
    if (!profileId) return;
    const controller = new AbortController();
    loadHomeMyWork(range, controller.signal)
      .then((work) => { if (!controller.signal.aborted) setState({ key, work }); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [profileId, range, key, refreshSignal]);
  return state && state.key === key ? state.work : null;
}
