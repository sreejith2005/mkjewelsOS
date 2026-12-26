import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  PERMISSION_CATALOG, PERMISSION_CATEGORIES, USER_ROLES, explainPermission, getPermissionDefinition, isDepartmentConfigurablePermission, isStaleSaveError, isViewPermission,
  type PermissionDefinition, type PermissionKey, type UserRole,
} from "@jewelos/core";
import { removeCustomRole, saveCustomRole, setUserCustomRole, setUserSystemRole, type SalaryAccessLevel } from "@jewelos/data/users/customRoles";
import { ArrowLeft, Lock, Plus, RotateCcw, Save, Search, Trash2, X } from "@/components/icons";
import { Button, Notice } from "@/components/ui";
import { Chip, Segmented } from "@/components/kit";
import { ErrorPanel, LoadingPanels, Panel } from "@/features/analytics/components";
import { errorMessage, roleTitle } from "@/lib/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { permissionCategoryTitle } from "./OverrideGroups";
import { fetchPermissionAdminContext, saveRolePermissions, type CustomRole, type PermissionAdminContext, type RolePermissionChanges } from "./api";

/**
 * Roles (owner 2026-12-25, migration 0631): the system roles and the ones the company makes, and what each may open, see
 * and change. The same panel is Users > Roles and Permission management > Roles, on the same data and savers.
 */
type Item = PermissionDefinition & { key: PermissionKey };
const GROUPS = PERMISSION_CATEGORIES.map((category) => ({ category, items: (PERMISSION_CATALOG as readonly Item[]).filter((item) => item.category === category) })).filter((group) => group.items.length);
const SETTABLE = (PERMISSION_CATALOG as readonly Item[]).filter((item) => isDepartmentConfigurablePermission(item.key));
const BASE_ROLES: readonly UserRole[] = USER_ROLES.filter((role) => role !== "super_admin" && role !== "crm");
/** Whose work and records a person of each role sees; the permissions decide what they may do there. */
const SEES: Readonly<Partial<Record<UserRole, string>>> = {
  staff: "Sees their own work and records.", doer: "Sees their own work and records.", housekeeping: "Sees their own work and records.",
  manager: "Sees and manages the work of their store and team.", hr: "Sees people, attendance and leave of everyone they look after.", admin: "Sees the work of the whole company.",
};
const isDefaultFor = (key: PermissionKey, role: UserRole) => (getPermissionDefinition(key)?.defaultRoles ?? []).includes(role);
type Values = Partial<Record<PermissionKey, boolean | null>>;
type Level = "none" | "view" | "full" | "custom";
type Selected = Readonly<{ kind: "system"; role: UserRole }> | Readonly<{ kind: "custom"; id: string }> | Readonly<{ kind: "new" }>;
const same = (a: Selected, b: Selected) => a.kind === b.kind && (a.kind === "system" ? a.role === (b as typeof a).role : a.kind === "custom" ? a.id === (b as typeof a).id : true);

/** Users > Roles: reads what Permission management reads. */
export function RolesManager({ onChanged }: Readonly<{ onChanged: () => Promise<void> }>) {
  const [context, setContext] = useState<PermissionAdminContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const epoch = useRef(0);
  const load = useCallback(async () => {
    const request = ++epoch.current;
    try { const next = await fetchPermissionAdminContext(); if (request === epoch.current) { setContext(next); setError(null); } }
    catch (cause) { if (request === epoch.current) setError(errorMessage(cause)); }
  }, []);
  useEffect(() => { void load(); return () => { epoch.current++; }; }, [load]);
  if (!context) return error ? <ErrorPanel message={error} onRetry={() => void load()} /> : <LoadingPanels count={2} />;
  return <RolesPanel context={context} onSaved={async () => { await Promise.all([load(), onChanged()]); }} />;
}

