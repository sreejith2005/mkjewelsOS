import {AlertTriangle,ArrowRight,Bell,ClipboardList,Flag,Workflow} from "lucide-react";
import {useEffect,useState} from "react";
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

function greeting(timezone:string){const hour=Number(new Intl.DateTimeFormat("en-IN",{hour:"2-digit",hour12:false,timeZone:timezone}).format(new Date()));return hour<12?"Good Morning":hour<17?"Good Afternoon":"Good Evening";}
function completion(summary:HomeSummary){const tasks=summary.tasks;return tasks.length?Math.round(tasks.filter((task)=>task.status==="completed").length/tasks.length*100):0;}
function when(value:string|null|undefined,fallback="Any time"){return value?new Date(value).toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short"}):fallback;}
const dayKey=(date:Date,timezone:string)=>new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
const taskPath=(task:HomeTask)=>`/tasks?task_id=${encodeURIComponent(task.id)}`;

/**
 * Home, in the enterprise layout (CodeXr "Dashboard v63" reference, MK Jewels
 * colours): a greeting, the day's hero card with completion, a date card with
 * this week and what is due today, four attention figures, then the work cards
 * and, for leaders, the team's day. Every figure comes from get_home_summary
 * (and get_employee_task_progress for leaders); nothing is estimated.
 *
 * `canQuickDelegate` is App's voice-assignment decision (tasks.voice_assign with
 * the Tasks section open); the pinned-people RPCs check the same permission.
 */
export function HomeView({canQuickDelegate=false,notificationsPath,onNavigate}:{canQuickDelegate?:boolean;notificationsPath?:string|undefined;onNavigate:(path:string)=>void}){
  const {branch,profile}=useAuth(); const [refreshSignal,setRefreshSignal]=useState(0); const {data,error,loading,retry}=useAsyncData(fetchHomeSummary,[profile?.id]); const {team,refresh:refreshTeam}=useTeamToday(profile?.user_role);
  useEffect(()=>profile?.id ? subscribeToInbox(profile.id,()=>{void retry();}) : undefined,[profile?.id,retry]);
  useTenantRealtimeRefresh({tenantId:profile?.tenant_id,topics:["tasks","fms","crm","organization","settings"],refresh:()=>{refreshTeam();setRefreshSignal((value)=>value+1);return retry();}});
  if(loading)return <section className="min-h-[calc(100dvh-7.875rem)]"><LoadingPanels count={6}/></section>;
  if(error)return <section className="min-h-[calc(100dvh-7.875rem)]"><ErrorPanel message={error} onRetry={retry}/></section>;
  if(!data)return null;
  const tz=data.timezone;
  const completed=data.tasks.filter((task)=>task.status==="completed").length; const openTasks=data.tasks.filter((task)=>task.status!=="completed"); const priority=openTasks.filter((task)=>task.priority==="high");
  // A leader with no work of their own sees the team's day in the hero instead of zeros.
  const teamHero=team&&data.tasks.length===0?team.summary:null; const pct=teamHero?(teamHero.assigned?Math.round(teamHero.completed/teamHero.assigned*100):0):completion(data);
  const overdue=openTasks.filter((task)=>task.overdue).length+data.fms_stages.filter((stage)=>stage.sla_breached).length;
  const attention=[...openTasks.filter((task)=>task.overdue),...priority.filter((task)=>!task.overdue)].slice(0,4);
  const attentionCount=new Set([...openTasks.filter((task)=>task.overdue),...priority].map((task)=>task.id)).size;
  const fmsWaiting=data.fms_starters.length+data.fms_stages.length;
  const firstName=profile?.employee_name.split(" ")[0]??"there";
  const today=new Date();
  const dateLine=today.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long",timeZone:tz});
  return <section className="text-task-text">
    <header className="mb-5 flex flex-col gap-3 duration-300 animate-in fade-in slide-in-from-bottom-1 sm:mb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-[1.75rem] font-semibold leading-tight tracking-tight sm:text-[2.25rem]">{greeting(tz)}, {firstName}</h1>
        <p className="mt-1 text-sm text-task-text-muted">{dateLine} · {attentionCount?`${attentionCount} ${attentionCount===1?"thing needs":"things need"} your attention`:"Nothing needs your attention right now"}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full border border-gold/30 bg-gold/10 px-3 py-1 font-semibold text-gold-secondary">{titleCase(profile?.user_role??data.profile.role)}</span>
        <span className="rounded-full border border-task-border bg-task-bg/80 px-3 py-1 font-medium text-task-text-muted">{data.profile.branch_name??branch?.name??"Branch unavailable"}</span>
      </div>
    </header>

    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(18rem,1fr)]">
      <HeroCard fmsWaiting={fmsWaiting} completed={completed} onNavigate={onNavigate} pct={pct} tasks={data.tasks.length} team={teamHero}/>
      <DateCard onNavigate={onNavigate} summary={data} today={today}/>
    </div>

    <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      <KpiCard featured icon={AlertTriangle} label="Overdue" onClick={()=>onNavigate("/tasks")} sub={overdue?"Tasks and FMS steps past due":"Nothing is past due"} value={overdue}/>
      <KpiCard icon={Flag} label="High priority" onClick={()=>onNavigate("/tasks")} sub="Open tasks marked high" value={priority.length}/>
      <KpiCard icon={ClipboardList} label="Forms to fill" onClick={()=>onNavigate("/tasks")} sub="Required before tasks close" value={data.forms_awaiting_submission.length}/>
      <KpiCard icon={Bell} label="Unread notifications" onClick={notificationsPath?()=>onNavigate(notificationsPath):undefined} sub="In your inbox" value={data.unread_notifications}/>
    </div>

    <div className="mt-6 space-y-6">
      {attention.length?<section aria-labelledby="home-attention-heading" className="rounded-[1.375rem] border border-task-overdue/25 bg-task-bg/90 p-3 shadow-card sm:p-4"><div className="mb-2 flex items-center justify-between gap-3"><h2 className="flex items-center gap-2 text-sm font-semibold" id="home-attention-heading"><AlertTriangle aria-hidden className="size-4 text-task-overdue"/>Needs attention now</h2><button className="group inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-gold-secondary transition-colors hover:bg-gold/10" onClick={()=>onNavigate("/tasks")} type="button">View all<ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5"/></button></div><ul className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-4">{attention.map((task)=>{const path=taskPath(task);return <li className="min-w-0" key={task.id}><a className="flex min-h-14 items-start gap-2.5 rounded-xl border border-task-border px-3 py-2 transition-colors hover:border-gold/40 hover:bg-gold/5" href={path} onClick={(event)=>{event.preventDefault();onNavigate(path);}}><span className="mt-1.5"><StatusDot tone={task.overdue?"danger":"warning"}/></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{task.title}</span><span className="block truncate text-xs text-task-text-muted">{task.overdue?"Overdue":"High priority"} · Due {when(task.due_at)}</span></span></a></li>;})}</ul></section>:null}
      {canQuickDelegate&&profile?<HomeDelegationSection onNavigate={onNavigate} profile={profile} refreshSignal={refreshSignal}/>:null}
      <section aria-labelledby="home-work-heading"><div className="mb-3 flex items-end justify-between gap-3"><div className="min-w-0"><h2 className="text-lg font-semibold" id="home-work-heading">Your work</h2><p className="mt-0.5 text-sm text-task-text-muted lg:hidden">Swipe or tap a type to switch.</p></div></div><HomeWorkCards data={data} onNavigate={onNavigate}/></section>
      {team?<HomeTeamSection onNavigate={onNavigate} team={team}/>:null}
    </div>
  </section>;
}

