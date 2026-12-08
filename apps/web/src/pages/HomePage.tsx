import {HomeView} from "@/features/home/HomeView";
export function HomePage({canQuickDelegate=false,canVoice=true,notificationsPath,onNavigate}: {canQuickDelegate?:boolean;canVoice?:boolean;notificationsPath?:string|undefined;onNavigate:(path:string)=>void}){return <HomeView canQuickDelegate={canQuickDelegate} canVoice={canVoice} notificationsPath={notificationsPath} onNavigate={onNavigate}/>;}
