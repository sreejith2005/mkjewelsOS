import { useEffect, useMemo, useRef, useState } from "react";
import { DEPARTMENT_PERMISSIONS, getPermissionDefinition, sectionOverrideChanges, type PermissionKey, type SectionAccessDraft } from "@jewelos/core";
import { Button, Notice } from "@/components/ui";
import { InfoNote } from "@/components/InfoNote";
import { saveDepartmentPermissions, type PermissionAdminContext, type PermissionDepartment } from "./api";
import { OverrideGroups } from "./OverrideGroups";

const BEFORE_0572 = DEPARTMENT_PERMISSIONS.filter((item) => item.kind === "module" || item.key === "tasks.assign_others" || item.key === "tasks.assign_company_wide");
const isDefaultForCrm = (key: PermissionKey) => getPermissionDefinition(key)?.defaultRoles.includes("crm") ?? false;

/**
 * What a department gives its people. Every store's CRM department is one team (migration 0572): it is listed once
 * and saved for all of them, and its staff need no CRM role. Before that migration only sections and who may assign tasks can be set.
 */
export function DepartmentPermissionsTab({ context, onSaved }: { context: PermissionAdminContext; onSaved: () => Promise<void> }) {
  const choices = useMemo(() => {
    const crm = context.departments.filter((item) => item.isCrm);
    const label = (item: PermissionDepartment) => `${item.name}${item.branchName ? ` · ${item.branchName}` : ""}`;
    return [
      ...(crm[0] ? [{ id: crm[0].id, isCrm: true, label: crm.length > 1 ? `CRM · all stores (${crm.length} departments)` : label(crm[0]) }] : []),
      ...context.departments.filter((item) => !item.isCrm).map((item) => ({ id: item.id, isCrm: false, label: label(item) })),
    ];
  }, [context.departments]);
  const [id, setId] = useState(choices[0]?.id ?? "");
  const [draft, setDraft] = useState<SectionAccessDraft>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const epoch = useRef(0);
  useEffect(() => () => { epoch.current++; }, []);
  const items = context.crmByDepartment ? DEPARTMENT_PERMISSIONS : BEFORE_0572;
  const saved = context.departmentOverrides[id] ?? {};
  const changes = sectionOverrideChanges(saved, draft, items);
  const selected = choices.find((item) => item.id === id);
  const save = async () => {
    if (!selected || saving) return;
    const request = ++epoch.current; setSaving(true); setFeedback(null); setError(null);
    try { await saveDepartmentPermissions(id, changes); await onSaved(); if (request === epoch.current) { setDraft({}); setFeedback("Department permissions saved."); } }
    catch (cause) { if (request === epoch.current) setError(cause instanceof Error ? cause.message : "Unable to save department access."); }
    finally { if (request === epoch.current) setSaving(false); }
  };
  if (!choices.length) return <Notice>No active departments exist. Add them in Users first.</Notice>;
  const crmIds = new Set(context.departments.filter((item) => item.isCrm).map((item) => item.id));
  // People given the CRM role by hand before 0572 who are not in the CRM department: its settings do not reach them.
  const outside = selected?.isCrm ? context.users.filter((user) => user.role === "crm" && user.accountStatus === "active" && !(user.departmentId && crmIds.has(user.departmentId))) : [];
  return <div className="flex flex-col gap-4">
    <div className="flex flex-wrap items-end gap-x-1">
      <label className="block w-full max-w-md"><span className="mb-1 block text-xs font-medium text-task-text-muted">Department</span><select aria-label="Department" className="task-field" disabled={saving} onChange={(event) => { epoch.current++; setId(event.target.value); setDraft({}); setFeedback(null); setError(null); }} value={id}>{choices.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <InfoNote label="which setting wins" text="A person's own setting wins, then their designation, then their department, then their role." />
    </div>
    {error ? <Notice tone="danger">{error}</Notice> : null}{feedback ? <Notice tone="success">{feedback}</Notice> : null}
    {outside.length ? <Notice>{outside.length === 1 ? "1 person has" : `${outside.length} people have`} CRM access outside the CRM department: {outside.slice(0, 8).map((user) => user.employeeName).join(", ")}{outside.length > 8 ? ` and ${outside.length - 8} more` : ""}. Move them to CRM or set their System role to Staff in Users.</Notice> : null}
    {!selected ? <Notice tone="danger">Select an active department.</Notice> : <OverrideGroups
      disabled={saving} items={items} labelFor={(item) => `${item.label} department access`}
      inheritLabel={selected.isCrm ? (key) => `Default (${isDefaultForCrm(key) ? "Allowed" : "Denied"})` : () => "Follow role"}
      onChange={(key, value) => { setFeedback(null); setDraft((current) => ({ ...current, [key]: value })); }}
      valueFor={(key) => (draft[key] === undefined ? saved[key] : draft[key]) ?? null} />}
    <div className="flex justify-end"><Button disabled={saving || !selected || Object.keys(changes).length === 0} onClick={() => void save()}>{saving ? "Saving…" : "Save department access"}</Button></div>
  </div>;
}
