import { useEffect, useReducer, useState } from "react";
import { loadSidebarOrder, saveSidebarOrder } from "@jewelos/data/settings/sidebarOrder";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";

export type SidebarOrder = Readonly<{
  order: readonly string[] | null | undefined;
  retry?: () => void;
  save?: ((order: readonly string[], expected: readonly string[]) => Promise<void>) | undefined;
}>;

export function useSidebarOrder(profileId: string, tenantId: string, enabled: boolean, canManage: boolean): SidebarOrder {
  const [snapshot, setSnapshot] = useState<{ identity: string; order: readonly string[] | null }>();
  const [generation, refresh] = useReducer((current: number) => current + 1, 0);
  const identity = profileId + "/" + tenantId;
  useTenantRealtimeRefresh({ tenantId: enabled ? tenantId : null, topics: ["settings"], refresh });

  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    void loadSidebarOrder(request.signal).then(
      (order) => { if (!request.signal.aborted) setSnapshot({ identity, order }); },
      () => {
        if (!request.signal.aborted) {
          setSnapshot((current) => current?.identity === identity ? current : { identity, order: null });
        }
      },
    );
    return () => request.abort();
  }, [enabled, identity, generation]);

  return {
    order: snapshot?.identity === identity ? snapshot.order : undefined,
    retry: refresh,
    save: canManage ? async (order, expected) => {
      await saveSidebarOrder(order, expected);
      refresh();
    } : undefined,
  };
}
