import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { ArrowUpRight, Bell, UserPlus, CheckCircle2, ChevronRight, CircleCheckBig, Clock3, GitBranch, ListChecks, ListTodo, PieChart, TriangleAlert, UsersRound, Users, type LucideIcon } from "@/components/icons";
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
import { useTeamToday, type TeamToday } from "../HomeTeam";
import { useMyWork } from "../useMyDay";
import { buildTodayRows, leftLabel, type TodayRow } from "./todayRows";
import { useFeatureOpen } from "@/lib/features";

// Process Coordinators: their own work and the departments they coordinate (0598).
const HomePcReminders = lazyPage("home-pc-reminders", () => import("../HomePcReminders").then((module) => ({ default: module.HomePcReminders })));
const HomePcWork = lazyPage("home-pc-work", () => import("../HomePcWork").then((module) => ({ default: module.HomePcWork })));
const HomeTeamCheckIn = lazyPage("home-team-check-in", () => import("../HomeTeamCheckIn").then((module) => ({ default: module.HomeTeamCheckIn })));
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
export function FocusHomeView({ canAddMember = false, canManageOthers = false, canQuickDelegate = false, canReports = false, canVoice = true, crmV2 = false, focusReports = false, notificationsPath, onNavigate }: {
  /** May add people (users.manage or users.manage_scoped); the server still decides. */
  canAddMember?: boolean;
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
  const [inboxSignal, setInboxSignal] = useState(0);
  const { data, error, loading, retry } = useAsyncData(fetchHomeSummary, [profile?.id]);
  const { team, refresh: refreshTeam } = useTeamToday(profile?.user_role);
  const delegated = useDelegatedWork(profile?.id, refreshSignal);
  const followUps = useSupervisedFollowUps(profile?.id, refreshSignal);
  const [layout, changeLayout] = useHomeLayout(profile?.id);
  const { work: myWork, failed: figuresFailed, retry: retryFigures } = useMyWork(profile?.id, "today", refreshSignal);
  const [followTab, setFollowTab] = useState<HomeFollowTab>("delegated");
  const [showAll, setShowAll] = useState(false);
  // Leaders choose between their own day and the team's; the team's is shown first.
  const [scope, setScope] = useState<"me" | "team">("team");
  const [person, setPerson] = useState<{ id: string; name: string; subtitle: string | null; range?: "today"; list?: "assigned" | "remaining" | "overdue" | "completed" } | null>(null);
  useEffect(() => profile?.id ? subscribeToInbox(profile.id, () => { setInboxSignal((value) => value + 1); void retry(); }) : undefined, [profile?.id, retry]);
  useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: ["tasks", "fms", "crm", "organization", "settings"], refresh: () => { refreshTeam(); setRefreshSignal((value) => value + 1); return retry(); } });

  if (loading && !data) return <TodaySkeleton />;
  if (error && !data) return <section><ErrorPanel message={error} onRetry={retry} /></section>;
  if (!data) return null;

  const tz = data.timezone;
  const teamView = scope === "team" && !!team;
  const { rows, capped } = buildTodayRows(data);
  const shown = showAll ? rows : rows.slice(0, TODAY_PREVIEW);
  // The exact figure from get_home_my_work when it has loaded; otherwise the list, marked "+" when capped.
  const left = myWork ? Math.max(0, myWork.total - myWork.done) : rows.length;
  const approximate = !myWork && capped;
  const overdueCount = rows.filter((row) => row.overdue).length;
  const dateLine = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: tz });
  const featureOpen = useFeatureOpen();
  const show = (id: HomeSection) => !layout.hidden.includes(id) && (id !== "follow_ups" || featureOpen("home.follow_ups"));
  const go = (path: string) => (event: { preventDefault: () => void }) => { event.preventDefault(); onNavigate(path); };
  const openPerson = (value: { id: string; name: string; subtitle: string | null }) => setPerson(value);

  const sections: Partial<Record<HomeSection, ReactNode>> = {
    quick_delegation: canQuickDelegate && profile && show("quick_delegation")
      ? <HomeDelegationSection canVoice={canVoice} onNavigate={onNavigate} onOpenPerson={(pinned) => openPerson({ id: pinned.id, name: pinned.name, subtitle: [pinned.designation, pinned.departmentName, pinned.branchName].filter(Boolean).join(" · ") || null })} profile={profile} refreshSignal={refreshSignal} />
      : null,
    follow_ups: show("follow_ups") ? <HomeFollowCard delegated={delegated} followUps={followUps} onNavigate={onNavigate} onTab={setFollowTab} tab={followTab} timezone={tz} /> : null,
    reports: canReports && show("reports")
      ? <Disclosure id="home-reports" open={focusReports} title="My performance">{(open) => open ? <Suspense fallback={<div aria-label="Loading your performance" className="skeleton h-64 rounded-xl" role="status" />}><DashboardView /></Suspense> : null}</Disclosure>
      : null,
  };

  const total = myWork?.total ?? rows.length;
  const done = myWork?.done ?? 0;
  const overdue = myWork?.overdue ?? overdueCount;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const firstName = profile?.employee_name.split(" ")[0] ?? "there";
  const attention = left + (data.unread_notifications > 0 ? 1 : 0);
  const fmsWaiting = data.fms_stages.length + data.fms_starters.length;
  const todayPath = taskListPath({ view: "mine", scope: "today" });
  const open = (path: string) => () => onNavigate(path);
  // A figure opens exactly the work it counts, tasks and FMS together.
  const mine = (list: "assigned" | "remaining" | "overdue" | "completed") => () => { if (figuresFailed && !myWork) retryFigures(); else if (!canReports) onNavigate(taskListPath({ view: "mine", scope: list === "overdue" ? "overdue" : "today", ...(list === "overdue" || list === "completed" ? { status: list } : {}) })); else if (profile) setPerson({ id: profile.id, name: profile.employee_name, subtitle: null, range: "today", list }); };
  const customise = profile ? <HomeCustomise canManageOthers={canManageOthers} layout={layout} onChange={changeLayout} options={HOME_SECTIONS.filter((option) => option.id !== "my_tasks" && option.id !== "attention" && option.id !== "work" && (option.id !== "quick_delegation" || canQuickDelegate) && (option.id !== "reports" || canReports))} selfId={profile.id} /> : null;
  const quickActions: { key: string; icon: LucideIcon; title: string; sub: string; path: string }[] = [
    { key: "tasks", icon: ListTodo, title: "My tasks", sub: left ? `${leftLabel(left, approximate)}` : "Nothing left today", path: todayPath },
    ...(fmsWaiting ? [{ key: "fms", icon: GitBranch, title: "FMS tasks", sub: `${fmsWaiting} waiting for you`, path: FMS_TASKS_BOARD_BASE }] : []),
    ...(notificationsPath ? [{ key: "alerts", icon: Bell, title: "Notifications", sub: data.unread_notifications ? `${data.unread_notifications} unread` : "All read", path: notificationsPath }] : []),
    ...(crmV2 ? [{ key: "crm", icon: UsersRound, title: "Clients", sub: "Walk-ins and follow-ups", path: "/crm" }] : []),
    ...(team && canReports ? [{ key: "team", icon: Users, title: "Task Control", sub: `${team.summary.remaining} open for the team`, path: "/task-templates?tab=overview" }] : []),
    ...(canReports ? [{ key: "reports", icon: PieChart, title: "My performance", sub: "Your own figures", path: "/dashboard" }] : []),
  ];

  return <section className="text-task-text" data-focus-today>
    {profile ? <Suspense fallback={null}><div className="mb-4 empty:hidden"><HomePcReminders onNavigate={onNavigate} profileId={profile.id} refreshSignal={refreshSignal + inboxSignal} timezone={tz} /></div></Suspense> : null}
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
      {teamView && team
        ? <TodayHero addMember={canAddMember ? open("/users?add=1") : undefined} approximate={false} branchName={branch?.name ?? null} done={team.summary.completed} fmsWaiting={0} left={team.summary.remaining} onOpenFms={open(FMS_TASKS_BOARD_BASE)} onOpenTasks={open("/task-templates?tab=overview&range=today")} onScope={setScope} openLabel="Task Control" overdue={team.summary.overdue} percent={team.summary.assigned ? Math.round((team.summary.completed / team.summary.assigned) * 100) : 0} performers={topPerformers(team.progress.employees)} onOpenPerson={(row) => openPerson({ id: row.user_profile_id, name: row.employee_name, subtitle: [row.department_name, row.branch_name].filter(Boolean).join(" · ") || null })} scope="team" total={team.summary.assigned} />
        : <TodayHero addMember={canAddMember ? open("/users?add=1") : undefined} approximate={approximate} branchName={branch?.name ?? null} done={done} fmsWaiting={fmsWaiting} left={left} onOpenFms={open(FMS_TASKS_BOARD_BASE)} onOpenTasks={open(todayPath)} onScope={team ? setScope : undefined} openLabel="Open tasks" overdue={overdue} percent={percent} scope="me" total={total} />}
      <Suspense fallback={<div aria-label="Loading the week" className="skeleton min-h-72 rounded-[1.75rem]" role="status" />}><DateCard delegated={delegated} onNavigate={onNavigate} profileId={profile?.id} refreshSignal={refreshSignal} summary={data} today={new Date()} /></Suspense>
    </div>

    {/* Four real figures; the one that needs action is the featured berry card. */}
    <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      {teamView && team ? <>
        <KpiCard icon={ListChecks} label="Team tasks" onClick={open("/task-templates?tab=overview")} sub="Scheduled for the team today" value={team.summary.assigned} />
        <KpiCard icon={Clock3} label="Pending" onClick={open("/task-templates?tab=overview")} sub="Still open today" value={Math.max(0, team.summary.remaining - team.summary.overdue)} />
        <KpiCard featured={team.summary.overdue > 0} icon={TriangleAlert} label="Overdue" onClick={open("/task-templates?tab=overview")} sub={team.summary.overdue ? "Past due, still open" : "Nothing late"} value={team.summary.overdue} />
        <KpiCard icon={CircleCheckBig} label="Done" onClick={open("/task-templates?tab=overview")} sub={`Of ${team.summary.assigned} today`} value={team.summary.completed} />
      </> : <>
        <KpiCard icon={ListChecks} label="Today" onClick={mine("assigned")} sub={myWork ? "Your tasks and FMS work" : figuresFailed ? "Did not load" : "Loading"} value={myWork?.total ?? "–"} />
        <KpiCard icon={Clock3} label="Pending" onClick={mine("remaining")} sub="Still to do today" value={myWork?.pending ?? "–"} />
        <KpiCard featured={overdue > 0} icon={TriangleAlert} label="Overdue" onClick={mine("overdue")} sub={overdue ? "Past due, still open" : myWork ? "Nothing late" : "Past due, still open"} value={myWork?.overdue ?? "–"} />
        <KpiCard icon={CircleCheckBig} label="Done" onClick={mine("completed")} sub={myWork ? `Of ${total} today` : "Today"} value={myWork?.done ?? "–"} />
      </>}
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

    {followUps?.isCoordinator && featureOpen("home.team_check_in") ? <Suspense fallback={null}><div className="mt-4 empty:hidden"><HomeTeamCheckIn onNavigate={onNavigate} refreshSignal={refreshSignal} /></div></Suspense> : null}

    {followUps?.isCoordinator && featureOpen("home.your_work") ? (
      <section aria-labelledby="focus-pc-work-heading" className="focus-glass mt-4 rounded-[1.75rem] p-4 sm:p-5">
        <h2 className="mb-3 text-xl font-semibold tracking-tight" id="focus-pc-work-heading">Departments you coordinate</h2>
        <Suspense fallback={<div aria-label="Loading your work" className="skeleton h-72 rounded-xl" role="status" />}><HomePcWork onNavigate={onNavigate} refreshSignal={refreshSignal} variant="focus" /></Suspense>
      </section>
    ) : null}

    {team && canReports ? <div className="mt-4"><TeamLine onNavigate={onNavigate} team={team.summary} /></div> : null}

    {crmV2 && branch && featureOpen("home.shifted_clients") ? <Suspense fallback={null}><div className="mt-4"><HomeShiftedClients branchId={branch.id} branchName={branch.name} onNavigate={onNavigate} refreshSignal={refreshSignal} /></div></Suspense> : null}

    <div className="mt-4 space-y-4">
      {orderedHomeSections(layout.order).map((id) => <Fragment key={id}>{sections[id] ?? null}</Fragment>)}
    </div>
    {person && profile ? <Suspense fallback={null}><PersonReportSheet {...(person.range ? { initialRange: person.range } : {})} {...(person.list ? { initialList: person.list } : {})} onClose={() => setPerson(null)} onNavigate={onNavigate} person={person} selfId={profile.id} /></Suspense> : null}
  </section>;
}

