import { useEffect, useState } from "react";
import { loadSidebarOrder, saveSidebarOrder } from "@jewelos/data/settings/sidebarOrder";

export type SidebarOrder = Readonly<{
  order: readonly string[] | null | undefined;
  retry?: () => void;
  save: (order: readonly string[]) => Promise<void>;
}>;

export function useSidebarOrder(profileId: string, enabled: boolean): SidebarOrder {
  const [snapshot, setSnapshot] = useState<{ profileId: string; order: readonly string[] | null }>();
  const current = snapshot?.profileId === profileId ? snapshot : undefined;

  useEffect(() => {
    if (!enabled || current) return;
    const request = new AbortController();
    void loadSidebarOrder(profileId, request.signal).then(
      (order) => { if (!request.signal.aborted) setSnapshot({ profileId, order }); },
      () => { if (!request.signal.aborted) setSnapshot({ profileId, order: null }); },
    );
    return () => request.abort();
  }, [profileId, enabled, current]);

  return {
    order: current?.order,
    retry: () => setSnapshot(undefined),
    save: async (order) => {
      const saved = await saveSidebarOrder(order);
      setSnapshot({ profileId, order: saved });
    },
  };
}
