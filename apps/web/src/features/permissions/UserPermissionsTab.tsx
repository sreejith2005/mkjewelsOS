import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DASHBOARD_AUTHORITIES, EXPLICIT_GRANT_ONLY, PERMISSION_CATALOG, explainPermission, isConfigurablePermission,
  type AccessSubject, type DashboardAuthority, type PermissionEffect, type PermissionKey,
} from "@jewelos/core";
import { Button, Notice } from "@/components/ui";
import { ErrorPanel, LoadingPanels } from "@/features/analytics/components";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { errorMessage, roleTitle } from "@/lib/format";
import { useSyncedDraft } from "@/lib/useSyncedDraft";
import { AccessSections, SaveBar, type AccessItem, type AccessState } from "./AccessSections";
import { SalaryAccessRow } from "./SalaryAccessRow";
import { SubjectList } from "./SubjectList";
import { fetchUserAccessBreakdown, saveUserAccess, type OverrideChanges, type PermissionAdminContext, type UserAccessBreakdown } from "./api";

const CATALOG: readonly AccessItem[] = PERMISSION_CATALOG;
type Feedback = { tone: "success" | "danger"; text: string } | null;
type Props = Readonly<{ context: PermissionAdminContext; onSaved: () => Promise<void>; selfId: string | undefined; canAssignSuperAdmin: boolean }>;

/** One person's rights: what their designation, department and role give, and what is set for them by name. */
export function UserPermissionsTab(props: Props) {
  const { context } = props;
  const [chosen, setChosen] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const role = (user: PermissionAdminContext["users"][number]) => context.customRoles?.find((item) => item.id === user.customRoleId)?.name ?? roleTitle(user.role);
  const place = new Map(context.departments.map((item) => [item.id, item.name]));
  return <SubjectList chosen={chosen} label="People" onChoose={(id) => { if (id === chosen) return true; if (dirty && !window.confirm("Leave without saving the changes?")) return false; setDirty(false); setChosen(id); return true; }}
    subjects={context.users.map((user) => ({ id: user.id, name: user.employeeName, note: [role(user), place.get(user.departmentId ?? ""), user.accountStatus === "active" ? "" : "Not active"].filter(Boolean).join(" · "), mark: user.overrideCount ? `${user.overrideCount} set` : undefined }))}>
    {(id) => <Editor {...props} id={id} key={id} onDirty={setDirty} />}</SubjectList>;
}