function greeting(timezone: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "2-digit", hour12: false, timeZone: timezone }).format(new Date()));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

type TeamRow = TeamToday["progress"]["employees"][number];

/** Today's best: people with work today, by share done, then by how much they finished. */
export function topPerformers(rows: readonly TeamRow[], limit = 6): TeamRow[] {
  return rows.filter((row) => row.assigned > 0 && row.completed > 0)
    .sort((a, b) => b.completed / b.assigned - a.completed / a.assigned || b.completed - a.completed || a.employee_name.localeCompare(b.employee_name))
    .slice(0, limit);
}

/** The hero: what is left today (the person's or the team's), three figures, the next steps and the completion ring. */
function TodayHero({ addMember, approximate, branchName, done, fmsWaiting, left, onOpenFms, onOpenPerson, onOpenTasks, onScope, openLabel, overdue, percent, performers = [], scope, total }: Readonly<{
  addMember?: (() => void) | undefined; approximate: boolean; branchName: string | null; done: number; fmsWaiting: number; left: number; onOpenFms: () => void; onOpenPerson?: (row: TeamRow) => void; onOpenTasks: () => void;
  onScope?: ((scope: "me" | "team") => void) | undefined; openLabel: string; overdue: number; percent: number; performers?: readonly TeamRow[]; scope: "me" | "team"; total: number;
}>) {
  const noun = left === 1 ? "task" : "tasks";
  return <section aria-labelledby="focus-hero-heading" className="focus-hero relative overflow-hidden rounded-[1.75rem] p-5 sm:p-7">
    <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {onScope ? <div aria-label="Whose day" className="focus-hero-toggle inline-flex rounded-full p-1" role="group">
            {(["me", "team"] as const).map((value) => <button aria-pressed={scope === value} className="min-h-9 rounded-full px-3.5 text-sm font-semibold" key={value} onClick={() => onScope(value)} type="button">{value === "me" ? "Me" : "Team"}</button>)}
          </div> : null}
          <p className="focus-hero-chip inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold sm:text-sm">
            <span aria-hidden className="size-2 shrink-0 rounded-full focus-hero-dot" /><span className="truncate">{branchName ? `${branchName} · ` : ""}{total} due today{scope === "team" && performers.length ? ` · ${performers.length} on a roll` : ""}</span>
          </p>
        </div>
        <h2 className="mt-4 text-[1.875rem] font-bold leading-[1.08] tracking-tight sm:text-[2.5rem]" id="focus-hero-heading">
          {left === 0 ? <>All <em className="font-serif font-semibold italic">clear</em> for today</>
            : scope === "team" ? <>The team has <em className="font-serif font-semibold italic">{left}</em> {noun} left today</>
            : <><em className="font-serif font-semibold italic">{left}{approximate ? "+" : ""}</em> {noun} left today</>}
        </h2>
        <p className="mt-2 max-w-md text-base focus-hero-muted">{done} of {total} done{overdue ? ` · ${overdue} overdue` : ""}</p>
      </div>
      {scope === "team" && performers.length ? <PerformerOrbit onOpenPerson={onOpenPerson} percent={percent} performers={performers} />
        : <ProgressRing className="size-24 shrink-0 sm:size-36" label="done" value={percent} />}
    </div>
    <dl className="mt-5 grid max-w-md grid-cols-3">
      <HeroFigure label="due today" value={total} />
      <HeroFigure label="done" value={done} />
      <HeroFigure label="overdue" value={overdue} />
    </dl>
    <div className="mt-5 flex flex-wrap gap-2">
      <button className="inline-flex min-h-12 items-center gap-2 rounded-full focus-hero-fill px-5 text-base font-semibold transition-opacity hover:opacity-90" onClick={onOpenTasks} type="button">{openLabel}<ArrowUpRight aria-hidden className="size-4" /></button>
      {fmsWaiting ? <button className="inline-flex min-h-12 items-center gap-2 rounded-full focus-hero-outline px-5 text-base font-semibold transition-colors" onClick={onOpenFms} type="button"><GitBranch aria-hidden className="size-4" />FMS tasks</button> : null}
      {addMember ? <button className="inline-flex min-h-12 items-center gap-2 rounded-full focus-hero-outline px-5 text-base font-semibold transition-colors" onClick={addMember} type="button"><UserPlus aria-hidden className="size-4" />Add member</button> : null}
    </div>
  </section>;
}

