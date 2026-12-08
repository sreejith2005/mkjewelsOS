import {DashboardView} from "@/features/analytics/DashboardView";
export function DashboardPage({canQuickDelegate=false,canVoice=true,onNavigate}:{canQuickDelegate?:boolean;canVoice?:boolean;onNavigate?:((path:string)=>void)|undefined}){return <DashboardView canQuickDelegate={canQuickDelegate} canVoice={canVoice} onNavigate={onNavigate}/>;}