function Editor({ context, onSaved, selfId, canAssignSuperAdmin, id, onDirty }: Props & Readonly<{ id: string; onDirty: (dirty: boolean) => void }>) {
  const readEpoch = useRef(0);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; readEpoch.current++; }; }, []);
  const [breakdown, setBreakdown] = useState<UserAccessBreakdown | null>(null);
  const authorityDraft = useSyncedDraft<DashboardAuthority | "system_super_admin" | null>(breakdown?.dashboardAuthority ?? null, `${id}:${breakdown?.baseRole ?? "loading"}`);
  const authority = authorityDraft.value;
  const [draft, setDraft] = useState<Partial<Record<PermissionKey, PermissionEffect | null>>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const read = useCallback(() => {
    const epoch = ++readEpoch.current;
    fetchUserAccessBreakdown(id).then((next) => { if (epoch === readEpoch.current) { setBreakdown(next); setFeedback((current) => (current?.tone === "danger" ? null : current)); } })
      .catch((cause: unknown) => { if (epoch === readEpoch.current) setFeedback({ tone: "danger", text: errorMessage(cause) }); });
  }, [id]);
  useEffect(() => { read(); }, [context, read]);
  const savedUser = useMemo(() => Object.fromEntries((breakdown?.rows ?? []).flatMap((row) => (row.user ? [[row.key, row.user]] : []))) as Partial<Record<PermissionKey, PermissionEffect>>, [breakdown]);
  const changes = Object.entries(draft).filter(([key, value]) => (savedUser[key as PermissionKey] ?? null) !== value);
  const authorityChanged = breakdown ? authority !== breakdown.dashboardAuthority : false;
  const count = changes.length + (authorityChanged ? 1 : 0);
  useEffect(() => { onDirty(count > 0); });
  if (!breakdown) return feedback ? <ErrorPanel message={feedback.text} onRetry={() => { setFeedback(null); read(); }} /> : <LoadingPanels count={2} />;

  const isSelf = breakdown.profileId === selfId;
  const isSystemSuperAdmin = breakdown.baseRole === "super_admin";
  const promoted = authority === "system_super_admin";
  const levels = [null, ...DASHBOARD_AUTHORITIES.filter((level) => level === "super_admin" ? breakdown.dashboardAuthority === level : !isSystemSuperAdmin || breakdown.dashboardAuthority === level),
    ...(!isSystemSuperAdmin && canAssignSuperAdmin ? ["system_super_admin" as const] : [])];
  const activeDesignation = breakdown.designationId && context.designations.some((item) => item.id === breakdown.designationId) ? breakdown.designationId : null;
  const customRole = promoted ? undefined : context.customRoles?.find((role) => role.id === breakdown.customRoleId);
  const effect = (key: PermissionKey) => (draft[key] !== undefined ? draft[key] ?? null : savedUser[key] ?? null);
  const inherited: AccessSubject = {
    role: promoted ? "super_admin" : breakdown.baseRole, dashboardAuthority: promoted ? null : authority, rolePermissions: context.rolePermissions, customRolePermissions: customRole?.permissions,
    departmentOverrides: breakdown.departmentId && context.departments.some((item) => item.id === breakdown.departmentId) ? context.departmentOverrides[breakdown.departmentId] ?? {} : {},
    designationOverrides: activeDesignation ? context.designationOverrides[activeDesignation] ?? {} : {},
  };
  // Where the answer comes from when nothing is set by name.
  const from = (key: PermissionKey): AccessState & { inherits: boolean } => {
    const rule = explainPermission(inherited, key); const item = CATALOG.find((entry) => entry.key === key);
    const note = rule.decidedBy === "designation" ? `From designation ${breakdown.designationLabel ?? ""}` : rule.decidedBy === "department" ? `From department ${breakdown.departmentName ?? ""}`
      : `From role ${customRole?.permissions[key] === undefined ? roleTitle(rule.effectiveRole) : customRole.name}`;
    if (rule.effectiveRole === "super_admin" && !EXPLICIT_GRANT_ONLY.has(key)) return { value: true, locked: "Super Admin has everything", inherits: true };
    if (!isConfigurablePermission(key)) return { value: rule.effective, locked: item?.kind === "protected" ? "Super Admin only" : "Follows their role", inherits: rule.effective };
    const own = effect(key);
    return own ? { value: own === "grant", note: own === "grant" ? "Given by name" : "Taken away by name", own: true, inherits: rule.effective } : { value: rule.effective, note: EXPLICIT_GRANT_ONLY.has(key) ? "Given person by person" : note, inherits: rule.effective };
  };
  const save = async () => {
    const submitted = draft; setSaving(true); setFeedback(null);
    try {
      const next = await saveUserAccess(breakdown.profileId, authorityChanged ? authority : "unchanged", Object.fromEntries(changes) as OverrideChanges);
      if (live.current) {
        readEpoch.current++;
        setBreakdown(next); authorityDraft.saved(authority, next.dashboardAuthority);
        setDraft((current) => Object.fromEntries(Object.entries(current).filter(([key, value]) => value !== submitted[key as PermissionKey])));
      }
      await onSaved();
      if (live.current) setFeedback({ tone: "success", text: `${next.employeeName}'s access saved. It applies on their next request.` });
    } catch (cause) { if (live.current) setFeedback({ tone: "danger", text: errorMessage(cause) }); } finally { if (live.current) setSaving(false); }
  };
  const limited = breakdown.dashboardAuthority !== null && breakdown.dashboardAuthority !== breakdown.baseRole;
  return <div className="space-y-4">
    <div className="ds-card p-4">
      <div className="flex items-center gap-3"><PersonAvatar id={breakdown.profileId} name={breakdown.employeeName} size={48} /><div className="min-w-0"><h2 className="break-words text-lg font-extrabold text-task-text">{breakdown.employeeName}</h2>
        <p className="break-words text-sm text-task-text-muted">System role: {roleTitle(breakdown.baseRole)}{customRole ? ` (${customRole.name})` : ""} · Department: {breakdown.departmentName ?? "None"} · Designation: {breakdown.designationLabel ?? "None"}</p></div></div>
      {isSelf ? <div className="mt-3"><Notice>You cannot change your own access. Ask another Super Admin.</Notice></div> : null}
      {limited ? <div className="mt-3"><Notice><p>The role is {roleTitle(breakdown.baseRole)}, but this person is treated as {roleTitle(breakdown.dashboardAuthority ?? breakdown.baseRole)}.</p>
        {!isSelf && authority !== null ? <Button className="mt-2" onClick={() => authorityDraft.setValue(null)} type="button" variant="secondary">Use the rights of {roleTitle(breakdown.baseRole)}</Button> : null}</Notice></div> : null}
      {isSystemSuperAdmin && !breakdown.dashboardAuthority ? null : <details className="mt-3" open={limited || undefined}><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-gold-secondary">Treat as another role, or make Super Admin</summary>
        <fieldset disabled={isSelf}><legend className="sr-only">Dashboard authority and Super Admin access</legend><div className="flex flex-wrap gap-2">{levels.map((level) => <label className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm ${authority === level ? "border-gold bg-tint-gold" : "border-task-border"}`} key={level ?? "inherit"}>
          <input checked={authority === level} className="accent-gold" disabled={level === "super_admin"} name="dashboard-authority" onChange={() => authorityDraft.setValue(level)} type="radio" />
          {level === "system_super_admin" ? "Super Admin (system role)" : level === "super_admin" ? "Super Admin (legacy override)" : level ? roleTitle(level) : `Their own role (${roleTitle(breakdown.baseRole)})`}</label>)}</div></fieldset></details>}
    </div>
    {feedback ? <Notice tone={feedback.tone}>{feedback.text}</Notice> : null}
    <AccessSections disabled={isSelf} extra={isSystemSuperAdmin ? undefined : { Attendance: <SalaryAccessRow id={id} kind="person" name={breakdown.employeeName} /> }} name={breakdown.employeeName}
      onChange={(next) => { setFeedback(null); setDraft((current) => ({ ...current, ...Object.fromEntries(Object.entries(next).map(([key, value]) => [key, value === null || value === from(key as PermissionKey).inherits ? null : value ? "grant" : "deny"])) })); }}
      stateOf={from} />
    <SaveBar count={isSelf ? 0 : count} onDiscard={() => { setDraft({}); authorityDraft.setValue(breakdown.dashboardAuthority); }} onSave={() => void save()} saving={saving} />
  </div>;
}
