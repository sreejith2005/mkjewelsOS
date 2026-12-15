import type { FmsImportedField } from "@jewelos/core";

export function ImportedFields({ fields }: { fields: readonly FmsImportedField[] }) {
  return <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
    {fields.map(field => <div className="min-w-0" key={field.id}><dt className="break-words text-xs text-task-text-muted">{field.label}</dt>
      <dd className="whitespace-pre-wrap break-words text-sm text-task-text">{typeof field.value === "boolean" ? field.value ? "Yes" : "No" : String(field.value)}</dd></div>)}
  </dl>;
}
