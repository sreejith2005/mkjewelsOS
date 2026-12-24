import { revealPageDetail } from "@/lib/revealPageDetail";
import { DepartmentPermissionsTab } from "./DepartmentPermissionsTab";
import { AccessAudienceTab } from "./AccessAudienceTab";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Lock, RotateCcw, Save, Search } from "@/components/icons";
import {
  DASHBOARD_AUTHORITIES,
  EXPLICIT_GRANT_ONLY,
  PERMISSION_CATALOG,
  PERMISSION_CATEGORIES,
  explainPermission,
  getPermissionDefinition,
  hasPermission,
  isConfigurablePermission,
  isPermissionKey,
  type AccessSubject,
  type DashboardAuthority,
  type PermissionDefinition,
  type PermissionEffect,
  type PermissionKey,
  type UserRole,
} from "@jewelos/core";
import { useAuth } from "@/auth/AuthContext";
import { QuickDelegationAccess } from "@/features/analytics/performance/QuickDelegationAccess";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { Button, Notice } from "@/components/ui";
import { ErrorPanel, LoadingPanels, PageHeading, PageSurface, Panel } from "@/features/analytics/components";
import { roleTitle, titleCase } from "@/lib/format";
import { useSyncedDraft } from "@/lib/useSyncedDraft";
import { EffectSelect, OverrideGroups, permissionCategoryTitle } from "./OverrideGroups";
import {
  fetchPermissionAdminContext,
  fetchUserAccessBreakdown,
  saveDesignationPermissions,
  saveRolePermissions,
  saveUserAccess,
  type OverrideChanges,
  type PermissionAdminContext,
  type RolePermissionChanges,
  type UserAccessBreakdown,
} from "./api";

type CatalogItem = PermissionDefinition & { key: PermissionKey };
const CATALOG: readonly CatalogItem[] = PERMISSION_CATALOG;
const GROUPS = PERMISSION_CATEGORIES
  .map((category) => ({ category, items: CATALOG.filter((item) => item.category === category) }))
  .filter((group) => group.items.length > 0);

type Tab = "access" | "roles" | "departments" | "designations" | "users" | "quick_delegation";

/** `/settings/permissions?tab=access&key=<permission>` opens one permission's Who has access (Developer Mode links there). */
function initialView(): { tab: Tab; key: PermissionKey | null } {
  const params = new URLSearchParams(window.location.search);
  const key = params.get("key");
  const tab = params.get("tab");
  return { tab: tab === "roles" || tab === "departments" || tab === "designations" || tab === "users" ? tab : "access", key: key && isPermissionKey(key) ? key : null };
}
type Feedback = { tone: "success" | "danger"; text: string } | null;

const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : typeof cause === "object" && cause && "message" in cause && typeof cause.message === "string" ? cause.message : "The request failed.");
const isDefaultFor = (key: PermissionKey, role: UserRole) => (getPermissionDefinition(key)?.defaultRoles ?? []).includes(role);
const lockedReason = (item: CatalogItem) => (item.kind === "protected" ? "Super Admin authority only" : "Follows dashboard authority");

function Pill({ active, children, onClick }: { active: boolean; children: string; onClick: () => void }) {
  return <button aria-pressed={active} className={active ? "min-h-10 shrink-0 rounded-full bg-tint-gold px-4 text-sm font-semibold text-task-accent" : "min-h-10 shrink-0 rounded-full px-4 text-sm text-task-text-muted hover:bg-task-muted"} onClick={onClick} type="button">{children}</button>;
}

function Allowed({ value }: { value: boolean }) {
  return <span className={value ? "text-xs font-semibold text-success" : "text-xs font-semibold text-task-overdue"}>{value ? "Allowed" : "Denied"}</span>;
}

function FeedbackNotice({ feedback }: { feedback: Feedback }) {
  return feedback ? <div className="mb-4"><Notice tone={feedback.tone}>{feedback.text}</Notice></div> : null;
}

