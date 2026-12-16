import { PERMISSION_CATEGORIES, type PermissionCategory, type PermissionDefinition, type PermissionEffect, type PermissionKey } from "@jewelos/core";
import { Panel } from "@/features/analytics/components";

type Item = PermissionDefinition & { key: PermissionKey };

/** The CRM group is the CRM section (clients, walk-ins), not the CRM department. */
export const permissionCategoryTitle = (category: PermissionCategory) => category === "CRM" ? "CRM section (clients and walk-ins)" : category;

export function EffectSelect({ label, value, onChange, disabled, inheritLabel = "Inherit" }: {
  label: string; value: PermissionEffect | null; onChange: (value: PermissionEffect | null) => void; disabled?: boolean; inheritLabel?: string;
}) {
  return <select aria-label={label} className="task-field w-auto min-w-28 shrink-0 py-1 text-xs" disabled={disabled} onChange={(event) => onChange(event.target.value === "grant" || event.target.value === "deny" ? event.target.value : null)} value={value ?? "inherit"}>
    <option value="inherit">{inheritLabel}</option>
    <option value="grant">Grant</option>
    <option value="deny">Deny</option>
  </select>;
}

/** Grant, deny or leave each permission, by group: the Departments and Designations tabs. */
export function OverrideGroups({ items, valueFor, onChange, labelFor, inheritLabel, disabled = false }: {
  items: readonly Item[]; valueFor: (key: PermissionKey) => PermissionEffect | null; onChange: (key: PermissionKey, value: PermissionEffect | null) => void;
  labelFor: (item: Item) => string; inheritLabel: (key: PermissionKey) => string; disabled?: boolean;
}) {
  return <>{PERMISSION_CATEGORIES.map((category) => {
    const group = items.filter((item) => item.category === category);
    return group.length ? <Panel key={category} title={permissionCategoryTitle(category)}><ul className="-mx-4 -my-3 divide-y divide-task-border">{group.map((item) => <li className="flex items-center justify-between gap-3 px-4 py-3" key={item.key}>
      <div className="min-w-0"><p className="text-sm font-medium">{item.label}</p><p className="text-xs text-task-text-muted">{item.description}</p></div>
      <EffectSelect disabled={disabled} inheritLabel={inheritLabel(item.key)} label={labelFor(item)} onChange={(value) => onChange(item.key, value)} value={valueFor(item.key)} />
    </li>)}</ul></Panel> : null;
  })}</>;
}
