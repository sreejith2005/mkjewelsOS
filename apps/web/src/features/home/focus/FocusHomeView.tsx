import { ArrowUpRight, Bell, CheckCircle2, ChevronRight, CircleCheckBig, Clock3, GitBranch, ListChecks, ListTodo, PieChart, TriangleAlert, UsersRound, Users, type LucideIcon } from "lucide-react";
import { Fragment, Suspense, useEffect, useState, type ReactNode } from "react";
import { FMS_TASKS_BOARD_BASE, taskListPath } from "@jewelos/core";
import { useAuth } from "@/auth/AuthContext";
import { cn } from "@/lib/utils";
import { ActionTile, KpiCard, ProgressRing } from "@/components/ds";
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
// Reports load only when someone opens them; the week panel beside the hero loads with Today.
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
export function FocusHomeView({ canManageOthers = false, canQuickDelegate = false, canReports = false, canVoice = true, crmV2 = false, focusReports = false, notificationsPath, onNavigate }: {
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

  const total = myWork?.total ?? rows.length;
  const done = myWork?.done ?? 0;
  const pending = myWork?.pending ?? rows.length;
  const overdue = myWork?.overdue ?? overdueCount;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const firstName = profile?.employee_name.split(" ")[0] ?? "there";
  const attention = left + (data.unread_notifications > 0 ? 1 : 0);
  const fmsWaiting = data.fms_stages.length + data.fms_starters.length;
  const todayPath = taskListPath({ view: "mine", scope: "today" });
  const overduePath = taskListPath({ view: "mine", scope: "overdue" });
  const open = (path: string) => () => onNavigate(path);
  const customise = profile ? <HomeCustomise canManageOthers={canManageOthers} layout={layout} onChange={changeLayout} options={HOME_SECTIONS.filter((option) => option.id !== "my_tasks" && option.id !== "attention" && option.id !== "work" && (option.id !== "quick_delegation" || canQuickDelegate) && (option.id !== "reports" || canReports))} selfId={profile.id} /> : null;
  const quickActions: { key: string; icon: LucideIcon; title: string; sub: string; path: string }[] = [
    { key: "tasks", icon: ListTodo, title: "My tasks", sub: left ? `${leftLabel(left, approximate)}` : "Nothing left today", path: todayPath },
    ...(fmsWaiting ? [{ key: "fms", icon: GitBranch, title: "FMS tasks", sub: `${fmsWaiting} waiting for you`, path: FMS_TASKS_BOARD_BASE }] : []),
    ...(notificationsPath ? [{ key: "alerts", icon: Bell, title: "Notifications", sub: data.unread_notifications ? `${data.unread_notifications} unread` : "All read", path: notificationsPath }] : []),
    ...(crmV2 ? [{ key: "crm", icon: UsersRound, title: "Clients", sub: "Walk-ins and follow-ups", path: "/crm" }] : []),
    ...(team && canReports ? [{ key: "team", icon: Users, title: "Task Control", sub: `${team.summary.remaining} open for the team`, path: "/task-templates?tab=overview" }] : []),
    ...(canReports ? [{ key: "reports", icon: PieChart, title: "Reports", sub: "Today's figures", path: "/dashboard" }] : []),
  ];

  return <section className="text-task-text" data-focus-today>
    {/* Greeting and the page's own actions (frame 00). */}
    <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="page-title">{greeting(tz)}, {firstName}</h1>
        <p className="mt-1.5 text-base text-task-text-muted" aria-live="polite">
          {dateLine} · {attention === 0 ? "Nothing needs your attention" : `${attention}${approximate ? "+" : ""} ${attention === 1 ? "thing needs" : "things need"} your attention`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">{customise}</div>
    </header>

    {/* The day: a berry hero with the real completion ring, beside the week and its agenda (65/35, frame 00). */}
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
      <TodayHero branchName={branch?.name ?? null} done={done} fmsWaiting={fmsWaiting} left={left} approximate={approximate} onOpenFms={open(FMS_TASKS_BOARD_BASE)} onOpenTasks={open(todayPath)} overdue={overdue} percent={percent} total={total} />
      <Suspense fallback={<div aria-label="Loading the week" className="skeleton min-h-72 rounded-[1.75rem]" role="status" />}><DateCard delegated={delegated} onNavigate={onNavigate} profileId={profile?.id} refreshSignal={refreshSignal} summary={data} today={new Date()} /></Suspense>
    </div>

    {/* Four real figures; the one that needs action is the featured berry card. */}
    <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      <KpiCard icon={ListChecks} label="Due today" onClick={open(todayPath)} sub="Your tasks and FMS work" value={total} />
      <KpiCard icon={Clock3} label="Pending" onClick={open(todayPath)} sub="Still to do today" value={pending} />
      <KpiCard featured={overdue > 0} icon={TriangleAlert} label="Overdue" onClick={open(overduePath)} sub={overdue ? "Past due, still open" : "Nothing late"} value={overdue} />
      <KpiCard icon={CircleCheckBig} label="Done" onClick={open(taskListPath({ view: "mine", scope: "today", status: "completed" }))} sub={`Of ${total} today`} value={done} />
    </div>

    {/* Quick actions: only destinations this person may open. */}
    <nav aria-label="Quick actions" className="mt-4 grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 xl:gap-3">
      {quickActions.map((action) => <ActionTile icon={action.icon} key={action.key} onClick={open(action.path)} sub={action.sub} title={action.title} />)}
    </nav>

    {/* The person's open work, overdue first, each row with its one permitted next step (frame 10). */}
    <section aria-labelledby="focus-today-heading" className="focus-glass mt-4 rounded-[1.75rem] p-4 sm:p-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight" id="focus-today-heading">Your work today</h2>
          <p className="text-sm text-task-text-muted">{rows.length ? `${leftLabel(left, approximate)}${overdueCount ? ` · ${overdueCount} overdue` : ""}` : "All caught up"}</p>
        </div>
        <a aria-label="Open all tasks" className="focus-ink inline-flex size-11 shrink-0 items-center justify-center rounded-full" href={todayPath} onClick={go(todayPath)}><ArrowUpRight aria-hidden className="size-5" /></a>
      </div>
      {rows.length ? <>
        <ul className="space-y-2">
          {shown.map((row) => <TodayItem key={row.key} onOpen={go(row.path)} row={row} />)}
        </ul>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {rows.length > TODAY_PREVIEW ? <button className="min-h-11 text-sm font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setShowAll((value) => !value)} type="button">{showAll ? "Show fewer" : `Show all ${rows.length}${capped ? "+" : ""}`}</button> : null}
          <a className="inline-flex min-h-11 items-center text-sm font-semibold text-gold-secondary underline underline-offset-2" href={todayPath} onClick={go(todayPath)}>Open all tasks</a>
          {fmsWaiting ? <a className="inline-flex min-h-11 items-center text-sm font-semibold text-gold-secondary underline underline-offset-2" href={FMS_TASKS_BOARD_BASE} onClick={go(FMS_TASKS_BOARD_BASE)}>Open FMS tasks</a> : null}
        </div>
      </> : <p className="focus-inset flex items-center gap-2 px-4 py-5 text-base"><CheckCircle2 aria-hidden className="size-5 text-success" />All caught up</p>}
    </section>

    {team && canReports ? <div className="mt-4"><TeamLine onNavigate={onNavigate} team={team.summary} /></div> : null}

    {crmV2 && branch ? <Suspense fallback={null}><div className="mt-4"><HomeShiftedClients branchId={branch.id} branchName={branch.name} onNavigate={onNavigate} refreshSignal={refreshSignal} /></div></Suspense> : null}

    <div className="mt-4 space-y-4">
      {orderedHomeSections(layout.order).map((id) => <Fragment key={id}>{sections[id] ?? null}</Fragment>)}
    </div>
    {person && profile ? <Suspense fallback={null}><PersonReportSheet onClose={() => setPerson(null)} onNavigate={onNavigate} person={person} selfId={profile.id} /></Suspense> : null}
  </section>;
}

function greeting(timezone: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "2-digit", hour12: false, timeZone: timezone }).format(new Date()));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

/** The berry hero: what is left today, three real figures, the two next steps and the completion ring. */
function TodayHero({ approximate, branchName, done, fmsWaiting, left, onOpenFms, onOpenTasks, overdue, percent, total }: Readonly<{
  approximate: boolean; branchName: string | null; done: number; fmsWaiting: number; left: number; onOpenFms: () => void; onOpenTasks: () => void; overdue: number; percent: number; total: number;
}>) {
  return <section aria-labelledby="focus-hero-heading" className="focus-hero relative overflow-hidden rounded-[1.75rem] p-5 sm:p-7">
    <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1">
        <p className="inline-flex max-w-full items-center gap-2 rounded-full border border-[rgb(255_255_255/0.3)] bg-[rgb(255_255_255/0.12)] px-3 py-1 text-xs font-semibold sm:text-sm">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-[#fff]" /><span className="truncate">{branchName ? `${branchName} · ` : ""}{total} due today</span>
        </p>
        <h2 className="mt-4 text-[1.875rem] font-bold leading-[1.08] tracking-tight sm:text-[2.5rem]" id="focus-hero-heading">
          {left === 0 ? <>All <em className="font-serif font-semibold italic">clear</em> for today</> : <><em className="font-serif font-semibold italic">{left}{approximate ? "+" : ""}</em> {left === 1 ? "task" : "tasks"} left today</>}
        </h2>
        <p className="mt-2 max-w-md text-base text-[rgb(255_255_255/0.86)]">{done} of {total} done{overdue ? ` · ${overdue} overdue` : ""}. Tasks and FMS work together.</p>
      </div>
      <ProgressRing className="size-24 shrink-0 text-[#fff] sm:size-36" label="done" value={percent} />
    </div>
    <dl className="mt-5 grid max-w-md grid-cols-3">
      <HeroFigure label="due today" value={total} />
      <HeroFigure label="done" value={done} />
      <HeroFigure label="overdue" value={overdue} />
    </dl>
    <div className="mt-5 flex flex-wrap gap-2">
      <button className="inline-flex min-h-12 items-center gap-2 rounded-full bg-[#fff] px-5 text-base font-semibold text-[#151311] transition-opacity hover:opacity-90" onClick={onOpenTasks} type="button">Open tasks<ArrowUpRight aria-hidden className="size-4" /></button>
      {fmsWaiting ? <button className="inline-flex min-h-12 items-center gap-2 rounded-full border border-[rgb(255_255_255/0.6)] px-5 text-base font-semibold text-[#fff] transition-colors hover:bg-[rgb(255_255_255/0.1)]" onClick={onOpenFms} type="button"><GitBranch aria-hidden className="size-4" />FMS tasks</button> : null}
    </div>
  </section>;
}

function HeroFigure({ label, value }: Readonly<{ label: string; value: number }>) {
  return <div className="border-l border-[rgb(255_255_255/0.4)] pl-3">
    <dd className="text-2xl font-semibold tabular-nums sm:text-[1.75rem]">{value}</dd>
    <dt className="text-sm text-[rgb(255_255_255/0.8)]">{label}</dt>
  </div>;
}

function TodayItem({ onOpen, row }: Readonly<{ onOpen: (event: { preventDefault: () => void }) => void; row: TodayRow }>) {
  return <li>
    <a className="focus-inset group flex min-h-16 items-center gap-3 px-3 py-3 transition-colors hover:bg-task-text/5 focus-visible:bg-task-text/5" href={row.path} onClick={onOpen}>
      <span aria-hidden className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", row.overdue ? "bg-task-overdue/10 text-task-overdue" : "bg-[rgb(255_255_255/0.6)] text-task-text")}>{row.overdue ? <TriangleAlert className="size-5" /> : <ListChecks className="size-5" />}</span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-base font-semibold leading-snug">{row.title}</span>
        <span className={cn("mt-0.5 flex items-center gap-1 text-sm", row.overdue ? "font-semibold text-task-overdue" : "text-task-text-muted")}>
          {row.overdue ? <TriangleAlert aria-hidden className="size-4 shrink-0" /> : null}{row.when}
        </span>
      </span>
      <span className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border border-task-border bg-[rgb(255_255_255/0.7)] px-3.5 text-sm font-semibold text-task-text group-hover:bg-[rgb(255_255_255/0.95)]">{row.action}<ChevronRight aria-hidden className="size-4" /></span>
    </a>
  </li>;
}

/** Managers: the team's day as one line; each figure opens the matching list in Task Control. */
function TeamLine({ onNavigate, team }: Readonly<{ onNavigate: (path: string) => void; team: { assigned: number; completed: number; remaining: number; overdue: number } }>) {
  const path = "/task-templates?tab=overview";
  return <a className="focus-glass flex min-h-12 items-center gap-2 rounded-2xl px-4 py-2 text-sm" href={path} onClick={(event) => { event.preventDefault(); onNavigate(path); }}>
    <Users aria-hidden className="size-4 shrink-0 text-task-text-muted" />
    <span className="min-w-0 flex-1"><span className="font-semibold">Team today:</span> {team.remaining} open{team.overdue ? <span className="font-semibold text-task-overdue"> · {team.overdue} overdue</span> : null} · {team.completed} of {team.assigned} done</span>
    <ChevronRight aria-hidden className="size-4 shrink-0" />
  </a>;
}

/** A section that loads its content only once opened; stays open across refreshes. */
function Disclosure({ children, id, open: initiallyOpen = false, title }: Readonly<{ children: (open: boolean) => ReactNode; id: string; open?: boolean; title: string }>) {
  const [open, setOpen] = useState(initiallyOpen);
  return <details className="focus-glass scroll-mt-24 rounded-[1.75rem] px-4 py-1 sm:px-5" id={id} onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)} open={initiallyOpen || undefined}>
    <summary className="flex min-h-12 cursor-pointer items-center justify-between text-lg font-semibold">{title}<ChevronRight aria-hidden className={cn("size-5 transition-transform motion-reduce:transition-none", open && "rotate-90")} /></summary>
    <div className="pt-2">{children(open)}</div>
  </details>;
}

/** Shape-matched placeholders, hidden from assistive technology; the region is marked busy. */
function TodaySkeleton() {
  return <section aria-busy="true" aria-label="Loading today's work">
    <div aria-hidden>
      <div className="skeleton mb-2 h-6 w-48 rounded" />
      <div className="skeleton mb-5 h-5 w-28 rounded" />
      {Array.from({ length: 3 }, (_, index) => <div className="flex min-h-16 items-center gap-3 border-b border-task-border py-3" key={index}><div className="flex-1"><div className="skeleton mb-2 h-5 w-3/4 rounded" /><div className="skeleton h-4 w-1/3 rounded" /></div><div className="skeleton h-11 w-24 rounded-lg" /></div>)}
    </div>
  </section>;
}
