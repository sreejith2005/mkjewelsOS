import type { PageId } from "./roleMenu";

/**
 * Business-function groups for the desktop sidebar and the section switcher
 * (enterprise shell, 2026-12-08). Grouping is presentation only: which items a
 * person sees still comes from getAccessibleMenu (permissions and section
 * availability), and a group with nothing in it is not shown.
 */
export type NavigationGroupId = "main" | "work" | "customers" | "team" | "insights" | "admin" | "help";

export const NAVIGATION_GROUPS: readonly Readonly<{ id: NavigationGroupId; label: string; pages: readonly PageId[] }>[] = [
  { id: "main", label: "Main", pages: ["home", "dashboard", "ask_kiara"] },
  { id: "work", label: "Work", pages: ["checklist_tasks", "task_templates", "fms_builder", "forms_library"] },
  { id: "customers", label: "Customers", pages: ["crm", "calls", "sales_recording", "marketing"] },
  { id: "team", label: "Team", pages: ["attendance", "users", "availability"] },
  { id: "insights", label: "Insights", pages: ["reports"] },
  { id: "admin", label: "Administration", pages: ["dropdown_master", "settings"] },
  // Last in the menu (owner 2026-12-24).
  { id: "help", label: "Help", pages: ["training"] },
];

/** Pages reached from the shell's own controls (the bell), never listed in the sidebar. */
const OUTSIDE_SIDEBAR: ReadonlySet<PageId> = new Set(["notifications"]);

export type NavigationGroup<T> = Readonly<{ id: NavigationGroupId; label: string; items: readonly T[] }>;

/**
 * Splits accessible menu items into groups, keeping each group's order. A page
 * that no group names (a section added later) is kept, in Main, so nothing a
 * person may open can disappear from the menu.
 */
export function groupNavigation<T extends Readonly<{ id: PageId }>>(items: readonly T[]): readonly NavigationGroup<T>[] {
  const listed = new Set<PageId>(NAVIGATION_GROUPS.flatMap((group) => group.pages));
  // One section can have more than one entry (CRM and CRM V2); they stay together, in the order given.
  const byId = new Map<PageId, T[]>();
  for (const item of items) byId.set(item.id, [...(byId.get(item.id) ?? []), item]);
  const unlisted = items.filter((item) => !listed.has(item.id) && !OUTSIDE_SIDEBAR.has(item.id));
  return NAVIGATION_GROUPS.flatMap((group) => {
    const grouped = group.pages.flatMap((id) => OUTSIDE_SIDEBAR.has(id) ? [] : byId.get(id) ?? []);
    const groupItems = group.id === "main" ? [...grouped, ...unlisted] : grouped;
    return groupItems.length ? [{ id: group.id, label: group.label, items: groupItems }] : [];
  });
}

/** The group a page belongs to, for the breadcrumb; null when it has none. */
export function navigationGroupLabel(page: PageId): string | null {
  return NAVIGATION_GROUPS.find((group) => group.pages.includes(page))?.label ?? null;
}

/** Case- and spacing-insensitive match on a section's label or description, for the section switcher. */
export function matchesNavigationQuery(query: string, label: string, description?: string | null): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const text = `${label} ${description ?? ""}`.toLowerCase();
  return terms.every((term) => text.includes(term));
}

type SidebarItem = Readonly<{ id: PageId; navKey?: string }>;

export function sidebarItemKey(item: SidebarItem): string {
  return item.navKey ?? item.id;
}

/** Apply personal ordering to the existing accessible menu, keeping new entries visible. */
export function orderSidebarItems<T extends SidebarItem>(items: readonly T[], order: readonly string[]): readonly T[] {
  const rank = (item: T) => {
    // An entry the saved order does not know stays with its section (Publish update, below Settings).
    const own = order.indexOf(sidebarItemKey(item));
    const index = own < 0 ? order.indexOf(item.id) : own;
    return index < 0 ? order.length : index;
  };
  return [...items].sort((first, second) => rank(first) - rank(second));
}
