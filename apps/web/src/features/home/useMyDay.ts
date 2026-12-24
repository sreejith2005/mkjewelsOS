import { useCallback, useEffect, useState } from "react";
import { loadHomeMyWork, type HomeMyWork, type HomeMyWorkRange } from "@jewelos/data/home/myDay";

export type MyWork = Readonly<{
  /** Null until the first answer for this person and range; after that the last confirmed figures. */
  work: HomeMyWork | null;
  /** The last read failed: `work`, when there is one, is from before. */
  failed: boolean;
  retry: () => void;
}>;

/**
 * The signed-in person's own tasks and FMS work for Home's dark card, Overall or Today
 * (get_home_my_work). While it loads, or when it fails, Home says so: it never fills the
 * gap with a count of its short task preview. `refreshSignal` follows Home's realtime
 * refresh so a completion shows at once.
 */
export function useMyWork(profileId: string | undefined, range: HomeMyWorkRange, refreshSignal: number): MyWork {
  const [state, setState] = useState<{ key: string; work: HomeMyWork | null; failed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${profileId}|${range}`;
  useEffect(() => {
    if (!profileId) return;
    const controller = new AbortController();
    loadHomeMyWork(range, controller.signal)
      .then((work) => { if (!controller.signal.aborted) setState({ key, work, failed: false }); })
      .catch(() => { if (!controller.signal.aborted) setState((current) => ({ key, work: current?.key === key ? current.work : null, failed: true })); });
    return () => controller.abort();
  }, [profileId, range, key, refreshSignal, attempt]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const current = state && state.key === key ? state : null;
  return { work: current?.work ?? null, failed: current?.failed ?? false, retry };
}
