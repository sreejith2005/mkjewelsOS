import type { PermissionKey } from "../permissions/catalog.ts";

/** Marketing's pages, as the main menu lists them under Marketing (owner brief 2026-12-17). */
export type MarketingPageId = "overview" | "campaigns" | "todo" | "calendar" | "agencies" | "results" | "spend" | "settings";

/** The order of the pages in the menu. A page is shown with any one of its permissions; the database checks again. */
export const MARKETING_MENU_PAGES: readonly Readonly<{ id: MarketingPageId; label: string; path: string; anyOf?: readonly PermissionKey[] }>[] = [
  { id: "overview", label: "Overview", path: "/marketing" },
  { id: "campaigns", label: "Campaigns", path: "/marketing/campaigns" },
  { id: "todo", label: "To Do", path: "/marketing/todo" },
  { id: "calendar", label: "Calendar", path: "/marketing/calendar" },
  { id: "agencies", label: "Agencies", path: "/marketing/agencies" },
  { id: "results", label: "Results", path: "/marketing/results" },
  { id: "spend", label: "Spend", path: "/marketing/spend", anyOf: ["marketing.view_all", "marketing.finance"] },
  { id: "settings", label: "Settings", path: "/marketing/settings", anyOf: ["marketing.settings"] },
];

/** Addresses of the first version, which older alerts and bookmarks still use. */
const EARLIER: Readonly<Record<string, MarketingPageId>> = {
  activities: "campaigns", proposals: "campaigns", plan: "campaigns", influencers: "agencies", money: "spend", reports: "results", meetings: "todo", approvals: "overview", completion: "overview", escalations: "overview",
};

/** The page and record of an address. The record can be a campaign or any work in it: the campaign opens with it. Null outside Marketing. */
export function marketingRoute(path: string): Readonly<{ page: MarketingPageId; id: string | null }> | null {
  const [section, name = "", id] = path.split("/").filter(Boolean);
  if (section !== "marketing") return null;
  const page = name === "" ? "overview" : MARKETING_MENU_PAGES.find((item) => item.id === name)?.id ?? EARLIER[name] ?? "overview";
  return { page, id: page === "campaigns" && id && /^[0-9a-f-]{36}$/i.test(id) ? id : null };
}
export const marketingCampaignPath = (id: string): string => `/marketing/campaigns/${id}`;
