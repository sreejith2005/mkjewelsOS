import {CalendarClock,CheckCircle2,ChevronRight,Workflow,type IconType} from "@/components/icons";
import {Chip,Dot,IconTile,LinkButton,Ring,type Tone} from "@/components/kit";
import {Fragment,Suspense,useEffect,useState,type ReactNode} from "react";
import {FMS_TASKS_BOARD_BASE,taskListPath} from "@jewelos/core";
import {useAuth} from "@/auth/AuthContext";
import {cn} from "@/lib/utils";
import {fetchHomeSummary} from "@/features/analytics/api";
import {ErrorPanel,LoadingPanels} from "@/features/analytics/components";
import {useAsyncData} from "@/features/analytics/useAsyncData";
import {subscribeToInbox} from "@/features/notifications/api";
import {useTenantRealtimeRefresh} from "@/features/realtime/useTenantRealtimeRefresh";
import type {HomeSummary} from "@/features/analytics/types";
import {useTeamToday} from "./HomeTeam";
import {HomeWorkCards,dueLabel,nextWork} from "./HomeWorkCards";
import {HomeDelegationSection} from "./HomeDelegation";
import {HomeFollowCard,useDelegatedWork,useSupervisedFollowUps,type HomeFollowTab} from "./HomeFollowUps";
import {HOME_SECTIONS,HomeCustomise,orderedHomeSections,useHomeLayout,type HomeSection} from "./HomeCustomise";
import {useMyWork} from "./useMyDay";
import {lazyPage} from "@/lib/lazyPage";
import {useGoogleCalendarWeek} from "./useGoogleCalendarWeek";
import {fallbackCalendarItems,useHomeCalendar,type CalendarItem} from "./useHomeCalendar";
import type {DelegatedWork} from "@jewelos/core";
import {useFeatureOpen} from "@/lib/features";

// The person's own performance; every other report is in Reports (owner 2026-12-23).
const PersonReportSheet=lazyPage("person-report",()=>import("@/features/people/PersonReportSheet").then((module)=>({default:module.PersonReportSheet})));
// Clients shifted to the person's store, for people with CRM V2 only.
const HomeAttendance=lazyPage("home-attendance",()=>import("./HomeAttendance").then((module)=>({default:module.HomeAttendance})));
const HomeShiftedClients=lazyPage("home-shifted-clients",()=>import("./HomeShiftedClients").then((module)=>({default:module.HomeShiftedClients})));
// "Your work" for Process Coordinators: their own work and the departments they coordinate (0598).
const HomePcReminders=lazyPage("home-pc-reminders",()=>import("./HomePcReminders").then((module)=>({default:module.HomePcReminders})));
const HomePcWork=lazyPage("home-pc-work",()=>import("./HomePcWork").then((module)=>({default:module.HomePcWork})));
// Who has checked in, for Process Coordinators (0664).
const HomeTeamCheckIn=lazyPage("home-team-check-in",()=>import("./HomeTeamCheckIn").then((module)=>({default:module.HomeTeamCheckIn})));
const DashboardView=lazyPage("home-reports",()=>import("@/features/analytics/DashboardView").then((module)=>({default:module.DashboardView})));

function greeting(timezone:string){const hour=Number(new Intl.DateTimeFormat("en-IN",{hour:"2-digit",hour12:false,timeZone:timezone}).format(new Date()));return hour<12?"Good morning":hour<17?"Good afternoon":"Good evening";}
/** A section the person may open, offered on Home on a phone. */
export type HomeApp=Readonly<{key:string;label:string;path:string;Icon:IconType;tone:Tone}>;
const dayKey=(date:Date,timezone:string)=>new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
const calendarPath=(item:CalendarItem)=>taskListPath({taskId:item.id,view:item.delegated?"delegated":"mine"});

