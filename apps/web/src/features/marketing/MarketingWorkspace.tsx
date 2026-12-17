import { useCallback, useEffect, useMemo, useState } from "react";
import { PanelLeft } from "lucide-react";
import { marketingRead } from "@jewelos/data/marketing/api";
import { useAuth } from "@/auth/AuthContext";
import { Drawer, EmptyState, ErrorPanel, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ActivityPage, ProposalPage, Tracker } from "./Activities";
import { MarketingCalendar } from "./Calendar";
import { CampaignPage, Campaigns } from "./Campaigns";
import { MarketProvider, type Boot } from "./kit";
import { Overview } from "./Overview";
import { Agencies, Approvals, Escalations, Influencers, Meetings, Money, Planner, Reports, ReportsList } from "./Records";
import { Settings } from "./Settings";

/** The section's pages in four groups. Hiding a page is a convenience: every function behind it checks the person again. */
const PAGES: readonly (readonly [group: string, pages: readonly (readonly [id: string, title: string, show?: (boot: Boot) => boolean])[]])[] = [
  ["Plan", [["", "Marketing Overview"], ["plan", "Annual Marketing Plan", (boot) => boot.sees_all || boot.can.manage], ["campaigns", "Campaigns"], ["activities", "Activity Tracker"], ["calendar", "Marketing Calendar"]]],
  ["Partners", [["agencies", "Agencies"], ["influencers", "Influencers"]]],
  ["Control", [["approvals", "Approvals"], ["completion", "Completion Reports"], ["money", "Budget & Payments", (boot) => boot.sees_money], ["escalations", "Escalations"]]],
  ["Results", [["reports", "Performance Reports"], ["meetings", "Meetings & MOM"], ["settings", "Marketing Settings", (boot) => boot.can.settings]]],
];
const NONE = new Map<string, string>();

export function MarketingWorkspace({ path, search, navigate }: { path: string; search: string; navigate: (to: string) => void }) {
  const { profile } = useAuth();
  const [boot, setBoot] = useState<Boot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stamp, setStamp] = useState(0);
  const [menu, setMenu] = useState(false);
  const load = useCallback(async () => { try { setBoot(await marketingRead<Boot, "marketing_bootstrap">("marketing_bootstrap", {} as Record<PropertyKey, never>)); setError(null); } catch (cause) { setError(errorMessage(cause)); } }, []);
  useEffect(() => { void load(); }, [load, stamp]);
  const names = useMemo(() => boot ? new Map<string, string>([boot.lookups, boot.workstreams, boot.types, boot.agencies, boot.kpis, boot.branches, boot.people, boot.campaigns].flatMap((list) => list.map((item) => [item.id, item.name] as const))) : NONE, [boot]);
  const name = useCallback((id: unknown) => id ? names.get(String(id)) ?? "Not shown" : "—", [names]);
  const refresh = useCallback(() => setStamp((value) => value + 1), []);
  const [page = "", id] = path.replace(/^\/marketing\/?/, "").split("/").filter(Boolean);
  const market = useMemo(() => boot && profile ? { boot, tenantId: profile.tenant_id, search: new URLSearchParams(search), path, go: navigate, name, stamp, refresh } : null, [boot, name, navigate, path, profile, refresh, search, stamp]);
  if (error && !boot) return <ErrorPanel message={/could not find the function/i.test(error) ? "Marketing needs the latest database update (0573 to 0576). Ask the person who runs JewelOS updates to apply it." : error} onRetry={() => void load()} />;
  if (!market || !boot) return <SkeletonRows label="Loading Marketing" rows={6} />;
  const groups = PAGES.map(([group, pages]) => [group, pages.filter(([, , show]) => !show || show(boot))] as const);
  const current = page === "proposals" ? "activities" : page;
  const title = groups.flatMap(([, pages]) => pages).find(([key]) => key === current)?.[1] ?? "Marketing";
  const nav = <nav aria-label="Marketing">{groups.map(([group, pages]) => <div className="mb-3" key={group}><p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-soft-grey">{group}</p><ul>{pages.map(([key, text]) => { const active = key === current; const href = `/marketing${key ? `/${key}` : ""}`; return <li key={key}><a aria-current={active ? "page" : undefined} className={cn("flex min-h-10 items-center justify-between rounded-xl px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold", active ? "bg-gold/25 text-task-text ring-1 ring-inset ring-gold/50" : "text-task-text-muted hover:bg-task-muted hover:text-task-text")} href={href} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return; event.preventDefault(); setMenu(false); navigate(href); }}>{text}{key === "approvals" && boot.waiting.approvals ? <span className="rounded-full bg-gold px-1.5 text-xs text-on-gold">{boot.waiting.approvals}</span> : null}</a></li>; })}</ul></div>)}</nav>;
  const pageKey = `${page}/${id ?? ""}`;
  return (
    <MarketProvider value={market}>
      <div className="md:grid md:grid-cols-[13.5rem_minmax(0,1fr)] md:items-start md:gap-6">
        <aside className="sticky top-[4.75rem] hidden max-h-[calc(100vh_-_5.5rem)] overflow-y-auto overscroll-contain rounded-2xl border border-task-border bg-task-bg p-2 pt-3 shadow-card md:block">{nav}</aside>
        <button aria-haspopup="dialog" className="mb-4 flex min-h-12 w-full items-center gap-2.5 rounded-xl border border-task-border bg-task-bg px-3.5 text-left text-sm shadow-card md:hidden" onClick={() => setMenu(true)} type="button"><PanelLeft aria-hidden className="size-5 shrink-0 text-gold-secondary" /><span className="font-semibold">Marketing</span><span className="min-w-0 flex-1 truncate text-right text-task-text-muted">{title}</span></button>
        {menu ? <Drawer onClose={() => setMenu(false)} side="left" title="Marketing">{nav}</Drawer> : null}
        <div className="min-w-0" key={pageKey}>
          {page === "" ? <Overview /> : page === "plan" ? <Planner /> : page === "campaigns" ? id ? <CampaignPage id={id} /> : <Campaigns /> : page === "activities" ? id ? <ActivityPage id={id} /> : <Tracker /> : page === "proposals" && id ? <ProposalPage id={id} />
            : page === "calendar" ? <MarketingCalendar /> : page === "agencies" ? <Agencies /> : page === "influencers" ? <Influencers /> : page === "approvals" ? <Approvals /> : page === "completion" ? <ReportsList /> : page === "money" ? <Money /> : page === "escalations" ? <Escalations /> : page === "reports" ? <Reports /> : page === "meetings" ? <Meetings /> : page === "settings" ? <Settings />
            : <EmptyState title="This page does not exist" />}
        </div>
      </div>
    </MarketProvider>
  );
}
