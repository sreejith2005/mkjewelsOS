import { CheckCircle2, ChevronRight, TriangleAlert, Users } from "lucide-react";
import { Fragment, Suspense, useEffect, useState, type ReactNode } from "react";
import { FMS_TASKS_BOARD_BASE, taskListPath } from "@jewelos/core";
import { useAuth } from "@/auth/AuthContext";
import { cn } from "@/lib/utils";
import { lazyPage } from "@/lib/lazyPage";
import { fetchHomeSummary } from "@/features/analytics/api";
import { useAsyncData } from "@/features/analytics/useAsyncData";
import { ErrorPanel } from "@/features/analytics/components";
import { subscribeToInbox } from "@/features/notifications/api";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { HOME_SECTIONS, HomeCustomise, orderedHomeSections, useHomeLayout, type HomeSection } from "../HomeCustomise";
import { HomeDelegationSection } from "../HomeDelegation";
import { HomeFollowCard, useDelegatedWork, useSupervisedFollowUps, type HomeFollowTab } from "../HomeFollowUps";
import { HomeTeamSection, useTeamToday } from "../HomeTeam";
import { useMyWork } from "../useMyDay";
import { buildTodayRows, leftLabel, type TodayRow } from "./todayRows";

const PersonReportSheet = lazyPage("person-report", () => import("@/features/people/PersonReportSheet").then((module) => ({ default: module.PersonReportSheet })));
const HomeShiftedClients = lazyPage("home-shifted-clients", () => import("../HomeShiftedClients").then((module) => ({ default: module.HomeShiftedClients })));
// Reports and the week's agenda load only when someone opens them.
const DashboardView = lazyPage("home-reports", () => import("@/features/analytics/DashboardView").then((module) => ({ default: module.DashboardView })));
const DateCard = lazyPage("focus-home-agenda", () => import("../HomeView").then((module) => ({ default: module.DateCard })));

const TODAY_PREVIEW = 5;

/**
 * Focus' Today: what needs doing, in order, before anything else.
 *
 * Same data, permissions and links as Classic Home (get_home_summary,
 * get_home_my_work, the person's saved section order and hidden sections,
 * Quick delegation, follow-ups, the team's day and the reports). Only the
 * presentation differs: one list of the person's open work with the permitted
 * next step on each row, then the other sections in the person's own order.
 */
