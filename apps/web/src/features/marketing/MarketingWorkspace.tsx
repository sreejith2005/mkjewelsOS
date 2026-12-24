import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MARKETING_MENU_PAGES, isManagePage, marketingPagesFor, marketingRoute, type Choice, type MarketingStart } from "@jewelos/core/marketing";
import { replaceUrl } from "@/lib/backStack";
import { PartUnavailable, useFeatureOpen } from "@/lib/features";
import { readMarketingStart, setUpMarketing } from "@jewelos/data/marketing/api";
import { hasPermission } from "@jewelos/core";
import { useAuth } from "@/auth/AuthContext";
import { Button } from "@/components/ui";
import { EmptyState, ErrorPanel, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { Agencies } from "./Agencies";
import { MarketingCalendar } from "./Calendar";
import { CampaignPage } from "./Campaign";
import { Campaigns } from "./Campaigns";
import { MarketProvider } from "./kit";
import { Results } from "./Results";
import { Settings } from "./Settings";
import { SpendPage } from "./Spend";
import { ToDo } from "./ToDo";

/** The Marketing section. Its pages are listed under Marketing in the main menu; every read and save is checked by the database. */
export function MarketingWorkspace({ path, search, navigate }: { path: string; search: string; navigate: (to: string) => void }) {
  // A page switched off in Developer Mode opens the first open page instead (0608).
  const featureOpen = useFeatureOpen();
  const askedPage = (marketingRoute(path) ?? { page: "campaigns" as const }).page;
  const firstOpenPath = MARKETING_MENU_PAGES.find((page) => featureOpen(`marketing.${page.id}`))?.path;
  const askedClosed = !featureOpen(`marketing.${askedPage}`);
  useEffect(() => {
    if (!askedClosed || !firstOpenPath) return;
    replaceUrl(firstOpenPath);
    navigate(firstOpenPath);
  }, [askedClosed, firstOpenPath, navigate]);
  const { access, profile } = useAuth();
  const [start, setStart] = useState<MarketingStart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stamp, setStamp] = useState(0);
  const request = useRef(0);
  const load = useCallback(async () => {
    const mine = ++request.current;
    try { const next = await readMarketingStart(); if (mine === request.current) { setStart(next); setError(null); } } catch (cause) { if (mine === request.current) setError(errorMessage(cause)); }
  }, []);
  useEffect(() => { void load(); }, [load, stamp]);
  const refresh = useCallback(() => setStamp((value) => value + 1), []);
  const names = useMemo(() => {
    const finder = (list: readonly Choice[] | undefined, none: string) => { const map = new Map(list?.map((item) => [item.id, item.name])); return (id: string | null) => id ? map.get(id) ?? "Not shown" : none; };
    return { agency: finder(start?.agencies, "No agency"), person: finder(start?.people, "Nobody yet"), store: finder(start?.branches, "All stores") };
  }, [start]);
  const market = useMemo(() => start && profile ? { start, tenantId: profile.tenant_id, search: new URLSearchParams(search), go: navigate, stamp, refresh, ...names } : null, [names, navigate, profile, refresh, search, stamp, start]);
  if (error && !start) return <ErrorPanel message={/could not find the function/i.test(error) ? "Marketing needs the latest database update (0610). Ask the person who runs JewelOS updates to apply it." : error} onRetry={() => void load()} />;
  if (!market || !start) return <SkeletonRows label="Loading Marketing" rows={6} />;
  const route = marketingRoute(path) ?? { page: "campaigns", id: null };
  const manage = marketingPagesFor((key) => !!access && hasPermission(access, key), (id) => featureOpen(`marketing.${id}`)).filter((page) => page.manage);
  if (askedClosed) return <PartUnavailable part={`marketing.${askedPage}`} />;
  if (!start.kinds.length) return <EmptyState action={start.can.settings ? <Button onClick={() => { setUpMarketing().then(refresh).catch((cause: unknown) => setError(errorMessage(cause))); }}>Set up Marketing</Button> : null} title="Marketing is not set up yet" />;
  return (
    <MarketProvider value={market}>
      {isManagePage(route.page) && manage.length > 1 ? <Segmented className="mb-4" label="Manage" onChange={(id) => { const page = manage.find((item) => item.id === id); if (page) navigate(page.path); }} options={manage.map((page) => ({ value: page.id, label: page.label }))} value={route.page} /> : null}
      {route.page === "campaigns" ? route.id ? <CampaignPage id={route.id} key={route.id} /> : <Campaigns />
        : route.page === "todo" ? <ToDo /> : route.page === "calendar" ? <MarketingCalendar /> : route.page === "agencies" ? <Agencies /> : route.page === "results" ? <Results />
        : route.page === "spend" ? start.sees_money ? <SpendPage /> : <EmptyState title="You cannot see amounts" /> : route.page === "settings" ? start.can.settings ? <Settings /> : <EmptyState title="You cannot open Settings" /> : null}
    </MarketProvider>
  );
}
