import {HomeView} from "@/features/home/HomeView";
export function HomePage({canQuickDelegate=false,notificationsPath,onNavigate}: {canQuickDelegate?:boolean;notificationsPath?:string|undefined;onNavigate:(path:string)=>void}){return <HomeView canQuickDelegate={canQuickDelegate} notificationsPath={notificationsPath} onNavigate={onNavigate}/>;}
