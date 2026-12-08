import {HomeView} from "@/features/home/HomeView";
export function HomePage({notificationsPath,onNavigate}: {notificationsPath?:string|undefined;onNavigate:(path:string)=>void}){return <HomeView notificationsPath={notificationsPath} onNavigate={onNavigate}/>;}
