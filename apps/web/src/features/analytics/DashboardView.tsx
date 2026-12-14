import { Suspense, useEffect, useState } from "react";
import {hasPermission} from "@jewelos/core";
import {fetchSupervisionOptions} from "@jewelos/data/analytics/index";
import {useAuth} from "@/auth/AuthContext";
import { lazyPage } from "@/lib/lazyPage";
import {PerformanceDashboard} from "./performance/PerformanceDashboard";
const ManagementDashboard = lazyPage("dashboard-insights", () => import("./insights/ManagementDashboard").then((module) => ({ default: module.ManagementDashboard })));
const SupervisionDashboard = lazyPage("dashboard-supervision", () => import("./supervision/SupervisionDashboard").then((module) => ({ default: module.SupervisionDashboard })));

export type DashboardSection="performance"|"insights"|"supervision";
/** Keys only a Management insights link carries. Such a link (or a saved view) still opens insights. */
const INSIGHTS_ONLY_KEYS=["metric","group","groupBy","preset","tab","designation_id","category_id","stage_id","task_type","priority","status","source"];

export function dashboardSectionFromSearch(search:string):DashboardSection{
 const params=new URLSearchParams(search);
 const view=params.get("view");
 if(view==="insights")return "insights";
 if(view==="performance")return "performance";
 if(view==="supervision")return "supervision";
 return INSIGHTS_ONLY_KEYS.some(key=>params.has(key))?"insights":"performance";
}

/**
 * Whether to offer the Supervision tab. Viewers of all supervision always see it; anyone else
 * sees it only when the server says they coordinate work, checked after the first screen has
 * loaded so it never delays it. Presentation only: the server scopes every supervision read.
 */
function useSupervisionTab(section:DashboardSection):boolean{
 const {access}=useAuth();
 const all=!!access&&hasPermission(access,"supervision.view_all");
 const [coordinator,setCoordinator]=useState(false);
 useEffect(()=>{
  if(all)return;
  const controller=new AbortController();
  const timer=window.setTimeout(()=>{fetchSupervisionOptions(controller.signal).then(o=>setCoordinator(o.isCoordinator)).catch(()=>undefined);},1500);
  return()=>{window.clearTimeout(timer);controller.abort();};
 },[all]);
 return all||coordinator||section==="supervision";
}

/**
 * Dashboard opens on Employee Task Performance. Management insights and Supervision load only
 * when their tab is chosen, so their requests can never hold up the first screen.
 */
export function DashboardView({canQuickDelegate=false,canVoice=true,embedded=false,onNavigate}:{canQuickDelegate?:boolean;canVoice?:boolean;/** Inside Home (2026-12-09): no page frame. */embedded?:boolean;onNavigate?:((path:string)=>void)|undefined}={}){
 const [section,setSection]=useState<DashboardSection>(()=>dashboardSectionFromSearch(window.location.search));
 useEffect(()=>{const restore=()=>setSection(dashboardSectionFromSearch(window.location.search));window.addEventListener("popstate",restore);return()=>window.removeEventListener("popstate",restore);},[]);
 const showSupervision=useSupervisionTab(section);
 const choose=(next:DashboardSection)=>{if(next===section)return;window.history.pushState({},"",`${window.location.pathname}?view=${next}`);setSection(next);};
 const tabs:ReadonlyArray<readonly [DashboardSection,string]>=[["performance","Employee performance"],["insights","Management insights"],...(showSupervision?[["supervision","Supervision"] as const]:[])];
 return <section className={embedded?"text-task-text":"-m-4 min-h-screen bg-task-muted p-4 text-task-text sm:-m-6 sm:p-6"}><div className="w-full min-w-0 space-y-4">
  <nav aria-label="Dashboard sections" className="flex gap-1 overflow-x-auto border-b border-task-border">
   {tabs.map(([id,label])=><button aria-current={section===id?"page":undefined} className={`-mb-px min-h-11 shrink-0 border-b-2 px-4 text-sm transition-colors ${section===id?"border-task-accent font-semibold text-task-text":"border-transparent text-task-text-muted hover:text-task-text"}`} key={id} onClick={()=>choose(id)} type="button">{label}</button>)}
  </nav>
  {section==="performance"?<PerformanceDashboard canQuickDelegate={canQuickDelegate} canVoice={canVoice} onNavigate={onNavigate} onOpenInsights={()=>choose("insights")}/>
   :section==="supervision"?<Suspense fallback={<div className="skeleton h-64 rounded-2xl" role="status" aria-label="Loading supervision"/>}><SupervisionDashboard/></Suspense>
   :<Suspense fallback={<div className="skeleton h-64 rounded-2xl" role="status" aria-label="Loading management insights"/>}><div className="[&>section]:m-0 [&>section]:min-h-0 [&>section]:bg-transparent [&>section]:p-0 sm:[&>section]:m-0 sm:[&>section]:p-0"><ManagementDashboard/></div></Suspense>}
 </div></section>;
}
