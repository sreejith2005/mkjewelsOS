/** Store Intelligence lives under the existing Sales Recording page id and path. */
export const SI_BASE = "/sales-recording";
export type SiView = "today" | "record" | "conversations" | "conversation" | "live" | "actions" | "team" | "sop" | "insights" | "devices" | "settings";
/** Developer Mode parts (sales_recording.<part>). The tab Team keeps the part it grew from, coaching. */
export const SI_TABS = ["today", "conversations", "live", "actions", "coaching", "sop", "insights", "devices", "settings"] as const;
export const partOf = (view: SiView) => (view === "team" ? "coaching" : view);
export const DETAIL_TABS = ["review", "transcript"] as const;
export type DetailTab = (typeof DETAIL_TABS)[number];
export const INSIGHT_VIEWS = ["sales", "coaching", "customers", "leadership", "rankings"] as const;
/** Reports: what clients want and buy. Team: how the people do. Nothing is in both. */
export const REPORT_VIEWS = ["sales", "customers", "leadership"] as const satisfies readonly (typeof INSIGHT_VIEWS)[number][];
export const TEAM_VIEWS = ["coaching", "rankings"] as const satisfies readonly (typeof INSIGHT_VIEWS)[number][];
export const isTeamView = (view: InsightView) => (TEAM_VIEWS as readonly InsightView[]).includes(view);
export type InsightView = (typeof INSIGHT_VIEWS)[number];

export type SiRoute = Readonly<{ view: SiView; sessionId?: string; tab: DetailTab; insight: InsightView }>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGES = ["record", "conversations", "live", "actions", "team", "sop", "insights", "devices", "settings"] as const satisfies readonly SiView[];

export function parseSiRoute(path: string, search: string): SiRoute {
  const params = new URLSearchParams(search);
  const [first, second] = (path.startsWith(SI_BASE) ? path.slice(SI_BASE.length).replace(/^\/+|\/+$/g, "") : "").split("/");
  const tab = DETAIL_TABS.find((value) => value === params.get("tab")) ?? "review";
  // Coaching was a page of its own, then one of Analytics with Rankings: those links open Team.
  const named = INSIGHT_VIEWS.find((value) => value === params.get("view")); const team = first === "coaching" || first === "team" || (first === "insights" && !!named && isTeamView(named));
  const insight = team ? (named && isTeamView(named) ? named : "coaching") : named && !isTeamView(named) ? named : "sales";
  if (first === "conversations" && second && UUID.test(second)) return { view: "conversation", sessionId: second, tab, insight };
  if (first === "live" && second && UUID.test(second)) return { view: "live", sessionId: second, tab, insight };
  return { view: team ? "team" : PAGES.find((value) => value === first) ?? "today", tab, insight };
}

export const siPath = {
  today: () => SI_BASE,
  record: () => `${SI_BASE}/record`,
  conversations: (query = "") => `${SI_BASE}/conversations${query}`,
  conversation: (id: string, tab?: DetailTab) => `${SI_BASE}/conversations/${id}${tab === "transcript" ? "?tab=transcript" : ""}`,
  /** One running chat (also the link in a live alert), or all of them. */
  live: (id?: string) => `${SI_BASE}/live${id ? `/${id}` : ""}`,
  actions: () => `${SI_BASE}/actions`,
  /** Analytics filters (siFiltersToQuery) ride along so a filtered view can be shared. */
  insights: (view: InsightView = "sales", filters: URLSearchParams | string = "") => { const query = String(filters); return `${SI_BASE}/${isTeamView(view) ? "team" : "insights"}?view=${view}${query ? `&${query}` : ""}`; },
  sop: () => `${SI_BASE}/sop`,
  devices: () => `${SI_BASE}/devices`,
  settings: () => `${SI_BASE}/settings`,
};

/** The chats in the list last looked at, so an open chat can step to the next one. Never stored. */
let listed: readonly string[] = [];
export const rememberChats = (ids: readonly string[]) => { listed = ids; };
export function chatNeighbours(id: string): Readonly<{ previous: string | null; next: string | null }> {
  const at = listed.indexOf(id);
  return at < 0 ? { previous: null, next: null } : { previous: listed[at - 1] ?? null, next: listed[at + 1] ?? null };
}