/** The team ring with today's top performers circling it (still when motion is reduced). Each opens that person's report. */
function PerformerOrbit({ onOpenPerson, percent, performers }: Readonly<{ onOpenPerson?: ((row: TeamRow) => void) | undefined; percent: number; performers: readonly TeamRow[] }>) {
  return <div className="relative size-32 shrink-0 sm:size-48">
    <ProgressRing className="absolute inset-4 size-auto sm:inset-6" label="done" value={percent} />
    <ul aria-label="Top performers today" className="focus-orbit absolute inset-0">
      {performers.map((row, index) => {
        const angle = (360 / performers.length) * index;
        const share = Math.round((row.completed / row.assigned) * 100);
        return <li className="absolute left-1/2 top-1/2 size-0" key={row.user_profile_id} style={{ transform: `rotate(${angle}deg) translateY(var(--orbit-radius))` }}>
          <span className="block" style={{ transform: `rotate(${-angle}deg)` }}>
            <button aria-label={`${row.employee_name}: ${row.completed} of ${row.assigned} done`} className="focus-orbit-avatar -translate-x-1/2 -translate-y-1/2" onClick={() => onOpenPerson?.(row)} title={`${row.employee_name} · ${share}% done`} type="button"><PersonAvatar className="!size-full" id={row.user_profile_id} name={row.employee_name} size={36} /></button>
          </span>
        </li>;
      })}
    </ul>
  </div>;
}

