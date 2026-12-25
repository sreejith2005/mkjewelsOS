import { useCallback, useEffect, useMemo, useState } from "react";
import type { SettingsSectionId } from "./settingsSections";
import { DEFAULT_SECTION_CONTROLS, DEFAULT_USER_PREFERENCES, hasPermission, validateBranchSettings, validateTenantSettings, validateUserPreferences, type BranchSettings, type SectionControls, type TenantSettings, type UserPreferences } from "@jewelos/core";
import { Building2, LogOut, Save, Shield, UserRound } from "@/components/icons";
import { useAuth } from "@/auth/AuthContext";
import { Button } from "@/components/ui";
import { ErrorPanel, LoadingPanels, Panel } from "@/features/analytics/components";
import { titleCase, roleTitle } from "@/lib/format";
import { refreshSessionForSensitiveAction } from "@/lib/edgeSession";
import { useSyncedDraft } from "@/lib/useSyncedDraft";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { ProfilePhotoButtons } from "@/features/profile/ProfilePhotoButtons";
import { ChangePasswordCard } from "./ChangePasswordCard";
import { TaskPenaltyCard } from "./TaskPenaltyCard";
import { CustomerSecurityCard } from "./CustomerSecurityCard";
import { CrmV2ConnectionCard } from "./CrmV2ConnectionCard";
import { GoogleCalendarCard } from "./GoogleCalendarCard";
import { DataPurgeCard } from "./DataPurgeCard";
import { CompanyInterfaceCard } from "./CompanyInterfaceCard";
import { FocusAppearanceCard } from "./FocusAppearanceCard";
import { fetchDemoDataPurgeCounts, fetchSettings, purgeDemoData, saveBranch, savePreferences, saveTenant, type SettingsData } from "./api";
import { pushPage } from "@/lib/backStack";