function RolePermissionsTab({ context, onSaved }: { context: PermissionAdminContext; onSaved: () => Promise<void> }) {
  const [role, setRole] = useState<UserRole>(context.roles[0] ?? "staff");
  const [draft, setDraft] = useState<Partial<Record<PermissionKey, boolean | null>>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  useEffect(() => { setDraft({}); setFeedback(null); }, [role]);
  const configured = context.rolePermissions[role] ?? {};
  const valueFor = (key: PermissionKey) => {
    const pending = draft[key];
    if (pending !== undefined) return pending ?? isDefaultFor(key, role);
    return configured[key] ?? isDefaultFor(key, role);
  };
  const isCustomised = (key: PermissionKey) => (draft[key] !== undefined ? draft[key] !== null : configured[key] !== undefined);
  const changes = Object.entries(draft).filter(([key, value]) => (configured[key as PermissionKey] ?? null) !== value);
  const save = async () => {
    setSaving(true); setFeedback(null);
    try {
      await saveRolePermissions(role, Object.fromEntries(changes) as RolePermissionChanges);
      setDraft({});
      await onSaved();
      setFeedback({ tone: "success", text: `${roleTitle(role)} permissions saved. Affected users update on their next request.` });
    } catch (cause) { setFeedback({ tone: "danger", text: errorText(cause) }); } finally { setSaving(false); }
  };
  return <div className="flex flex-col gap-4">
    <div className="scroll-x no-scrollbar flex gap-2 pb-1" role="group" aria-label="Role">{context.roles.map((item) => <Pill active={item === role} key={item} onClick={() => setRole(item)}>{roleTitle(item)}</Pill>)}</div>
    <FeedbackNotice feedback={feedback} />
    <p className="text-sm text-task-text-muted">{role === "super_admin" ? "Super Admin has every implemented capability. Configured denies do not reduce this authority." : <>These are the defaults for everyone whose effective role is <strong>{roleTitle(role)}</strong> (their role, or their dashboard authority when one is set). Department, designation and user overrides still apply on top.</>}</p>
    {GROUPS.map((group) => <Panel key={group.category} title={permissionCategoryTitle(group.category)}><ul className="-mx-4 -my-3 divide-y divide-task-border">{group.items.map((item) => <li className="flex items-start justify-between gap-3 px-4 py-3" key={item.key}>
      <div className="min-w-0"><p className="text-sm font-medium">{item.label}</p><p className="text-xs text-task-text-muted">{item.description}</p></div>
      {isConfigurablePermission(item.key) && role !== "super_admin" ? <div className="flex shrink-0 items-center gap-2">
        <span className="text-xs text-task-text-muted">{isCustomised(item.key) ? "Customised" : "Default"}</span>
        {isCustomised(item.key) ? <button aria-label={`Reset ${item.label} to default`} className="rounded p-1 text-task-text-muted hover:bg-task-muted" onClick={() => setDraft((current) => ({ ...current, [item.key]: null }))} type="button"><RotateCcw className="size-3.5" /></button> : null}
        <input aria-label={`${item.label} for ${roleTitle(role)}`} checked={valueFor(item.key)} className="size-4 accent-gold" onChange={(event) => setDraft((current) => ({ ...current, [item.key]: event.target.checked }))} type="checkbox" />
      </div> : <span className="flex shrink-0 items-center gap-1.5 text-xs text-task-text-muted"><Lock className="size-3.5" />{role === "super_admin" ? "Super Admin authority" : lockedReason(item)} · <Allowed value={explainPermission({ role, dashboardAuthority: null }, item.key).effective} /></span>}
    </li>)}</ul></Panel>)}
    <div className="flex justify-end"><Button disabled={saving || changes.length === 0} onClick={() => void save()}><Save />{saving ? "Saving…" : `Save ${changes.length || ""} change${changes.length === 1 ? "" : "s"}`}</Button></div>
  </div>;
}

