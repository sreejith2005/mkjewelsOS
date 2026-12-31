import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Building2, Briefcase, UserRound, UsersThree } from "@/components/icons";
import { hasPermission, isPermissionKey, type PermissionKey } from "@jewelos/core";
import { useAuth } from "@/auth/AuthContext";
import { QuickDelegationAccess } from "@/features/analytics/performance/QuickDelegationAccess";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { Segmented } from "@/components/kit";
import { Button, Notice } from "@/components/ui";
import { ErrorPanel, LoadingPanels, PageHeading, PageSurface } from "@/features/analytics/components";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AccessAudienceTab } from "./AccessAudienceTab";
import { DepartmentPermissionsTab } from "./DepartmentPermissionsTab";
import { DesignationPermissionsTab } from "./DesignationPermissionsTab";
import { RolesPanel } from "./RolesPanel";
import { UserPermissionsTab } from "./UserPermissionsTab";
import { fetchPermissionAdminContext, type PermissionAdminContext } from "./api";

type Kind = "users" | "roles" | "departments" | "designations";
type Tab = "give" | "access" | "quick_delegation";
const KINDS = [
  { id: "users", label: "One person", hint: "By name", Icon: UserRound },
  { id: "roles", label: "Role", hint: "HR, Manager, Staff and your own roles", Icon: UsersThree },
  { id: "departments", label: "Department", hint: "Everyone in it", Icon: Building2 },
  { id: "designations", label: "Designation", hint: "Everyone with it", Icon: Briefcase },
] as const satisfies readonly Readonly<{ id: Kind; label: string; hint: string; Icon: unknown }>[];

/** `/settings/permissions?key=<permission>` opens one permission's Who has access (Developer Mode links there); `?tab=roles` and the like open Give access. */
function initialView(): { tab: Tab; kind: Kind; key: PermissionKey | null } {
  const params = new URLSearchParams(window.location.search);
  const key = params.get("key"); const tab = params.get("tab");
  const kind = KINDS.find((item) => item.id === tab)?.id;
  return { tab: tab === "access" || (key && !kind) ? "access" : "give", kind: kind ?? "users", key: key && isPermissionKey(key) ? key : null };
}

export function PermissionManagementPage({ onBack }: { onBack: () => void }) {
  const { access, profile, refreshAccess } = useAuth();
  const [initial] = useState(initialView);
  const [tab, setTab] = useState<Tab>(initial.tab);
  const [kind, setKind] = useState<Kind>(initial.kind);
  const [context, setContext] = useState<PermissionAdminContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const contextEpoch = useRef(0);
  const load = useCallback(async () => {
    const request = ++contextEpoch.current;
    setError(null);
    try { const next = await fetchPermissionAdminContext(); if (request === contextEpoch.current) setContext(next); }
    catch (cause) { if (request === contextEpoch.current) setError(errorMessage(cause)); }
    finally { if (request === contextEpoch.current) setLoading(false); }
  }, []);
  const afterSave = useCallback(async () => { await Promise.all([load(), refreshAccess()]); }, [load, refreshAccess]);
  useEffect(() => { void load(); return () => { contextEpoch.current++; }; }, [load]);
  useTenantRealtimeRefresh({ tenantId: hasPermission(access, "permissions.manage") ? profile?.tenant_id : null, topics: ["settings", "organization"], refresh: load });
  if (!hasPermission(access, "permissions.manage")) return <PageSurface><Notice tone="danger">Permission management is available to Super Admins only.</Notice></PageSurface>;
  return <PageSurface>
    <PageHeading title="Permission management" actions={<Button onClick={onBack} variant="secondary"><ArrowLeft />Settings</Button>} />
    <div className="mb-4"><Segmented<Tab> label="Permission management" onChange={setTab} options={[{ id: "give", label: "Give access" }, { id: "access", label: "Who has access" }, { id: "quick_delegation", label: "Quick delegation" }]} value={tab} /></div>
    {tab === "access" ? <AccessAudienceTab initialKey={initial.key} onSaved={afterSave} selfId={access?.profileId} />
      : tab === "quick_delegation" ? (profile ? <QuickDelegationAccess defaultOpen onSelfChanged={() => void refreshAccess()} selfId={profile.id} tenantId={profile.tenant_id} /> : null)
      : <>
        <section aria-label="Whose access" className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">{KINDS.map(({ id, label, hint, Icon }) => <button aria-pressed={kind === id} className={cn("flex min-h-16 items-center gap-3 rounded-2xl border p-3 text-left", kind === id ? "border-gold bg-tint-gold" : "border-task-border bg-task-bg hover:border-gold/60")} key={id} onClick={() => setKind(id)} type="button">
          <Icon aria-hidden className={cn("size-6 shrink-0", kind === id ? "text-tint-gold-ink" : "text-task-text-muted")} /><span className="min-w-0"><span className="block text-sm font-bold text-task-text">{label}</span><span className="hidden text-xs text-task-text-muted sm:block">{hint}</span></span></button>)}</section>
        {loading ? <LoadingPanels count={3} /> : error && !context ? <ErrorPanel message={error} onRetry={() => void load()} /> : context ? (
          kind === "roles" ? <RolesPanel context={context} onSaved={afterSave} /> : kind === "departments" ? <DepartmentPermissionsTab context={context} onSaved={afterSave} />
            : kind === "designations" ? <DesignationPermissionsTab context={context} onSaved={afterSave} /> : <UserPermissionsTab canAssignSuperAdmin={access?.baseRole === "super_admin"} context={context} onSaved={afterSave} selfId={access?.profileId} />
        ) : null}
      </>}
  </PageSurface>;
}
