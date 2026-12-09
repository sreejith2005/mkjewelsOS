import { useEffect, useState } from "react";
import { loadHomeMyDay, type HomeMyDay } from "@jewelos/data/home/myDay";

/**
 * The signed-in person's own day for the Home card (migration 0522). A failure
 * leaves it null and Home falls back to the open-task list; `refreshSignal`
 * follows Home's realtime refresh so a completion shows at once.
 */
export function useMyDay(profileId: string | undefined, refreshSignal: number): HomeMyDay | null {
  const [state, setState] = useState<{ actor: string; day: HomeMyDay } | null>(null);
  useEffect(() => {
    if (!profileId) return;
    const controller = new AbortController();
    loadHomeMyDay(controller.signal)
      .then((day) => { if (!controller.signal.aborted && day) setState({ actor: profileId, day }); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [profileId, refreshSignal]);
  return state && state.actor === profileId ? state.day : null;
}
