import { useEffect, useRef } from "react";
import { chatsInNeed, hasPermission } from "@jewelos/core";
import { fetchLiveNow } from "@jewelos/data/recordingLive";
import { ChartLine, ClipboardList, MessagesSquare, Mic, Settings, Smartphone, SquaresFour, type IconType } from "@/components/icons";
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
import { INSIGHT_VIEWS, parseSiRoute, siPath, type SiView } from "@/features/storeIntelligence/routes";
import { SettingsView } from "@/features/storeIntelligence/SettingsView";
import { TabBar } from "@/features/storeIntelligence/ui";
import { useLoad } from "@/features/storeIntelligence/useLoad";
import { PartUnavailable, useFeatureOpen } from "@/lib/features";

type TopTab = Exclude<SiView, "record" | "conversation" | "coaching">;
type Tab = Readonly<{ id: TopTab; label: string; short?: string; badge?: number; Icon: IconType; href: string }>;
const topOf = (view: SiView): TopTab => (view === "conversation" ? "conversations" : view === "record" ? "today" : view === "coaching" ? "insights" : view);

/**
 * Store Intelligence. Salespeople see Overview, their own chats and actions; managers also see Device tracking and Analytics;
 * Settings is for those who can configure or review. Hidden tabs are a convenience: the server authorizes every read.
 */
export function StoreIntelligencePage({ path, search, navigate }: { path: string; search: string; navigate: (path: string) => void }) {
  const { access } = useAuth();
  const route = parseSiRoute(path, search);
  const isReviewer = hasPermission(access, "recording.review") && ["super_admin", "admin", "manager"].includes(access?.effectiveRole ?? "");
  const canSettings = isReviewer || hasPermission(access, "recording.manage_rubric") || hasPermission(access, "developer_mode.manage");
  const featureOpen = useFeatureOpen();
  const canLive = isReviewer && hasPermission(access, "recording.coach") && featureOpen("sales_recording.live");
  // One question for the tab's number, Overview and Live. One chat asks by itself, more often.
  const live = useLoad(async () => (canLive ? fetchLiveNow() : null), [canLive], canLive ? 5000 : undefined); const need = chatsInNeed(live.data?.chats ?? []);
  const allTabs: Tab[] = [
    { id: "today", label: "Overview", Icon: SquaresFour, href: siPath.today() },
    { id: "conversations", label: "Customer chats", short: "Chats", Icon: MessagesSquare, href: siPath.conversations() },
    ...(canLive ? [{ id: "live" as const, label: "Live", ...(need ? { badge: need } : {}), Icon: Mic, href: siPath.live() }] : []),
    ...(isReviewer ? [{ id: "devices" as const, label: "Device tracking", short: "Devices", Icon: Smartphone, href: siPath.devices() }] : []),
    { id: "actions", label: "Action items", short: "Actions", Icon: ClipboardList, href: siPath.actions() },
    ...(isReviewer ? [{ id: "insights" as const, label: "Analytics", Icon: ChartLine, href: siPath.insights() }] : []),
    ...(canSettings ? [{ id: "settings" as const, label: "Settings", Icon: Settings, href: siPath.settings() }] : []),
  ];
  // Tabs switched off in Developer Mode leave the row; their screens open the first open tab.
  const tabs = allTabs.filter((tab) => featureOpen(`sales_recording.${tab.id}`));
  const known = allTabs.some((tab) => tab.id === topOf(route.view)) ? route.view : "today";
  const view: SiView = tabs.some((tab) => tab.id === topOf(known)) ? known : tabs[0]?.id ?? known;
  const current = topOf(view);
  // Coaching is a page of Analytics with its own switch.
  const views = INSIGHT_VIEWS.filter((item) => item !== "coaching" || featureOpen("sales_recording.coaching"));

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

  if (!tabs.length) return <PartUnavailable part={`sales_recording.${topOf(known)}`} />;
  return <div className="space-y-4 pb-10 text-task-text">
    {inFrame ? null : <TabBar current={current} items={tabs} label="Store Intelligence" onSelect={(id) => navigate(tabs.find((tab) => tab.id === id)?.href ?? siPath.today())} />}
    <div className="[&_h1]:outline-none" ref={main}>
      {view === "today" ? <HomeView {...(canLive ? { live } : {})} canRecordUi={hasPermission(access, "recording.capture")} navigate={navigate} />
        : view === "record" ? <RecordFlow navigate={navigate} />
        : view === "conversations" ? <ChatsView isReviewer={isReviewer} navigate={navigate} search={search} />
        : view === "conversation" && route.sessionId ? <ChatDetail key={route.sessionId} navigate={navigate} sessionId={route.sessionId} tab={route.tab} />
        : view === "live" ? route.sessionId ? <LiveChatView key={route.sessionId} navigate={navigate} sessionId={route.sessionId} /> : <LiveView live={live} navigate={navigate} />
        : view === "actions" ? <ActionsView isReviewer={isReviewer} navigate={navigate} />
        : view === "insights" ? <AnalyticsView navigate={navigate} search={search} view={views.includes(route.insight) ? route.insight : "sales"} views={views} />
        : view === "devices" ? <DevicesView navigate={navigate} />
        : <SettingsView navigate={navigate} />}
    </div>
  </div>;
}
