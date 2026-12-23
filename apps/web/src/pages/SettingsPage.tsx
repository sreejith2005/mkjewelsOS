import { useEffect, useMemo } from "react";
import { ChevronRight } from "@/components/icons";
import { useAuth } from "@/auth/AuthContext";
import { useInterface } from "@/theme/InterfaceContext";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { lazyPage } from "@/lib/lazyPage";
import { cn } from "@/lib/utils";
import { Notice } from "@/components/ui";
import { SettingsView } from "@/features/settings/SettingsView";
import { resolveSettingsSection, SETTINGS_GROUPS, visibleSettingsSections, type SettingsSection, type SettingsSectionId } from "@/features/settings/settingsSections";
import { useFeatureOpen } from "@/lib/features";

// Sections with their own data load only when opened.
const ReportDiagnostics = lazyPage("settings-diagnostics", () => import("@/features/settings/ReportDiagnostics").then((module) => ({ default: module.ReportDiagnostics })));
const DailyChecklistManager = lazyPage("daily-checklist-manager", () => import("@/features/daily-checklists/DailyChecklistManager").then((module) => ({ default: module.DailyChecklistManager })));

/**
 * Settings as a workspace: a grouped section list and one section at a time (/settings/<section>).
 * Computers: the list beside the open section. Phones: the list first, then the section with Back.
 * Only the open section mounts, so nothing else is fetched.
 */
export function SettingsPage({ path, onNavigate }: Readonly<{ path: string; onNavigate: (path: string) => void }>) {
  const { access, profile } = useAuth();
  const focus = useInterface().applied === "focus";
  const phone = useMediaQuery("(max-width: 767px)");
  const featureOpen = useFeatureOpen();
  const context = useMemo(() => ({ access, role: profile?.user_role ?? null, focus, open: featureOpen }), [access, profile?.user_role, focus, featureOpen]);
  const sections = visibleSettingsSections(context);
  const resolved = resolveSettingsSection(path, typeof window === "undefined" ? "" : window.location.hash, context);
  const first = sections[0]?.id ?? "account";

  // /settings on a computer, and old #anchors, become the canonical section address (no extra history entry).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const target = resolved === null ? (phone ? null : first) : resolved === "denied" ? null : resolved;
    const wanted = target ? `/settings/${target}` : null;
    if (wanted && window.location.pathname !== wanted) window.history.replaceState(window.history.state, "", wanted);
  }, [first, phone, resolved]);

  const active: SettingsSectionId | null = resolved === "denied" ? null : resolved ?? (phone ? null : first);
  const activeSection = sections.find((section) => section.id === active) ?? null;
  const open = (section: SettingsSection) => onNavigate(section.path ?? `/settings/${section.id}`);

  const list = <nav aria-label="Settings sections" className="flex flex-col gap-4">
    {SETTINGS_GROUPS.map((group) => {
      const items = sections.filter((section) => section.group === group);
      if (!items.length) return null;
      return <div key={group}>
        <p className="mb-1 px-3 text-xs font-semibold text-task-text-muted">{group}</p>
        <ul className={cn(phone && "ds-card divide-y divide-task-border/70 overflow-hidden")}>
          {items.map((section) => <li key={section.id}>
            <button aria-current={section.id === active ? "page" : undefined} className={cn("flex min-h-11 w-full items-center gap-2 px-3 text-left text-[15px] transition-colors", phone ? "min-h-[3.25rem] px-4" : "rounded-xl", section.id === active ? "bg-tint-gold font-bold text-tint-gold-ink" : phone ? "font-semibold text-task-text hover:bg-task-muted" : "text-task-text-muted hover:bg-task-muted hover:text-task-text")} onClick={() => open(section)} type="button">
              <span className="min-w-0 flex-1 truncate">{section.label}</span>
              {phone ? <ChevronRight aria-hidden className="size-4 shrink-0" /> : null}
            </button>
          </li>)}
        </ul>
      </div>;
    })}
  </nav>;

  const content = active ? <section aria-labelledby="settings-section-title" className="min-w-0 flex-1">
    {phone ? <button className="-ml-2 mb-2 inline-flex min-h-11 items-center gap-1 px-2 text-sm font-semibold text-task-text-muted" onClick={() => onNavigate("/settings")} type="button"><ChevronRight aria-hidden className="size-4 rotate-180" />Settings</button> : null}
    <h2 className="mb-4 text-2xl font-extrabold tracking-[-0.02em]  text-task-text" id="settings-section-title">{activeSection?.label}</h2>
    {active === "diagnostics" ? <ReportDiagnostics />
      : active === "daily-checklists" ? <DailyChecklistManager />
      : <SettingsView section={active} />}
  </section> : null;

  return <div className="w-full" data-settings-page="">
    <h1 className="sr-only">Settings</h1>
    {resolved === "denied" ? <div className="mb-4"><Notice tone="task">That settings page is not available to you. Choose one of yours below.</Notice></div> : null}
    {phone ? (active ? content : list)
      : <div className="flex items-start gap-6"><aside className="ds-card sticky top-[calc(var(--app-header-height,4rem)+1rem)] max-h-[calc(100dvh-6.5rem)] w-64 shrink-0 overflow-y-auto overscroll-contain p-3">{list}</aside>{content}</div>}
  </div>;
}