/**
 * Home in the premium design (docs/design/premium): the day's hero with the four
 * figures, today's attendance, the everyday sections on a phone, "Do next" beside the
 * week, then the sections each person can hide and reorder with "Customise".
 * Every figure comes from get_home_summary (and get_employee_task_progress for
 * leaders); nothing is estimated.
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
export function HomeView({apps=[],attendance=false,canManageOthers=false,canQuickDelegate=false,canReports=false,canVoice=true,crmV2=false,focusReports=false,onNavigate}:{apps?:readonly HomeApp[];/** The person may open Attendance and check in. */attendance?:boolean;canManageOthers?:boolean;canQuickDelegate?:boolean;/** Dashboard section access: "My performance" at the end of Home. */canReports?:boolean;canVoice?:boolean;/** CRM V2 access: clients shifted to the person's store show here. */crmV2?:boolean;/** Opened from /dashboard: scroll to My performance. */focusReports?:boolean;notificationsPath?:string|undefined;onNavigate:(path:string)=>void}){
  const {branch,profile}=useAuth(); const [refreshSignal,setRefreshSignal]=useState(0); const [inboxSignal,setInboxSignal]=useState(0); const {data,error,loading,retry}=useAsyncData(fetchHomeSummary,[profile?.id]); const {team,refresh:refreshTeam}=useTeamToday(profile?.user_role);
  const delegated=useDelegatedWork(profile?.id,refreshSignal); const followUps=useSupervisedFollowUps(profile?.id,refreshSignal);
  const [layout,changeLayout]=useHomeLayout(profile?.id); const [workRange,setWorkRange]=useState<"overall"|"today">("today"); const myWork=useMyWork(profile?.id,workRange,refreshSignal); const [followTab,setFollowTab]=useState<HomeFollowTab>("delegated");
  // A pinned person's name opens their full report here instead of leaving Home.
  const [person,setPerson]=useState<{id:string;name:string;subtitle:string|null;range?:"overall"|"today";list?:"assigned"|"remaining"|"overdue"|"completed"}|null>(null);
  // The hero shows each person their own day; directors (Super Admin, Admin) start on the team (owner, 2026-12-09).
  const [heroChoice,setHeroChoice]=useState<"me"|"team"|null>(null);
  useEffect(()=>{if(!focusReports||!data)return;const timer=window.setTimeout(()=>document.getElementById("home-reports")?.scrollIntoView({behavior:"smooth",block:"start"}),300);return()=>window.clearTimeout(timer);},[focusReports,data]);
  useEffect(()=>profile?.id ? subscribeToInbox(profile.id,()=>{setInboxSignal((value)=>value+1);void retry();}) : undefined,[profile?.id,retry]);
  useTenantRealtimeRefresh({tenantId:profile?.tenant_id,topics:["tasks","fms","crm","organization","settings"],refresh:()=>{refreshTeam();setRefreshSignal((value)=>value+1);return retry();}});
  const featureOpen=useFeatureOpen();
  if(loading)return <section className="min-h-[calc(100dvh-7.875rem)]"><LoadingPanels count={6}/></section>;
  if(error)return <section className="min-h-[calc(100dvh-7.875rem)]"><ErrorPanel message={error} onRetry={retry}/></section>;
  if(!data)return null;
  const tz=data.timezone;
  const heroScope=heroChoice??(profile?.user_role==="super_admin"||profile?.user_role==="admin"?"team":"me");
  const teamHero=team&&heroScope==="team"?team.summary:null;
  // One set of figures (owner, 2026-12-09): tasks and FMS work together, Today (the default) or Overall,
  // or the team's day for leaders. total = pending + done + overdue. Until the person's own figures load
  // there are none: the short list below is a preview, not a count.
  const figures:Figures|null=teamHero?{total:teamHero.assigned,done:teamHero.completed,overdue:teamHero.overdue,pending:Math.max(0,teamHero.remaining-teamHero.overdue)}
    :myWork.work;
  const next=nextWork(data);
  const firstName=profile?.employee_name.split(" ")[0]??"there";
  const today=new Date();
  // Each figure opens exactly the work it counts, tasks and FMS together: the person's own in their report, the team's in Task Control.
  const openFigure=(status?:"pending"|"overdue"|"completed")=>{
    if(teamHero){onNavigate("/task-templates?tab=overview&range=today");return;}
    // Without the performance section there is no report to open; the Tasks page is the nearest list.
    if(!canReports){onNavigate(taskListPath({view:"mine",scope:status==="overdue"?"overdue":workRange,...(status?{status}:{})}));return;}
    if(profile)setPerson({id:profile.id,name:profile.employee_name,subtitle:null,range:workRange,list:status==="pending"?"remaining":status??"assigned"});
  };
  const dateLine=today.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long",timeZone:tz});
  const show=(id:HomeSection)=>!layout.hidden.includes(id)&&(id!=="follow_ups"||featureOpen("home.follow_ups"));
  const attentionPanel=<section aria-labelledby="home-attention-heading" className="ds-card px-4 pb-2 pt-4 sm:px-5">
    <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-extrabold leading-6 tracking-[-0.02em]" id="home-attention-heading">Do next</h2><LinkButton aria-label="View all tasks" onClick={()=>onNavigate("/tasks")}>All tasks<ChevronRight size={14}/></LinkButton></div>
    {next.length?<ul className="mt-1 divide-y divide-task-border/70">{next.map((task)=>{const path=task.path;return <li key={task.key}><a className="-mx-2 flex min-h-[3.75rem] items-center gap-3 rounded-xl px-2 py-2 hover:bg-task-muted" href={path} onClick={(event)=>{event.preventDefault();onNavigate(path);}}><span aria-hidden className={cn("size-6 shrink-0 rounded-full border-2",task.overdue?"border-task-overdue":"border-task-text-muted/40")}/><span className="min-w-0 flex-1"><span className="line-clamp-2 break-words text-[15px] font-semibold leading-[1.3125rem]">{task.title}</span>{task.overdue||task.high?<span className="block text-[13px] text-task-text-muted">{task.overdue?`Due ${dueLabel(task.due,tz)}`:"High priority"}</span>:null}</span><Chip tone={task.overdue?"rose":"slate"}>{task.overdue?"Overdue":task.due?dueLabel(task.due,tz).replace(/^Today, /,""):"Start"}</Chip></a></li>;})}</ul>
      :<p className="flex items-center justify-center gap-2 px-3 py-8 text-center text-sm text-task-text-muted"><CheckCircle2 className="shrink-0 text-success" size={20} weight="fill"/>Nothing is waiting for you.</p>}
  </section>;
  const sections:Record<HomeSection,ReactNode>={
    quick_delegation:canQuickDelegate&&profile&&show("quick_delegation")?<HomeDelegationSection canVoice={canVoice} onNavigate={onNavigate} onOpenPerson={(pinned)=>setPerson({id:pinned.id,name:pinned.name,subtitle:[pinned.designation,pinned.departmentName,pinned.branchName].filter(Boolean).join(" · ")||null})} profile={profile} refreshSignal={refreshSignal}/>:null,
    my_tasks:<>{show("my_tasks")?<div className={cn("grid gap-4",attendance&&"lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]")}>
        <HeroCard attendance={attendance?<Suspense fallback={null}><HomeAttendance onNavigate={onNavigate} refreshSignal={refreshSignal} variant="strip"/></Suspense>:null} dateLine={dateLine} failed={!teamHero&&myWork.failed} figures={figures} onRetry={myWork.retry} greeting={`${greeting(tz)}, ${firstName}`} onFigure={openFigure} onNavigate={onNavigate} onRange={setWorkRange} onScope={team?setHeroChoice:null} range={workRange} team={Boolean(teamHero)}/>
        {attendance?<Suspense fallback={<div aria-hidden className="skeleton hidden min-h-40 rounded-[1.375rem] md:block"/>}><HomeAttendance onNavigate={onNavigate} refreshSignal={refreshSignal} variant="card"/></Suspense>:null}
      </div>:null}
      {apps.length?<nav aria-label="Everyday sections" className="mt-4 grid grid-cols-4 gap-1 md:hidden">{apps.slice(0,4).map((app)=><button className="flex min-w-0 flex-col items-center gap-2 rounded-2xl px-0.5 py-1.5 text-center text-[13px] font-semibold leading-4" key={app.key} onClick={()=>onNavigate(app.path)} type="button"><IconTile icon={app.Icon} size={56} tone={app.tone}/><span className="max-w-full break-words">{app.label}</span></button>)}</nav>:null}</>,
    attention:<div className={show("attention")?"grid items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]":"grid items-start gap-4 lg:grid-cols-[minmax(18rem,28rem)]"}>
        {show("attention")?attentionPanel:null}
        <DateCard delegated={delegated} onNavigate={onNavigate} profileId={profile?.id} refreshSignal={refreshSignal} summary={data} today={today}/>
      </div>,
    follow_ups:show("follow_ups")?<HomeFollowCard delegated={delegated} followUps={followUps} onNavigate={onNavigate} onTab={setFollowTab} tab={followTab} timezone={tz}/>:null,
    work:show("work")?<section aria-labelledby="home-work-heading"><div className="mb-3 flex items-end justify-between gap-3"><div className="min-w-0"><h2 className="text-lg font-extrabold tracking-[-0.02em]" id="home-work-heading">Your work</h2></div></div>{followUps?.isCoordinator&&featureOpen("home.your_work")?<Suspense fallback={<div aria-label="Loading your work" className="skeleton h-72 rounded-2xl" role="status"/>}><HomePcWork onNavigate={onNavigate} refreshSignal={refreshSignal}/></Suspense>:<HomeWorkCards data={data} onNavigate={onNavigate}/>}</section>:null,
    reports:canReports&&show("reports")?<section aria-labelledby="home-reports-heading" className="scroll-mt-24" id="home-reports">
        <Suspense fallback={<div aria-label="Loading your performance" className="skeleton h-64 rounded-2xl" role="status"/>}><DashboardView/></Suspense>
      </section>:null,
  };
  return <section className="text-task-text">
    <h1 className="sr-only">{greeting(tz)}, {firstName}</h1>
    <div className="space-y-4 md:space-y-5">
      {profile?<Suspense fallback={null}><HomePcReminders onNavigate={onNavigate} profileId={profile.id} refreshSignal={refreshSignal+inboxSignal} timezone={tz}/></Suspense>:null}
      {orderedHomeSections(layout.order).map((id)=><Fragment key={id}>{sections[id]}{id==="my_tasks"&&followUps?.isCoordinator&&featureOpen("home.team_check_in")?<Suspense fallback={null}><HomeTeamCheckIn onNavigate={onNavigate} refreshSignal={refreshSignal}/></Suspense>:null}{id==="my_tasks"&&crmV2&&branch&&featureOpen("home.shifted_clients")?<Suspense fallback={null}><HomeShiftedClients branchId={branch.id} branchName={branch.name} onNavigate={onNavigate} refreshSignal={refreshSignal}/></Suspense>:null}</Fragment>)}
      {profile?<div className="flex justify-center pt-1"><HomeCustomise canManageOthers={canManageOthers} layout={layout} onChange={changeLayout} options={HOME_SECTIONS.filter((option)=>(option.id!=="quick_delegation"||canQuickDelegate)&&(option.id!=="reports"||canReports))} selfId={profile.id}/></div>:null}
    </div>
    {person&&profile?<Suspense fallback={null}><PersonReportSheet {...(person.range?{initialRange:person.range}:{})} {...(person.list?{initialList:person.list}:{})} onClose={()=>setPerson(null)} onNavigate={onNavigate} person={person} selfId={profile.id}/></Suspense>:null}
  </section>;
}