function DesignationPermissionsTab({ context, onSaved }: { context: PermissionAdminContext; onSaved: () => Promise<void> }) {
  const [designationId, setDesignationId] = useState(context.designations[0]?.id ?? "");
  const [draft, setDraft] = useState<Partial<Record<PermissionKey, PermissionEffect | null>>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  useEffect(() => { setDraft({}); setFeedback(null); }, [designationId]);
  if (!context.designations.length) return <Notice>No active designations exist. Add them in Dropdown Master first.</Notice>;
  const saved = context.designationOverrides[designationId] ?? {};
  const valueFor = (key: PermissionKey) => (draft[key] !== undefined ? draft[key] ?? null : saved[key] ?? null);
  const changes = Object.entries(draft).filter(([key, value]) => (saved[key as PermissionKey] ?? null) !== value);
  const save = async () => {
    setSaving(true); setFeedback(null);
    try {
      await saveDesignationPermissions(designationId, Object.fromEntries(changes) as OverrideChanges);
      setDraft({});
      await onSaved();
      setFeedback({ tone: "success", text: "Designation permissions saved." });
    } catch (cause) { setFeedback({ tone: "danger", text: errorText(cause) }); } finally { setSaving(false); }
  };
  return <div className="flex flex-col gap-4">
    <label className="max-w-md"><span className="mb-1 block text-xs font-medium text-task-text-muted">Designation</span><select className="task-field" onChange={(event) => setDesignationId(event.target.value)} value={designationId}>{context.designations.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    <FeedbackNotice feedback={feedback} />
    <OverrideGroups inheritLabel={() => context.crmByDepartment ? "Follow department" : "Inherit"} items={CATALOG.filter((item) => isConfigurablePermission(item.key))} labelFor={(item) => `${item.label} override`}
      onChange={(key, value) => setDraft((current) => ({ ...current, [key]: value }))} valueFor={valueFor} />
    <div className="flex justify-end"><Button disabled={saving || changes.length === 0} onClick={() => void save()}><Save />{saving ? "Saving…" : "Save designation"}</Button></div>
  </div>;
}

function UserPermissionsTab({ context, onSaved, selfId, canAssignSuperAdmin }: { context: PermissionAdminContext; onSaved: () => Promise<void>; selfId: string | undefined; canAssignSuperAdmin: boolean }) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectionRevision, setSelectionRevision] = useState(0);
  const detailsRef = useRef<HTMLDivElement>(null);
  const selection = useRef(selectedId);
  selection.current = selectedId;
  const readEpoch = useRef(0);
  const saveEpoch = useRef(0);
  useEffect(() => () => { readEpoch.current++; saveEpoch.current++; }, []);
  const [breakdown, setBreakdown] = useState<UserAccessBreakdown | null>(null);
  const authorityDraft = useSyncedDraft<DashboardAuthority | "system_super_admin" | null>(
    breakdown?.dashboardAuthority ?? null,
    `${selectedId ?? "none"}:${breakdown?.baseRole ?? "loading"}`,
  );
  const authority = authorityDraft.value;
  const setAuthority = authorityDraft.setValue;
  const [draft, setDraft] = useState<Partial<Record<PermissionKey, PermissionEffect | null>>>({});
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (selectedId && !loading) revealPageDetail(detailsRef.current);
  }, [selectedId, loading]);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const users = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return context.users.filter((user) => !needle || `${user.employeeName} ${user.employeeCode}`.toLowerCase().includes(needle));
  }, [context.users, query]);
  const shownUsers = users.slice(0, 60);
  const select = useCallback((id: string) => {
    revealPageDetail(detailsRef.current);
    if (id === selectedId && (breakdown || loading)) return;
    readEpoch.current++; saveEpoch.current++; setSaving(false);
    setSelectionRevision((revision) => revision + 1);
    setSelectedId(id); setBreakdown(null); setLoading(true); setFeedback(null); setDraft({});
  }, [selectedId, breakdown, loading]);
  useEffect(() => {
    if (!selectedId) return;
    const epoch = ++readEpoch.current;
    let cancelled = false;
    void fetchUserAccessBreakdown(selectedId).then((next) => {
      if (!cancelled && epoch === readEpoch.current) setBreakdown(next);
    }).catch((cause: unknown) => {
      if (!cancelled && epoch === readEpoch.current) setFeedback({ tone: "danger", text: errorText(cause) });
    }).finally(() => { if (!cancelled && epoch === readEpoch.current) setLoading(false); });
    return () => { cancelled = true; };
  }, [context, selectedId, selectionRevision]);
  const savedUser = useMemo(() => Object.fromEntries((breakdown?.rows ?? []).flatMap((row) => (row.user ? [[row.key, row.user]] : []))) as Partial<Record<PermissionKey, PermissionEffect>>, [breakdown]);
  const changes = Object.entries(draft).filter(([key, value]) => (savedUser[key as PermissionKey] ?? null) !== value);
  const authorityChanged = breakdown ? authority !== breakdown.dashboardAuthority : false;
  const isSelf = breakdown?.profileId === selfId;
  const isSystemSuperAdmin = breakdown?.baseRole === "super_admin";
  const promoted = authority === "system_super_admin";
  const levels = [null, ...DASHBOARD_AUTHORITIES.filter((level) =>
    level === "super_admin" ? breakdown?.dashboardAuthority === level : !isSystemSuperAdmin || breakdown?.dashboardAuthority === level
  ), ...(!isSystemSuperAdmin && canAssignSuperAdmin ? ["system_super_admin" as const] : [])];
  const activeDesignation = breakdown?.designationId && context.designations.some((item) => item.id === breakdown.designationId) ? breakdown.designationId : null;
  const subject: AccessSubject | null = breakdown ? {
    role: promoted ? "super_admin" : breakdown.baseRole,
    dashboardAuthority: promoted ? null : authority,
    rolePermissions: context.rolePermissions,
    departmentOverrides: breakdown.departmentId && context.departments.some(item => item.id === breakdown.departmentId) ? context.departmentOverrides[breakdown.departmentId] ?? {} : {},
    designationOverrides: activeDesignation ? context.designationOverrides[activeDesignation] ?? {} : {},
    userOverrides: Object.fromEntries(CATALOG.flatMap((item) => {
      const value = draft[item.key] !== undefined ? draft[item.key] ?? null : savedUser[item.key] ?? null;
      return value ? [[item.key, value]] : [];
    })),
  } : null;
  const save = async () => {
    if (!breakdown) return;
    const epoch = ++saveEpoch.current;
    const submittedDraft = draft;
    const isCurrent = () => epoch === saveEpoch.current && selection.current === selectedId;
    setSaving(true); setFeedback(null);
    try {
      const next = await saveUserAccess(breakdown.profileId, authorityChanged ? authority : "unchanged", Object.fromEntries(changes) as OverrideChanges);
      if (isCurrent()) {
        readEpoch.current++;
        setBreakdown(next); authorityDraft.saved(authority, next.dashboardAuthority);
        setDraft((current) => Object.fromEntries(Object.entries(current).filter(([key, value]) => value !== submittedDraft[key as PermissionKey])));
      }
      await onSaved();
      if (isCurrent()) setFeedback({ tone: "success", text: `${next.employeeName}'s access saved. It applies on their next request.` });
    } catch (cause) { if (isCurrent()) setFeedback({ tone: "danger", text: errorText(cause) }); } finally { if (isCurrent()) setSaving(false); }
  };
  return <div className="grid gap-4 lg:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)]">
    <Panel title="Users" description={`${context.users.length} people`}>
      <label className="relative mb-3 block"><Search className="absolute left-3 top-2.5 size-4 text-task-text-muted" /><input aria-label="Search users" className="task-field pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Name or employee code" value={query} /></label>
      {users.length > shownUsers.length ? <p className="mb-2 text-xs text-task-text-muted">Showing {shownUsers.length} of {users.length}. Search by name or employee code to find others.</p> : null}
      <ul className="-mx-4 -mb-3 divide-y divide-task-border">{shownUsers.map((user) => <li key={user.id}><button aria-current={user.id === selectedId} className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-task-muted ${user.id === selectedId ? "bg-tint-gold" : ""}`} onClick={() => void select(user.id)} type="button">
        <span className="min-w-0"><span className="block truncate text-sm font-medium">{user.employeeName}</span><span className="block truncate text-xs text-task-text-muted">{roleTitle(user.role)}{user.dashboardAuthority ? ` · ${titleCase(user.dashboardAuthority)} authority` : ""}{user.employeeCode ? ` · ${user.employeeCode}` : ""}</span></span>
        {user.overrideCount ? <span className="shrink-0 rounded-full bg-task-muted px-2 py-0.5 text-xs text-task-text-muted">{user.overrideCount}</span> : null}
      </button></li>)}</ul>
    </Panel>
    <div className="min-w-0 scroll-mt-32" ref={detailsRef}>
      <FeedbackNotice feedback={feedback} />
      {loading ? <LoadingPanels count={2} /> : !breakdown || !subject ? <Notice>Select a user to see and change their access.</Notice> : <div className="flex flex-col gap-4">
        <Panel title={breakdown.employeeName} description={`System role: ${roleTitle(breakdown.baseRole)} · Department: ${breakdown.departmentName ?? "None"} · Designation: ${breakdown.designationLabel ?? "None"} · Effective role: ${roleTitle(promoted ? "super_admin" : authority ?? breakdown.baseRole)}`}>
          {isSelf ? <div className="mb-3"><Notice>You cannot change your own access. Ask another Super Admin.</Notice></div> : null}
          {isSystemSuperAdmin && !breakdown.dashboardAuthority ? null : <fieldset disabled={isSelf}><legend className="mb-2 text-xs font-medium text-task-text-muted">Dashboard authority and Super Admin access</legend><div className="flex flex-wrap gap-2">
            {levels.map((level) => <label className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm ${authority === level ? "border-task-accent bg-tint-gold" : "border-task-border"}`} key={level ?? "inherit"}>
              <input checked={authority === level} className="accent-gold" disabled={level === "super_admin"} name="dashboard-authority" onChange={() => setAuthority(level)} type="radio" />
              {level === "system_super_admin" ? "Super Admin (system role)" : level === "super_admin" ? "Super Admin (legacy override)" : level ? roleTitle(level) : `Inherit (${roleTitle(breakdown.baseRole)})`}
            </label>)}
          </div></fieldset>}
        </Panel>
        <div className="overflow-x-auto rounded-xl border border-task-border bg-task-bg">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="border-b border-task-border text-xs text-task-text-muted"><tr><th className="px-4 py-2 font-medium">Permission</th><th className="px-3 py-2 font-medium">Role</th><th className="px-3 py-2 font-medium">Department</th><th className="px-3 py-2 font-medium">Designation</th><th className="px-3 py-2 font-medium">User override</th><th className="px-3 py-2 font-medium">Effective</th></tr></thead>
            <tbody className="divide-y divide-task-border">{GROUPS.flatMap((group) => [
              <tr className="bg-task-muted" key={group.category}><td className="px-4 py-1.5 text-xs font-semibold" colSpan={6}>{group.category}</td></tr>,
              ...group.items.map((item) => {
                const explanation = explainPermission(subject, item.key);
                const serverEffective = breakdown.rows.find((row) => row.key === item.key)?.effective;
                const pending = serverEffective !== undefined && serverEffective !== explanation.effective;
                return <tr key={item.key}>
                  <td className="px-4 py-2"><span className="font-medium">{item.label}</span></td>
                  <td className="px-3 py-2"><Allowed value={explanation.roleDefault} /><span className="block text-xs text-task-text-muted">{explanation.decidedBy === "protected" || explanation.decidedBy === "authority" ? lockedReason(item) : `${titleCase(explanation.effectiveRole)}${explanation.roleConfigured ? " · customised" : ""}`}</span></td>
                  <td className="px-3 py-2 text-xs">{explanation.department ? titleCase(explanation.department) : <span className="text-task-text-muted">—</span>}</td>
                  <td className="px-3 py-2 text-xs">{explanation.designation ? titleCase(explanation.designation) : <span className="text-task-text-muted">—</span>}</td>
                  <td className="px-3 py-2">{isConfigurablePermission(item.key) && (explanation.effectiveRole !== "super_admin" || EXPLICIT_GRANT_ONLY.has(item.key)) ? <EffectSelect disabled={isSelf} label={`${item.label} override for ${breakdown.employeeName}`} onChange={(value) => setDraft((current) => ({ ...current, [item.key]: value }))} value={explanation.user} /> : <Lock aria-label="Locked" className="size-3.5 text-task-text-muted" />}</td>
                  <td className="px-3 py-2"><Allowed value={explanation.effective} />{pending ? <span className="block text-xs text-task-text-muted">unsaved</span> : null}</td>
                </tr>;
              }),
            ])}</tbody>
          </table>
        </div>
        <div className="flex justify-end"><Button disabled={isSelf || saving || (changes.length === 0 && !authorityChanged)} onClick={() => void save()}><Save />{saving ? "Saving…" : "Save access"}</Button></div>
      </div>}
    </div>
  </div>;
}

