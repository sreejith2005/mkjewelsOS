import {AlertTriangle,ArrowRight,CalendarClock,CheckCircle2,Send,Timer,UserX,Workflow} from "lucide-react";
import {Fragment,Suspense,useEffect,useState,type ReactNode} from "react";
import {FMS_TASKS_BOARD_BASE} from "@jewelos/core";
import {useAuth} from "@/auth/AuthContext";
import {titleCase} from "@/lib/format";
import {cn} from "@/lib/utils";
import {fetchHomeSummary} from "@/features/analytics/api";
import {ErrorPanel,LoadingPanels,StatusDot} from "@/features/analytics/components";
import {useAsyncData} from "@/features/analytics/useAsyncData";
import {subscribeToInbox} from "@/features/notifications/api";
import {useTenantRealtimeRefresh} from "@/features/realtime/useTenantRealtimeRefresh";
import {KpiCard,ProgressRing} from "@/components/ds";
import type {HomeSummary,HomeTask} from "@/features/analytics/types";
import {HomeTeamSection,useTeamToday} from "./HomeTeam";
import {HomeWorkCards,dueLabel} from "./HomeWorkCards";
import {HomeDelegationSection} from "./HomeDelegation";
import {HomeFollowCard,useDelegatedWork,useSupervisedFollowUps,type HomeFollowTab} from "./HomeFollowUps";
import {HOME_SECTIONS,HomeCustomise,orderedHomeSections,useHomeLayout,type HomeSection} from "./HomeCustomise";
import {useMyWork} from "./useMyDay";
import {lazyPage} from "@/lib/lazyPage";
import {useGoogleCalendarWeek} from "./useGoogleCalendarWeek";

// The reports (former Dashboard) load only when Home shows them, after the personal sections.
const PersonReportSheet=lazyPage("person-report",()=>import("@/features/people/PersonReportSheet").then((module)=>({default:module.PersonReportSheet})));
const DashboardView=lazyPage("home-reports",()=>import("@/features/analytics/DashboardView").then((module)=>({default:module.DashboardView})));

