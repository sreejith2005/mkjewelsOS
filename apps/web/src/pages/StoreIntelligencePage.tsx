import { useEffect, useRef } from "react";
import { chatsInNeed, hasPermission } from "@jewelos/core";
import { fetchLiveNow, fetchSiMe } from "@jewelos/data/recordingLive";
import { ChartLine, ClipboardList, ListChecks, MessagesSquare, Mic, Settings, Smartphone, SquaresFour, Users, type IconType } from "@/components/icons";
import { useSectionTabs } from "@/components/shell/sectionChrome";
import { useAuth } from "@/auth/AuthContext";
import { ActionsView } from "@/features/storeIntelligence/ActionsView";
import { AnalyticsView } from "@/features/storeIntelligence/AnalyticsView";
import { ChatDetail } from "@/features/storeIntelligence/ChatDetail";
import { ChatsView } from "@/features/storeIntelligence/ChatsView";
import { DevicesView } from "@/features/storeIntelligence/DevicesView";
import { HomeView } from "@/features/storeIntelligence/HomeView";
import { LiveChatView, LiveView } from "@/features/storeIntelligence/LiveView";
import { RecordFlow } from "@/features/storeIntelligence/RecordFlow";
import { parseSiRoute, partOf, REPORT_VIEWS, siPath, TEAM_VIEWS, type SiView } from "@/features/storeIntelligence/routes";
import { SopView } from "@/features/storeIntelligence/SopView";
import { SettingsView } from "@/features/storeIntelligence/SettingsView";
import { TabBar } from "@/features/storeIntelligence/ui";
import { useLoad } from "@/features/storeIntelligence/useLoad";
import { PartUnavailable, useFeatureOpen } from "@/lib/features";

type TopTab = Exclude<SiView, "record" | "conversation">;
type Tab = Readonly<{ id: TopTab; label: string; short?: string; badge?: number; Icon: IconType; href: string }>;
const topOf = (view: SiView): TopTab => (view === "conversation" ? "conversations" : view === "record" ? "today" : view);

/**
 * Store Intelligence. Each tab answers one question and shows nothing that another tab shows: today (Overview), who needs me now (Live),
 * what was said (Chats), what to do next (Follow-ups), who needs training (Team), how a sale should go (SOP), what clients want and buy (Reports), are the phones
 * recording (Devices). Salespeople have their own performance, chats and follow-ups. Hidden tabs are a convenience: the server
 * authorizes every read.
 */
export function StoreIntelligencePage({ path, search, navigate }: { path: string; search: string; navigate: (path: string) => void }) {
  const { access } = useAuth();
  const route = parseSiRoute(path, search);
  // Leaders by role are known at once. Anybody else with the permission may be chosen in Users: the server says so.
  const may = hasPermission(access, "recording.review"); const byRole = ["super_admin", "admin", "manager"].includes(access?.effectiveRole ?? "");
  const me = useLoad(async () => (may ? fetchSiMe() : null), [may]);
  const isReviewer = may && (me.data?.reviewer ?? byRole);
  const canSettings = isReviewer || hasPermission(access, "recording.manage_rubric") || hasPermission(access, "developer_mode.manage");
  const featureOpen = useFeatureOpen();
  const canLive = isReviewer && hasPermission(access, "recording.coach") && featureOpen("sales_recording.live");
  // One question for the tab's number, Overview and Live. One chat asks by itself, more often.
  const live = useLoad(async () => (canLive ? fetchLiveNow() : null), [canLive], canLive ? 5000 : undefined); const need = chatsInNeed(live.data?.chats ?? []);
  const allTabs: Tab[] = [
    { id: "today", label: isReviewer ? "Overview" : "My performance", ...(isReviewer ? {} : { short: "Me" }), Icon: SquaresFour, href: siPath.today() },
    ...(canLive ? [{ id: "live" as const, label: "Live", ...(need ? { badge: need } : {}), Icon: Mic, href: siPath.live() }] : []),
    { id: "conversations", label: isReviewer ? "Chats" : "My chats", Icon: MessagesSquare, href: siPath.conversations() },
    { id: "actions", label: isReviewer ? "Follow-ups" : "My follow-ups", Icon: ClipboardList, href: siPath.actions() },
    ...(isReviewer ? [{ id: "team" as const, label: "Team", Icon: Users, href: siPath.insights("coaching") }] : []),
    { id: "sop", label: "SOP", Icon: ListChecks, href: siPath.sop() },
    ...(isReviewer ? [{ id: "insights" as const, label: "Reports", Icon: ChartLine, href: siPath.insights() },
      { id: "devices" as const, label: "Devices", Icon: Smartphone, href: siPath.devices() }] : []),
    ...(canSettings ? [{ id: "settings" as const, label: "Settings", Icon: Settings, href: siPath.settings() }] : []),
  ];
  // Tabs switched off in Developer Mode leave the row; their screens open the first open tab.
  const tabs = allTabs.filter((tab) => featureOpen(`sales_recording.${partOf(tab.id)}`));
  const known = allTabs.some((tab) => tab.id === topOf(route.view)) ? route.view : "today";
  const view: SiView = tabs.some((tab) => tab.id === topOf(known)) ? known : tabs[0]?.id ?? known;
  const current = topOf(view);

  const inFrame = useSectionTabs(tabs.map((tab) => ({ key: tab.id, label: tab.label, ...(tab.short ? { short: tab.short } : {}), ...(tab.badge ? { badge: tab.badge } : {}), Icon: tab.Icon, selected: tab.id === current, onSelect: () => navigate(tab.href) })));
  // Move focus to the new screen's heading so screen readers announce it.
  const main = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const frame = requestAnimationFrame(() => {
      const heading = main.current?.querySelector<HTMLElement>("h1");
      if (!heading) return;
      heading.setAttribute("tabindex", "-1"); heading.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [view, route.sessionId]);

  if (!tabs.length) return <PartUnavailable part={`sales_recording.${partOf(topOf(known))}`} />;
  return <div className="space-y-4 pb-10 text-task-text">
    {inFrame ? null : <TabBar current={current} items={tabs} label="Store Intelligence" onSelect={(id) => navigate(tabs.find((tab) => tab.id === id)?.href ?? siPath.today())} />}
    <div className="[&_h1]:outline-none" ref={main}>
      {view === "today" ? <HomeView {...(canLive ? { live } : {})} canRecordUi={hasPermission(access, "recording.capture")} isReviewer={isReviewer} navigate={navigate} />
        : view === "record" ? <RecordFlow navigate={navigate} />
        : view === "conversations" ? <ChatsView isReviewer={isReviewer} navigate={navigate} search={search} />
        : view === "conversation" && route.sessionId ? <ChatDetail key={route.sessionId} navigate={navigate} sessionId={route.sessionId} tab={route.tab} />
        : view === "live" ? route.sessionId ? <LiveChatView key={route.sessionId} navigate={navigate} sessionId={route.sessionId} /> : <LiveView live={live} me={me} navigate={navigate} />
        : view === "actions" ? <ActionsView isReviewer={isReviewer} navigate={navigate} />
        : view === "team" ? <AnalyticsView navigate={navigate} search={search} title="Team" view={route.insight} views={TEAM_VIEWS} />
        : view === "sop" ? <SopView navigate={navigate} />
        : view === "insights" ? <AnalyticsView navigate={navigate} search={search} title="Reports" view={route.insight} views={REPORT_VIEWS} />
        : view === "devices" ? <DevicesView navigate={navigate} />
        : <SettingsView navigate={navigate} />}
    </div>
  </div>;
}