export function PermissionManagementPage({ onBack }: { onBack: () => void }) {
  const { access, profile, refreshAccess } = useAuth();
  const [initial] = useState(initialView);
  const [tab, setTab] = useState<Tab>(initial.tab);
  const [context, setContext] = useState<PermissionAdminContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const contextEpoch = useRef(0);
  const load = useCallback(async () => {
    const request = ++contextEpoch.current;
    setError(null);
    try { const next = await fetchPermissionAdminContext(); if (request === contextEpoch.current) setContext(next); }
    catch (cause) { if (request === contextEpoch.current) setError(errorText(cause)); }
    finally { if (request === contextEpoch.current) setLoading(false); }
  }, []);
  const afterSave = useCallback(async () => { await Promise.all([load(), refreshAccess()]); }, [load, refreshAccess]);
  useEffect(() => { void load(); return () => { contextEpoch.current++; }; }, [load]);
  useTenantRealtimeRefresh({ tenantId: hasPermission(access, "permissions.manage") ? profile?.tenant_id : null, topics: ["settings", "organization"], refresh: load });
  if (!hasPermission(access, "permissions.manage")) return <PageSurface><Notice tone="danger">Permission management is available to Super Admins only.</Notice></PageSurface>;
  return <PageSurface>
    <PageHeading title="Permission management" actions={<Button onClick={onBack} variant="secondary"><ArrowLeft />Settings</Button>} />
    <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="Permission scope">
      <Pill active={tab === "access"} onClick={() => setTab("access")}>Who has access</Pill>
      <Pill active={tab === "roles"} onClick={() => setTab("roles")}>Roles</Pill>
      <Pill active={tab === "departments"} onClick={() => setTab("departments")}>Departments</Pill>
      <Pill active={tab === "designations"} onClick={() => setTab("designations")}>Designations</Pill>
      <Pill active={tab === "users"} onClick={() => setTab("users")}>Users</Pill>
      <Pill active={tab === "quick_delegation"} onClick={() => setTab("quick_delegation")}>Quick delegation</Pill>
    </div>
    {tab === "access" ? <AccessAudienceTab initialKey={initial.key} onSaved={afterSave} selfId={access?.profileId} />
      : tab === "quick_delegation" ? (profile ? <QuickDelegationAccess defaultOpen onSelfChanged={() => void refreshAccess()} selfId={profile.id} tenantId={profile.tenant_id} /> : null)
      : loading ? <LoadingPanels count={3} /> : error && !context ? <ErrorPanel message={error} onRetry={() => void load()} /> : context ? (
      tab === "roles" ? <RolePermissionsTab context={context} onSaved={afterSave} />
        : tab === "departments" ? <DepartmentPermissionsTab context={context} onSaved={afterSave} />
        : tab === "designations" ? <DesignationPermissionsTab context={context} onSaved={afterSave} />
          : <UserPermissionsTab context={context} onSaved={afterSave} selfId={access?.profileId} canAssignSuperAdmin={access?.baseRole === "super_admin"} />
    ) : null}
  </PageSurface>;
}