function greeting(timezone:string){const hour=Number(new Intl.DateTimeFormat("en-IN",{hour:"2-digit",hour12:false,timeZone:timezone}).format(new Date()));return hour<12?"Good Morning":hour<17?"Good Afternoon":"Good Evening";}
function when(value:string|null|undefined,fallback="Any time"){return value?new Date(value).toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short"}):fallback;}
const dayKey=(date:Date,timezone:string)=>new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
const taskPath=(task:HomeTask)=>`/tasks?task_id=${encodeURIComponent(task.id)}`;

/**
 * Home, in the enterprise layout (CodeXr "Dashboard v63" reference, MK Jewels
 * colours), in the owner's order (2026-12-09): welcome; Quick delegation for
 * people granted it (nothing, not an empty box, for everyone else); "My tasks"
 * (the day's hero card and four figures); "Needs attention now" beside the
 * week and what is due (upcoming); then the optional sections each person can
 * hide with "Customise". Every figure comes from get_home_summary
 * (and get_employee_task_progress for leaders); nothing is estimated.
 *
 * The four figures answer "what is late, and who is behind": leaders see their
 * own overdue work, the team's on-time completions, how many people are behind
 * today and what they delegated; everyone else sees overdue, due today, done and
 * delegated. Below the work cards, "Delegated by you" (get_my_delegated_work)
 * and, for Process Coordinators, "Follow-ups for you" (get_supervised_work_v1).
 *
 * `canQuickDelegate` is App's decision on tasks.quick_delegation (an explicit
 * grant, 0517) with the Tasks section open; the pinned-people RPCs check the
 * same permission. `canVoice` (tasks.voice_assign) decides mic or Type.
 */
export function HomeView({canManageOthers=false,canQuickDelegate=false,canReports=false,canVoice=true,focusReports=false,onNavigate}:{canManageOthers?:boolean;canQuickDelegate?:boolean;/** Dashboard section access: the reports now live on Home (2026-12-09). */canReports?:boolean;canVoice?:boolean;/** Opened from /dashboard: scroll to the reports. */focusReports?:boolean;notificationsPath?:string|undefined;onNavigate:(path:string)=>void}){
  const {branch,profile}=useAuth(); const [refreshSignal,setRefreshSignal]=useState(0); const {data,error,loading,retry}=useAsyncData(fetchHomeSummary,[profile?.id]); const {team,refresh:refreshTeam}=useTeamToday(profile?.user_role);
  const delegated=useDelegatedWork(profile?.id,refreshSignal); const followUps=useSupervisedFollowUps(profile?.id,refreshSignal);
  const [layout,changeLayout]=useHomeLayout(profile?.id); const [workRange,setWorkRange]=useState<"overall"|"today">("overall"); const myWork=useMyWork(profile?.id,workRange,refreshSignal); const [followTab,setFollowTab]=useState<HomeFollowTab>("delegated");
  // A pinned person's name opens their full report here instead of leaving Home.
  const [person,setPerson]=useState<{id:string;name:string;subtitle:string|null}|null>(null);
  // The hero shows each person their own day; directors (Super Admin, Admin) start on the team (owner, 2026-12-09).
  const [heroChoice,setHeroChoice]=useState<"me"|"team"|null>(null);
  useEffect(()=>{if(!focusReports||!data)return;const timer=window.setTimeout(()=>document.getElementById("home-reports")?.scrollIntoView({behavior:"smooth",block:"start"}),300);return()=>window.clearTimeout(timer);},[focusReports,data]);
  useEffect(()=>profile?.id ? subscribeToInbox(profile.id,()=>{void retry();}) : undefined,[profile?.id,retry]);
  useTenantRealtimeRefresh({tenantId:profile?.tenant_id,topics:["tasks","fms","crm","organization","settings"],refresh:()=>{refreshTeam();setRefreshSignal((value)=>value+1);return retry();}});
  if(loading)return <section className="min-h-[calc(100dvh-7.875rem)]"><LoadingPanels count={6}/></section>;
  if(error)return <section className="min-h-[calc(100dvh-7.875rem)]"><ErrorPanel message={error} onRetry={retry}/></section>;
  if(!data)return null;
  const tz=data.timezone;
  // The person's own tasks, Overall or Today, with the Tasks page's numbers (owner, 2026-12-09). Until they load, the open list.
  const dayTasks=myWork?myWork.tasks:data.tasks.length; const completed=myWork?myWork.done:0; const openTasks=data.tasks.filter((task)=>task.status!=="completed"); const priority=openTasks.filter((task)=>task.priority==="high");
  const heroScope=heroChoice??(profile?.user_role==="super_admin"||profile?.user_role==="admin"?"team":"me");
  const teamHero=team&&heroScope==="team"?team.summary:null; const pct=teamHero?(teamHero.assigned?Math.round(teamHero.completed/teamHero.assigned*100):0):(dayTasks?Math.round(completed/dayTasks*100):0);
  const overdue=openTasks.filter((task)=>task.overdue).length+data.fms_stages.filter((stage)=>stage.sla_breached).length;
  const attention=[...openTasks.filter((task)=>task.overdue),...priority.filter((task)=>!task.overdue)].slice(0,4);
  const attentionCount=new Set([...openTasks.filter((task)=>task.overdue),...priority].map((task)=>task.id)).size;
  const fmsWaiting=data.fms_starters.length+data.fms_stages.length; const fmsCount=myWork?myWork.fms:fmsWaiting;
  const firstName=profile?.employee_name.split(" ")[0]??"there";
  const today=new Date();
  const todayKey=dayKey(today,tz);
  const dueTodayCount=openTasks.filter((task)=>task.due_at&&dayKey(new Date(task.due_at),tz)===todayKey).length;
  const peopleWithWork=team?team.progress.employees.filter((row)=>row.assigned>0||row.overdue>0):[];
  const peopleBehind=peopleWithWork.filter((row)=>row.overdue>0).length;
  const delegatedCard=<KpiCard icon={Send} label="Delegated by you" onClick={()=>{if(!delegated?.rows.length||!show("follow_ups")){onNavigate("/tasks");return;}setFollowTab("delegated");window.requestAnimationFrame(()=>(document.getElementById("home-follow-card")??document.getElementById("home-delegated-heading"))?.scrollIntoView({behavior:"smooth",block:"start"}));}} sub={delegated?(delegated.overdue?<span className="font-semibold text-task-overdue">{delegated.overdue} overdue</span>:`${delegated.completed_recent} done this week`):"Work you gave others"} value={delegated?delegated.open:"—"}/>;
  const dateLine=today.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long",timeZone:tz});
  const show=(id:HomeSection)=>!layout.hidden.includes(id);
  // Team figures live in the reports when the person can see them; otherwise Home keeps its own.
  const teamOnHome=team&&!canReports?team:null;
  const attentionPanel=<section aria-labelledby="home-attention-heading" className={`flex flex-col rounded-[1.375rem] border bg-task-bg/90 p-4 shadow-card ${attention.length?"border-task-overdue/25":"border-task-border"}`}>
    <div className="mb-3 flex items-center justify-between gap-3">
      <div className="min-w-0"><h2 className="flex items-center gap-2 text-base font-semibold" id="home-attention-heading"><AlertTriangle aria-hidden className={`size-4 ${attention.length?"text-task-overdue":"text-task-text-muted"}`}/>Needs attention now</h2><p className="mt-0.5 text-xs text-task-text-muted">Overdue first, then high priority</p></div>
      <button className="group inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-gold-secondary transition-colors hover:bg-gold/10" onClick={()=>onNavigate("/tasks")} type="button">View all<ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5"/></button>
    </div>
    {attention.length?<ul className="grid gap-2 sm:grid-cols-2">{attention.map((task)=>{const path=taskPath(task);return <li className="min-w-0" key={task.id}><a className="flex min-h-14 items-start gap-2.5 rounded-xl border border-task-border px-3 py-2 transition-colors hover:border-gold/40 hover:bg-gold/5" href={path} onClick={(event)=>{event.preventDefault();onNavigate(path);}}><span className="mt-1.5"><StatusDot tone={task.overdue?"danger":"warning"}/></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{task.title}</span><span className="block truncate text-xs text-task-text-muted">{task.overdue?"Overdue":"High priority"} · Due {when(task.due_at)}</span></span></a></li>;})}</ul>
      :<p className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-task-border px-3 py-6 text-center text-sm text-task-text-muted"><CheckCircle2 aria-hidden className="mr-2 size-4 text-success"/>Nothing is overdue or urgent. Well done.</p>}
  </section>;
  const sections:Record<HomeSection,ReactNode>={
    quick_delegation:canQuickDelegate&&profile&&show("quick_delegation")?<HomeDelegationSection canVoice={canVoice} onNavigate={onNavigate} onOpenPerson={(pinned)=>setPerson({id:pinned.id,name:pinned.name,subtitle:[pinned.designation,pinned.departmentName,pinned.branchName].filter(Boolean).join(" · ")||null})} profile={profile} refreshSignal={refreshSignal}/>:null,
    my_tasks:show("my_tasks")?<section aria-label="My tasks" className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <HeroCard completed={completed} fms={fmsCount} onNavigate={onNavigate} onRange={setWorkRange} onScope={team?setHeroChoice:null} pct={pct} range={workRange} tasks={dayTasks} team={teamHero}/>
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <KpiCard featured icon={AlertTriangle} label="Your overdue" onClick={()=>onNavigate("/tasks")} sub={overdue?"Tasks and FMS steps past due":"Nothing is past due"} value={overdue}/>
          {teamOnHome?<>
            <KpiCard icon={Timer} label="Team done on time" onClick={()=>onNavigate("/task-templates?tab=overview")} sub={`${teamOnHome.summary.completed} of ${teamOnHome.summary.assigned} done today`} value={teamOnHome.summary.on_time_completed??0}/>
            <KpiCard icon={UserX} label="People behind" onClick={()=>onNavigate("/task-templates?tab=people")} sub={peopleBehind?<span className="font-semibold text-task-overdue">{peopleBehind} of {peopleWithWork.length} have overdue work</span>:`All ${peopleWithWork.length} on track`} value={peopleBehind}/>
          </>:<>
            <KpiCard icon={CalendarClock} label="Due today" onClick={()=>onNavigate("/tasks")} sub="Still open" value={dueTodayCount}/>
            <KpiCard icon={CheckCircle2} label="Done" onClick={()=>onNavigate("/tasks")} sub={workRange==="today"?`Of your ${dayTasks} for today`:`Of your ${dayTasks} tasks`} value={completed}/>
          </>}
          {delegatedCard}
        </div>
      </section>:null,
    attention:<div className={show("attention")?"grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(18rem,1fr)]":"grid gap-4 lg:grid-cols-[minmax(18rem,28rem)]"}>
        {show("attention")?attentionPanel:null}
        <DateCard onNavigate={onNavigate} profileId={profile?.id} summary={data} today={today}/>
      </div>,
    follow_ups:show("follow_ups")?<HomeFollowCard delegated={delegated} followUps={followUps} onNavigate={onNavigate} onTab={setFollowTab} tab={followTab} timezone={tz}/>:null,
    work:show("work")?<section aria-labelledby="home-work-heading"><div className="mb-3 flex items-end justify-between gap-3"><div className="min-w-0"><h2 className="text-lg font-semibold" id="home-work-heading">Your work</h2><p className="mt-0.5 text-sm text-task-text-muted lg:hidden">Swipe or tap a type to switch.</p></div></div><HomeWorkCards data={data} onNavigate={onNavigate}/></section>:null,
    // Leaders without the reports keep the team's day here; everyone with them gets the reports.
    reports:teamOnHome?<HomeTeamSection onNavigate={onNavigate} team={teamOnHome}/>:canReports&&show("reports")?<section aria-labelledby="home-reports-heading" className="scroll-mt-24 space-y-3" id="home-reports">
        <div><h2 className="text-lg font-semibold" id="home-reports-heading">Reports</h2><p className="mt-0.5 text-sm text-task-text-muted">Employee performance, Management insights and Supervision, formerly the Dashboard.</p></div>
        <Suspense fallback={<div aria-label="Loading reports" className="skeleton h-64 rounded-2xl" role="status"/>}><DashboardView embedded onNavigate={onNavigate}/></Suspense>
      </section>:null,
  };
  return <section className="text-task-text">
    <header className="mb-5 flex flex-col gap-3 duration-300 animate-in fade-in slide-in-from-bottom-1 sm:mb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-[1.75rem] font-semibold leading-tight tracking-tight sm:text-[2.25rem]">{greeting(tz)}, {firstName}</h1>
        <p className="mt-1 text-sm text-task-text-muted">{dateLine} · {attentionCount?`${attentionCount} ${attentionCount===1?"thing needs":"things need"} your attention`:"Nothing needs your attention right now"}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full border border-gold/30 bg-gold/10 px-3 py-1 font-semibold text-gold-secondary">{titleCase(profile?.user_role??data.profile.role)}</span>
        <span className="rounded-full border border-task-border bg-task-bg/80 px-3 py-1 font-medium text-task-text-muted">{data.profile.branch_name??branch?.name??"Branch unavailable"}</span>
        {profile?<HomeCustomise canManageOthers={canManageOthers} layout={layout} onChange={changeLayout} options={HOME_SECTIONS.filter((option)=>(option.id!=="quick_delegation"||canQuickDelegate)&&(option.id!=="reports"||canReports))} selfId={profile.id}/>:null}
      </div>
    </header>

    <div className="space-y-6">
      {orderedHomeSections(layout.order).map((id)=><Fragment key={id}>{sections[id]}</Fragment>)}
    </div>
    {person&&profile?<Suspense fallback={null}><PersonReportSheet onClose={()=>setPerson(null)} onNavigate={onNavigate} person={person} selfId={profile.id}/></Suspense>:null}
  </section>;
}

function HeroCard({completed,fms,onNavigate,onRange,onScope,pct,range,tasks,team}:{completed:number;fms:number;onNavigate:(path:string)=>void;/** Overall (every task given to you) or Today, for your own figures. */onRange:(range:"overall"|"today")=>void;/** Leaders switch between their own figures and the team's; null hides the switch. */onScope:((scope:"me"|"team")=>void)|null;pct:number;range:"overall"|"today";tasks:number;team:{assigned:number;completed:number;overdue:number}|null}){
  const pill=(active:boolean)=>`min-h-8 rounded-full px-3 transition-colors ${active?"bg-gold-sheen text-on-gold":"text-gold-secondary hover:text-white"}`;
  return <section aria-labelledby="home-hero-heading" className="surface-dark relative flex flex-col justify-center overflow-hidden rounded-[1.75rem] border border-gold/20 bg-obsidian p-5 text-white shadow-lift duration-500 animate-in fade-in dark:bg-charcoal sm:p-7">
    <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 size-80 rounded-full bg-[radial-gradient(circle,rgb(var(--color-gold)/0.22),transparent_70%)]"/>
    <div aria-hidden className="pointer-events-none absolute -bottom-28 left-1/3 size-72 rounded-full bg-[radial-gradient(circle,rgb(var(--color-gold-secondary)/0.12),transparent_70%)]"/>
    <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap gap-2">
          {onScope?<div aria-label="Show figures for" className="inline-flex rounded-full border border-gold/30 bg-gold/10 p-0.5 text-xs font-semibold" role="group">
            {([["me","Me"],["team","My team"]] as const).map(([id,label])=>{const active=(id==="team")===Boolean(team);return <button aria-pressed={active} className={pill(active)} key={id} onClick={()=>onScope(id)} type="button">{label}</button>;})}
          </div>:null}
          {team?null:<div aria-label="Period" className="inline-flex rounded-full border border-gold/30 bg-gold/10 p-0.5 text-xs font-semibold" role="group">
            {([["overall","Overall"],["today","Today"]] as const).map(([id,label])=><button aria-pressed={range===id} className={pill(range===id)} key={id} onClick={()=>onRange(id)} type="button">{label}</button>)}
          </div>}
        </div>
        <h2 className="mt-3 text-[1.6rem] font-semibold leading-tight sm:text-[2rem]" id="home-hero-heading">{team?"Team completion today":range==="today"?"Today’s Completion":"Your Completion"}</h2>
        <p className="mt-1 max-w-md text-sm text-champagne/75">{team?(team.assigned?`${team.completed} of ${team.assigned} team tasks scheduled today are done.`:"No team tasks are scheduled for today."):tasks?(range==="today"?`${completed} of your ${tasks} tasks for today are done.`:`${completed} of your ${tasks} tasks are done.`):range==="today"?"You have no tasks for today.":"You have no tasks yet."}</p>
        <dl className="mt-5 grid max-w-md grid-cols-3 divide-x divide-gold/15">
          {team?<><HeroStat label="Team tasks" value={team.assigned}/><HeroStat label="Done" value={team.completed}/><HeroStat label="Overdue" value={team.overdue}/></>:<><HeroStat label="Tasks" value={tasks}/><HeroStat label="Done" value={completed}/><HeroStat label="FMS" value={fms}/></>}
        </dl>
        <div className="mt-5 flex flex-wrap gap-2">
          <button className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-obsidian shadow-card transition hover:brightness-95" onClick={()=>onNavigate(team?"/task-templates?tab=overview":"/tasks")} type="button">{team?"Task Control":"Open tasks"}<ArrowRight aria-hidden className="size-4"/></button>
          <button className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-gold/35 px-4 text-sm font-semibold text-gold-secondary transition hover:bg-gold/10" onClick={()=>onNavigate(FMS_TASKS_BOARD_BASE)} type="button"><Workflow aria-hidden className="size-4"/>FMS tasks</button>
        </div>
      </div>
      <ProgressRing className="size-28 self-center text-gold sm:size-36" label="done" value={pct}/>
    </div>
  </section>;
}

function HeroStat({label,value}:{label:string;value:number}){return <div className="flex min-w-0 flex-col-reverse px-3 first:pl-0"><dt className="truncate text-[11px] font-medium uppercase tracking-[0.14em] text-champagne/60">{label}</dt><dd className="text-[1.65rem] font-semibold leading-tight tracking-tight tabular-nums text-white">{value}</dd></div>;}

/**
 * Today's date and this week. Each day is a button: choosing it lists the open
 * work due that day (dots mark days with something due); today is chosen first.
 */
function DateCard({onNavigate,profileId,summary,today}:{onNavigate:(path:string)=>void;profileId?:string|undefined;summary:HomeSummary;today:Date}){
  const tz=summary.timezone; const todayKey=dayKey(today,tz); const [selected,setSelected]=useState(todayKey);
  const weekday=new Date(`${todayKey}T00:00:00Z`).getUTCDay(); const monday=new Date(`${todayKey}T00:00:00Z`); monday.setUTCDate(monday.getUTCDate()-((weekday+6)%7));
  const week=Array.from({length:7},(_,index)=>{const date=new Date(monday);date.setUTCDate(monday.getUTCDate()+index);return date;});
  // Google Calendar events for this week, when the person has connected it (Settings > Google Calendar).
  const weekFrom=`${monday.toISOString().slice(0,10)}T00:00:00+05:30`; const weekEnd=new Date(monday); weekEnd.setUTCDate(monday.getUTCDate()+7);
  const googleEvents=useGoogleCalendarWeek(profileId,weekFrom,`${weekEnd.toISOString().slice(0,10)}T00:00:00+05:30`);
  const eventDay=(value:string,allDay:boolean)=>allDay?value.slice(0,10):dayKey(new Date(value),tz);
  const open=summary.tasks.filter((task)=>task.status!=="completed"&&task.due_at);
  const dueCount=new Map<string,number>(); for(const task of open){const key=dayKey(new Date(task.due_at),tz);dueCount.set(key,(dueCount.get(key)??0)+1);}
  // Dots also mark days with Google events; the "due" figures count tasks only.
  const marked=new Map(dueCount); for(const event of googleEvents??[]){const key=eventDay(event.start,event.allDay);marked.set(key,(marked.get(key)??0)+1);}
  const isToday=selected===todayKey; const selectedDate=new Date(`${selected}T00:00:00Z`);
  const dayName=isToday?"today":selectedDate.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"short",timeZone:"UTC"});
  const due=open.filter((task)=>dayKey(new Date(task.due_at),tz)===selected).sort((a,b)=>a.due_at.localeCompare(b.due_at));
  const dayEvents=(googleEvents??[]).filter((event)=>eventDay(event.start,event.allDay)===selected);
  const nextIndex=isToday?due.findIndex((task)=>new Date(task.due_at).getTime()>=today.getTime()):-1;
  return <section aria-labelledby="home-date-heading" className="flex flex-col rounded-[1.75rem] border border-task-border bg-task-bg/90 p-5 shadow-card duration-500 animate-in fade-in supports-[backdrop-filter]:backdrop-blur-sm">
    <div className="flex items-center gap-3">
      <span className="text-[2.75rem] font-semibold leading-none tracking-tight text-gold-secondary tabular-nums">{today.toLocaleDateString("en-IN",{day:"2-digit",timeZone:tz})}</span>
      <div className="min-w-0"><h2 className="text-base font-semibold" id="home-date-heading">{today.toLocaleDateString("en-IN",{weekday:"long",timeZone:tz})}</h2><p className="text-xs text-task-text-muted">{today.toLocaleDateString("en-IN",{month:"long",year:"numeric",timeZone:tz})} · {dueCount.get(todayKey)??0} due today</p></div>
    </div>
    <div aria-label="This week: choose a day" className="mt-4 grid grid-cols-7 gap-1 rounded-2xl bg-task-muted p-1" role="group">
      {week.map((date)=>{const key=date.toISOString().slice(0,10);const chosen=key===selected;const count=dueCount.get(key)??0;const dot=(marked.get(key)??0)>0;const label=`${date.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long",timeZone:"UTC"})}${key===todayKey?" (today)":""}: ${count} due`;return <button aria-current={key===todayKey?"date":undefined} aria-label={label} aria-pressed={chosen} className={cn("flex min-h-12 flex-col items-center rounded-xl py-1.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60",chosen?"bg-gold-sheen text-on-gold shadow-gold":key===todayKey?"text-gold-secondary ring-1 ring-gold/40 hover:bg-task-bg":"text-task-text-muted hover:bg-task-bg")} key={key} onClick={()=>setSelected(key)} type="button"><span className="text-[10px] font-semibold uppercase">{date.toLocaleDateString("en-IN",{weekday:"narrow",timeZone:"UTC"})}</span><span className={cn("text-sm font-semibold tabular-nums",!chosen&&"text-task-text")}>{date.getUTCDate()}</span><span aria-hidden className={cn("mt-0.5 size-1 rounded-full",dot?(chosen?"bg-on-gold":"bg-gold"):"bg-transparent")}/></button>;})}
    </div>
    <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-task-text-muted">Due {dayName}</p>
    <ul aria-label={`Due ${dayName}`} className="mt-1.5 flex-1 space-y-2">
      {due.slice(0,4).map((task,index)=><li key={task.id}><button className="flex w-full items-center gap-3 rounded-xl border border-task-border bg-task-bg px-3 py-2 text-left transition-colors hover:border-gold/40 hover:bg-gold/5" onClick={()=>onNavigate(taskPath(task))} type="button">
        <span className="w-[4.25rem] shrink-0 whitespace-nowrap text-xs font-semibold tabular-nums text-task-text-muted">{new Date(task.due_at).toLocaleTimeString("en-IN",{hour:"numeric",minute:"2-digit",timeZone:tz})}</span>
        <span aria-hidden className={cn("h-8 w-1 shrink-0 rounded-full",task.overdue?"bg-task-overdue":task.priority==="high"?"bg-task-warning":"bg-gold")}/>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{task.title}</span>
        {task.overdue?<span className="shrink-0 rounded-full bg-task-overdue/10 px-2 py-0.5 text-[11px] font-semibold text-task-overdue">Overdue</span>:index===nextIndex?<span className="shrink-0 rounded-full bg-gold/15 px-2 py-0.5 text-[11px] font-semibold text-gold-secondary">Next</span>:null}
      </button></li>)}
      {due.length===0?<li className="rounded-xl border border-dashed border-task-border px-3 py-4 text-center text-sm text-task-text-muted">{isToday?"Nothing else is due today.":`Nothing is due ${dayName}.`}</li>:null}
      {due.length>4?<li><button className="w-full rounded-xl px-3 py-1.5 text-xs font-semibold text-gold-secondary hover:bg-gold/10" onClick={()=>onNavigate("/tasks")} type="button">{due.length-4} more due {isToday?dueLabel(due[4]?.due_at,tz).split(",")[0]?.toLowerCase():dayName}</button></li>:null}
    </ul>
    {dayEvents.length?<>
      <p className="mt-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-task-text-muted"><CalendarClock aria-hidden className="size-3.5"/>Google Calendar</p>
      <ul aria-label={`Google Calendar ${dayName}`} className="mt-1.5 space-y-1.5">
        {dayEvents.slice(0,5).map((event)=><li key={event.id}><a className="flex items-center gap-3 rounded-xl border border-task-border px-3 py-2 text-sm transition-colors hover:border-gold/40 hover:bg-gold/5" href={event.link??undefined} rel="noopener noreferrer" target="_blank">
          <span className="w-[4.25rem] shrink-0 whitespace-nowrap text-xs font-semibold tabular-nums text-task-text-muted">{event.allDay?"All day":new Date(event.start).toLocaleTimeString("en-IN",{hour:"numeric",minute:"2-digit",timeZone:tz})}</span>
          <span aria-hidden className="h-6 w-1 shrink-0 rounded-full bg-task-border"/>
          <span className="min-w-0 flex-1 truncate">{event.title}</span>
        </a></li>)}
        {dayEvents.length>5?<li className="px-3 text-xs text-task-text-muted">{dayEvents.length-5} more in Google Calendar</li>:null}
      </ul>
    </>:null}
  </section>;
}
