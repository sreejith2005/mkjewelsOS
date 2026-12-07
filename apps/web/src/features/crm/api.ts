/** The CRM workspace reads and writes through the audited RPCs of migration 0513 (shared data layer). */
export * from "@jewelos/data/customers/crmWorkspace";
import { supabase } from "@jewelos/api-client";
import type { FormTemplateDefinition } from "@jewelos/core";
import { toDefinition, type FormField, type FormTemplate } from "@/features/forms/api";

/** The published Forms Library forms a Super Admin can choose as the walk-in form. */
export async function loadPublishedForms(): Promise<{ id: string; familyId: string; name: string; version: number }[]> {
  const { data, error } = await supabase.from("form_templates").select("id,family_id,name,version").eq("lifecycle", "published").is("archived_at", null).order("name").limit(300);
  if (error) throw new Error(`Load forms: ${error.message}`);
  return (data ?? []).map((row) => ({ id: row.id, familyId: row.family_id, name: row.name, version: row.version }));
}

/** One form version with its questions, exactly as Forms Library renders it. */
export async function loadFormVersion(templateId: string): Promise<{ template: FormTemplate; definition: FormTemplateDefinition }> {
  const [template, fields] = await Promise.all([
    supabase.from("form_templates").select("*").eq("id", templateId).maybeSingle(),
    supabase.from("form_fields").select("*").eq("form_template_id", templateId).order("sort_order").limit(1000),
  ]);
  if (template.error) throw new Error(`Load the walk-in form: ${template.error.message}`);
  if (fields.error) throw new Error(`Load the walk-in form questions: ${fields.error.message}`);
  if (!template.data) throw new Error("The walk-in form is not available to you. Ask a Super Admin to check its Forms Library access.");
  return { template: template.data, definition: toDefinition(template.data, (fields.data ?? []) as FormField[]) };
}

/** A new key for one request, so a retry of it is recognised by the server. */
export const requestKey = (): string => crypto.randomUUID();