/** The day's hero: completion ring, three figures, and the two ways into the work. */
function HeroCard({completed,fmsWaiting,onNavigate,pct,tasks,team}:{completed:number;fmsWaiting:number;onNavigate:(path:string)=>void;pct:number;tasks:number;team:{assigned:number;completed:number;overdue:number}|null}){
  return <section aria-labelledby="home-hero-heading" className="surface-dark relative flex flex-col justify-center overflow-hidden rounded-[1.75rem] border border-gold/20 bg-obsidian p-5 text-white shadow-lift duration-500 animate-in fade-in dark:bg-charcoal sm:p-7">
    <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 size-80 rounded-full bg-[radial-gradient(circle,rgb(var(--color-gold)/0.22),transparent_70%)]"/>
    <div aria-hidden className="pointer-events-none absolute -bottom-28 left-1/3 size-72 rounded-full bg-[radial-gradient(circle,rgb(var(--color-gold-secondary)/0.12),transparent_70%)]"/>
    <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <span className="inline-flex items-center gap-2 rounded-full border border-gold/30 bg-gold/10 px-3 py-1 text-xs font-medium text-gold-secondary"><span aria-hidden className="size-1.5 rounded-full bg-gold"/>{team?"Your team today":"Your day"}</span>
        <h2 className="mt-3 text-[1.6rem] font-semibold leading-tight sm:text-[2rem]" id="home-hero-heading">{team?"Team completion today":"Today’s Completion"}</h2>
        <p className="mt-1 max-w-md text-sm text-champagne/75">{team?`${team.completed} of ${team.assigned} team tasks scheduled today are done.`:tasks?`${completed} of your ${tasks} current tasks are done.`:"You have no tasks right now."}</p>
        <dl className="mt-5 grid max-w-md grid-cols-3 divide-x divide-gold/15">
          {team?<><HeroStat label="Team tasks" value={team.assigned}/><HeroStat label="Done" value={team.completed}/><HeroStat label="Overdue" value={team.overdue}/></>:<><HeroStat label="Tasks" value={tasks}/><HeroStat label="Done" value={completed}/><HeroStat label="FMS" value={fmsWaiting}/></>}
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

/** Today's date, this week (dots mark days with your tasks due) and what is due today, in time order. */
function DateCard({onNavigate,summary,today}:{onNavigate:(path:string)=>void;summary:HomeSummary;today:Date}){
  const tz=summary.timezone; const todayKey=dayKey(today,tz);
  const weekday=new Date(`${todayKey}T00:00:00Z`).getUTCDay(); const monday=new Date(`${todayKey}T00:00:00Z`); monday.setUTCDate(monday.getUTCDate()-((weekday+6)%7));
  const week=Array.from({length:7},(_,index)=>{const date=new Date(monday);date.setUTCDate(monday.getUTCDate()+index);return date;});
  const dueDays=new Set(summary.tasks.filter((task)=>task.status!=="completed"&&task.due_at).map((task)=>dayKey(new Date(task.due_at),tz)));
  const dueToday=summary.tasks.filter((task)=>task.status!=="completed"&&task.due_at&&dayKey(new Date(task.due_at),tz)===todayKey).sort((a,b)=>a.due_at.localeCompare(b.due_at));
  const nextIndex=dueToday.findIndex((task)=>new Date(task.due_at).getTime()>=today.getTime());
  return <section aria-labelledby="home-date-heading" className="flex flex-col rounded-[1.75rem] border border-task-border bg-task-bg/90 p-5 shadow-card duration-500 animate-in fade-in supports-[backdrop-filter]:backdrop-blur-sm">
    <div className="flex items-center gap-3">
      <span className="text-[2.75rem] font-semibold leading-none tracking-tight text-gold-secondary tabular-nums">{today.toLocaleDateString("en-IN",{day:"2-digit",timeZone:tz})}</span>
      <div className="min-w-0"><h2 className="text-base font-semibold" id="home-date-heading">{today.toLocaleDateString("en-IN",{weekday:"long",timeZone:tz})}</h2><p className="text-xs text-task-text-muted">{today.toLocaleDateString("en-IN",{month:"long",year:"numeric",timeZone:tz})} · {dueToday.length} due today</p></div>
    </div>
    <ol aria-label="This week" className="mt-4 grid grid-cols-7 gap-1 rounded-2xl bg-task-muted p-1">
      {week.map((date)=>{const key=date.toISOString().slice(0,10);const isToday=key===todayKey;return <li aria-current={isToday?"date":undefined} className={cn("flex flex-col items-center rounded-xl py-1.5 text-center",isToday?"bg-gold-sheen text-on-gold shadow-gold":"text-task-text-muted")} key={key}><span className="text-[10px] font-semibold uppercase">{date.toLocaleDateString("en-IN",{weekday:"narrow",timeZone:"UTC"})}</span><span className={cn("text-sm font-semibold tabular-nums",!isToday&&"text-task-text")}>{date.getUTCDate()}</span><span aria-hidden className={cn("mt-0.5 size-1 rounded-full",dueDays.has(key)?(isToday?"bg-on-gold":"bg-gold"):"bg-transparent")}/></li>;})}
    </ol>
    <ul aria-label="Due today" className="mt-3 flex-1 space-y-2">
      {dueToday.slice(0,4).map((task,index)=><li key={task.id}><button className="flex w-full items-center gap-3 rounded-xl border border-task-border bg-task-bg px-3 py-2 text-left transition-colors hover:border-gold/40 hover:bg-gold/5" onClick={()=>onNavigate(taskPath(task))} type="button">
        <span className="w-[4.25rem] shrink-0 whitespace-nowrap text-xs font-semibold tabular-nums text-task-text-muted">{new Date(task.due_at).toLocaleTimeString("en-IN",{hour:"numeric",minute:"2-digit",timeZone:tz})}</span>
        <span aria-hidden className={cn("h-8 w-1 shrink-0 rounded-full",task.overdue?"bg-task-overdue":task.priority==="high"?"bg-task-warning":"bg-gold")}/>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{task.title}</span>
        {task.overdue?<span className="shrink-0 rounded-full bg-task-overdue/10 px-2 py-0.5 text-[11px] font-semibold text-task-overdue">Overdue</span>:index===nextIndex?<span className="shrink-0 rounded-full bg-gold/15 px-2 py-0.5 text-[11px] font-semibold text-gold-secondary">Next</span>:null}
      </button></li>)}
      {dueToday.length===0?<li className="rounded-xl border border-dashed border-task-border px-3 py-4 text-center text-sm text-task-text-muted">Nothing else is due today.</li>:null}
      {dueToday.length>4?<li><button className="w-full rounded-xl px-3 py-1.5 text-xs font-semibold text-gold-secondary hover:bg-gold/10" onClick={()=>onNavigate("/tasks")} type="button">{dueToday.length-4} more due {dueLabel(dueToday[4]?.due_at,tz).split(",")[0]?.toLowerCase()}</button></li>:null}
    </ul>
  </section>;
}
