import { PageTitle, useSectionTabs } from "@/components/shell/sectionChrome";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlarmClock, Bell, FileText, History, RefreshCw, Settings, ShieldCheck } from "@/components/icons";
import { Button, Notice } from "@/components/ui";
import { useAuth } from "@/auth/AuthContext";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { DeliveryLogs } from "@/features/notifications/DeliveryLogs";
import { NotificationInbox } from "@/features/notifications/NotificationInbox";
import { ProviderStatus } from "@/features/notifications/ProviderStatus";
import { ReminderSettings } from "@/features/notifications/ReminderSettings";
import { RuleManager } from "@/features/notifications/RuleBuilder";
import { TemplateManager } from "@/features/notifications/TemplateEditor";
import { loadActiveRecipientProfiles, loadInbox, loadProviders, loadRules, loadTemplates, subscribeToInbox } from "@/features/notifications/api";
import type { InboxNotification, NotificationRuleRow, NotificationTemplateRow, ProviderAvailability } from "@/features/notifications/types";
import { PhoneAlertsCard } from "@/features/notifications/PhoneAlertsCard";
import { hasPermission } from "@jewelos/core";
import { useBackTab } from "@/lib/backStack";
import { PartUnavailable, useFeatureOpen, useOpenTab } from "@/lib/features";

/** Every Notifications tab; each is a Developer Mode part (notifications.<tab>). */
export const NOTIFICATION_TABS = ["inbox", "reminders", "templates", "rules", "logs"] as const;
type Tab = (typeof NOTIFICATION_TABS)[number];

export function NotificationsPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { access, profile } = useAuth();
  const isAdmin = hasPermission(access, "notifications.manage");
  const [tab,setTab]=useState<Tab>("inbox"); const [items,setItems]=useState<InboxNotification[]>([]); const [templates,setTemplates]=useState<NotificationTemplateRow[]>([]); const [rules,setRules]=useState<NotificationRuleRow[]>([]); const [providers,setProviders]=useState<ProviderAvailability[]>([]); const [profiles,setProfiles]=useState<Array<{id:string;employee_name:string;user_role:string}>>([]); const [loading,setLoading]=useState(true); const [error,setError]=useState<string|null>(null); const [adminError,setAdminError]=useState<string|null>(null);
  const adminGeneration=useRef(0);
  const activeTab=useRef(tab);activeTab.current=tab;
  const refreshInbox=useCallback(async()=>{if(!profile)return;setError(null);try{setItems(await loadInbox(profile.id));}catch(caught){setError(caught instanceof Error?caught.message:"Notifications could not be loaded");}},[profile]);
  const refreshAdmin=useCallback(async()=>{
    if(!isAdmin)return;const request=++adminGeneration.current;const currentTab=activeTab.current;setAdminError(null);
    try{
      // Provider status stays visible in the header; other data belongs to its tab.
      const [nextTemplates,nextRules,nextProviders,nextProfiles]=await Promise.all([
        currentTab==="templates"||currentTab==="rules"?loadTemplates():Promise.resolve(null),
        currentTab==="rules"?loadRules():Promise.resolve(null),
        loadProviders(),
        currentTab==="rules"?loadActiveRecipientProfiles():Promise.resolve(null),
      ]);
      if(request!==adminGeneration.current)return;
      if(nextTemplates)setTemplates(nextTemplates);if(nextRules)setRules(nextRules);setProviders(nextProviders);if(nextProfiles)setProfiles(nextProfiles);
    }catch(caught){if(request===adminGeneration.current)setAdminError(caught instanceof Error?caught.message:"Notification administration could not be loaded");}
  },[isAdmin]);
  const refreshAll=useCallback(async()=>{setLoading(true);setError(null);await refreshInbox();setLoading(false);},[refreshInbox]);
  const requestRefresh = useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: ["tasks", "fms", "forms", "organization", "settings"], refresh: async () => { await Promise.all([refreshInbox(), refreshAdmin()]); } });
  useEffect(()=>{void refreshAll();},[refreshAll]);
  useEffect(()=>{void refreshAdmin();return()=>{adminGeneration.current+=1;};},[refreshAdmin,tab]);
  useEffect(()=>profile?subscribeToInbox(profile.id,requestRefresh):undefined,[profile?.id,requestRefresh]);
  const tabs:Array<{id:Tab;label:string;Icon:typeof Bell;admin?:boolean}>=[{id:"inbox",label:"Inbox",Icon:Bell},{id:"reminders",label:"Reminders",Icon:AlarmClock,admin:true},{id:"templates",label:"Templates",Icon:FileText,admin:true},{id:"rules",label:"Rules",Icon:Settings,admin:true},{id:"logs",label:"Delivery logs",Icon:History,admin:true}];
  const featureOpen=useFeatureOpen();
  const shownTabs=tabs.filter((item)=>(!item.admin||isAdmin)&&featureOpen(`notifications.${item.id}`));
  // A tab switched off in Developer Mode gives way to the first open one.
  useOpenTab(tab,shownTabs.map((item)=>item.id),setTab);
  // Each tab switch is one step: Back shows the previous tab (lib/backStack).
  const selectTab=useBackTab("notifications",tab,setTab,shownTabs.map((item)=>item.id));
  // One tab needs no bar: people who only read see just their messages.
  const inFrame=useSectionTabs(shownTabs.map((item)=>({key:item.id,label:item.label,Icon:item.Icon,selected:tab===item.id,onSelect:()=>selectTab(item.id)})));
  if(!profile)return null;
  if(!shownTabs.length)return <PartUnavailable part="notifications.inbox"/>;
  return <div className="space-y-4"><header><div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><PageTitle>Notifications</PageTitle></div><Button onClick={()=>void refreshAll()} variant="secondary"><RefreshCw className="size-4"/> Refresh</Button></div>{isAdmin&&!loading&&tab!=="inbox"?<div className="mt-3"><ProviderStatus providers={providers}/></div>:null}</header><PhoneAlertsCard/>{error?<Notice tone="danger">{error}</Notice>:null}{adminError?<Notice tone="danger">Notification administration: {adminError}</Notice>:null}{inFrame?null:<nav aria-label="Notification sections" className="scroll-x no-scrollbar flex gap-2">{shownTabs.map(({id,label,Icon})=><button aria-current={tab===id?"page":undefined} className={`flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm font-semibold ${tab===id?"bg-hero text-hero-text dark:bg-gold dark:text-on-gold":"bg-task-bg text-task-text ring-1 ring-inset ring-task-border hover:bg-task-muted"}`} key={id} onClick={()=>selectTab(id)} type="button"><Icon className="size-4"/>{label}</button>)}</nav>}{!isAdmin&&tab!=="inbox"?<Notice tone="danger">Only administrators can manage notification rules, templates, providers, and delivery logs.</Notice>:tab==="inbox"?<NotificationInbox error={error} items={items} loading={loading} onNavigate={onNavigate} onRefresh={refreshInbox}/>:tab==="reminders"?<ReminderSettings/>:tab==="templates"?<TemplateManager onRefresh={refreshAdmin} providers={providers} templates={templates}/>:tab==="rules"?<RuleManager onRefresh={refreshAdmin} profiles={profiles} providers={providers} rules={rules} templates={templates}/>:tab==="logs"?<DeliveryLogs/>:<Notice tone="task"><ShieldCheck className="mr-2 inline size-4"/>This administration surface is protected by Postgres RPC authorization.</Notice>}{isAdmin&&!loading&&tab==="inbox"?<ProviderStatus providers={providers}/>:null}</div>;
}
