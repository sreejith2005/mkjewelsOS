import { useEffect, useMemo, useRef, useState } from "react";
import { DEPARTMENT_PERMISSIONS, getPermissionDefinition, sectionOverrideChanges, type PermissionKey, type SectionAccessDraft } from "@jewelos/core";
import { Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { AccessSections, SaveBar } from "./AccessSections";
import { SalaryAccessRow } from "./SalaryAccessRow";
import { SubjectList } from "./SubjectList";
import { saveDepartmentPermissions, type PermissionAdminContext, type PermissionDepartment } from "./api";

const BEFORE_0572 = DEPARTMENT_PERMISSIONS.filter((item) => item.kind === "module" || item.key === "tasks.assign_others" || item.key === "tasks.assign_company_wide");
const isDefaultForCrm = (key: PermissionKey) => getPermissionDefinition(key)?.defaultRoles.includes("crm") ?? false;
type Choice = Readonly<{ id: string; isCrm: boolean; label: string }>;

/**
 * What a department gives its people. Every store's CRM department is one team (migration 0572): it is listed once
 * and saved for all of them, and its staff need no CRM role. Before that migration only sections and who may assign tasks can be set.
 */
export function DepartmentPermissionsTab({ context, onSaved }: { context: PermissionAdminContext; onSaved: () => Promise<void> }) {
  const choices = useMemo<Choice[]>(() => {
    const crm = context.departments.filter((item) => item.isCrm);
    const label = (item: PermissionDepartment) => `${item.name}${item.branchName ? ` · ${item.branchName}` : ""}`;
    return [
      ...(crm[0] ? [{ id: crm[0].id, isCrm: true, label: crm.length > 1 ? `CRM · all stores (${crm.length} departments)` : label(crm[0]) }] : []),
      ...context.departments.filter((item) => !item.isCrm).map((item) => ({ id: item.id, isCrm: false, label: label(item) })),
    ];
  }, [context.departments]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  if (!choices.length) return <Notice>No active departments exist. Add them in Dropdown Master first.</Notice>;
  const crmIds = new Set(context.departments.filter((item) => item.isCrm).map((item) => item.id));
  const count = (choice: Choice) => context.users.filter((user) => user.accountStatus === "active" && user.departmentId && (choice.isCrm ? crmIds.has(user.departmentId) : user.departmentId === choice.id)).length;
  return <SubjectList chosen={chosen} label="Departments" onChoose={(id) => { if (dirty && !window.confirm("Leave without saving the changes?")) return false; setDirty(false); setChosen(id); return true; }}
    subjects={choices.map((choice) => { const set = Object.keys(context.departmentOverrides[choice.id] ?? {}).length; return { id: choice.id, name: choice.label, note: `${count(choice)} ${count(choice) === 1 ? "person" : "people"}`, mark: set ? `${set} set` : undefined }; })}>
    {(id) => { const choice = choices.find((item) => item.id === id); return choice ? <Editor choice={choice} context={context} crmIds={crmIds} key={id} onDirty={setDirty} onSaved={onSaved} /> : <Notice tone="danger">Select an active department.</Notice>; }}</SubjectList>;
}

function Editor({ choice, context, crmIds, onDirty, onSaved }: Readonly<{ choice: Choice; context: PermissionAdminContext; crmIds: ReadonlySet<string>; onDirty: (dirty: boolean) => void; onSaved: () => Promise<void> }>) {
  const { id } = choice;
  const [draft, setDraft] = useState<SectionAccessDraft>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const items = context.crmByDepartment ? DEPARTMENT_PERMISSIONS : BEFORE_0572;
  const saved = context.departmentOverrides[id] ?? {};
  const changes = sectionOverrideChanges(saved, draft, items);
  const changed = Object.keys(changes).length;
  useEffect(() => { onDirty(changed > 0); });
  const save = async () => {
    if (saving) return;
    setSaving(true); setFeedback(null);
    try { await saveDepartmentPermissions(id, changes); await onSaved(); if (live.current) { setDraft({}); setFeedback({ tone: "success", text: `${choice.label} saved.` }); } }
    catch (cause) { if (live.current) setFeedback({ tone: "danger", text: errorMessage(cause) }); }
    finally { if (live.current) setSaving(false); }
  };
  // People given the CRM role by hand before 0572 who are not in the CRM department: its settings do not reach them.
  const outside = choice.isCrm ? context.users.filter((user) => user.role === "crm" && user.accountStatus === "active" && !(user.departmentId && crmIds.has(user.departmentId))) : [];
  return <div className="space-y-4">
    <div className="ds-card p-4"><h2 className="text-lg font-extrabold text-task-text">{choice.label}</h2><p className="text-sm text-task-text-muted">For everyone in this department. It comes before their role; a designation's setting and a person's own setting come before it.</p></div>
    {feedback ? <Notice tone={feedback.tone}>{feedback.text}</Notice> : null}
    {outside.length ? <Notice>{outside.length === 1 ? "1 person has" : `${outside.length} people have`} CRM access outside the CRM department: {outside.slice(0, 8).map((user) => user.employeeName).join(", ")}{outside.length > 8 ? ` and ${outside.length - 8} more` : ""}. Move them to CRM or set their System role to Staff in Users.</Notice> : null}
    <AccessSections defaultLabel={choice.isCrm ? "Default" : "Role decides"} disabled={saving} extra={choice.isCrm && context.departments.filter((item) => item.isCrm).length > 1 ? undefined : { Attendance: <SalaryAccessRow id={id} kind="department" name={choice.label} /> }} items={items} name={choice.label}
      onChange={(next) => { setFeedback(null); setDraft((current) => ({ ...current, ...Object.fromEntries(Object.entries(next).map(([key, value]) => [key, value === null ? null : value ? "grant" : "deny"])) })); }}
      stateOf={(key) => { const value = (draft[key] === undefined ? saved[key] : draft[key]) ?? null; return { value: value === null ? null : value === "grant", note: value === null && choice.isCrm ? `Default: ${isDefaultForCrm(key) ? "on" : "off"}` : undefined }; }} />
    <SaveBar count={changed} onDiscard={() => setDraft({})} onSave={() => void save()} saving={saving} />
  </div>;
}