export function SettingsView({ section }: Readonly<{ section: SettingsSectionId }>) {
  const on = (id: SettingsSectionId) => section === id;
  const { access, profile, branch, logout } = useAuth();
  const [data, setData] = useState<SettingsData | null>(null); const [error, setError] = useState<string | null>(null); const [message, setMessage] = useState<string | null>(null); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false);
  const currentBranch = data?.branches.find((item) => item.id === profile?.branch_id);
  const incomingTenant = useMemo(() => data ? { settings: { name: data.tenant.name, currency: data.tenant.currency ?? "INR", timezone: data.tenant.timezone ?? "Asia/Kolkata", export_retention_days: data.tenant.export_retention_days, export_max_rows: data.tenant.export_max_rows } satisfies TenantSettings, version: data.tenant.settings_version } : null, [data]);
  const incomingBranch = useMemo(() => ({ settings: { report_default_department_id: typeof currentBranch?.settings.report_default_department_id === "string" ? currentBranch.settings.report_default_department_id : null, export_max_rows: typeof currentBranch?.settings.export_max_rows === "number" ? currentBranch.settings.export_max_rows : null } satisfies BranchSettings, version: currentBranch?.settings_version ?? 0, id: currentBranch?.id ?? null }), [currentBranch]);
  const preferencesDraft = useSyncedDraft<UserPreferences>(data?.preferences?.preferences ?? DEFAULT_USER_PREFERENCES);
  const controlsDraft = useSyncedDraft<SectionControls>(data?.sectionControls ?? DEFAULT_SECTION_CONTROLS);
  const tenantDraft = useSyncedDraft(incomingTenant);
  const branchDraft = useSyncedDraft(incomingBranch, profile?.branch_id ?? 'unassigned');
  const preferences = preferencesDraft.value;
  const tenant = tenantDraft.value?.settings ?? null;
  const branchSettings = branchDraft.value.settings;
  const setPreferences = preferencesDraft.setValue;
  const setTenant = (settings: TenantSettings) => { if (tenantDraft.value) tenantDraft.setValue({ ...tenantDraft.value, settings }); };
  const setBranchSettings = (settings: BranchSettings) => branchDraft.setValue({ ...branchDraft.value, settings });
  const staleDrafts = [preferencesDraft, controlsDraft, tenantDraft, branchDraft].filter((draft) => draft.changedRemotely);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await fetchSettings()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Settings request failed"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: ["settings", "organization"], refresh: load });
  const mutate = async (key: string, action: () => Promise<unknown>, success: string) => {
    setSaving(true); setError(null); setMessage(null);
    try {
      await action();
      if (key === "preferences") preferencesDraft.saved(preferences);
      setMessage(success); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Settings save failed"); }
    finally { setSaving(false); }
  };
  const canTenant = hasPermission(access, "settings.manage_organization"); const canBranch = hasPermission(access, "settings.manage_branch"); const canManagePermissions = hasPermission(access, "permissions.manage");
  const openPermissionManagement = () => { pushPage("/settings/permissions"); window.dispatchEvent(new PopStateEvent("popstate")); };
  return <>{message ? <p aria-live="polite" className="mb-4 rounded-lg border border-success/40 bg-task-bg p-3 text-sm text-success">{message}</p> : null}{staleDrafts.length ? <div className="mb-4 rounded-lg border border-task-border p-3"><p className="text-sm text-task-text-muted">Settings changed elsewhere. Your unfinished edits are preserved; saves retain the original version check.</p><Button className="mt-2" onClick={() => { preferencesDraft.discard(); controlsDraft.discard(); tenantDraft.discard(); branchDraft.discard(); }} variant="secondary">Discard edits and use latest settings</Button></div> : null}{loading ? <LoadingPanels count={3} /> : error && !data ? <ErrorPanel message={error} onRetry={load} /> : data ? <div className="flex flex-col gap-4" data-settings-section={section}>
    <>{on("account") ? <Panel id="settings-account" title="Account & identity">{profile ? <div className="mb-5 flex items-center gap-4"><PersonAvatar id={profile.id} name={profile.employee_name} size={72} tone="gold" /><ProfilePhotoButtons profileId={profile.id} /></div> : null}<dl className="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-4">{[["Full name", profile?.employee_name], ["Email", profile?.email], ["Employee code", profile?.employee_code], ["Role", roleTitle(access?.baseRole ?? profile?.user_role ?? "")], ["Dashboard authority", access?.dashboardAuthority ? titleCase(access.dashboardAuthority) : "Inherited from role"], ["Working status", titleCase(profile?.working_status ?? "")], ["Assigned branch", branch?.name ?? "Not assigned"]].map(([label, value]) => <div key={label}><dt className="text-xs text-task-text-muted">{label}</dt><dd className="mt-0.5 font-medium">{value}</dd></div>)}</dl></Panel> : null}{on("security") ? <><ChangePasswordCard /><Panel id="settings-session" title="Session" info="Sign out of the current authenticated session."><Button className="w-full border-task-border bg-task-bg text-task-overdue hover:bg-task-muted" onClick={() => void logout()} variant="secondary"><LogOut />Sign out</Button></Panel></> : null}</>
    <>{on("preferences") ? <Panel id="settings-preferences" title="My preferences"><div className="flex flex-col gap-4"><label><span className="mb-1 block text-xs font-medium text-task-text-muted">Default landing page</span><select className="task-field" onChange={(event) => setPreferences({ ...preferences, default_landing_page: event.target.value as UserPreferences["default_landing_page"] })} value={preferences.default_landing_page}><option value="home">Operational Home</option><option value="dashboard">Analytics Dashboard</option></select></label><label><span className="mb-1 block text-xs font-medium text-task-text-muted">Default dashboard range</span><select className="task-field" onChange={(event) => setPreferences({ ...preferences, dashboard_range: event.target.value as UserPreferences["dashboard_range"] })} value={preferences.dashboard_range}>{[["today", "Today"], ["this_week", "This week"], ["this_month", "This month"], ["last_7_days", "Last 7 days"], ["last_30_days", "Last 30 days"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label><span className="mb-1 block text-xs font-medium text-task-text-muted">Table density</span><select className="task-field" onChange={(event) => setPreferences({ ...preferences, table_density: event.target.value as UserPreferences["table_density"] })} value={preferences.table_density}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></label><Button disabled={saving} onClick={() => void mutate("preferences", () => savePreferences(validateUserPreferences(preferences)), "Preferences saved.")}><Save />{saving ? "Saving…" : "Save preferences"}</Button></div></Panel> : null}{on("calendar") ? <GoogleCalendarCard canManageOthers={canManagePermissions} /> : null}</>
    <>{on("interface") ? <><CompanyInterfaceCard companyName={data.tenant.name} /><FocusAppearanceCard /></> : null}{on("organization") && canTenant && tenant ? <Panel id="settings-organization" title="Organization settings"><div className="flex flex-col gap-4"><label><span className="mb-1 block text-xs font-medium text-task-text-muted">Tenant name</span><input className="task-field" onChange={(event) => setTenant({ ...tenant, name: event.target.value })} value={tenant.name} /></label><div className="grid grid-cols-2 gap-3"><label><span className="mb-1 block text-xs font-medium text-task-text-muted">Currency</span><input className="task-field" maxLength={3} onChange={(event) => setTenant({ ...tenant, currency: event.target.value.toUpperCase() })} value={tenant.currency} /></label><label><span className="mb-1 block text-xs font-medium text-task-text-muted">Timezone</span><input className="task-field" onChange={(event) => setTenant({ ...tenant, timezone: event.target.value })} value={tenant.timezone} /></label></div><Button disabled={saving} onClick={() => void mutate("tenant", async () => { const submitted = tenantDraft.value; if (!submitted) return; const settings = validateTenantSettings(tenant); const version = await saveTenant(settings, submitted.version); tenantDraft.saved(submitted, { settings, version }, (value) => value ? { ...value, version } : value); }, "Organization settings saved.")}><Shield />Save organization settings</Button></div></Panel> : null}{on("task-penalties") && canTenant ? <TaskPenaltyCard /> : null}{on("customer-security") && canTenant ? <CustomerSecurityCard /> : null}{on("crm-v2") && profile?.user_role === "super_admin" ? <CrmV2ConnectionCard /> : null}{on("permissions") && canManagePermissions ? <Panel id="settings-permissions" title="Permission management" info="Configure what each role, department, designation, and user can do, and assign dashboard authority."><div className="flex flex-wrap items-center justify-between gap-3"><Button onClick={openPermissionManagement}><Shield />Open permission management</Button></div></Panel> : null}{on("branch") && canBranch && currentBranch ? <Panel id="settings-branch-reports" title="Branch report defaults" description={`${currentBranch.name} · optimistic concurrency version ${currentBranch.settings_version}.`}><div className="flex flex-col gap-4"><label><span className="mb-1 block text-xs font-medium text-task-text-muted">Default department context</span><select className="task-field" onChange={(event) => setBranchSettings({ ...branchSettings, report_default_department_id: event.target.value || null })} value={branchSettings.report_default_department_id ?? ""}><option value="">No default</option>{data.departments.filter((item) => item.branch_id === null || item.branch_id === currentBranch.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><Button disabled={saving} onClick={() => void mutate("branch", async () => { const submitted = branchDraft.value; const settings = validateBranchSettings(branchSettings); const version = await saveBranch(submitted.id ?? currentBranch.id, settings, submitted.version); branchDraft.saved(submitted, { ...submitted, settings, version }, (value) => ({ ...value, version })); }, "Branch defaults saved.")}><Building2 />Save branch defaults</Button></div></Panel> : null}{on("organization") && !canTenant ? <Panel id="settings-organization-defaults" title="Organization settings" info="Organization security and configuration are managed by authorized administrators."><div className="flex items-start gap-3"><UserRound className="size-5 text-task-text-muted" /><p className="text-sm text-task-text-muted">Your role can view assigned identity and save personal preferences only.</p></div></Panel> : null}</>
  </div> : null}{on("data-maintenance") && profile?.user_role === "super_admin" ? <div><DataPurgeCard isSuperAdmin onLoadCounts={async () => { await refreshSessionForSensitiveAction(); return fetchDemoDataPurgeCounts(); }} onPurge={async (modules) => { await refreshSessionForSensitiveAction(); return purgeDemoData(modules); }} /></div> : null}{error && data ? <div className="mt-4"><ErrorPanel message={error} onRetry={load} /></div> : null}</>;
}
