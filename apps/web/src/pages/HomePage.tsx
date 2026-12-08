import {HomeView} from "@/features/home/HomeView";
export function HomePage({canQuickDelegate=false,onNavigate}: {canQuickDelegate?:boolean;onNavigate:(path:string)=>void}){return <HomeView canQuickDelegate={canQuickDelegate} onNavigate={onNavigate}/>;}