export function FocusHomeView({ canManageOthers = false, canQuickDelegate = false, canReports = false, canVoice = true, crmV2 = false, focusReports = false, onNavigate }: {
  canManageOthers?: boolean;
  canQuickDelegate?: boolean;
  canReports?: boolean;
  canVoice?: boolean;
  crmV2?: boolean;
  focusReports?: boolean;
  notificationsPath?: string | undefined;
  onNavigate: (path: string) => void;
}) {
  const { branch, profile } = useAuth();
  const [refreshSignal, setRefreshSignal] = useState(0);
  const { data, error, loading, retry } = useAsyncData(fetchHomeSummary, [profile?.id]);
  const { team, refresh: refreshTeam } = useTeamToday(profile?.user_role);
  const delegated = useDelegatedWork(profile?.id, refreshSignal);
  const followUps = useSupervisedFollowUps(profile?.id, refreshSignal);
  const [layout, changeLayout] = useHomeLayout(profile?.id);
  const myWork = useMyWork(profile?.id, "today", refreshSignal);
  const [followTab, setFollowTab] = useState<HomeFollowTab>("delegated");
  const [showAll, setShowAll] = useState(false);
  const [person, setPerson] = useState<{ id: string; name: string; subtitle: string | null } | null>(null);
  useEffect(() => profile?.id ? subscribeToInbox(profile.id, () => { void retry(); }) : undefined, [profile?.id, retry]);
  useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: ["tasks", "fms", "crm", "organization", "settings"], refresh: () => { refreshTeam(); setRefreshSignal((value) => value + 1); return retry(); } });

  if (loading && !data) return <TodaySkeleton />;
  if (error && !data) return <section><ErrorPanel message={error} onRetry={retry} /></section>;
  if (!data) return null;

  const tz = data.timezone;
  const { rows, capped } = buildTodayRows(data);
  const shown = showAll ? rows : rows.slice(0, TODAY_PREVIEW);
  // The exact figure from get_home_my_work when it has loaded; otherwise the list, marked "+" when capped.
  const left = myWork ? Math.max(0, myWork.total - myWork.done) : rows.length;
  const approximate = !myWork && capped;
  const overdueCount = rows.filter((row) => row.overdue).length;
  const dateLine = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: tz });
  const show = (id: HomeSection) => !layout.hidden.includes(id);
  const go = (path: string) => (event: { preventDefault: () => void }) => { event.preventDefault(); onNavigate(path); };
  const teamOnHome = team && !canReports ? team : null;
  const openPerson = (value: { id: string; name: string; subtitle: string | null }) => setPerson(value);

  const sections: Partial<Record<HomeSection, ReactNode>> = {
    quick_delegation: canQuickDelegate && profile && show("quick_delegation")
      ? <HomeDelegationSection canVoice={canVoice} onNavigate={onNavigate} onOpenPerson={(pinned) => openPerson({ id: pinned.id, name: pinned.name, subtitle: [pinned.designation, pinned.departmentName, pinned.branchName].filter(Boolean).join(" · ") || null })} profile={profile} refreshSignal={refreshSignal} />
      : null,
    follow_ups: show("follow_ups") ? <HomeFollowCard delegated={delegated} followUps={followUps} onNavigate={onNavigate} onTab={setFollowTab} tab={followTab} timezone={tz} /> : null,
    reports: teamOnHome
      ? <HomeTeamSection onNavigate={onNavigate} onOpenPerson={(row) => openPerson({ id: row.user_profile_id, name: row.employee_name, subtitle: [row.department_name, row.branch_name].filter(Boolean).join(" · ") || null })} team={teamOnHome} />
      : canReports && show("reports")
        ? <Disclosure id="home-reports" open={focusReports} title="Reports">{(open) => open ? <Suspense fallback={<div aria-label="Loading reports" className="skeleton h-64 rounded-xl" role="status" />}><DashboardView embedded onNavigate={onNavigate} /></Suspense> : null}</Disclosure>
        : null,
  };

  return <section className="mx-auto max-w-3xl text-task-text">
    <header className="mb-4 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold leading-tight">{dateLine}</h1>
        <p className="mt-1 text-base text-task-text-muted" aria-live="polite">
          {left === 0 && rows.length === 0 ? "All caught up" : leftLabel(left, approximate)}
          {overdueCount ? <span className="font-semibold text-task-overdue"> · {overdueCount} overdue</span> : null}
        </p>
      </div>
      {profile ? <HomeCustomise canManageOthers={canManageOthers} layout={layout} onChange={changeLayout} options={HOME_SECTIONS.filter((option) => option.id !== "my_tasks" && option.id !== "attention" && option.id !== "work" && (option.id !== "quick_delegation" || canQuickDelegate) && (option.id !== "reports" || canReports))} selfId={profile.id} /> : null}
    </header>

    {team && canReports ? <TeamLine onNavigate={onNavigate} team={team.summary} /> : null}

    <section aria-labelledby="focus-today-heading" className="mb-6">
      <h2 className="sr-only" id="focus-today-heading">Your work today</h2>
      {rows.length ? <>
        <ul className="divide-y divide-task-border border-y border-task-border">
          {shown.map((row) => <TodayItem key={row.key} onOpen={go(row.path)} row={row} />)}
        </ul>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {rows.length > TODAY_PREVIEW ? <button className="min-h-11 text-sm font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setShowAll((value) => !value)} type="button">{showAll ? "Show fewer" : `Show all ${rows.length}${capped ? "+" : ""}`}</button> : null}
          <a className="inline-flex min-h-11 items-center text-sm font-semibold text-gold-secondary underline underline-offset-2" href={taskListPath({ view: "mine", scope: "today" })} onClick={go(taskListPath({ view: "mine", scope: "today" }))}>Open all tasks</a>
          {data.fms_stages.length || data.fms_starters.length ? <a className="inline-flex min-h-11 items-center text-sm font-semibold text-gold-secondary underline underline-offset-2" href={FMS_TASKS_BOARD_BASE} onClick={go(FMS_TASKS_BOARD_BASE)}>Open FMS tasks</a> : null}
        </div>
      </> : <p className="flex items-center gap-2 border-y border-task-border py-5 text-base"><CheckCircle2 aria-hidden className="size-5 text-success" />All caught up</p>}
    </section>

    {crmV2 && branch ? <Suspense fallback={null}><div className="mb-6"><HomeShiftedClients branchId={branch.id} branchName={branch.name} onNavigate={onNavigate} refreshSignal={refreshSignal} /></div></Suspense> : null}

    <div className="space-y-6">
      {orderedHomeSections(layout.order).map((id) => <Fragment key={id}>{sections[id] ?? null}</Fragment>)}
      <Disclosure id="home-agenda" title="This week">{(open) => open ? <Suspense fallback={<div aria-label="Loading the week" className="skeleton h-48 rounded-xl" role="status" />}><DateCard delegated={delegated} onNavigate={onNavigate} profileId={profile?.id} refreshSignal={refreshSignal} summary={data} today={new Date()} /></Suspense> : null}</Disclosure>
    </div>
    {person && profile ? <Suspense fallback={null}><PersonReportSheet onClose={() => setPerson(null)} onNavigate={onNavigate} person={person} selfId={profile.id} /></Suspense> : null}
  </section>;
}