export function RolesPanel({ context, onSaved }: Readonly<{ context: PermissionAdminContext; onSaved: () => Promise<void> }>) {
  const desktop = useMediaQuery("(min-width: 1024px)");
  const customRoles = context.customRoles;
  const first: Selected = customRoles?.[0] ? { kind: "custom", id: customRoles[0].id } : { kind: "system", role: context.roles[0] ?? "staff" };
  const [chosen, setChosen] = useState<Selected | null>(null);
  const dirty = useRef(false);
  const selected = chosen ?? (desktop ? first : null);
  const go = (next: Selected | null) => {
    if (dirty.current && !window.confirm("Leave without saving the changes to this role?")) return;
    dirty.current = false; setChosen(next);
  };
  const people = useMemo(() => {
    const system = new Map<string, number>(); const custom = new Map<string, number>();
    for (const user of context.users) {
      if (user.accountStatus !== "active") continue;
      if (user.customRoleId) custom.set(user.customRoleId, (custom.get(user.customRoleId) ?? 0) + 1);
      else { const role = user.role === "crm" ? "staff" : user.role; system.set(role, (system.get(role) ?? 0) + 1); }
    }
    return { system, custom };
  }, [context.users]);
  const row = (item: Selected, name: string, count: number, note?: string) => <li key={name}><button aria-current={selected ? same(selected, item) : false} className={`flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-task-muted ${selected && same(selected, item) ? "bg-tint-gold" : ""}`} onClick={() => go(item)} type="button">
    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-task-text">{name}</span>{note ? <span className="block truncate text-xs text-task-text-muted">{note}</span> : null}</span>
    <span className="shrink-0 text-xs tabular-nums text-task-text-muted">{count} {count === 1 ? "person" : "people"}</span></button></li>;
  const list = <div className="flex flex-col gap-4">
    {customRoles ? <Button onClick={() => go({ kind: "new" })} type="button"><Plus />Add role</Button> : null}
    {customRoles ? <Panel title="Your roles">{customRoles.length ? <ul className="-mx-4 -my-3 divide-y divide-task-border">{customRoles.map((role) => row({ kind: "custom", id: role.id }, role.name, people.custom.get(role.id) ?? 0, `Works like ${roleTitle(role.baseRole)}`))}</ul> : <p className="text-sm text-task-text-muted">None yet.</p>}</Panel> : null}
    <Panel title="System roles"><ul className="-mx-4 -my-3 divide-y divide-task-border">{context.roles.map((role) => row({ kind: "system", role }, roleTitle(role), people.system.get(role) ?? 0))}</ul></Panel>
  </div>;
  const custom = selected?.kind === "custom" ? customRoles?.find((role) => role.id === selected.id) : undefined;
  const setDirty = (value: boolean) => { dirty.current = value; };
  const detail = !selected ? null
    : selected.kind === "system" ? <SystemRole context={context} key={selected.role} onDirty={setDirty} onSaved={onSaved} role={selected.role} />
    : selected.kind === "custom" && !custom ? <Notice>This role was removed.</Notice>
    // A new version is a new editor, so a role saved elsewhere is never edited from an old copy.
    : <CustomRoleEditor context={context} key={custom ? `${custom.id}:${custom.version}` : "new"} onDirty={setDirty} onSaved={async (id) => { dirty.current = false; await onSaved(); setChosen(id ? { kind: "custom", id } : null); }} role={custom ?? null} />;
  if (!desktop) return selected ? <div className="flex flex-col gap-3"><button className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-gold-secondary" onClick={() => go(null)} type="button"><ArrowLeft className="size-4" />Roles</button>{detail}</div> : list;
  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(15rem,18rem)_minmax(0,1fr)]">{list}<div className="min-w-0">{detail}</div></div>;
}

