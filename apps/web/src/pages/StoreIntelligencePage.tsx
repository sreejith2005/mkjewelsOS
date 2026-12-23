import { useEffect, useRef } from "react";
import { hasPermission } from "@jewelos/core";
import { CalendarDays, ChartLine, MessagesSquare, Settings, Smartphone, Target, type IconType } from "@/components/icons";
import { useSectionTabs } from "@/components/shell/sectionChrome";
import { useAuth } from "@/auth/AuthContext";
import { CoachingView } from "@/features/storeIntelligence/CoachingView";
import { ConversationDetail } from "@/features/storeIntelligence/ConversationDetail";
import { ConversationsView } from "@/features/storeIntelligence/ConversationsView";
import { DevicesView } from "@/features/storeIntelligence/DevicesView";
import { InsightsView } from "@/features/storeIntelligence/InsightsView";
import { RecordFlow } from "@/features/storeIntelligence/RecordFlow";
import { parseSiRoute, siPath, type SiView } from "@/features/storeIntelligence/routes";
import { SettingsView } from "@/features/storeIntelligence/SettingsView";
import { TodayView } from "@/features/storeIntelligence/TodayView";
import { TabBar } from "@/features/storeIntelligence/ui";
import { PartUnavailable, useFeatureOpen } from "@/lib/features";

type TopTab = Exclude<SiView, "record" | "conversation">;
const SI_ICONS: Readonly<Record<TopTab, IconType>> = { today: CalendarDays, conversations: MessagesSquare, coaching: Target, insights: ChartLine, devices: Smartphone, settings: Settings };

/**
 * Store Intelligence. Salespeople see Today and Conversations; managers also see
 * Coaching, Insights and Devices; Settings is for those who can configure or
 * review. Hidden tabs are a convenience: every read is authorized by the server.
 */
export function StoreIntelligencePage({ path, search, navigate }: { path: string; search: string; navigate: (path: string) => void }) {
  const { access } = useAuth();
  const route = parseSiRoute(path, search);
  const role = access?.effectiveRole ?? "";
  const isReviewer = hasPermission(access, "recording.review") && ["super_admin", "admin", "manager"].includes(role);
  const canSettings = isReviewer || hasPermission(access, "recording.manage_rubric") || hasPermission(access, "developer_mode.manage");
  const canRecord = hasPermission(access, "recording.capture");
  const featureOpen = useFeatureOpen();
  const allTabs: { id: TopTab; label: string; short?: string; href: string }[] = [
    { id: "today", label: "Today", href: siPath.today() },
    { id: "conversations", label: "Conversations", short: "Talks", href: siPath.conversations() },
    ...(isReviewer ? [
      { id: "coaching" as const, label: "Coaching", href: siPath.coaching() },
      { id: "insights" as const, label: "Insights", href: siPath.insights() },
      { id: "devices" as const, label: "Devices", href: siPath.devices() },
    ] : []),
    ...(canSettings ? [{ id: "settings" as const, label: "Settings", href: siPath.settings() }] : []),
  ];
  // Tabs switched off in Developer Mode leave the row; their screens open the first open tab.
  const tabs = allTabs.filter((tab) => featureOpen(`sales_recording.${tab.id}`));
  const managerOnly = (["coaching", "insights", "devices"] as SiView[]).includes(route.view) && !isReviewer;
  const permitted: SiView = managerOnly || (route.view === "settings" && !canSettings) ? "today" : route.view;
  const topOf = (shown: SiView): TopTab => shown === "conversation" ? "conversations" : shown === "record" ? "today" : shown;
  const view: SiView = tabs.some((tab) => tab.id === topOf(permitted)) ? permitted : tabs[0]?.id ?? permitted;
  const current: TopTab = view === "conversation" ? "conversations" : view === "record" ? "today" : view;

  const inFrame = useSectionTabs(tabs.map((tab) => ({ key: tab.id, label: tab.label, Icon: SI_ICONS[tab.id], selected: tab.id === current, onSelect: () => navigate(tab.href) })));
  // Move focus to the new screen's heading so screen readers announce it.
  const main = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const frame = requestAnimationFrame(() => {
      const heading = main.current?.querySelector<HTMLElement>("h1");
      if (!heading) return;
      heading.setAttribute("tabindex", "-1"); heading.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [view, route.sessionId]);

  if (!tabs.length) return <PartUnavailable part={`sales_recording.${topOf(permitted)}`} />;
  return <div className="pb-10 text-task-text">
    <div className="space-y-4">
      {view !== "record" ? inFrame ? null : <div className="-mx-1">
        <TabBar current={current} items={tabs} label="Store Intelligence" onSelect={(id) => navigate(tabs.find((tab) => tab.id === id)!.href)} />
      </div> : <a className="inline-flex min-h-11 items-center text-sm font-semibold text-task-text-muted hover:text-task-text" href={siPath.today()} onClick={(event) => { event.preventDefault(); navigate(siPath.today()); }}>← Store Intelligence</a>}
      {managerOnly ? <p className="ds-card p-4 text-sm text-task-text-muted" role="status">That view is for managers. Showing Today instead.</p> : null}
      <div className="[&_h1]:outline-none" ref={main}>
        {view === "today" ? <TodayView canRecordUi={canRecord} navigate={navigate} />
          : view === "record" ? <RecordFlow navigate={navigate} />
          : view === "conversations" ? <ConversationsView isReviewer={isReviewer} navigate={navigate} search={search} />
          : view === "conversation" && route.sessionId ? <ConversationDetail key={route.sessionId} navigate={navigate} sessionId={route.sessionId} tab={route.tab} />
          : view === "coaching" ? <CoachingView navigate={navigate} range={route.range} />
          : view === "insights" ? <InsightsView navigate={navigate} search={search} view={route.insight} />
          : view === "devices" ? <DevicesView navigate={navigate} />
          : <SettingsView navigate={navigate} />}
      </div>
    </div>
  </div>;
}