type Figures=Readonly<{total:number;pending:number;done:number;overdue:number}>;
/** The day at a glance: how much is left, the ring, and the four figures, each opening its list. */
function HeroCard({attendance,dateLine,failed,figures,greeting:hello,onFigure,onNavigate,onRange,onRetry,onScope,range,team}:{attendance:ReactNode;dateLine:string;/** The last read failed. */failed:boolean;/** Null while the figures are not known. */figures:Figures|null;onRetry:()=>void;greeting:string;onFigure:(status?:"pending"|"overdue"|"completed")=>void;onNavigate:(path:string)=>void;/** Today (the default) or Overall, for your own figures. */onRange:(range:"overall"|"today")=>void;/** Leaders switch between their own figures and the team's; null hides the switch. */onScope:((scope:"me"|"team")=>void)|null;range:"overall"|"today";team:boolean}){
  const left=figures?figures.pending+figures.overdue:0;
  const pill=(active:boolean)=>cn("min-h-9 rounded-full px-3.5 text-[13px] font-semibold transition-colors",active?"bg-hero-gold text-on-gold":"text-hero-muted hover:text-hero-text");
  const period=team?" today":range==="today"?" today":"";
  const headline=!figures?failed?"Your figures did not load":"Loading your day…":!figures.total?(team?"No team tasks today":range==="today"?"No tasks for today":"No tasks yet"):left?`${left} ${team?"team ":""}${left===1?"task":"tasks"} left${period}`:"All done";
  const items:readonly Readonly<{label:string;value:number|undefined;dot:string;status?:"pending"|"overdue"|"completed"}>[]=[
    {label:"Overdue",value:figures?.overdue,dot:"bg-hero-danger",status:"overdue"},{label:"Pending",value:figures?.pending,dot:"bg-hero-muted",status:"pending"},{label:"Done",value:figures?.done,dot:"bg-hero-gold",status:"completed"},{label:team?"Team tasks":"Total tasks",value:figures?.total,dot:"bg-hero-text"}];
  return <section aria-labelledby="home-hero-heading" className="hero-card flex min-w-0 flex-col justify-center rounded-[1.625rem] p-5 md:px-7 md:py-6">
    <div className="flex items-center justify-between gap-3 md:justify-start md:gap-7">
      <div className="min-w-0 flex-1 md:order-2">
        <p className="text-sm text-hero-muted"><span className="hidden md:inline">{hello}. </span>{dateLine}</p>
        <h2 className="mt-1 break-words text-[1.75rem] font-extrabold leading-[2.125rem] tracking-[-0.02em] md:text-[2rem] md:leading-[2.375rem]" id="home-hero-heading">{headline}</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {onScope?<div aria-label="Show figures for" className="inline-flex rounded-full bg-hero-text/10 p-0.5" role="group">{([["me","Me"],["team","My team"]] as const).map(([id,label])=><button aria-pressed={(id==="team")===team} className={pill((id==="team")===team)} key={id} onClick={()=>onScope(id)} type="button">{label}</button>)}</div>:null}
          {failed?<button className="min-h-9 rounded-full bg-hero-text/10 px-3.5 text-[13px] font-semibold hover:bg-hero-text/[0.18]" onClick={onRetry} type="button">{figures?"Not refreshed. Try again":"Try again"}</button>:null}
          {team?null:<div aria-label="Period" className="inline-flex rounded-full bg-hero-text/10 p-0.5" role="group">{([["today","Today"],["overall","Overall"]] as const).map(([id,label])=><button aria-pressed={range===id} className={pill(range===id)} key={id} onClick={()=>onRange(id)} type="button">{label}</button>)}</div>}
        </div>
      </div>
      <span className="shrink-0 md:order-1"><Ring className="stroke-hero-gold" label={figures?`${figures.done} of ${figures.total} done`:"Not loaded"} size={104} stroke={11} track="stroke-hero-text/15" value={figures?.total?figures.done/figures.total:0}><span className="block text-2xl font-extrabold leading-7 tabular-nums">{figures?.done??"–"}</span><span className="block text-xs text-hero-muted">{figures?`of ${figures.total}`:""}</span></Ring></span>
    </div>
    <div aria-label={team?"Team figures for today":range==="today"?"Your figures for today":"Your figures overall"} className="mt-4 grid grid-cols-4 gap-2" role="group">
      {items.map((item)=><button className="flex min-w-0 flex-col rounded-2xl bg-hero-text/[0.08] px-2.5 py-2 text-left hover:bg-hero-text/[0.14] sm:px-3.5" key={item.label} onClick={()=>onFigure(item.status)} type="button"><span className="text-xl font-extrabold leading-7 tabular-nums tracking-[-0.02em]">{item.value===undefined?"–":item.value.toLocaleString("en-IN")}</span><span className="flex min-w-0 max-w-full items-center gap-1.5 text-xs font-medium text-hero-muted sm:text-[13px]"><Dot className={cn("max-sm:hidden",item.dot)}/><span className="min-w-0 break-words leading-4">{item.label}</span></span></button>)}
    </div>
    {attendance}
    <button className="mt-3 inline-flex min-h-11 items-center gap-1.5 self-start rounded-full text-sm font-semibold text-hero-muted hover:text-hero-text md:mt-2" onClick={()=>onNavigate(team?"/task-templates?tab=overview":FMS_TASKS_BOARD_BASE)} type="button">{team?null:<Workflow size={18}/>}{team?"Open Task Control":"FMS tasks"}<ChevronRight size={14}/></button>
  </section>;
}

