import { InfoNote } from "@/components/InfoNote";
import type {ReactNode} from "react";
import {AlertCircle,Inbox,RefreshCw} from "@/components/icons";
import {Button} from "@/components/ui";
import {cn} from "@/lib/utils";
import {PageHeader} from "@/components/ds";

export function PageSurface({children}: {children:ReactNode}){return <section className="-m-4 min-h-[calc(100dvh-7.875rem)] p-4 text-task-text duration-300 animate-in fade-in sm:-m-6 sm:p-6 md:min-h-[calc(100vh-4rem)]">{children}</section>;}
/** Kept for existing callers; renders the design system's PageHeader. */
export function PageHeading({title,actions}: {title:string;actions?:ReactNode}){return <PageHeader actions={actions} title={title}/>;}
/** `description` is what the reader must see (counts, a warning); `info` is how it is counted, behind an "i". */
export function Panel({title,description,info,actions,children,className,id}: {title:string;actions?:ReactNode;description?:string | undefined;info?:string | undefined;children:ReactNode;className?:string;id?:string}){return <section className={cn("ds-card overflow-hidden",id&&"scroll-mt-32",className)} id={id}><header className="px-4 pt-4 sm:px-5"><div className="flex flex-wrap items-center gap-x-1"><h2 className="text-[1.0625rem] font-extrabold tracking-[-0.02em]">{title}</h2>{info?<InfoNote label={title} text={info}/>:null}{actions?<div className="ml-auto">{actions}</div>:null}</div>{description?<p className="mt-0.5 text-xs text-task-text-muted">{description}</p>:null}</header><div className="p-4 pt-3 sm:px-5 sm:pb-5">{children}</div></section>;}
export function LoadingPanels({count=4}: {count?:number}){return <div aria-label="Loading dashboard" className="grid gap-3 sm:grid-cols-2">{Array.from({length:count},(_,index)=><div className="skeleton h-32 rounded-[1.375rem]" key={index}/>)}</div>;}
export function ErrorPanel({message,onRetry}: {message:string;onRetry:()=>void}){return <div role="alert" className="ds-card p-5"><div className="flex items-start gap-3"><span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-tint-rose text-tint-rose-ink"><AlertCircle className="size-5"/></span><div className="flex-1"><p className="font-semibold">Could not load this page</p><p className="mt-1 text-sm text-task-text-muted">{message}</p><Button className="mt-4 border-task-border bg-task-bg text-task-text hover:bg-task-muted" onClick={onRetry} variant="secondary"><RefreshCw/>Retry</Button></div></div></div>;}
export function StatusDot({tone="neutral"}: {tone?:"success"|"warning"|"danger"|"neutral"}){return <span className={cn("inline-block size-2 shrink-0 rounded-full",tone==="success"?"bg-success":tone==="warning"?"bg-warning":tone==="danger"?"bg-task-overdue shadow-[0_0_0_3px_rgb(var(--color-task-overdue)/0.15)]":"bg-task-text-muted")}/>;}
export function EmptyMessage({children}: {children:ReactNode}){return <div className="flex flex-col items-center gap-2 py-6 text-center"><span aria-hidden className="flex size-10 items-center justify-center rounded-full bg-task-muted text-task-text-muted"><Inbox className="size-5"/></span><p className="text-sm text-task-text-muted">{children}</p></div>;}
