import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { featureNode } from "@jewelos/core";
import { SectionMaintenanceNotice } from "@/components/SectionMaintenanceNotice";

/**
 * Developer Mode's parts (0607) for the screens: whether a part is open for the person signed in. App decides it once
 * (the part's switch, the parts above it and its section; people with developer_mode.manage keep everything open)
 * and every section asks here, so a tab or menu entry is never decided twice. The database refuses a server-checked
 * part's requests on its own; hiding a tab is only the screen's half.
 */
type FeatureOpen = (id: string) => boolean;

const FeatureContext = createContext<FeatureOpen>(() => true);

export function FeatureProvider({ open, children }: { open: FeatureOpen; children: ReactNode }) {
  return <FeatureContext.Provider value={open}>{children}</FeatureContext.Provider>;
}

export function useFeatureOpen(): FeatureOpen {
  return useContext(FeatureContext);
}

export function useFeature(id: string): boolean {
  return useContext(FeatureContext)(id);
}

/** The items whose part is open, in their order; `prefix` + item id is the part (e.g. "attendance." + "salary"). */
export function useOpenItems<T>(items: readonly T[], prefix: string, idOf: (item: T) => string): T[] {
  const open = useFeatureOpen();
  return useMemo(() => items.filter((item) => open(`${prefix}${idOf(item)}`)), [items, open, prefix, idOf]);
}

/**
 * Keeps a section on an open tab: when the tab on screen is switched off, the first open one replaces it. `choose`
 * should replace rather than add a step, so Back does not return to the closed tab.
 */
export function useOpenTab<T extends string>(current: T, openTabs: readonly T[], choose: (tab: T) => void): void {
  const first = openTabs[0];
  const closed = !openTabs.includes(current);
  useEffect(() => { if (closed && first !== undefined) choose(first); }, [closed, first, choose]);
}

/** What a closed part shows when no other tab of its section is open. */
export function PartUnavailable({ part }: { part: string }) {
  return <SectionMaintenanceNotice section={featureNode(part)?.label ?? "This page"} />;
}