function SystemRole({ context, role, onSaved, onDirty }: Readonly<{ context: PermissionAdminContext; role: UserRole; onSaved: () => Promise<void>; onDirty: (dirty: boolean) => void }>) {
  const [draft, setDraft] = useState<Values>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const configured = context.rolePermissions[role] ?? {};
  const valueFor = (key: PermissionKey) => (draft[key] !== undefined ? draft[key] ?? isDefaultFor(key, role) : configured[key] ?? isDefaultFor(key, role));
  const isCustomised = (key: PermissionKey) => (draft[key] !== undefined ? draft[key] !== null : configured[key] !== undefined);
  const changes = Object.entries(draft).filter(([key, value]) => (configured[key as PermissionKey] ?? null) !== value);
  useEffect(() => { onDirty(changes.length > 0); });
  const save = async () => {
    setSaving(true); setFeedback(null);
    try {
      await saveRolePermissions(role, Object.fromEntries(changes) as RolePermissionChanges);
      setDraft({}); onDirty(false);
      await onSaved();
      setFeedback({ tone: "success", text: `${roleTitle(role)} permissions saved. Affected users update on their next request.` });
    } catch (cause) { setFeedback({ tone: "danger", text: errorMessage(cause) }); } finally { setSaving(false); }
  };
  return <div className="flex flex-col gap-4">
    <Panel title={roleTitle(role)}><p className="text-sm text-task-text-muted">{role === "super_admin" ? "Super Admin has every section and action." : `${SEES[role] ?? ""} A person's own setting, their designation and their department come before the role.`}</p></Panel>
    <SystemRolePeople context={context} onSaved={onSaved} role={role} waiting={changes.length > 0} />
    {feedback ? <Notice tone={feedback.tone}>{feedback.text}</Notice> : null}
    <PermissionGroups locked={role === "super_admin"} name={roleTitle(role)} onChange={(next) => setDraft((current) => ({ ...current, ...next }))} role={role} valueFor={valueFor}
      extra={(key) => role === "super_admin" ? null : <><span className="hidden text-xs text-task-text-muted sm:inline">{isCustomised(key) ? "Customised" : "Default"}</span>
        {isCustomised(key) ? <button aria-label={`Reset ${getPermissionDefinition(key)?.label ?? key} to default`} className="rounded p-1 text-task-text-muted hover:bg-task-muted" onClick={() => setDraft((current) => ({ ...current, [key]: null }))} type="button"><RotateCcw className="size-3.5" /></button> : null}</>} />
    <SaveBar count={changes.length} onDiscard={() => setDraft({})} onSave={() => void save()} saving={saving} />
  </div>;
}

function CustomRoleEditor({ context, role, onSaved, onDirty }: Readonly<{ context: PermissionAdminContext; role: CustomRole | null; onSaved: (id: string | null) => Promise<void>; onDirty: (dirty: boolean) => void }>) {
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [base, setBase] = useState<UserRole>(role?.baseRole ?? "staff");
  const [salary, setSalary] = useState<SalaryAccessLevel>(role?.salary ?? "none");
  const [draft, setDraft] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Until it is saved a role starts with everything the role it works like has; then it keeps its own answer for each.
  const valueFor = (key: PermissionKey) => draft[key] ?? role?.permissions[key] ?? context.rolePermissions[base]?.[key] ?? isDefaultFor(key, base);
  const changed = role ? Object.entries(draft).filter(([key, value]) => value !== (role.permissions[key as PermissionKey] ?? null)).length + Number(name.trim() !== role.name) + Number(description.trim() !== role.description) + Number(base !== role.baseRole) + Number(salary !== role.salary)
    : Object.keys(draft).length + Number(Boolean(name.trim())) + Number(salary !== "none");
  useEffect(() => { onDirty(changed > 0); });
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); } catch (cause) { setError(isStaleSaveError(cause) ? "Someone changed this role meanwhile. Reload the page and make your change again." : errorMessage(cause)); } finally { setBusy(false); } };
  const save = () => run(async () => {
    if (name.trim().length < 2) throw new Error("Give the role a name.");
    const id = await saveCustomRole(role?.id ?? null, { name: name.trim(), description: description.trim(), base_role: base, salary, permissions: Object.fromEntries(SETTABLE.map((item) => [item.key, valueFor(item.key)])) }, role?.version ?? null);
    toast.success(role ? `${name.trim()} saved` : `${name.trim()} added. Give it to people here or in Edit user.`);
    await onSaved(id);
  });
  const members = role ? context.users.filter((user) => user.customRoleId === role.id && user.accountStatus === "active") : [];
  const remove = () => {
    if (!role || !window.confirm(`Remove the role ${role.name}?${members.length ? ` Its ${members.length} ${members.length === 1 ? "person goes" : "people go"} back to ${roleTitle(role.baseRole)}.` : ""} This cannot be undone.`)) return;
    void run(async () => { await removeCustomRole(role.id); toast.success(`${role.name} removed`); await onSaved(null); });
  };
  return <div className="flex flex-col gap-4">
    <Panel title={role ? role.name : "New role"} actions={role ? <Button disabled={busy} onClick={remove} type="button" variant="secondary"><Trash2 />Remove role</Button> : undefined}>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block"><span className="label">Role name</span><input className="field normal-case" maxLength={40} onChange={(event) => setName(event.target.value)} placeholder="MIS, HR Executive…" value={name} /></label>
        <label className="block"><span className="label">Works like</span><select className="field" onChange={(event) => { const next = BASE_ROLES.find((item) => item === event.target.value); if (next) setBase(next); }} value={base}>{BASE_ROLES.map((item) => <option key={item} value={item}>{roleTitle(item)}</option>)}</select>
          <span className="mt-1 block text-xs normal-case text-task-text-muted">{SEES[base]}</span></label>
        <label className="block md:col-span-2"><span className="label">Description (optional)</span><input className="field normal-case" maxLength={200} onChange={(event) => setDescription(event.target.value)} value={description} /></label>
        <div className="md:col-span-2"><p className="label">Salary of every store</p><Segmented<SalaryAccessLevel> label="Salary of every store" onChange={setSalary} options={[{ id: "none", label: "No access" }, { id: "see", label: "View only" }, { id: "change", label: "Change" }]} value={salary} /></div>
      </div>
      <p className="mt-4 text-xs normal-case text-task-text-muted">A person's own setting, their designation and their department come before the role.</p>
    </Panel>
    {role ? <Members busy={busy} context={context} members={members} onChange={(id, on) => void run(async () => { await setUserCustomRole(id, on ? role.id : null); toast.success(on ? `${role.name} given` : `${role.name} taken away`); await onSaved(role.id); })} role={role} waiting={changed > 0} /> : null}
    {error ? <Notice tone="danger">{error}</Notice> : null}
    <PermissionGroups name={name.trim() || "the new role"} onChange={(next) => setDraft((current) => ({ ...current, ...next }))} role={base} valueFor={valueFor} />
    <SaveBar count={role ? changed : 1} label={role ? undefined : "Add role"} onDiscard={() => { setDraft({}); setName(role?.name ?? ""); setDescription(role?.description ?? ""); setBase(role?.baseRole ?? "staff"); setSalary(role?.salary ?? "none"); setError(null); }} onSave={() => void save()} saving={busy} />
  </div>;
}

