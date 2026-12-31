import { useEffect, useState } from "react";
import { PERMISSION_CATALOG, isConfigurablePermission, type PermissionEffect, type PermissionKey } from "@jewelos/core";
import { Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { AccessSections, SaveBar, type AccessItem } from "./AccessSections";
import { SalaryAccessRow } from "./SalaryAccessRow";
import { SubjectList } from "./SubjectList";
import { saveDesignationPermissions, type OverrideChanges, type PermissionAdminContext } from "./api";

const ITEMS = (PERMISSION_CATALOG as readonly AccessItem[]).filter((item) => isConfigurablePermission(item.key));

/** What a designation gives or takes, whatever the role; where it says nothing the department or role decides. */
export function DesignationPermissionsTab({ context, onSaved }: { context: PermissionAdminContext; onSaved: () => Promise<void> }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  if (!context.designations.length) return <Notice>No active designations exist. Add them in Dropdown Master first.</Notice>;
  const count = (id: string) => context.users.filter((user) => user.designationId === id && user.accountStatus === "active").length;
  return <SubjectList chosen={chosen} label="Designations" onChoose={(id) => { if (dirty && !window.confirm("Leave without saving the changes?")) return false; setDirty(false); setChosen(id); return true; }}
    subjects={context.designations.map((item) => ({ id: item.id, name: item.label, note: `${count(item.id)} ${count(item.id) === 1 ? "person" : "people"}`, mark: Object.keys(context.designationOverrides[item.id] ?? {}).length ? `${Object.keys(context.designationOverrides[item.id] ?? {}).length} set` : undefined }))}>
    {(id) => <Editor context={context} id={id} key={id} onDirty={setDirty} onSaved={onSaved} />}</SubjectList>;
}

function Editor({ context, id, onDirty, onSaved }: Readonly<{ context: PermissionAdminContext; id: string; onDirty: (dirty: boolean) => void; onSaved: () => Promise<void> }>) {
  const [draft, setDraft] = useState<Partial<Record<PermissionKey, PermissionEffect | null>>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const name = context.designations.find((item) => item.id === id)?.label ?? "";
  const saved = context.designationOverrides[id] ?? {};
  const effect = (key: PermissionKey) => (draft[key] !== undefined ? draft[key] ?? null : saved[key] ?? null);
  const changes = Object.entries(draft).filter(([key, value]) => (saved[key as PermissionKey] ?? null) !== value);
  useEffect(() => { onDirty(changes.length > 0); });
  const save = async () => {
    setSaving(true); setFeedback(null);
    try { await saveDesignationPermissions(id, Object.fromEntries(changes) as OverrideChanges); setDraft({}); await onSaved(); setFeedback({ tone: "success", text: `${name} saved.` }); }
    catch (cause) { setFeedback({ tone: "danger", text: errorMessage(cause) }); } finally { setSaving(false); }
  };
  return <div className="space-y-4">
    <div className="ds-card p-4"><h2 className="text-lg font-extrabold text-task-text">{name}</h2><p className="text-sm text-task-text-muted">For everyone with this designation. It comes before their department and role; a person's own setting comes before it.</p></div>
    {feedback ? <Notice tone={feedback.tone}>{feedback.text}</Notice> : null}
    <AccessSections defaultLabel={context.crmByDepartment ? "Department or role decides" : "Role decides"} disabled={saving} extra={{ Attendance: <SalaryAccessRow id={id} kind="designation" name={name} /> }} items={ITEMS} name={name}
      onChange={(next) => { setFeedback(null); setDraft((current) => ({ ...current, ...Object.fromEntries(Object.entries(next).map(([key, value]) => [key, value === null ? null : value ? "grant" : "deny"])) })); }}
      stateOf={(key) => { const value = effect(key); return { value: value === null ? null : value === "grant" }; }} />
    <SaveBar count={changes.length} onDiscard={() => setDraft({})} onSave={() => void save()} saving={saving} />
  </div>;
}