function TodayItem({ onOpen, row }: Readonly<{ onOpen: (event: { preventDefault: () => void }) => void; row: TodayRow }>) {
  return <li>
    <a className="group flex min-h-16 items-center gap-3 py-3 pr-1 hover:bg-task-muted/60 focus-visible:bg-task-muted/60" href={row.path} onClick={onOpen}>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-base font-semibold leading-snug">{row.title}</span>
        <span className={cn("mt-0.5 flex items-center gap-1 text-sm", row.overdue ? "font-semibold text-task-overdue" : "text-task-text-muted")}>
          {row.overdue ? <TriangleAlert aria-hidden className="size-4 shrink-0" /> : null}{row.when}
        </span>
      </span>
      <span className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg border border-gold/50 px-3 text-sm font-semibold text-gold-secondary group-hover:bg-gold/5">{row.action}<ChevronRight aria-hidden className="size-4" /></span>
    </a>
  </li>;
}

/** Managers: the team's day as one line; each figure opens the matching list in Task Control. */
function TeamLine({ onNavigate, team }: Readonly<{ onNavigate: (path: string) => void; team: { assigned: number; completed: number; remaining: number; overdue: number } }>) {
  const path = "/task-templates?tab=overview";
  return <a className="mb-4 flex min-h-12 items-center gap-2 rounded-lg border border-task-border bg-task-bg px-3 py-2 text-sm hover:border-gold/50" href={path} onClick={(event) => { event.preventDefault(); onNavigate(path); }}>
    <Users aria-hidden className="size-4 shrink-0 text-task-text-muted" />
    <span className="min-w-0 flex-1"><span className="font-semibold">Team today:</span> {team.remaining} open{team.overdue ? <span className="font-semibold text-task-overdue"> · {team.overdue} overdue</span> : null} · {team.completed} of {team.assigned} done</span>
    <ChevronRight aria-hidden className="size-4 shrink-0" />
  </a>;
}

/** A section that loads its content only once opened; stays open across refreshes. */
function Disclosure({ children, id, open: initiallyOpen = false, title }: Readonly<{ children: (open: boolean) => ReactNode; id: string; open?: boolean; title: string }>) {
  const [open, setOpen] = useState(initiallyOpen);
  return <details className="scroll-mt-24 border-t border-task-border pt-2" id={id} onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)} open={initiallyOpen || undefined}>
    <summary className="flex min-h-12 cursor-pointer items-center justify-between text-lg font-semibold">{title}<ChevronRight aria-hidden className={cn("size-5 transition-transform motion-reduce:transition-none", open && "rotate-90")} /></summary>
    <div className="pt-2">{children(open)}</div>
  </details>;
}

/** Shape-matched placeholders, hidden from assistive technology; the region is marked busy. */
function TodaySkeleton() {
  return <section aria-busy="true" aria-label="Loading today's work" className="mx-auto max-w-3xl">
    <div aria-hidden>
      <div className="skeleton mb-2 h-6 w-48 rounded" />
      <div className="skeleton mb-5 h-5 w-28 rounded" />
      {Array.from({ length: 3 }, (_, index) => <div className="flex min-h-16 items-center gap-3 border-b border-task-border py-3" key={index}><div className="flex-1"><div className="skeleton mb-2 h-5 w-3/4 rounded" /><div className="skeleton h-4 w-1/3 rounded" /></div><div className="skeleton h-11 w-24 rounded-lg" /></div>)}
    </div>
  </section>;
}