function Members({ context, role, members, busy, waiting, onChange }: Readonly<{ context: PermissionAdminContext; role: CustomRole; members: PermissionAdminContext["users"]; busy: boolean; waiting: boolean; onChange: (id: string, on: boolean) => void }>) {
  const others = context.users.filter((user) => user.customRoleId !== role.id && user.accountStatus === "active" && user.role !== "super_admin" && user.dashboardAuthority !== "super_admin");
  // Rules that come before the role, where they say something else: otherwise a right set here seems not to work.
  const says = (key: PermissionKey) => role.permissions[key] ?? context.rolePermissions[role.baseRole]?.[key] ?? isDefaultFor(key, role.baseRole);
  const differs = (overrides: Readonly<Partial<Record<PermissionKey, string>>> | undefined) => Object.entries(overrides ?? {}).filter(([key, effect]) => (effect === "grant") !== says(key as PermissionKey)).length;
  const first = members.flatMap((user) => {
    const designation = differs(context.designationOverrides[user.designationId ?? ""]); const department = differs(context.departmentOverrides[user.departmentId ?? ""]);
    const parts = [user.overrideCount ? `${user.overrideCount} set for the person` : "", designation ? `${designation} by designation ${context.designations.find((item) => item.id === user.designationId)?.label ?? ""}` : "", department ? `${department} by department ${context.departments.find((item) => item.id === user.departmentId)?.name ?? ""}` : ""].filter(Boolean);
    return parts.length ? [{ id: user.id, name: user.employeeName, text: parts.join(", ") }] : [];
  });
  return <RolePeople busy={busy} context={context} name={role.name} members={members} onAdd={(id) => onChange(id, true)} onRemove={(id) => onChange(id, false)} others={others} then={roleTitle(role.baseRole)} waiting={waiting}>
    {first.length ? <div className="mb-3"><Notice><p className="font-semibold">Rights decided before this role</p><ul className="mt-1 space-y-0.5 normal-case">{first.map((item) => <li key={item.id}>{item.name}: {item.text}</li>)}</ul></Notice></div> : null}
  </RolePeople>;
}