function HeroFigure({ label, value }: Readonly<{ label: string; value: number }>) {
  return <div className="focus-hero-rule pl-3">
    <dd className="text-2xl font-semibold tabular-nums sm:text-[1.75rem]">{value}</dd>
    <dt className="text-sm focus-hero-muted">{label}</dt>
  </div>;
}

function TodayItem({ onOpen, row }: Readonly<{ onOpen: (event: { preventDefault: () => void }) => void; row: TodayRow }>) {
  return <li>
    <a className="focus-inset group flex min-h-16 items-center gap-3 px-3 py-3 transition-colors hover:bg-task-text/5 focus-visible:bg-task-text/5" href={row.path} onClick={onOpen}>
      <span aria-hidden className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", row.overdue ? "bg-task-overdue/10 text-task-overdue" : "focus-row-icon text-task-text")}>{row.overdue ? <TriangleAlert className="size-5" /> : <ListChecks className="size-5" />}</span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-base font-semibold leading-snug">{row.title}</span>
        <span className={cn("mt-0.5 flex items-center gap-1 text-sm", row.overdue ? "font-semibold text-task-overdue" : "text-task-text-muted")}>
          {row.overdue ? <TriangleAlert aria-hidden className="size-4 shrink-0" /> : null}{row.when}
        </span>
      </span>
      <span className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border border-task-border focus-row-action px-3.5 text-sm font-semibold text-task-text">{row.action}<ChevronRight aria-hidden className="size-4" /></span>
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