/**
 * Today's date and this week. Each day is a button: choosing it lists the open
 * work due that day, the person's own and what they gave other people (dots mark
 * days with something due); today is chosen first. The tasks are the ones the
 * Google Calendar sync writes (get_home_calendar, 0527), so JewelOS's own events
 * are left out of the Google list below instead of being shown twice.
 */
export function DateCard({delegated,onNavigate,profileId,refreshSignal,summary,today}:{delegated:DelegatedWork|null;onNavigate:(path:string)=>void;profileId?:string|undefined;refreshSignal:number;summary:HomeSummary;today:Date}){
  const tz=summary.timezone; const todayKey=dayKey(today,tz); const [selected,setSelected]=useState(todayKey);
  const weekday=new Date(`${todayKey}T00:00:00Z`).getUTCDay(); const monday=new Date(`${todayKey}T00:00:00Z`); monday.setUTCDate(monday.getUTCDate()-((weekday+6)%7));
  const week=Array.from({length:7},(_,index)=>{const date=new Date(monday);date.setUTCDate(monday.getUTCDate()+index);return date;});
  // Google Calendar events for this week, when the person has connected it (Settings > Google Calendar).
  const weekFrom=`${monday.toISOString().slice(0,10)}T00:00:00+05:30`; const weekEnd=new Date(monday); weekEnd.setUTCDate(monday.getUTCDate()+7);
  const googleEvents=useGoogleCalendarWeek(profileId,weekFrom,`${weekEnd.toISOString().slice(0,10)}T00:00:00+05:30`);
  const eventDay=(value:string,allDay:boolean)=>allDay?value.slice(0,10):dayKey(new Date(value),tz);
  const serverItems=useHomeCalendar(profileId,monday.toISOString().slice(0,10),weekEnd.toISOString().slice(0,10),refreshSignal);
  const open=serverItems??fallbackCalendarItems(summary.tasks,delegated?.rows??[]);
  // "Due" counts the person's own work; what they gave others is counted apart.
  const dueCount=new Map<string,number>(); const givenCount=new Map<string,number>();
  for(const task of open){const key=dayKey(new Date(task.due),tz);const counts=task.delegated?givenCount:dueCount;counts.set(key,(counts.get(key)??0)+1);}
  // Dots also mark days with Google events; the "due" figures count tasks only.
  const marked=new Map(dueCount); for(const [key,count] of givenCount)marked.set(key,(marked.get(key)??0)+count); for(const event of googleEvents??[]){const key=eventDay(event.start,event.allDay);marked.set(key,(marked.get(key)??0)+1);}
  const isToday=selected===todayKey; const selectedDate=new Date(`${selected}T00:00:00Z`);
  const dayName=isToday?"today":selectedDate.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"short",timeZone:"UTC"});
  const due=open.filter((task)=>dayKey(new Date(task.due),tz)===selected).sort((a,b)=>a.due.localeCompare(b.due));
  const dayEvents=(googleEvents??[]).filter((event)=>eventDay(event.start,event.allDay)===selected);
  const nextIndex=isToday?due.findIndex((task)=>!task.delegated&&new Date(task.due).getTime()>=today.getTime()):-1;
  const givenToday=givenCount.get(todayKey)??0;
  return <section aria-labelledby="home-date-heading" className="ds-card flex flex-col p-4 sm:p-5">
    <div className="flex items-baseline justify-between gap-3"><h2 className="text-lg font-extrabold leading-6 tracking-[-0.02em]" id="home-date-heading">{today.toLocaleDateString("en-IN",{month:"long",year:"numeric",timeZone:tz})}</h2><p className="text-[13px] text-task-text-muted">{dueCount.get(todayKey)??0} due today{givenToday?` · ${givenToday} delegated`:""}</p></div>
    <div aria-label="This week: choose a day" className="mt-3 grid grid-cols-7 gap-0.5" role="group">
      {week.map((date)=>{const key=date.toISOString().slice(0,10);const chosen=key===selected;const count=dueCount.get(key)??0;const given=givenCount.get(key)??0;const dot=(marked.get(key)??0)>0;const label=`${date.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long",timeZone:"UTC"})}${key===todayKey?" (today)":""}: ${count} due${given?`, ${given} delegated`:""}`;return <button aria-current={key===todayKey?"date":undefined} aria-label={label} aria-pressed={chosen} className={cn("flex min-h-[3.75rem] flex-col items-center justify-center rounded-2xl py-1.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60",chosen?"bg-hero text-hero-text dark:bg-gold dark:text-on-gold":key===todayKey?"text-task-text-muted ring-1 ring-inset ring-gold hover:bg-task-muted":"text-task-text-muted hover:bg-task-muted")} key={key} onClick={()=>setSelected(key)} type="button"><span className="text-xs font-semibold">{date.toLocaleDateString("en-IN",{weekday:"narrow",timeZone:"UTC"})}</span><span className={cn("text-[17px] font-bold leading-6 tabular-nums",!chosen&&"text-task-text")}>{date.getUTCDate()}</span><span aria-hidden className={cn("mt-0.5 size-1 rounded-full",dot?(chosen?"bg-hero-gold dark:bg-on-gold":"bg-gold"):"bg-transparent")}/></button>;})}
    </div>
    <p className="mt-3 text-xs font-semibold text-task-text-muted">Due {dayName}</p>
    <ul aria-label={`Due ${dayName}`} className="mt-1.5 flex-1 space-y-2">
      {due.slice(0,4).map((task,index)=><li key={task.id}><button className="flex w-full items-center gap-3 text-left" onClick={()=>onNavigate(calendarPath(task))} type="button">
        <span className="w-[3.75rem] shrink-0 whitespace-nowrap text-[13px] tabular-nums text-task-text-muted">{new Date(task.due).toLocaleTimeString("en-IN",{hour:"numeric",minute:"2-digit",timeZone:tz})}</span>
        <span className={cn("flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[0.875rem] px-3.5 py-2",task.overdue?"bg-tint-rose text-tint-rose-ink":task.delegated?"bg-tint-slate text-tint-slate-ink":task.priority==="high"?"bg-tint-amber text-tint-amber-ink":"bg-tint-gold text-tint-gold-ink")}><span className="min-w-0 flex-1"><span className="line-clamp-2 break-words text-sm font-bold">{task.title}</span>{task.delegated?<span className="block truncate text-[13px]">Delegated to {task.assignees??"someone else"}</span>:null}</span>{task.overdue?<span className="shrink-0 text-xs font-bold">Overdue</span>:index===nextIndex?<span className="shrink-0 text-xs font-bold">Next</span>:null}</span>
      </button></li>)}
      {due.length===0?<li className="rounded-2xl bg-task-muted px-3 py-5 text-center text-sm text-task-text-muted">{isToday?"Nothing else is due today.":`Nothing is due ${dayName}.`}</li>:null}
      {due.length>4?<li><button className="w-full rounded-xl px-3 py-1.5 text-xs font-semibold text-gold-secondary hover:bg-gold/10" onClick={()=>onNavigate("/tasks")} type="button">{due.length-4} more due {isToday?dueLabel(due[4]?.due,tz).split(",")[0]?.toLowerCase():dayName}</button></li>:null}
    </ul>
    {dayEvents.length?<>
      <p className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-task-text-muted"><CalendarClock aria-hidden className="size-3.5"/>Google Calendar</p>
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