/** The people of a role on its page: each can be taken out, and others given the role. `then` is the role they go back to; without it nobody is taken out here. */
function RolePeople({ context, name, members, others, then, busy, waiting, onAdd, onRemove, children }: Readonly<{ context: PermissionAdminContext; name: string; members: PermissionAdminContext["users"]; others: PermissionAdminContext["users"]; then: string | null; busy: boolean; waiting: boolean; onAdd: (id: string) => void; onRemove: (id: string) => void; children?: React.ReactNode }>) {
  const [query, setQuery] = useState("");
  const departments = new Map(context.departments.map((item) => [item.id, item.name]));
  const roles = new Map((context.customRoles ?? []).map((item) => [item.id, item.name]));
  const has = (user: PermissionAdminContext["users"][number]) => roles.get(user.customRoleId ?? "") ?? roleTitle(user.role);
  const sorted = [...members].sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  const needle = query.trim().toLowerCase();
  const shown = needle ? sorted.filter((user) => `${user.employeeName} ${departments.get(user.departmentId ?? "") ?? ""}`.toLowerCase().includes(needle)) : sorted;
  const give = (id: string) => {
    const person = others.find((user) => user.id === id);
    if (person && window.confirm(`Give ${person.employeeName} the role ${name}? They have ${has(person)} now.`)) onAdd(id);
  };
  return <Panel title="People with this role" description={waiting ? "Save the role first to change its people." : undefined}>
    <div className="mb-3 flex flex-wrap gap-2">
      <select aria-label={`Give ${name} to`} className="field min-w-0 flex-1 basis-56 sm:max-w-sm" disabled={busy || waiting} onChange={(event) => give(event.target.value)} value=""><option value="">Add a person…</option>{[...others].sort((a, b) => a.employeeName.localeCompare(b.employeeName)).map((user) => <option key={user.id} value={user.id}>{`${user.employeeName} (${has(user)})`}</option>)}</select>
      {members.length > 8 ? <input aria-label={`Find a person with ${name}`} className="field min-w-0 flex-1 basis-40 sm:max-w-xs" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" type="search" value={query} /> : null}
    </div>
    {children}
    {shown.length ? <ul className="flex max-h-72 flex-wrap gap-2 overflow-y-auto">{shown.map((user) => <li className={`inline-flex min-h-9 max-w-full items-center gap-1 rounded-full border border-task-border bg-task-bg py-1 pl-3 text-sm ${then ? "pr-1" : "pr-3"}`} key={user.id}><span className="truncate">{user.employeeName}{departments.has(user.departmentId ?? "") ? <span className="text-task-text-muted"> · {departments.get(user.departmentId ?? "")}</span> : null}</span>
      {then ? <button aria-label={`Take ${name} from ${user.employeeName}`} className="rounded-full p-1.5 text-task-text-muted hover:bg-task-muted disabled:opacity-40" disabled={busy || waiting} onClick={() => { if (window.confirm(`Take the role ${name} from ${user.employeeName}? They go back to ${then}.`)) onRemove(user.id); }} type="button"><X className="size-3.5" /></button> : null}</li>)}</ul> : <p className="text-sm text-task-text-muted">{members.length ? `Nobody matches “${query.trim()}”.` : "Nobody yet."}</p>}
  </Panel>;
}

/** The people of a system role (0649). Someone with one of the company's own roles is on that role's page, not here. */
function SystemRolePeople({ context, role, waiting, onSaved }: Readonly<{ context: PermissionAdminContext; role: UserRole; waiting: boolean; onSaved: () => Promise<void> }>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isIn = (user: PermissionAdminContext["users"][number]) => !user.customRoleId && (user.role === "crm" ? "staff" : user.role) === role;
  const active = context.users.filter((user) => user.accountStatus === "active");
  const change = (id: string, next: UserRole) => {
    setBusy(true); setError(null);
    void (async () => {
      try { await setUserSystemRole(id, next); toast.success(next === role ? `${roleTitle(role)} given` : `${roleTitle(role)} taken away`); await onSaved(); }
      catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
    })();
  };
  return <RolePeople busy={busy} context={context} members={active.filter(isIn)} name={roleTitle(role)} onAdd={(id) => change(id, role)} onRemove={(id) => change(id, "staff")} others={active.filter((user) => !isIn(user))} then={role === "staff" ? null : roleTitle("staff")} waiting={waiting}>
    {error ? <div className="mb-3"><Notice tone="danger">{error}</Notice></div> : null}
  </RolePeople>;
}

/** Every section: one choice for the whole section, and each permission on its own. */
function PermissionGroups({ role, name, valueFor, onChange, extra, locked = false }: Readonly<{ role: UserRole; name: string; valueFor: (key: PermissionKey) => boolean; onChange: (next: Partial<Record<PermissionKey, boolean>>) => void; extra?: (key: PermissionKey) => React.ReactNode; locked?: boolean }>) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const groups = GROUPS.map((group) => ({ ...group, shown: group.items.filter((item) => !needle || `${item.label} ${item.description} ${group.category}`.toLowerCase().includes(needle)) })).filter((group) => group.shown.length);
  return <>
    <label className="relative block"><Search aria-hidden className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label="Find a right" className="field rounded-full pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Find a section or right, for example import calls" type="search" value={query} /></label>
    {!groups.length ? <p className="ds-card p-6 text-center text-sm text-task-text-muted">Nothing matches “{query.trim()}”.</p> : null}
    {groups.map((group) => {
      const settable = group.items.filter((item) => isDepartmentConfigurablePermission(item.key));
      const views = settable.filter((item) => isViewPermission(item.key)); const actions = settable.filter((item) => !isViewPermission(item.key));
      const on = settable.filter((item) => valueFor(item.key)).length;
      const level: Level = on === 0 ? "none" : on === settable.length ? "full" : views.length > 0 && views.every((item) => valueFor(item.key)) && !actions.some((item) => valueFor(item.key)) ? "view" : "custom";
      const set = (next: Level) => { if (next !== "custom") onChange(Object.fromEntries(settable.map((item) => [item.key, next === "full" || (next === "view" && isViewPermission(item.key))]))); };
      const title = permissionCategoryTitle(group.category);
      return <Panel key={group.category} title={title} actions={locked || !settable.length ? undefined : <select aria-label={`${title} for ${name}`} className="task-field w-auto min-w-36" onChange={(event) => set(event.target.value as Level)} value={level}>
        <option value="none">No access</option>{views.length && actions.length ? <option value="view">View only</option> : null}<option value="full">Full access</option>{level === "custom" ? <option value="custom">{`${on} of ${settable.length} rights`}</option> : null}</select>}>
        <ul className="-mx-4 -my-3 divide-y divide-task-border">{group.shown.map((item) => {
          const setHere = !locked && isDepartmentConfigurablePermission(item.key);
          const allowed = setHere ? valueFor(item.key) : explainPermission({ role, dashboardAuthority: null }, item.key).effective;
          return <li key={item.key}><label className={`flex items-start justify-between gap-3 px-4 py-3 ${setHere ? "cursor-pointer hover:bg-task-muted/60" : ""}`}>
            <span className="min-w-0"><span className="flex flex-wrap items-center gap-2 text-sm font-medium">{item.label}<Chip tone={isViewPermission(item.key) ? "slate" : "amber"}>{isViewPermission(item.key) ? "View" : "Change"}</Chip></span><span className="mt-0.5 block text-xs normal-case text-task-text-muted">{item.description}</span></span>
            {setHere ? <span className="flex shrink-0 items-center gap-2 pt-0.5">{extra?.(item.key)}<input aria-label={`${item.label} for ${name}`} checked={allowed} className="size-5 accent-gold" onChange={(event) => onChange({ [item.key]: event.target.checked })} type="checkbox" /></span>
              : <span className="flex shrink-0 items-center gap-1.5 text-xs text-task-text-muted"><Lock className="size-3.5" />{item.kind === "protected" ? "Super Admin only" : item.kind === "authority" ? "Follows the system role" : locked ? "Always" : "Given person by person"} · <span className={allowed ? "font-semibold text-success" : "font-semibold text-task-overdue"}>{allowed ? "Allowed" : "Denied"}</span></span>}
          </label></li>;
        })}</ul></Panel>;
    })}
  </>;
}

function SaveBar({ count, saving, onSave, onDiscard, label }: Readonly<{ count: number; saving: boolean; onSave: () => void; onDiscard: () => void; label?: string | undefined }>) {
  return <div className={count ? "sticky bottom-20 z-30 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-gold/50 bg-task-bg p-3 shadow-lift md:bottom-4" : "flex justify-end"}>
    {count && !label ? <Button disabled={saving} onClick={onDiscard} type="button" variant="secondary">Discard</Button> : null}
    <Button disabled={saving || !count} onClick={onSave} type="button"><Save />{saving ? "Saving…" : label ?? `Save ${count || ""} change${count === 1 ? "" : "s"}`}</Button>
  </div>;
}
