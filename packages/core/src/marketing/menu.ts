import type { PermissionKey } from "../permissions/catalog.ts";

export type MarketingPageId = "campaigns" | "calendar" | "todo" | "agencies" | "results" | "spend" | "settings";
type MarketingPage = Readonly<{ id: MarketingPageId; label: string; path: string; manage?: true; anyOf?: readonly PermissionKey[] }>;

/**
 * Marketing's pages (owner brief 2026-12-24): three for every day, and the rest under Manage. `anyOf` decides who is
 * offered a page; an address still opens for whoever the database lets read it.
 */
export const MARKETING_MENU_PAGES: readonly MarketingPage[] = [
  { id: "campaigns", label: "Campaigns", path: "/marketing/campaigns" },
  { id: "todo", label: "My work", path: "/marketing/todo" },
  { id: "calendar", label: "Calendar", path: "/marketing/calendar" },
  { id: "agencies", label: "Agencies", path: "/marketing/agencies", manage: true, anyOf: ["marketing.view_all", "marketing.manage", "marketing.finance"] },
  { id: "results", label: "Results", path: "/marketing/results", manage: true, anyOf: ["marketing.view_all", "marketing.manage", "marketing.finance"] },
  { id: "spend", label: "Spend", path: "/marketing/spend", manage: true, anyOf: ["marketing.view_all", "marketing.finance"] },
  { id: "settings", label: "Settings", path: "/marketing/settings", manage: true, anyOf: ["marketing.settings"] },
];
export type MarketingMenuEntry = Readonly<{ key: MarketingPageId | "manage"; label: string; path: string }>;
/** The pages a person is offered. */
export const marketingPagesFor = (may: (key: PermissionKey) => boolean, open: (id: MarketingPageId) => boolean): readonly MarketingPage[] =>
  MARKETING_MENU_PAGES.filter((page) => open(page.id) && (!page.anyOf || page.anyOf.some(may)));
/** The main menu: the everyday pages, then one Manage entry that opens the first page behind it. */
export function marketingMenu(may: (key: PermissionKey) => boolean, open: (id: MarketingPageId) => boolean): readonly MarketingMenuEntry[] {
  const pages = marketingPagesFor(may, open);
  const manage = pages.find((page) => page.manage);
  return [...pages.filter((page) => !page.manage).map((page) => ({ key: page.id, label: page.label, path: page.path })), ...(manage ? [{ key: "manage" as const, label: "Manage", path: manage.path }] : [])];
}
export const isManagePage = (id: MarketingPageId): boolean => MARKETING_MENU_PAGES.some((page) => page.id === id && page.manage);

/** Addresses of earlier versions, which alerts and bookmarks still use. */
const EARLIER: Readonly<Record<string, MarketingPageId>> = {
  activities: "campaigns", proposals: "campaigns", plan: "campaigns", influencers: "agencies", money: "spend", reports: "results", meetings: "todo",
};

/** The page and record of an address. The record can be a campaign or any work in it: the campaign opens with it. Null outside Marketing. */
export function marketingRoute(path: string): Readonly<{ page: MarketingPageId; id: string | null }> | null {
  const [section, name = "", id] = path.split("/").filter(Boolean);
  if (section !== "marketing") return null;
  const page = MARKETING_MENU_PAGES.find((item) => item.id === name)?.id ?? EARLIER[name] ?? "campaigns";
  return { page, id: page === "campaigns" && id && /^[0-9a-f-]{36}$/i.test(id) ? id : null };
}
export const marketingCampaignPath = (id: string): string => `/marketing/campaigns/${id}`;
